import crypto from 'node:crypto';
import express from 'express';
import { getUserConversations, getViewerContactIds, hydrateMessageRow, mapUserRow } from './queries.ts';
import { sendPushToUser } from './push.ts';
import { sanitizeDisplayText } from './security.ts';
import type {
  AnnouncementCommentItem,
  CommunityAnnouncementItem,
  CommunityGroupLink,
  CommunityItem,
  CommunityMemberItem,
} from '../types.ts';
import type { AuthedRequest, SubRouterDeps } from './types.ts';

function buildCommunityItem(
  deps: Pick<SubRouterDeps, 'db' | 'getHub'>,
  communityRow: Record<string, unknown>,
  viewerId: string,
  viewerRole: 'owner' | 'admin' | 'member'
): CommunityItem {
  const { db, getHub } = deps;
  const communityId = String(communityRow.id);
  const hub = getHub();
  const contactSet = getViewerContactIds(db, viewerId);

  const memberRows = db
    .prepare(`
      SELECT cm.role, cm.joined_at, u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about
      FROM community_members cm
      JOIN users u ON u.id = cm.user_id
      LEFT JOIN user_settings us ON us.user_id = u.id
      WHERE cm.community_id = ?
      ORDER BY CASE cm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.display_name ASC
    `)
    .all(communityId) as Array<Record<string, unknown>>;

  const members: CommunityMemberItem[] = memberRows.map((m) => {
    const uid = String(m.id);
    return {
      user: mapUserRow(m, hub, uid === viewerId, contactSet.has(uid)),
      role: (String(m.role) as 'owner' | 'admin' | 'member') || 'member',
      joinedAt: String(m.joined_at),
    };
  });

  const groupRows = db
    .prepare(`
      SELECT c.id, c.title, c.description, c.avatar_url, c.perm_send_messages,
             (SELECT COUNT(*) FROM conversation_participants cp WHERE cp.conversation_id = c.id) AS member_count,
             EXISTS(SELECT 1 FROM conversation_participants cp WHERE cp.conversation_id = c.id AND cp.user_id = ?) AS is_joined
      FROM community_groups cg
      JOIN conversations c ON c.id = cg.conversation_id
      WHERE cg.community_id = ?
      ORDER BY cg.added_at ASC
    `)
    .all(viewerId, communityId) as Array<{
      id: string;
      title: string;
      description: string;
      avatar_url: string | null;
      perm_send_messages: string | null;
      member_count: number;
      is_joined: number;
    }>;

  const groups: CommunityGroupLink[] = groupRows.map((g) => ({
    conversationId: g.id,
    title: g.title || 'Grupo',
    description: g.description || '',
    avatarUrl: g.avatar_url,
    memberCount: Number(g.member_count || 0),
    isJoined: Number(g.is_joined) === 1,
    isLockedForAnnouncements: g.perm_send_messages === 'admins',
  }));

  return {
    id: communityId,
    name: String(communityRow.name),
    description: String(communityRow.description || ''),
    avatarUrl: communityRow.avatar_url ? String(communityRow.avatar_url) : null,
    inviteCode: String(communityRow.invite_code),
    announcementConversationId: communityRow.announcement_conversation_id
      ? String(communityRow.announcement_conversation_id)
      : null,
    myRole: viewerRole,
    membersCount: members.length,
    groups,
    members,
    createdAt: String(communityRow.created_at),
    updatedAt: String(communityRow.updated_at),
  };
}

export function createCommunitiesRouter({ db, getHub, requireAuth, writeLimiter }: SubRouterDeps) {
  const router = express.Router();

  router.get('/communities', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const rows = db
      .prepare(`
        SELECT c.*, cm.role AS my_role
        FROM communities c
        JOIN community_members cm ON cm.community_id = c.id
        WHERE cm.user_id = ?
        ORDER BY c.updated_at DESC
      `)
      .all(auth.userId) as Array<Record<string, unknown>>;

    const communities = rows.map((row) =>
      buildCommunityItem(
        { db, getHub },
        row,
        auth.userId,
        (String(row.my_role) as 'owner' | 'admin' | 'member') || 'member'
      )
    );

    res.json({ communities });
  });

  router.post('/communities', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const name = sanitizeDisplayText(req.body?.name, 80);
    const description = sanitizeDisplayText(req.body?.description, 260);
    const avatarUrl =
      typeof req.body?.avatarUrl === 'string' && req.body.avatarUrl.startsWith('/api/uploads/')
        ? req.body.avatarUrl
        : null;
    const groupIds: string[] = Array.isArray(req.body?.groupIds) ? req.body.groupIds.map(String).slice(0, 20) : [];

    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Nome da comunidade deve ter pelo menos 2 caracteres.' });
      return;
    }

    const communityId = crypto.randomUUID();
    const announcementConvId = crypto.randomUUID();
    const inviteCode = `COM-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const nowIso = new Date().toISOString();

    db.transaction(() => {
      db.prepare(`
        INSERT INTO conversations (
          id, type, title, description, avatar_url,
          perm_send_messages, perm_send_media, perm_edit_info, perm_add_members,
          created_by, created_at, updated_at
        ) VALUES (?, 'group', ?, ?, ?, 'admins', 'admins', 'admins', 'admins', ?, ?, ?)
      `).run(
        announcementConvId,
        `Avisos · ${name}`,
        `Chat bloqueado para anúncios da comunidade ${name}. Somente proprietário e administradores publicam avisos; membros leem, reagem e comentam.`,
        avatarUrl,
        auth.userId,
        nowIso,
        nowIso
      );

      db.prepare(`
        INSERT INTO conversation_participants (conversation_id, user_id, role, joined_at)
        VALUES (?, ?, 'owner', ?)
      `).run(announcementConvId, auth.userId, nowIso);

      db.prepare(`
        INSERT INTO communities (
          id, name, description, avatar_url, invite_code, announcement_conversation_id, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(communityId, name, description, avatarUrl, inviteCode, announcementConvId, auth.userId, nowIso, nowIso);

      db.prepare(`
        INSERT INTO community_members (community_id, user_id, role, joined_at)
        VALUES (?, ?, 'owner', ?)
      `).run(communityId, auth.userId, nowIso);

      for (const gid of groupIds) {
        const isGroupAdmin = db
          .prepare(`
            SELECT 1 FROM conversation_participants cp
            JOIN conversations c ON c.id = cp.conversation_id
            WHERE cp.conversation_id = ? AND cp.user_id = ? AND cp.role IN ('owner', 'admin') AND c.type = 'group'
          `)
          .get(gid, auth.userId);
        if (isGroupAdmin) {
          db.prepare('INSERT OR IGNORE INTO community_groups (community_id, conversation_id, added_at) VALUES (?, ?, ?)').run(
            communityId,
            gid,
            nowIso
          );
        }
      }
    })();

    const createdRow = db.prepare('SELECT * FROM communities WHERE id = ?').get(communityId) as Record<string, unknown>;
    const community = buildCommunityItem({ db, getHub }, createdRow, auth.userId, 'owner');
    const announcementConv = getUserConversations(db, auth.userId, getHub()).find((c) => c.id === announcementConvId);
    if (announcementConv) {
      getHub()?.sendToUser(auth.userId, 'conversation:created', announcementConv);
    }

    res.status(201).json({ community });
  });

  router.get('/communities/:id', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const communityId = String(req.params.id);
    const membership = db
      .prepare('SELECT role FROM community_members WHERE community_id = ? AND user_id = ?')
      .get(communityId, auth.userId) as { role: 'owner' | 'admin' | 'member' } | undefined;

    if (!membership) {
      res.status(403).json({ error: 'Você não participa desta comunidade.' });
      return;
    }

    const row = db.prepare('SELECT * FROM communities WHERE id = ?').get(communityId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Comunidade não encontrada.' });
      return;
    }

    res.json({ community: buildCommunityItem({ db, getHub }, row, auth.userId, membership.role) });
  });

  router.patch('/communities/:id', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const communityId = String(req.params.id);
    const membership = db
      .prepare('SELECT role FROM community_members WHERE community_id = ? AND user_id = ?')
      .get(communityId, auth.userId) as { role: string } | undefined;

    if (!membership || (membership.role !== 'owner' && membership.role !== 'admin')) {
      res.status(403).json({ error: 'Apenas proprietário ou administradores podem editar a comunidade.' });
      return;
    }

    const cur = db.prepare('SELECT * FROM communities WHERE id = ?').get(communityId) as Record<string, unknown> | undefined;
    if (!cur) {
      res.status(404).json({ error: 'Comunidade não encontrada.' });
      return;
    }

    const nextName = sanitizeDisplayText(req.body?.name, 80) || String(cur.name);
    const nextDescription = req.body?.description !== undefined ? sanitizeDisplayText(req.body.description, 260) : String(cur.description || '');
    const nextAvatar =
      req.body?.avatarUrl === null
        ? null
        : typeof req.body?.avatarUrl === 'string' && req.body.avatarUrl.startsWith('/api/uploads/')
          ? req.body.avatarUrl
          : cur.avatar_url
            ? String(cur.avatar_url)
            : null;
    const nowIso = new Date().toISOString();

    db.transaction(() => {
      db.prepare('UPDATE communities SET name = ?, description = ?, avatar_url = ?, updated_at = ? WHERE id = ?').run(
        nextName,
        nextDescription,
        nextAvatar,
        nowIso,
        communityId
      );
      if (cur.announcement_conversation_id) {
        db.prepare('UPDATE conversations SET title = ?, avatar_url = ?, updated_at = ? WHERE id = ?').run(
          `Avisos · ${nextName}`,
          nextAvatar,
          nowIso,
          String(cur.announcement_conversation_id)
        );
      }
    })();

    const updated = db.prepare('SELECT * FROM communities WHERE id = ?').get(communityId) as Record<string, unknown>;
    res.json({
      community: buildCommunityItem({ db, getHub }, updated, auth.userId, membership.role as 'owner' | 'admin' | 'member'),
    });
  });

  router.delete('/communities/:id', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const communityId = String(req.params.id);
    const membership = db
      .prepare('SELECT role FROM community_members WHERE community_id = ? AND user_id = ?')
      .get(communityId, auth.userId) as { role: string } | undefined;

    if (!membership || membership.role !== 'owner') {
      res.status(403).json({ error: 'Apenas o criador pode excluir a comunidade.' });
      return;
    }

    const row = db
      .prepare('SELECT announcement_conversation_id FROM communities WHERE id = ?')
      .get(communityId) as { announcement_conversation_id: string | null } | undefined;

    db.transaction(() => {
      db.prepare('DELETE FROM communities WHERE id = ?').run(communityId);
      if (row?.announcement_conversation_id) {
        db.prepare('DELETE FROM conversations WHERE id = ?').run(row.announcement_conversation_id);
      }
    })();

    res.json({ ok: true });
  });

  router.post('/communities/join/:inviteCode', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const inviteCode = sanitizeDisplayText(req.params.inviteCode, 40).toUpperCase();
    const community = db
      .prepare(`
        SELECT c.*, COALESCE(u.is_guest, 0) AS creator_is_guest, u.guest_owner_id AS creator_guest_owner
        FROM communities c
        LEFT JOIN users u ON u.id = c.created_by
        WHERE UPPER(c.invite_code) = ?
      `)
      .get(inviteCode) as Record<string, unknown> | undefined;

    if (!community) {
      res.status(404).json({ error: 'Código de convite de comunidade inválido.' });
      return;
    }

    const creatorIsGuest = Number(community.creator_is_guest || 0) === 1;
    if (auth.isGuest !== creatorIsGuest || (auth.isGuest && community.created_by !== auth.userId)) {
      res.status(403).json({ error: 'Comunidade indisponível neste modo de conta.' });
      return;
    }

    const communityId = String(community.id);
    const nowIso = new Date().toISOString();

    db.transaction(() => {
      db.prepare('INSERT OR IGNORE INTO community_members (community_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(
        communityId,
        auth.userId,
        'member',
        nowIso
      );
      if (community.announcement_conversation_id) {
        db.prepare(`
          INSERT OR IGNORE INTO conversation_participants (conversation_id, user_id, role, joined_at)
          VALUES (?, ?, 'member', ?)
        `).run(String(community.announcement_conversation_id), auth.userId, nowIso);
      }
    })();

    if (community.announcement_conversation_id) {
      const conv = getUserConversations(db, auth.userId, getHub()).find(
        (c) => c.id === String(community.announcement_conversation_id)
      );
      if (conv) getHub()?.sendToUser(auth.userId, 'conversation:created', conv);
    }

    const myMembership = db
      .prepare('SELECT role FROM community_members WHERE community_id = ? AND user_id = ?')
      .get(communityId, auth.userId) as { role: 'owner' | 'admin' | 'member' };

    res.json({
      community: buildCommunityItem({ db, getHub }, community, auth.userId, myMembership.role),
    });
  });

  router.post('/communities/:id/groups', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const communityId = String(req.params.id);
    const conversationId = sanitizeDisplayText(req.body?.conversationId, 80);

    const membership = db
      .prepare('SELECT role FROM community_members WHERE community_id = ? AND user_id = ?')
      .get(communityId, auth.userId) as { role: string } | undefined;
    if (!membership || (membership.role !== 'owner' && membership.role !== 'admin')) {
      res.status(403).json({ error: 'Apenas proprietário ou administradores podem vincular grupos à comunidade.' });
      return;
    }

    const groupCheck = db
      .prepare(`
        SELECT c.id FROM conversations c
        JOIN conversation_participants cp ON cp.conversation_id = c.id
        WHERE c.id = ? AND c.type = 'group' AND cp.user_id = ? AND cp.role IN ('owner', 'admin')
      `)
      .get(conversationId, auth.userId);
    if (!groupCheck) {
      res.status(403).json({ error: 'Você precisa ser administrador do grupo para vinculá-lo.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare('INSERT OR IGNORE INTO community_groups (community_id, conversation_id, added_at) VALUES (?, ?, ?)').run(
      communityId,
      conversationId,
      nowIso
    );
    db.prepare('UPDATE communities SET updated_at = ? WHERE id = ?').run(nowIso, communityId);

    const row = db.prepare('SELECT * FROM communities WHERE id = ?').get(communityId) as Record<string, unknown>;
    res.status(201).json({
      community: buildCommunityItem({ db, getHub }, row, auth.userId, membership.role as 'owner' | 'admin' | 'member'),
    });
  });

  router.delete('/communities/:id/groups/:conversationId', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const communityId = String(req.params.id);
    const conversationId = String(req.params.conversationId);

    const membership = db
      .prepare('SELECT role FROM community_members WHERE community_id = ? AND user_id = ?')
      .get(communityId, auth.userId) as { role: string } | undefined;
    if (!membership || (membership.role !== 'owner' && membership.role !== 'admin')) {
      res.status(403).json({ error: 'Apenas proprietário ou administradores podem gerenciar grupos da comunidade.' });
      return;
    }

    db.prepare('DELETE FROM community_groups WHERE community_id = ? AND conversation_id = ?').run(
      communityId,
      conversationId
    );
    res.json({ ok: true });
  });

  router.get('/communities/:id/announcements', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const communityId = String(req.params.id);
    const membership = db
      .prepare('SELECT role FROM community_members WHERE community_id = ? AND user_id = ?')
      .get(communityId, auth.userId) as { role: string } | undefined;

    if (!membership) {
      res.status(403).json({ error: 'Você não participa desta comunidade.' });
      return;
    }

    const community = db
      .prepare('SELECT announcement_conversation_id FROM communities WHERE id = ?')
      .get(communityId) as { announcement_conversation_id: string | null } | undefined;

    if (!community || !community.announcement_conversation_id) {
      res.json({ announcements: [] });
      return;
    }

    const convId = community.announcement_conversation_id;
    const nowIso = new Date().toISOString();
    const convRole = membership.role === 'owner' ? 'owner' : membership.role === 'admin' ? 'admin' : 'member';
    db.prepare(`
      INSERT OR IGNORE INTO conversation_participants (conversation_id, user_id, role, joined_at)
      VALUES (?, ?, ?, ?)
    `).run(convId, auth.userId, convRole, nowIso);

    const participantCount = (
      db.prepare('SELECT COUNT(*) AS cnt FROM conversation_participants WHERE conversation_id = ?').get(convId) as {
        cnt: number;
      }
    ).cnt;

    const msgRows = db
      .prepare(`
        SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar
        FROM messages m
        JOIN users u ON u.id = m.sender_id
        WHERE m.conversation_id = ? AND m.is_deleted = 0 AND m.type != 'system'
        ORDER BY m.created_at DESC
        LIMIT 50
      `)
      .all(convId) as Array<Record<string, unknown>>;

    const announcements: CommunityAnnouncementItem[] = msgRows.map((row) => {
      const hydrated = hydrateMessageRow(db, row, auth.userId, participantCount);
      const commentRows = db
        .prepare(`
          SELECT ac.id, ac.message_id, ac.user_id, ac.content, ac.created_at,
                 u.display_name AS user_name, u.avatar_url AS user_avatar, u.incon_id AS user_incon_id
          FROM announcement_comments ac
          JOIN users u ON u.id = ac.user_id
          WHERE ac.message_id = ?
          ORDER BY ac.created_at ASC
        `)
        .all(hydrated.id) as Array<{
          id: string;
          message_id: string;
          user_id: string;
          content: string;
          created_at: string;
          user_name: string;
          user_avatar: string | null;
          user_incon_id: string;
        }>;

      const comments: AnnouncementCommentItem[] = commentRows.map((c) => ({
        id: c.id,
        messageId: c.message_id,
        userId: c.user_id,
        userName: c.user_name,
        userAvatar: c.user_avatar,
        userInconId: c.user_incon_id,
        content: c.content,
        createdAt: c.created_at,
      }));

      return { message: hydrated, comments };
    });

    res.json({ announcements });
  });

  router.post('/communities/:id/announcements', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const communityId = String(req.params.id);
    const content = sanitizeDisplayText(req.body?.content, 4000);
    if (!content) {
      res.status(400).json({ error: 'Escreva o conteúdo do aviso.' });
      return;
    }

    const membership = db
      .prepare('SELECT role FROM community_members WHERE community_id = ? AND user_id = ?')
      .get(communityId, auth.userId) as { role: string } | undefined;
    if (!membership || (membership.role !== 'owner' && membership.role !== 'admin')) {
      res.status(403).json({ error: 'Apenas proprietário ou administradores da comunidade podem publicar anúncios.' });
      return;
    }

    const community = db
      .prepare('SELECT id, name, announcement_conversation_id FROM communities WHERE id = ?')
      .get(communityId) as { id: string; name: string; announcement_conversation_id: string | null } | undefined;
    if (!community || !community.announcement_conversation_id) {
      res.status(404).json({ error: 'Canal de avisos não encontrado.' });
      return;
    }

    const convId = community.announcement_conversation_id;
    const msgId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const hub = getHub();

    const memberRows = db
      .prepare('SELECT user_id, role FROM community_members WHERE community_id = ?')
      .all(communityId) as Array<{ user_id: string; role: 'owner' | 'admin' | 'member' }>;

    db.transaction(() => {
      for (const m of memberRows) {
        const convRole = m.role === 'owner' ? 'owner' : m.role === 'admin' ? 'admin' : 'member';
        db.prepare(`
          INSERT OR IGNORE INTO conversation_participants (conversation_id, user_id, role, joined_at)
          VALUES (?, ?, ?, ?)
        `).run(convId, m.user_id, convRole, nowIso);
      }

      db.prepare(`
        INSERT INTO messages (id, conversation_id, sender_id, type, content, created_at)
        VALUES (?, ?, ?, 'text', ?, ?)
      `).run(msgId, convId, auth.userId, content, nowIso);

      db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(nowIso, convId);
      db.prepare('UPDATE communities SET updated_at = ? WHERE id = ?').run(nowIso, communityId);

      for (const m of memberRows) {
        if (m.user_id === auth.userId) continue;
        db.prepare('INSERT INTO message_receipts (message_id, user_id, delivered_at) VALUES (?, ?, ?)').run(
          msgId,
          m.user_id,
          hub?.isUserOnline(m.user_id) ? nowIso : null
        );
        db.prepare(`
          INSERT INTO notifications (id, user_id, type, title, body, ref_id, created_at)
          VALUES (?, ?, 'message', ?, ?, ?, ?)
        `).run(crypto.randomUUID(), m.user_id, `Avisos · ${community.name}`, content, convId, nowIso);
      }
    })();

    const rawRow = db
      .prepare(`SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`)
      .get(msgId) as Record<string, unknown>;

    const messageForSender = hydrateMessageRow(db, rawRow, auth.userId, memberRows.length);
    for (const m of memberRows) {
      if (m.user_id === auth.userId) continue;
      const msgForPeer = hydrateMessageRow(db, rawRow, m.user_id, memberRows.length);
      hub?.sendToUser(m.user_id, 'message:new', msgForPeer);
      if (!hub?.isUserOnline(m.user_id)) {
        void sendPushToUser(db, m.user_id, {
          title: `Avisos · ${community.name}`,
          body: content,
          conversationId: convId,
        });
      }
    }

    res.status(201).json({ message: messageForSender });
  });

  router.patch('/communities/:id/members/:userId', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const communityId = String(req.params.id);
    const targetUserId = String(req.params.userId);
    const nextRole = req.body?.role === 'admin' ? 'admin' : req.body?.role === 'member' ? 'member' : null;

    if (!nextRole) {
      res.status(400).json({ error: 'Papel inválido. Use admin ou member.' });
      return;
    }

    const actor = db
      .prepare('SELECT role FROM community_members WHERE community_id = ? AND user_id = ?')
      .get(communityId, auth.userId) as { role: string } | undefined;
    if (!actor || actor.role !== 'owner') {
      res.status(403).json({ error: 'Apenas o proprietário pode promover ou rebaixar administradores.' });
      return;
    }

    const target = db
      .prepare('SELECT role FROM community_members WHERE community_id = ? AND user_id = ?')
      .get(communityId, targetUserId) as { role: string } | undefined;
    if (!target) {
      res.status(404).json({ error: 'Membro não encontrado.' });
      return;
    }
    if (target.role === 'owner') {
      res.status(403).json({ error: 'Não é possível alterar o papel do proprietário.' });
      return;
    }

    const comm = db
      .prepare('SELECT * FROM communities WHERE id = ?')
      .get(communityId) as Record<string, unknown> | undefined;
    if (!comm) {
      res.status(404).json({ error: 'Comunidade não encontrada.' });
      return;
    }

    db.transaction(() => {
      db.prepare('UPDATE community_members SET role = ? WHERE community_id = ? AND user_id = ?').run(
        nextRole,
        communityId,
        targetUserId
      );
      if (comm.announcement_conversation_id) {
        const convId = String(comm.announcement_conversation_id);
        const existingConvParticipant = db
          .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
          .get(convId, targetUserId);
        if (existingConvParticipant) {
          db.prepare('UPDATE conversation_participants SET role = ? WHERE conversation_id = ? AND user_id = ?').run(
            nextRole,
            convId,
            targetUserId
          );
        } else {
          db.prepare(
            'INSERT INTO conversation_participants (conversation_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)'
          ).run(convId, targetUserId, nextRole, new Date().toISOString());
        }
      }
      db.prepare('UPDATE communities SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), communityId);
    })();

    const updatedComm = db.prepare('SELECT * FROM communities WHERE id = ?').get(communityId) as Record<string, unknown>;
    res.json({
      community: buildCommunityItem({ db, getHub }, updatedComm, auth.userId, actor.role as 'owner' | 'admin' | 'member'),
    });
  });

  router.delete('/communities/:id/members/:userId', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const communityId = String(req.params.id);
    const targetUserId = String(req.params.userId);

    const actor = db
      .prepare('SELECT role FROM community_members WHERE community_id = ? AND user_id = ?')
      .get(communityId, auth.userId) as { role: string } | undefined;
    if (!actor) {
      res.status(403).json({ error: 'Acesso negado.' });
      return;
    }
    if (targetUserId !== auth.userId && actor.role !== 'owner' && actor.role !== 'admin') {
      res.status(403).json({ error: 'Apenas proprietário ou administradores podem remover membros da comunidade.' });
      return;
    }

    const target = db
      .prepare('SELECT role FROM community_members WHERE community_id = ? AND user_id = ?')
      .get(communityId, targetUserId) as { role: string } | undefined;
    if (!target) {
      res.status(404).json({ error: 'Membro não encontrado.' });
      return;
    }
    if (target.role === 'owner' && targetUserId !== auth.userId) {
      res.status(403).json({ error: 'Não é possível remover o proprietário da comunidade.' });
      return;
    }
    if (target.role === 'admin' && actor.role !== 'owner' && targetUserId !== auth.userId) {
      res.status(403).json({ error: 'Apenas o proprietário pode remover administradores da comunidade.' });
      return;
    }

    const comm = db
      .prepare('SELECT announcement_conversation_id FROM communities WHERE id = ?')
      .get(communityId) as { announcement_conversation_id: string | null } | undefined;

    db.transaction(() => {
      db.prepare('DELETE FROM community_members WHERE community_id = ? AND user_id = ?').run(communityId, targetUserId);
      if (comm?.announcement_conversation_id) {
        db.prepare('DELETE FROM conversation_participants WHERE conversation_id = ? AND user_id = ?').run(
          comm.announcement_conversation_id,
          targetUserId
        );
      }
    })();

    res.json({ ok: true });
  });

  router.post('/messages/:id/comments', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const msgId = String(req.params.id);
    const content = sanitizeDisplayText(req.body?.content, 600);
    if (!content) {
      res.status(400).json({ error: 'Escreva um comentário antes de enviar.' });
      return;
    }

    const msg = db
      .prepare('SELECT id, conversation_id, sender_id, is_deleted FROM messages WHERE id = ?')
      .get(msgId) as { id: string; conversation_id: string; sender_id: string; is_deleted: number } | undefined;

    if (!msg || msg.is_deleted === 1) {
      res.status(404).json({ error: 'Anúncio não encontrado.' });
      return;
    }

    const convParticipant = db
      .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(msg.conversation_id, auth.userId);
    const commMember = db
      .prepare(`
        SELECT 1 FROM communities c
        JOIN community_members cm ON cm.community_id = c.id
        WHERE c.announcement_conversation_id = ? AND cm.user_id = ?
      `)
      .get(msg.conversation_id, auth.userId);

    if (!convParticipant && !commMember) {
      res.status(403).json({ error: 'Você não participa desta comunidade.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const commentId = crypto.randomUUID();
    db.prepare(`
      INSERT INTO announcement_comments (id, message_id, user_id, content, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(commentId, msgId, auth.userId, content, nowIso);

    const userRow = db
      .prepare('SELECT display_name, avatar_url, incon_id FROM users WHERE id = ?')
      .get(auth.userId) as { display_name: string; avatar_url: string | null; incon_id: string };

    const comment: AnnouncementCommentItem = {
      id: commentId,
      messageId: msgId,
      userId: auth.userId,
      userName: userRow.display_name,
      userAvatar: userRow.avatar_url,
      userInconId: userRow.incon_id,
      content,
      createdAt: nowIso,
    };

    if (msg.sender_id !== auth.userId) {
      db.prepare(`
        INSERT INTO notifications (id, user_id, type, title, body, ref_id, created_at)
        VALUES (?, ?, 'reply', 'Novo comentário no anúncio', ?, ?, ?)
      `).run(crypto.randomUUID(), msg.sender_id, `${userRow.display_name}: ${content}`, msg.conversation_id, nowIso);
    }

    getHub()?.broadcastToConversation(msg.conversation_id, 'message:comment', {
      messageId: msgId,
      conversationId: msg.conversation_id,
      comment,
    });

    res.status(201).json({ comment });
  });

  return router;
}
