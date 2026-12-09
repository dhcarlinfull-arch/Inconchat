import type { Server as HttpServer, IncomingMessage } from 'node:http';
import crypto from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import type Database from 'better-sqlite3';
import { canViewerSeePolicy, getViewerContactIds, mapUserRow } from './queries.ts';
import { sendPushToUser } from './push.ts';
import { hashToken, parseCookies, SESSION_COOKIE_NAME } from './security.ts';

interface AuthedSocket {
  ws: WebSocket;
  sessionId: string;
  userId: string;
  isGuest: boolean;
  displayName: string;
  avatarUrl: string | null;
  inconId: string;
  frameTimestamps: number[];
  isAlive: boolean;
}

interface ActiveCallRecord {
  callId: string;
  callerId: string;
  calleeId: string;
}

export class RealtimeHub {
  private wss: WebSocketServer;
  private clientsByUser = new Map<string, Set<AuthedSocket>>();
  private activeCalls = new Map<string, ActiveCallRecord>();
  private heartbeatTimer: NodeJS.Timeout;
  private db: Database.Database;

  constructor(server: HttpServer, db: Database.Database) {
    this.db = db;
    this.wss = new WebSocketServer({ noServer: true });

    this.heartbeatTimer = setInterval(() => {
      for (const set of this.clientsByUser.values()) {
        for (const client of set) {
          if (!client.isAlive) {
            client.ws.terminate();
            continue;
          }
          client.isAlive = false;
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.ping();
          }
        }
      }
    }, 25_000);

    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname !== '/ws') {
        return; // Allow Vite or other non-/ws upgrade requests to pass
      }

      const sessionUser = this.authenticateUpgrade(req, url);
      if (!sessionUser) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.handleConnection(ws, sessionUser);
      });
    });
  }

  private authenticateUpgrade(req: IncomingMessage, url: URL) {
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = url.searchParams.get('token') || cookies[SESSION_COOKIE_NAME];
    if (!rawToken) return null;

    const tokenHash = hashToken(rawToken);
    const nowIso = new Date().toISOString();
    const row = this.db
      .prepare(`
        SELECT s.id AS session_id, u.id, u.incon_id, u.display_name, u.avatar_url, u.is_guest
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ?
      `)
      .get(tokenHash, nowIso) as
      | {
          session_id: string;
          id: string;
          incon_id: string;
          display_name: string;
          avatar_url: string | null;
          is_guest: number;
        }
      | undefined;

    if (!row) return null;
    return {
      sessionId: row.session_id,
      userId: row.id,
      inconId: row.incon_id,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      isGuest: row.is_guest === 1,
    };
  }

  private canViewerSeeOnline(targetUserId: string, viewerId: string): boolean {
    if (targetUserId === viewerId) return true;
    const settings = this.db
      .prepare('SELECT privacy_last_seen, privacy_online FROM user_settings WHERE user_id = ?')
      .get(targetUserId) as { privacy_last_seen?: string; privacy_online?: string } | undefined;
    const privacyLastSeen = settings?.privacy_last_seen || 'everyone';
    const privacyOnline = settings?.privacy_online || 'everyone';
    if (privacyOnline !== 'same_as_last_seen') return true;
    const isContact = Boolean(
      this.db.prepare('SELECT 1 FROM contacts WHERE user_id = ? AND contact_user_id = ?').get(targetUserId, viewerId)
    );
    return canViewerSeePolicy(privacyLastSeen, false, isContact);
  }

  private canViewerSeeLastSeen(targetUserId: string, viewerId: string): boolean {
    if (targetUserId === viewerId) return true;
    const settings = this.db
      .prepare('SELECT privacy_last_seen FROM user_settings WHERE user_id = ?')
      .get(targetUserId) as { privacy_last_seen?: string } | undefined;
    const privacyLastSeen = settings?.privacy_last_seen || 'everyone';
    const isContact = Boolean(
      this.db.prepare('SELECT 1 FROM contacts WHERE user_id = ? AND contact_user_id = ?').get(targetUserId, viewerId)
    );
    return canViewerSeePolicy(privacyLastSeen, false, isContact);
  }

  private getOnlineUserIdsForViewer(viewerId: string): string[] {
    const result: string[] = [];
    for (const uid of this.clientsByUser.keys()) {
      if (this.canViewerSeeOnline(uid, viewerId)) {
        result.push(uid);
      }
    }
    return result;
  }

  private markPendingDeliveriesOnConnect(userId: string, nowIso: string) {
    try {
      const pending = this.db
        .prepare(`
          SELECT mr.message_id, m.conversation_id, m.sender_id
          FROM message_receipts mr
          JOIN messages m ON m.id = mr.message_id
          WHERE mr.user_id = ? AND mr.delivered_at IS NULL
          ORDER BY m.created_at ASC
        `)
        .all(userId) as Array<{ message_id: string; conversation_id: string; sender_id: string }>;

      if (pending.length === 0) return;

      this.db
        .prepare(`
          UPDATE message_receipts
          SET delivered_at = ?
          WHERE user_id = ? AND delivered_at IS NULL
        `)
        .run(nowIso, userId);

      for (const row of pending) {
        this.sendToUser(row.sender_id, 'message:delivered', {
          messageId: row.message_id,
          conversationId: row.conversation_id,
          deliveredAt: nowIso,
        });
      }
    } catch {
      // Non-fatal receipt update guard
    }
  }

  private handleConnection(
    ws: WebSocket,
    user: {
      sessionId: string;
      userId: string;
      inconId: string;
      displayName: string;
      avatarUrl: string | null;
      isGuest: boolean;
    }
  ) {
    const client: AuthedSocket = { ws, ...user, frameTimestamps: [], isAlive: true };
    let userSet = this.clientsByUser.get(user.userId);
    const wasOffline = !userSet || userSet.size === 0;
    if (!userSet) {
      userSet = new Set();
      this.clientsByUser.set(user.userId, userSet);
    }
    userSet.add(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    const nowIso = new Date().toISOString();
    this.db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(nowIso, user.userId);
    this.markPendingDeliveriesOnConnect(user.userId, nowIso);

    if (wasOffline) {
      this.broadcastPresence(user.userId, true, nowIso);
    }

    ws.send(
      JSON.stringify({
        type: 'ws:ready',
        payload: {
          userId: user.userId,
          onlineUserIds: this.getOnlineUserIdsForViewer(user.userId),
        },
      })
    );

    ws.on('message', (raw) => {
      const now = Date.now();
      client.frameTimestamps = client.frameTimestamps.filter((t) => now - t < 5000);
      if (client.frameTimestamps.length >= 60) {
        ws.send(JSON.stringify({ type: 'ws:error', payload: { message: 'Limite de eventos em tempo real excedido.' } }));
        return;
      }
      client.frameTimestamps.push(now);

      try {
        const msg = JSON.parse(raw.toString()) as { type: string; payload?: Record<string, unknown> };
        this.handleClientFrame(client, msg);
      } catch {
        // Ignore malformed frames
      }
    });

    ws.on('close', () => {
      const set = this.clientsByUser.get(user.userId);
      if (set) {
        set.delete(client);
        if (set.size === 0) {
          this.clientsByUser.delete(user.userId);
          if (!this.db.open) return;
          const leftAt = new Date().toISOString();
          try {
            this.db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(leftAt, user.userId);
          } catch {
            return;
          }
          this.broadcastPresence(user.userId, false, leftAt);
          this.cleanupCallsForDisconnectedUser(user.userId, leftAt);
        }
      }
    });
  }

  private cleanupCallsForDisconnectedUser(userId: string, nowIso: string) {
    for (const [callId, record] of this.activeCalls.entries()) {
      if (record.callerId !== userId && record.calleeId !== userId) continue;
      this.activeCalls.delete(callId);
      const otherUserId = record.callerId === userId ? record.calleeId : record.callerId;
      try {
        const row = this.db.prepare('SELECT answered_at, status FROM calls WHERE id = ?').get(callId) as
          | { answered_at: string | null; status: string }
          | undefined;
        let duration = 0;
        let nextStatus = 'ended';
        if (row) {
          if (row.answered_at) {
            duration = Math.max(0, Math.round((Date.now() - new Date(row.answered_at).getTime()) / 1000));
          } else if (row.status === 'ringing') {
            nextStatus = 'missed';
          }
          this.db
            .prepare('UPDATE calls SET status = ?, ended_at = ?, duration_seconds = ? WHERE id = ?')
            .run(nextStatus, nowIso, duration, callId);
        }
        this.sendToUser(otherUserId, 'call:hangup', {
          callId,
          fromUserId: userId,
          durationSeconds: duration,
          reason: 'peer_disconnected',
        });
      } catch {
        // ignore call cleanup failure
      }
    }
  }

  private handleClientFrame(client: AuthedSocket, frame: { type: string; payload?: Record<string, unknown> }) {
    const payload = frame.payload || {};

    if (frame.type === 'ping') {
      client.ws.send(JSON.stringify({ type: 'pong' }));
      return;
    }

    if (frame.type === 'typing:start' || frame.type === 'typing:stop') {
      const conversationId = typeof payload.conversationId === 'string' ? payload.conversationId : '';
      if (!conversationId) return;
      const isMember = this.db
        .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
        .get(conversationId, client.userId);
      if (!isMember) return;

      const participants = this.db
        .prepare('SELECT user_id FROM conversation_participants WHERE conversation_id = ? AND user_id != ?')
        .all(conversationId, client.userId) as Array<{ user_id: string }>;

      for (const p of participants) {
        this.sendToUser(p.user_id, frame.type, {
          conversationId,
          userId: client.userId,
          displayName: client.displayName,
        });
      }
      return;
    }

    // WebRTC Signaling Events
    if (
      frame.type === 'call:initiate' ||
      frame.type === 'call:accept' ||
      frame.type === 'call:decline' ||
      frame.type === 'call:offer' ||
      frame.type === 'call:answer' ||
      frame.type === 'call:ice-candidate' ||
      frame.type === 'call:hangup' ||
      frame.type === 'call:reconnect'
    ) {
      this.handleCallSignaling(client, frame.type, payload);
    }
  }

  private handleCallSignaling(client: AuthedSocket, type: string, payload: Record<string, unknown>) {
    const targetUserId = typeof payload.targetUserId === 'string' ? payload.targetUserId : '';
    const callId = typeof payload.callId === 'string' ? payload.callId : '';
    if (!targetUserId) return;

    // Security & isolation checks: block guest-to-real & blocked peers
    const target = this.db
      .prepare('SELECT id, is_guest, incon_id, display_name, avatar_url, bio, last_seen_at, created_at FROM users WHERE id = ?')
      .get(targetUserId) as
      | {
          id: string;
          is_guest: number;
          incon_id: string;
          display_name: string;
          avatar_url: string | null;
          bio: string;
          last_seen_at: string | null;
          created_at: string;
        }
      | undefined;
    if (!target) return;
    if (client.isGuest !== (target.is_guest === 1)) return;

    const blocked = this.db
      .prepare('SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)')
      .get(client.userId, targetUserId, targetUserId, client.userId);
    if (blocked) {
      client.ws.send(JSON.stringify({ type: 'call:error', payload: { callId, reason: 'Contato indisponível.' } }));
      return;
    }

    if (type === 'call:initiate') {
      const callType = payload.callType === 'video' ? 'video' : 'audio';
      const conversationId = typeof payload.conversationId === 'string' ? payload.conversationId : null;
      const newCallId = callId || crypto.randomUUID();
      const nowIso = new Date().toISOString();

      this.db
        .prepare(`
          INSERT INTO calls (id, conversation_id, caller_id, callee_id, type, status, started_at)
          VALUES (?, ?, ?, ?, ?, 'ringing', ?)
        `)
        .run(newCallId, conversationId, client.userId, targetUserId, callType, nowIso);

      const targetOnline = this.isUserOnline(targetUserId);
      if (!targetOnline) {
        this.db
          .prepare(`UPDATE calls SET status = 'missed', ended_at = ? WHERE id = ?`)
          .run(nowIso, newCallId);
        this.db
          .prepare(`INSERT INTO notifications (id, user_id, type, title, body, ref_id, created_at) VALUES (?, ?, 'call', ?, ?, ?, ?)`)
          .run(crypto.randomUUID(), targetUserId, 'Chamada perdida', `${client.displayName} tentou ligar para você`, newCallId, nowIso);

        const targetSettings = this.db
          .prepare('SELECT notifications_enabled, notifications_calls FROM user_settings WHERE user_id = ?')
          .get(targetUserId) as { notifications_enabled?: number; notifications_calls?: number } | undefined;
        if (
          Number(targetSettings?.notifications_enabled ?? 1) === 1 &&
          Number(targetSettings?.notifications_calls ?? 1) === 1
        ) {
          void sendPushToUser(this.db, targetUserId, {
            title: 'Chamada perdida',
            body: `${client.displayName} tentou ligar para você`,
            tag: `call-${newCallId}`,
          });
        }

        client.ws.send(
          JSON.stringify({
            type: 'call:unavailable',
            payload: {
              callId: newCallId,
              reason: 'Usuário offline no momento. A chamada foi registrada como não atendida.',
            },
          })
        );
        return;
      }

      const callerRow = this.db
        .prepare(`
          SELECT u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about
          FROM users u
          LEFT JOIN user_settings us ON us.user_id = u.id
          WHERE u.id = ?
        `)
        .get(client.userId) as Record<string, unknown>;

      const targetContacts = getViewerContactIds(this.db, targetUserId);
      const callerProfile = mapUserRow(callerRow, this, false, targetContacts.has(client.userId));

      this.activeCalls.set(newCallId, {
        callId: newCallId,
        callerId: client.userId,
        calleeId: targetUserId,
      });

      client.ws.send(JSON.stringify({ type: 'call:ringing', payload: { callId: newCallId, targetUserId } }));

      this.sendToUser(targetUserId, 'call:incoming', {
        callId: newCallId,
        callType,
        conversationId,
        caller: callerProfile,
      });
      return;
    }

    if (type === 'call:accept' && callId) {
      const nowIso = new Date().toISOString();
      this.db.prepare(`UPDATE calls SET status = 'active', answered_at = ? WHERE id = ? AND callee_id = ?`).run(nowIso, callId, client.userId);
      this.sendToUser(targetUserId, 'call:accepted', { callId, fromUserId: client.userId });
      return;
    }

    if (type === 'call:decline' && callId) {
      this.activeCalls.delete(callId);
      const nowIso = new Date().toISOString();
      this.db.prepare(`UPDATE calls SET status = 'declined', ended_at = ? WHERE id = ?`).run(nowIso, callId);
      this.sendToUser(targetUserId, 'call:declined', { callId, fromUserId: client.userId });
      return;
    }

    if (type === 'call:hangup' && callId) {
      this.activeCalls.delete(callId);
      const nowIso = new Date().toISOString();
      const row = this.db.prepare('SELECT answered_at, status FROM calls WHERE id = ?').get(callId) as
        | { answered_at: string | null; status: string }
        | undefined;
      let duration = 0;
      let nextStatus = 'ended';
      if (row) {
        if (row.answered_at) {
          duration = Math.max(0, Math.round((Date.now() - new Date(row.answered_at).getTime()) / 1000));
        } else if (row.status === 'ringing') {
          nextStatus = 'missed';
        }
        this.db
          .prepare('UPDATE calls SET status = ?, ended_at = ?, duration_seconds = ? WHERE id = ?')
          .run(nextStatus, nowIso, duration, callId);
      }
      this.sendToUser(targetUserId, 'call:hangup', { callId, fromUserId: client.userId, durationSeconds: duration });
      return;
    }

    // Relay WebRTC SDP offer / answer / ICE candidate / reconnect
    this.sendToUser(targetUserId, type, {
      ...payload,
      fromUserId: client.userId,
    });
  }

  private broadcastPresence(userId: string, isOnline: boolean, lastSeenAt: string) {
    // Only notify users who share a conversation or contact relationship with userId, respecting privacy settings
    const peers = this.db
      .prepare(`
        SELECT DISTINCT other_id FROM (
          SELECT cp2.user_id AS other_id
          FROM conversation_participants cp1
          JOIN conversation_participants cp2 ON cp1.conversation_id = cp2.conversation_id
          WHERE cp1.user_id = ? AND cp2.user_id != ?
          UNION
          SELECT contact_user_id AS other_id FROM contacts WHERE user_id = ?
          UNION
          SELECT user_id AS other_id FROM contacts WHERE contact_user_id = ?
        )
      `)
      .all(userId, userId, userId, userId) as Array<{ other_id: string }>;

    for (const peer of peers) {
      const canSeeOnline = this.canViewerSeeOnline(userId, peer.other_id);
      const canSeeLastSeen = this.canViewerSeeLastSeen(userId, peer.other_id);
      if (!canSeeOnline && !canSeeLastSeen) continue;
      this.sendToUser(peer.other_id, 'presence:update', {
        userId,
        isOnline: canSeeOnline ? isOnline : false,
        lastSeenAt: canSeeLastSeen ? lastSeenAt : null,
      });
    }
  }

  public isUserOnline(userId: string): boolean {
    const set = this.clientsByUser.get(userId);
    if (!set || set.size === 0) return false;
    for (const client of set) {
      if (client.ws.readyState === WebSocket.OPEN) {
        return true;
      }
    }
    return false;
  }

  public isSessionOnline(sessionId: string): boolean {
    for (const set of this.clientsByUser.values()) {
      for (const client of set) {
        if (client.sessionId === sessionId && client.ws.readyState === WebSocket.OPEN) {
          return true;
        }
      }
    }
    return false;
  }

  public getOnlineUserIds(): string[] {
    const online: string[] = [];
    for (const uid of this.clientsByUser.keys()) {
      if (this.isUserOnline(uid)) online.push(uid);
    }
    return online;
  }

  public sendToUser(userId: string, type: string, payload: unknown) {
    const set = this.clientsByUser.get(userId);
    if (!set) return;
    const serialized = JSON.stringify({ type, payload });
    for (const client of set) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(serialized);
      }
    }
  }

  public broadcastToConversation(conversationId: string, type: string, payload: unknown, excludeUserId?: string) {
    const members = this.db
      .prepare('SELECT user_id FROM conversation_participants WHERE conversation_id = ?')
      .all(conversationId) as Array<{ user_id: string }>;

    for (const m of members) {
      if (excludeUserId && m.user_id === excludeUserId) continue;
      this.sendToUser(m.user_id, type, payload);
    }
  }

  public close() {
    clearInterval(this.heartbeatTimer);
    for (const client of this.wss.clients) {
      client.terminate();
    }
    this.wss.close();
  }
}
