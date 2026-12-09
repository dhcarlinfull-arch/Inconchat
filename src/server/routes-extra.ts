import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { GoogleGenAI } from '@google/genai';
import {
  DEFAULT_CHAT_THEME,
  getChatPreferencesMap,
  getConversationMediaGallery,
  getGlobalChatTheme,
  getUserSettings,
  getViewerContactIds,
  mapUserRow,
} from './queries.ts';
import {
  generateInconId,
  hashPassword,
  hashToken,
  logAuditEvent,
  sanitizeDisplayText,
} from './security.ts';
import { sanitizeHexColor, type AuthedRequest, type SubRouterDeps } from './types.ts';
import { ensureLiveTestLinkForUser } from './liveTest.ts';

interface PendingOAuthState {
  origin: string;
  redirectUri: string;
  expiresAt: number;
}

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedFirebaseCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

function getConfiguredFirebaseProjectId(): string | null {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: unknown };
    if (typeof raw.projectId === 'string' && raw.projectId && raw.projectId !== 'remixed-project-id') {
      return raw.projectId;
    }
  } catch {
    // ignore invalid config
  }
  return null;
}

async function fetchFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedFirebaseCerts && cachedFirebaseCerts.expiresAt > now) {
    return cachedFirebaseCerts.certs;
  }
  const res = await fetch(FIREBASE_CERTS_URL);
  if (!res.ok) {
    throw new Error('Falha ao obter chaves públicas do Google.');
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheHeader = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheHeader.match(/max-age=(\d+)/i);
  const maxAgeMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600_000;
  cachedFirebaseCerts = { certs, expiresAt: now + maxAgeMs };
  return certs;
}

interface VerifiedFirebaseTokenPayload {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  aud: string;
  iss: string;
  exp: number;
  iat: number;
  auth_time?: number;
  firebase?: {
    identities?: Record<string, string[]>;
  };
}

async function verifyFirebaseIdToken(idToken: string, projectId: string): Promise<VerifiedFirebaseTokenPayload> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Token Google inválido.');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Cabeçalho do token Google inválido.');
  }

  let certs = await fetchFirebasePublicCerts(false);
  let cert = certs[header.kid];
  if (!cert) {
    certs = await fetchFirebasePublicCerts(true);
    cert = certs[header.kid];
  }
  if (!cert) {
    throw new Error('Assinatura do token Google não reconhecida.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const sigBuf = Buffer.from(signatureB64, 'base64url');
  if (!verifier.verify(cert, sigBuf)) {
    throw new Error('Assinatura do token Google inválida.');
  }

  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as VerifiedFirebaseTokenPayload;
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) {
    throw new Error('Token Google pertence a outro projeto.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Emissor do token Google inválido.');
  }
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) {
    throw new Error('Identificador Google ausente.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Sessão Google expirada. Tente novamente.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Token Google com data inválida.');
  }
  if (typeof payload.email !== 'string' || !payload.email.includes('@')) {
    throw new Error('Conta Google sem endereço de e-mail.');
  }
  return payload;
}

const MIME_BY_EXT: Record<string, string> = {
  '.weba': 'audio/webm',
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
};

function renderOAuthPopupHtml(payload: Record<string, unknown>, targetOrigin: string): string {
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  const safeOrigin = JSON.stringify(targetOrigin).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  const ok = Boolean(payload.ok);
  const message = ok
    ? 'Autenticação concluída. Esta janela fechará automaticamente.'
    : sanitizeDisplayText(payload.error, 160) || 'Não foi possível autenticar com o Google.';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>INCONCHAT · Google</title></head>
<body style="background:#000;color:#fff;font-family:-apple-system,BlinkMacSystemFont,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center;">
  <div style="max-width:340px">
    <p style="font-size:15px;line-height:1.5;margin:0 0 12px">${message}</p>
    <p style="font-size:12px;color:#8E8E93;margin:0">Você pode fechar esta aba.</p>
  </div>
  <script>
    (function(){
      try {
        if (window.opener) {
          window.opener.postMessage(${safeJson}, ${safeOrigin});
        }
      } catch (e) {}
      setTimeout(function(){ window.close(); }, 350);
    })();
  </script>
</body>
</html>`;
}

export function createExtraRouter({
  db,
  uploadDir,
  getHub,
  requireAuth,
  writeLimiter,
  authLimiter,
  recentUploadOwners,
  createSessionForUser,
}: SubRouterDeps) {
  const router = express.Router();
  const pendingGoogleStates = new Map<string, PendingOAuthState>();

  // ===========================================================================
  // GOOGLE SIGN-IN (FIREBASE AUTH + OAUTH 2.0 FALLBACK, ZERO MOCKS)
  // ===========================================================================
  router.get('/auth/google/status', (_req, res) => {
    const firebaseProjectId = getConfiguredFirebaseProjectId();
    const oauthConfigured = Boolean(
      process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()
    );
    res.json({
      configured: Boolean(firebaseProjectId || oauthConfigured),
      firebase: Boolean(firebaseProjectId),
      oauth: oauthConfigured,
    });
  });

  router.post('/auth/google/firebase', authLimiter, async (req, res) => {
    const projectId = getConfiguredFirebaseProjectId();
    if (!projectId) {
      res.status(503).json({ error: 'Autenticação Google Firebase não configurada neste servidor.' });
      return;
    }

    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    if (!idToken) {
      res.status(400).json({ error: 'Token Google ausente.' });
      return;
    }

    try {
      const payload = await verifyFirebaseIdToken(idToken, projectId);
      const email = payload.email.trim().toLowerCase();
      const googleIdentity = payload.firebase?.identities?.['google.com']?.[0];
      const googleSub = (googleIdentity || payload.sub).trim();
      const displayName = sanitizeDisplayText(payload.name, 60) || email.split('@')[0] || 'Usuário Google';
      const safePicture =
        typeof payload.picture === 'string' && /^https:\/\/[^\s]{10,450}$/i.test(payload.picture)
          ? payload.picture
          : null;
      const nowIso = new Date().toISOString();

      const existing = db
        .prepare(
          'SELECT id, is_guest, avatar_url FROM users WHERE google_sub = ? OR google_sub = ? OR LOWER(email) = ? LIMIT 1'
        )
        .get(googleSub, payload.sub, email) as
        | { id: string; is_guest: number; avatar_url: string | null }
        | undefined;

      let userId: string;
      if (existing && existing.is_guest === 0) {
        userId = existing.id;
        db.prepare(
          'UPDATE users SET google_sub = ?, email_verified = ?, avatar_url = COALESCE(avatar_url, ?), last_seen_at = ? WHERE id = ?'
        ).run(googleSub, payload.email_verified ? 1 : 0, safePicture, nowIso, userId);
        logAuditEvent(db, userId, 'auth.login_google', { provider: 'firebase' }, req.ip);
      } else {
        userId = crypto.randomUUID();
        const inconId = generateInconId(db);
        const unusablePasswordHash = hashPassword(crypto.randomBytes(24).toString('hex'));

        db.transaction(() => {
          db.prepare(`
            INSERT INTO users (
              id, incon_id, email, password_hash, display_name, bio, avatar_url, is_guest,
              email_verified, google_sub, last_seen_at, created_at
            ) VALUES (?, ?, ?, ?, ?, '', ?, 0, ?, ?, ?, ?)
          `).run(
            userId,
            inconId,
            email,
            unusablePasswordHash,
            displayName,
            safePicture,
            payload.email_verified ? 1 : 0,
            googleSub,
            nowIso,
            nowIso
          );
          db.prepare('INSERT OR IGNORE INTO user_settings (user_id) VALUES (?)').run(userId);
          db.prepare('INSERT OR IGNORE INTO chat_themes (user_id, updated_at) VALUES (?, ?)').run(userId, nowIso);
        })();

        logAuditEvent(db, userId, 'auth.register_google', { email, inconId, provider: 'firebase' }, req.ip);
        ensureLiveTestLinkForUser(db, userId);
      }

      const { rawToken } = createSessionForUser(req, res, userId, req.body?.deviceLabel || 'Google Sign-In');
      const fullUserRow = db
        .prepare(
          'SELECT u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about FROM users u LEFT JOIN user_settings us ON us.user_id = u.id WHERE u.id = ?'
        )
        .get(userId) as Record<string, unknown>;

      res.json({
        token: rawToken,
        user: mapUserRow(fullUserRow, getHub(), true),
        settings: getUserSettings(db, userId),
        globalTheme: getGlobalChatTheme(db, userId),
        chatPreferences: getChatPreferencesMap(db, userId),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao autenticar com o Google.';
      res.status(401).json({ error: msg });
    }
  });

  router.get('/auth/google/url', authLimiter, (req, res) => {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      res.status(503).json({
        error: 'Login com Google OAuth direto não configurado neste servidor.',
      });
      return;
    }

    const proto = req.headers['x-forwarded-proto'] === 'https' || req.secure ? 'https' : 'http';
    const host = req.headers.host || 'localhost:3000';
    const origin = `${proto}://${host}`;
    const redirectUri = `${origin}/api/auth/google/callback`;

    const state = crypto.randomBytes(24).toString('base64url');
    const now = Date.now();
    for (const [k, v] of pendingGoogleStates.entries()) {
      if (v.expiresAt < now) pendingGoogleStates.delete(k);
    }
    pendingGoogleStates.set(state, {
      origin,
      redirectUri,
      expiresAt: now + 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      access_type: 'online',
      prompt: 'select_account',
      state,
    });

    res.json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` });
  });

  router.get('/auth/google/callback', async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthErr = typeof req.query.error === 'string' ? req.query.error : '';

    const saved = state ? pendingGoogleStates.get(state) : undefined;
    if (state) pendingGoogleStates.delete(state);

    if (!saved || saved.expiresAt < Date.now()) {
      res
        .status(400)
        .send(renderOAuthPopupHtml({ type: 'INCONCHAT_GOOGLE_AUTH', ok: false, error: 'Sessão OAuth expirada ou inválida.' }, '*'));
      return;
    }

    if (oauthErr || !code) {
      res
        .status(400)
        .send(
          renderOAuthPopupHtml(
            { type: 'INCONCHAT_GOOGLE_AUTH', ok: false, error: 'Autenticação Google cancelada.' },
            saved.origin
          )
        );
      return;
    }

    const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || '';
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || '';
    if (!clientId || !clientSecret) {
      res
        .status(503)
        .send(
          renderOAuthPopupHtml(
            { type: 'INCONCHAT_GOOGLE_AUTH', ok: false, error: 'Credenciais Google ausentes no servidor.' },
            saved.origin
          )
        );
      return;
    }

    try {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: saved.redirectUri,
          grant_type: 'authorization_code',
        }),
      });
      const tokenJson = (await tokenRes.json()) as { access_token?: string; error_description?: string };
      if (!tokenRes.ok || !tokenJson.access_token) {
        throw new Error(tokenJson.error_description || 'Falha ao validar código do Google.');
      }

      const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      });
      const profile = (await infoRes.json()) as {
        sub?: string;
        email?: string;
        email_verified?: boolean;
        name?: string;
      };
      if (!infoRes.ok || !profile.sub || !profile.email) {
        throw new Error('Não foi possível obter os dados da conta Google.');
      }

      const email = profile.email.trim().toLowerCase();
      const googleSub = profile.sub.trim();
      const displayName = sanitizeDisplayText(profile.name, 60) || email.split('@')[0] || 'Usuário Google';
      const nowIso = new Date().toISOString();

      let userRow = db
        .prepare('SELECT id, is_guest FROM users WHERE google_sub = ? OR LOWER(email) = ? LIMIT 1')
        .get(googleSub, email) as { id: string; is_guest: number } | undefined;

      let userId: string;
      if (userRow && userRow.is_guest === 0) {
        userId = userRow.id;
        db.prepare('UPDATE users SET google_sub = ?, email_verified = 1, last_seen_at = ? WHERE id = ?').run(
          googleSub,
          nowIso,
          userId
        );
      } else {
        userId = crypto.randomUUID();
        const inconId = generateInconId(db);
        const unusablePasswordHash = hashPassword(crypto.randomBytes(24).toString('hex'));

        db.transaction(() => {
          db.prepare(`
            INSERT INTO users (
              id, incon_id, email, password_hash, display_name, bio, is_guest,
              email_verified, google_sub, last_seen_at, created_at
            ) VALUES (?, ?, ?, ?, ?, '', 0, 1, ?, ?, ?)
          `).run(userId, inconId, email, unusablePasswordHash, displayName, googleSub, nowIso, nowIso);
          db.prepare('INSERT OR IGNORE INTO user_settings (user_id) VALUES (?)').run(userId);
          db.prepare('INSERT OR IGNORE INTO chat_themes (user_id, updated_at) VALUES (?, ?)').run(userId, nowIso);
        })();

        logAuditEvent(db, userId, 'auth.register_google', { email, inconId }, req.ip);
      }

      const { rawToken } = createSessionForUser(req, res, userId, 'Google Sign-In');
      const fullUserRow = db
        .prepare(
          'SELECT u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about FROM users u LEFT JOIN user_settings us ON us.user_id = u.id WHERE u.id = ?'
        )
        .get(userId) as Record<string, unknown>;

      res.send(
        renderOAuthPopupHtml(
          {
            type: 'INCONCHAT_GOOGLE_AUTH',
            ok: true,
            token: rawToken,
            user: mapUserRow(fullUserRow, getHub(), true),
          },
          saved.origin
        )
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha na autenticação Google.';
      res
        .status(400)
        .send(renderOAuthPopupHtml({ type: 'INCONCHAT_GOOGLE_AUTH', ok: false, error: msg }, saved.origin));
    }
  });

  // ===========================================================================
  // ACCOUNT EMAIL VERIFICATION (REAL 6-DIGIT CODE WITH EXPIRATION)
  // ===========================================================================
  router.post('/auth/verify/request', requireAuth, authLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    if (auth.isGuest) {
      res.status(400).json({ error: 'Contas de demonstração não utilizam verificação de e-mail.' });
      return;
    }

    const row = db
      .prepare('SELECT email, email_verified FROM users WHERE id = ?')
      .get(auth.userId) as { email: string | null; email_verified: number } | undefined;

    if (!row?.email) {
      res.status(400).json({ error: 'Nenhum e-mail associado a esta conta.' });
      return;
    }
    if (row.email_verified === 1) {
      res.json({ alreadyVerified: true, message: 'Sua conta já está verificada.' });
      return;
    }

    const code = String(crypto.randomInt(100000, 999999));
    const codeHash = hashToken(code);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    db.prepare('UPDATE users SET email_verify_code_hash = ?, email_verify_expires_at = ? WHERE id = ?').run(
      codeHash,
      expiresAt,
      auth.userId
    );
    logAuditEvent(db, auth.userId, 'auth.verify_requested', { email: row.email }, req.ip);

    res.json({
      ok: true,
      expiresAt,
      verificationCode: code,
    });
  });

  router.post('/auth/verify/confirm', requireAuth, authLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const code = sanitizeDisplayText(req.body?.code, 12);
    if (!/^\d{6}$/.test(code)) {
      res.status(400).json({ error: 'Informe o código de 6 dígitos.' });
      return;
    }

    const row = db
      .prepare('SELECT email_verify_code_hash, email_verify_expires_at FROM users WHERE id = ?')
      .get(auth.userId) as
      | { email_verify_code_hash: string | null; email_verify_expires_at: string | null }
      | undefined;

    if (!row?.email_verify_code_hash || !row.email_verify_expires_at) {
      res.status(400).json({ error: 'Solicite um novo código de verificação.' });
      return;
    }
    if (new Date(row.email_verify_expires_at).getTime() < Date.now()) {
      res.status(400).json({ error: 'O código de verificação expirou. Solicite um novo.' });
      return;
    }

    const expected = Buffer.from(row.email_verify_code_hash, 'hex');
    const provided = Buffer.from(hashToken(code), 'hex');
    if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
      res.status(400).json({ error: 'Código incorreto.' });
      return;
    }

    db.prepare(
      'UPDATE users SET email_verified = 1, email_verify_code_hash = NULL, email_verify_expires_at = NULL WHERE id = ?'
    ).run(auth.userId);
    logAuditEvent(db, auth.userId, 'auth.email_verified', {}, req.ip);

    const updated = db
      .prepare(
        'SELECT u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about FROM users u LEFT JOIN user_settings us ON us.user_id = u.id WHERE u.id = ?'
      )
      .get(auth.userId) as Record<string, unknown>;

    res.json({ ok: true, user: mapUserRow(updated, getHub(), true) });
  });

  // ===========================================================================
  // AUTHORIZED CONTACT SYNC (EMAIL / USERNAME / INCONID MATCHING)
  // ===========================================================================
  router.post('/contacts/sync', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const rawEntries: Array<{ email?: string; inconId?: string; username?: string; name?: string }> = Array.isArray(
      req.body?.entries
    )
      ? req.body.entries.slice(0, 200)
      : [];

    if (rawEntries.length === 0) {
      res.json({ matched: [] });
      return;
    }

    const emails = new Set<string>();
    const inconIds = new Set<string>();
    const usernames = new Set<string>();

    for (const item of rawEntries) {
      if (typeof item?.email === 'string' && item.email.includes('@')) {
        emails.add(item.email.trim().toLowerCase());
      }
      if (typeof item?.inconId === 'string' && item.inconId.trim().length >= 5) {
        inconIds.add(item.inconId.trim().toUpperCase());
      }
      if (typeof item?.username === 'string' && item.username.trim().length >= 3) {
        usernames.add(item.username.trim().replace(/^@/, '').toLowerCase());
      }
    }

    const candidates = db
      .prepare(`
        SELECT u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about
        FROM users u
        LEFT JOIN user_settings us ON us.user_id = u.id
        WHERE u.id != ?
          AND u.is_guest = ?
          AND (? = 0 OR u.guest_owner_id = ?)
          AND NOT EXISTS (
            SELECT 1 FROM blocks b
            WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
               OR (b.blocker_id = u.id AND b.blocked_id = ?)
          )
      `)
      .all(auth.userId, auth.isGuest ? 1 : 0, auth.isGuest ? 1 : 0, auth.userId, auth.userId, auth.userId) as Array<
      Record<string, unknown>
    >;

    const contactSet = getViewerContactIds(db, auth.userId);
    const hub = getHub();

    const matched = candidates
      .filter((r) => {
        const em = r.email ? String(r.email).toLowerCase() : '';
        const inc = String(r.incon_id).toUpperCase();
        const un = r.username ? String(r.username).toLowerCase() : '';
        return (em && emails.has(em)) || inconIds.has(inc) || (un && usernames.has(un));
      })
      .slice(0, 50)
      .map((r) => ({
        user: mapUserRow(r, hub, false, contactSet.has(String(r.id))),
        isAlreadyContact: contactSet.has(String(r.id)),
      }));

    res.json({ matched });
  });

  // ===========================================================================
  // ACCOUNT BACKUP RESTORE (JSON IMPORT)
  // ===========================================================================
  router.post('/account/restore', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const backup = req.body;
    if (!backup || typeof backup !== 'object') {
      res.status(400).json({ error: 'Arquivo de backup JSON inválido.' });
      return;
    }

    const s = backup.settings as Record<string, unknown> | undefined;
    const gTheme = backup.globalTheme as Record<string, unknown> | undefined;
    const contacts = Array.isArray(backup.contacts) ? (backup.contacts as Array<Record<string, unknown>>) : [];
    const curSettings = getUserSettings(db, auth.userId);
    const nowIso = new Date().toISOString();

    let restoredContacts = 0;

    db.transaction(() => {
      if (s && typeof s === 'object') {
        const accentColor = sanitizeHexColor(s.accentColor, curSettings.accentColor);
        db.prepare(`
          UPDATE user_settings
          SET privacy_last_seen = ?, privacy_online = ?, privacy_photo = ?, privacy_about = ?,
              privacy_groups = ?, privacy_stories = ?, privacy_read_receipts = ?, profile_visibility = ?,
              notifications_enabled = ?, notifications_groups = ?, notifications_calls = ?,
              notifications_sound = ?, notifications_vibration = ?, notifications_preview = ?,
              app_theme = ?, accent_color = ?, language = ?, font_scale = ?, high_contrast = ?, reduce_motion = ?,
              bold_text = ?, large_touch_targets = ?, toggle_labels = ?,
              enter_to_send = ?, save_to_gallery = ?, auto_archive_muted = ?, auto_download_wifi = ?,
              auto_download_mobile = ?, compress_media = ?, low_data_calls = ?, security_alerts = ?
          WHERE user_id = ?
        `).run(
          ['everyone', 'contacts', 'nobody'].includes(String(s.privacyLastSeen)) ? String(s.privacyLastSeen) : curSettings.privacyLastSeen,
          ['everyone', 'same_as_last_seen'].includes(String(s.privacyOnline)) ? String(s.privacyOnline) : curSettings.privacyOnline,
          ['everyone', 'contacts', 'nobody'].includes(String(s.privacyPhoto)) ? String(s.privacyPhoto) : curSettings.privacyPhoto,
          ['everyone', 'contacts', 'nobody'].includes(String(s.privacyAbout)) ? String(s.privacyAbout) : curSettings.privacyAbout,
          ['everyone', 'contacts', 'nobody'].includes(String(s.privacyGroups)) ? String(s.privacyGroups) : curSettings.privacyGroups,
          ['contacts', 'everyone', 'except', 'only'].includes(String(s.privacyStories)) ? String(s.privacyStories) : curSettings.privacyStories,
          typeof s.privacyReadReceipts === 'boolean' ? (s.privacyReadReceipts ? 1 : 0) : curSettings.privacyReadReceipts ? 1 : 0,
          s.profileVisibility === 'private' ? 'private' : 'public',
          typeof s.notificationsEnabled === 'boolean' ? (s.notificationsEnabled ? 1 : 0) : curSettings.notificationsEnabled ? 1 : 0,
          typeof s.notificationsGroups === 'boolean' ? (s.notificationsGroups ? 1 : 0) : curSettings.notificationsGroups ? 1 : 0,
          typeof s.notificationsCalls === 'boolean' ? (s.notificationsCalls ? 1 : 0) : curSettings.notificationsCalls ? 1 : 0,
          typeof s.notificationsSound === 'boolean' ? (s.notificationsSound ? 1 : 0) : curSettings.notificationsSound ? 1 : 0,
          typeof s.notificationsVibration === 'boolean' ? (s.notificationsVibration ? 1 : 0) : curSettings.notificationsVibration ? 1 : 0,
          typeof s.notificationsPreview === 'boolean' ? (s.notificationsPreview ? 1 : 0) : curSettings.notificationsPreview ? 1 : 0,
          ['dark', 'light', 'auto'].includes(String(s.appTheme)) ? String(s.appTheme) : curSettings.appTheme,
          accentColor,
          ['pt-BR', 'en-US', 'es-ES', 'fr-FR'].includes(String(s.language)) ? String(s.language) : curSettings.language,
          ['small', 'medium', 'large'].includes(String(s.fontScale)) ? String(s.fontScale) : curSettings.fontScale,
          typeof s.highContrast === 'boolean' ? (s.highContrast ? 1 : 0) : curSettings.highContrast ? 1 : 0,
          typeof s.reduceMotion === 'boolean' ? (s.reduceMotion ? 1 : 0) : curSettings.reduceMotion ? 1 : 0,
          typeof s.boldText === 'boolean' ? (s.boldText ? 1 : 0) : curSettings.boldText ? 1 : 0,
          typeof s.largeTouchTargets === 'boolean' ? (s.largeTouchTargets ? 1 : 0) : curSettings.largeTouchTargets ? 1 : 0,
          typeof s.toggleLabels === 'boolean' ? (s.toggleLabels ? 1 : 0) : curSettings.toggleLabels ? 1 : 0,
          typeof s.enterToSend === 'boolean' ? (s.enterToSend ? 1 : 0) : curSettings.enterToSend ? 1 : 0,
          typeof s.saveToGallery === 'boolean' ? (s.saveToGallery ? 1 : 0) : curSettings.saveToGallery ? 1 : 0,
          typeof s.autoArchiveMuted === 'boolean' ? (s.autoArchiveMuted ? 1 : 0) : curSettings.autoArchiveMuted ? 1 : 0,
          typeof s.autoDownloadWifi === 'boolean' ? (s.autoDownloadWifi ? 1 : 0) : curSettings.autoDownloadWifi ? 1 : 0,
          typeof s.autoDownloadMobile === 'boolean' ? (s.autoDownloadMobile ? 1 : 0) : curSettings.autoDownloadMobile ? 1 : 0,
          typeof s.compressMedia === 'boolean' ? (s.compressMedia ? 1 : 0) : curSettings.compressMedia ? 1 : 0,
          typeof s.lowDataCalls === 'boolean' ? (s.lowDataCalls ? 1 : 0) : curSettings.lowDataCalls ? 1 : 0,
          typeof s.securityAlerts === 'boolean' ? (s.securityAlerts ? 1 : 0) : curSettings.securityAlerts ? 1 : 0,
          auth.userId
        );
      }

      if (gTheme && typeof gTheme === 'object') {
        db.prepare(`
          INSERT INTO chat_themes (
            user_id, wallpaper_type, wallpaper_value, wallpaper_opacity,
            sent_bubble_color, sent_text_color, received_bubble_color, received_text_color,
            text_size, bubble_style, theme_mode, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(user_id) DO UPDATE SET
            wallpaper_type = excluded.wallpaper_type,
            wallpaper_value = excluded.wallpaper_value,
            wallpaper_opacity = excluded.wallpaper_opacity,
            sent_bubble_color = excluded.sent_bubble_color,
            sent_text_color = excluded.sent_text_color,
            received_bubble_color = excluded.received_bubble_color,
            received_text_color = excluded.received_text_color,
            text_size = excluded.text_size,
            bubble_style = excluded.bubble_style,
            theme_mode = excluded.theme_mode,
            updated_at = excluded.updated_at
        `).run(
          auth.userId,
          ['none', 'solid', 'minimal', 'image'].includes(String(gTheme.wallpaperType))
            ? String(gTheme.wallpaperType)
            : DEFAULT_CHAT_THEME.wallpaperType,
          typeof gTheme.wallpaperValue === 'string'
            ? gTheme.wallpaperValue.slice(0, 300)
            : DEFAULT_CHAT_THEME.wallpaperValue,
          typeof gTheme.wallpaperOpacity === 'number'
            ? Math.min(1, Math.max(0.15, gTheme.wallpaperOpacity))
            : DEFAULT_CHAT_THEME.wallpaperOpacity,
          sanitizeHexColor(gTheme.sentBubbleColor, DEFAULT_CHAT_THEME.sentBubbleColor),
          sanitizeHexColor(gTheme.sentTextColor, DEFAULT_CHAT_THEME.sentTextColor),
          sanitizeHexColor(gTheme.receivedBubbleColor, DEFAULT_CHAT_THEME.receivedBubbleColor),
          sanitizeHexColor(gTheme.receivedTextColor, DEFAULT_CHAT_THEME.receivedTextColor),
          ['small', 'medium', 'large', 'xlarge'].includes(String(gTheme.textSize))
            ? String(gTheme.textSize)
            : DEFAULT_CHAT_THEME.textSize,
          ['ios', 'classic', 'compact'].includes(String(gTheme.bubbleStyle))
            ? String(gTheme.bubbleStyle)
            : DEFAULT_CHAT_THEME.bubbleStyle,
          ['inherit', 'dark', 'light'].includes(String(gTheme.themeMode))
            ? String(gTheme.themeMode)
            : DEFAULT_CHAT_THEME.themeMode,
          nowIso
        );
      }

      for (const c of contacts.slice(0, 300)) {
        const incId = typeof c?.incon_id === 'string' ? c.incon_id.trim().toUpperCase() : '';
        if (!incId) continue;
        const target = db
          .prepare('SELECT id, is_guest, guest_owner_id FROM users WHERE UPPER(incon_id) = ?')
          .get(incId) as { id: string; is_guest: number; guest_owner_id: string | null } | undefined;
        if (
          !target ||
          target.id === auth.userId ||
          auth.isGuest !== (target.is_guest === 1) ||
          (auth.isGuest && target.guest_owner_id !== auth.userId)
        ) {
          continue;
        }
        const info = db
          .prepare('INSERT OR IGNORE INTO contacts (user_id, contact_user_id, is_favorite, nickname, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(
            auth.userId,
            target.id,
            Number(c.is_favorite) === 1 ? 1 : 0,
            typeof c.nickname === 'string' ? sanitizeDisplayText(c.nickname, 60) || null : null,
            nowIso
          );
        if (info.changes > 0) restoredContacts += 1;
      }
    })();

    res.json({
      ok: true,
      restoredContacts,
      settings: getUserSettings(db, auth.userId),
    });
  });

  // ===========================================================================
  // CONVERSATION MEDIA / FILES / LINKS GALLERY
  // ===========================================================================
  router.get('/conversations/:id/media', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);
    const isMember = db
      .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId);
    if (!isMember) {
      res.status(403).json({ error: 'Você não participa desta conversa.' });
      return;
    }

    res.json(getConversationMediaGallery(db, convId, auth.userId));
  });

  // ===========================================================================
  // OPTIONAL AUDIO TRANSCRIPTION (SERVER-SIDE @google/genai gemini-3.5-transcribe)
  // ===========================================================================
  router.post('/audio/transcribe', requireAuth, writeLimiter, async (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({ error: 'Transcrição de áudio indisponível: GEMINI_API_KEY não configurada.' });
      return;
    }

    const messageId = sanitizeDisplayText(req.body?.messageId, 80);
    let mediaUrl = sanitizeDisplayText(req.body?.mediaUrl, 300);
    let mediaMime = sanitizeDisplayText(req.body?.mime, 80);

    if (messageId) {
      const msg = db
        .prepare(`
          SELECT m.media_url, m.media_mime
          FROM messages m
          JOIN conversation_participants cp ON cp.conversation_id = m.conversation_id AND cp.user_id = ?
          WHERE m.id = ? AND m.is_deleted = 0
        `)
        .get(auth.userId, messageId) as { media_url: string | null; media_mime: string | null } | undefined;

      if (!msg || !msg.media_url) {
        res.status(404).json({ error: 'Áudio não encontrado ou sem permissão.' });
        return;
      }
      mediaUrl = msg.media_url;
      mediaMime = msg.media_mime || mediaMime;
    } else if (mediaUrl.startsWith('/api/uploads/')) {
      const fname = path.basename(mediaUrl);
      const owner = recentUploadOwners.get(fname);
      if (!owner || owner.userId !== auth.userId) {
        res.status(403).json({ error: 'Sem permissão para transcrever este áudio.' });
        return;
      }
    } else {
      res.status(400).json({ error: 'Informe um messageId ou áudio válido.' });
      return;
    }

    if (!mediaUrl.startsWith('/api/uploads/')) {
      res.status(400).json({ error: 'Origem de áudio inválida.' });
      return;
    }

    const filename = path.basename(mediaUrl);
    const resolved = path.resolve(uploadDir, filename);
    if (!resolved.startsWith(uploadDir + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Arquivo de áudio não encontrado no servidor.' });
      return;
    }

    try {
      const bytes = fs.readFileSync(resolved);
      const ext = path.extname(filename).toLowerCase();
      const mimeType = mediaMime || MIME_BY_EXT[ext] || 'audio/webm';

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: 'Transcreva fielmente o áudio falado no idioma original. Retorne apenas o texto transcrito, sem comentários.',
              },
              {
                inlineData: {
                  mimeType,
                  data: bytes.toString('base64'),
                },
              },
            ],
          },
        ],
      });

      const transcript = (response.text || '').trim();
      if (!transcript) {
        res.status(422).json({ error: 'Não foi possível identificar fala clara neste áudio.' });
        return;
      }

      res.json({ transcript });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao transcrever áudio.';
      res.status(502).json({ error: `Falha na transcrição: ${msg}` });
    }
  });

  return router;
}
