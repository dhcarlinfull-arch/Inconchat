import { createRequire } from 'node:module';
import type Database from 'better-sqlite3';

const require = createRequire(import.meta.url);
const webpush = require('web-push') as typeof import('web-push');

interface VapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

let cachedKeys: VapidKeys | null = null;

export function ensureVapidKeys(db: Database.Database): VapidKeys {
  if (cachedKeys) return cachedKeys;

  const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:notificacoes@inconchat.local';

  if (envPub && envPriv) {
    cachedKeys = { publicKey: envPub, privateKey: envPriv, subject };
    return cachedKeys;
  }

  const pubRow = db.prepare(`SELECT value FROM app_config WHERE key = 'vapid_public_key'`).get() as
    | { value: string }
    | undefined;
  const privRow = db.prepare(`SELECT value FROM app_config WHERE key = 'vapid_private_key'`).get() as
    | { value: string }
    | undefined;

  if (pubRow?.value && privRow?.value) {
    cachedKeys = { publicKey: pubRow.value, privateKey: privRow.value, subject };
    return cachedKeys;
  }

  const generated = webpush.generateVAPIDKeys();
  const nowIso = new Date().toISOString();
  db.transaction(() => {
    db.prepare(`
      INSERT INTO app_config (key, value, updated_at) VALUES ('vapid_public_key', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(generated.publicKey, nowIso);
    db.prepare(`
      INSERT INTO app_config (key, value, updated_at) VALUES ('vapid_private_key', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(generated.privateKey, nowIso);
  })();

  cachedKeys = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject,
  };
  return cachedKeys;
}

export function getVapidPublicKey(db: Database.Database): string {
  return ensureVapidKeys(db).publicKey;
}

export interface PushPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  conversationId?: string | null;
}

export async function sendPushToUser(db: Database.Database, userId: string, payload: PushPayload): Promise<void> {
  const subs = db
    .prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?')
    .all(userId) as Array<{ id: string; endpoint: string; p256dh: string; auth: string }>;

  if (subs.length === 0) return;

  const keys = ensureVapidKeys(db);
  try {
    webpush.setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);
  } catch {
    return;
  }

  const body = JSON.stringify({
    title: payload.title,
    body: payload.body,
    tag: payload.tag || 'inconchat-msg',
    url: payload.url || '/',
    conversationId: payload.conversationId || null,
  });

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          body
        );
      } catch (err: unknown) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id);
        }
      }
    })
  );
}
