import type Database from 'better-sqlite3';
import type { RealtimeHub } from './realtime.ts';

export const LIVE_TEST_INCON_ID = 'INC-LIVE-01';
export const LIVE_TEST_SUPPORT_USERNAME = 'inconchat_suporte';

export const AUTO_TEST_ACCOUNT = {
  email: 'teste.online@inconchat.app',
  password: 'Teste@2026!',
  displayName: 'Conta Teste',
  username: 'conta_teste',
};

const pendingReplyTimers = new Set<NodeJS.Timeout>();

export function clearPendingLiveTestTimers() {
  for (const t of pendingReplyTimers) {
    clearTimeout(t);
  }
  pendingReplyTimers.clear();
}

/**
 * Permanently removes the test support bot/account (INC-LIVE-01 / inconchat_suporte)
 * from contacts, direct chats, messages, and users table.
 */
export function purgeSupportAccount(db: Database.Database): void {
  try {
    const peer = db
      .prepare('SELECT id FROM users WHERE incon_id = ? OR username = ?')
      .get(LIVE_TEST_INCON_ID, LIVE_TEST_SUPPORT_USERNAME) as { id: string } | undefined;

    if (!peer) return;
    const pid = peer.id;

    db.transaction(() => {
      // Find all direct conversations where the support account was a participant
      const directConvs = db
        .prepare(`
          SELECT c.id FROM conversations c
          JOIN conversation_participants cp ON cp.conversation_id = c.id
          WHERE cp.user_id = ? AND c.type = 'direct'
        `)
        .all(pid) as Array<{ id: string }>;

      for (const row of directConvs) {
        db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(row.id);
        db.prepare('DELETE FROM conversation_participants WHERE conversation_id = ?').run(row.id);
        db.prepare('DELETE FROM conversations WHERE id = ?').run(row.id);
      }

      // Remove from any groups or other conversations
      db.prepare('DELETE FROM conversation_participants WHERE user_id = ?').run(pid);
      db.prepare('DELETE FROM messages WHERE sender_id = ?').run(pid);
      db.prepare('DELETE FROM message_receipts WHERE user_id = ?').run(pid);
      db.prepare('DELETE FROM hidden_messages WHERE user_id = ?').run(pid);

      // Remove from all user contact lists
      db.prepare('DELETE FROM contacts WHERE user_id = ? OR contact_user_id = ?').run(pid, pid);

      // Remove settings, themes, and user record
      db.prepare('DELETE FROM user_settings WHERE user_id = ?').run(pid);
      db.prepare('DELETE FROM chat_themes WHERE user_id = ?').run(pid);
      db.prepare('DELETE FROM users WHERE id = ?').run(pid);
    })();
  } catch (err) {
    console.warn('[liveTest] purgeSupportAccount warning:', err);
  }
}

export function ensureLiveTestLinkForUser(_db: Database.Database, _targetUserId: string): void {
  // Support account is removed; no-op
}

export function ensureLiveTestEnvironment(db: Database.Database): {
  livePeerInconId: string;
  testAccountEmail: string;
  testAccountInconId: string;
} {
  // Ensure the support bot account is purged from the database
  purgeSupportAccount(db);

  return {
    livePeerInconId: '',
    testAccountEmail: AUTO_TEST_ACCOUNT.email,
    testAccountInconId: '',
  };
}

export function maybeRespondAsLiveTestPeer(
  _db: Database.Database,
  _hub: RealtimeHub | undefined,
  _convId: string,
  _senderId: string,
  _senderName: string,
  _msgId: string,
  _msgType: string,
  _content: string
): void {
  // Support bot account removed; no-op
}
