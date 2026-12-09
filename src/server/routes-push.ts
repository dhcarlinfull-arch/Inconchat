import crypto from 'node:crypto';
import express from 'express';
import { getVapidPublicKey } from './push.ts';
import { sanitizeDisplayText } from './security.ts';
import type { AuthedRequest, SubRouterDeps } from './types.ts';

export function createPushRouter({ db, requireAuth, writeLimiter }: SubRouterDeps) {
  const router = express.Router();

  router.get('/push/vapid-key', requireAuth, (_req, res) => {
    const publicKey = getVapidPublicKey(db);
    res.json({ publicKey });
  });

  router.post('/push/subscribe', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const sub = req.body?.subscription || req.body;
    const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint.trim() : '';
    const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
    const authKey = typeof sub?.keys?.auth === 'string' ? sub.keys.auth.trim() : '';

    if (!endpoint || !/^https?:\/\//i.test(endpoint) || endpoint.length > 1200) {
      res.status(400).json({ error: 'Endpoint de notificação inválido.' });
      return;
    }
    if (!p256dh || !authKey || p256dh.length > 400 || authKey.length > 200) {
      res.status(400).json({ error: 'Chaves de inscrição Web Push inválidas.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const id = crypto.randomUUID();

    db.prepare(`
      INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET
        user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth
    `).run(id, auth.userId, endpoint, p256dh, authKey, nowIso);

    res.status(201).json({ ok: true });
  });

  router.post('/push/unsubscribe', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const endpoint = sanitizeDisplayText(req.body?.endpoint, 1200);
    if (endpoint) {
      db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(auth.userId, endpoint);
    } else {
      db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(auth.userId);
    }
    res.json({ ok: true });
  });

  return router;
}
