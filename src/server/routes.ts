import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import type Database from 'better-sqlite3';
import { cleanupGuestSandbox } from './db.ts';
import {
  clearSessionCookie,
  createRateLimiter,
  extractTokenFromRequest,
  generateInconId,
  generateSessionToken,
  hashPassword,
  hashToken,
  logAuditEvent,
  sanitizeDisplayText,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  verifyPassword,
} from './security.ts';
import {
  DEFAULT_CHAT_THEME,
  getActiveStoriesForUser,
  getChatPreferencesMap,
  getGlobalChatTheme,
  getUserCalls,
  getUserConversations,
  getUserSettings,
  getViewerContactIds,
  hydrateMessageRow,
  mapUserRow,
} from './queries.ts';
import type { RealtimeHub } from './realtime.ts';
import { sendPushToUser } from './push.ts';
import { ensureLiveTestLinkForUser, maybeRespondAsLiveTestPeer } from './liveTest.ts';
import { createPushRouter } from './routes-push.ts';
import { createStickersRouter } from './routes-stickers.ts';
import { createCommunitiesRouter } from './routes-communities.ts';
import { createExtraRouter } from './routes-extra.ts';
import {
  ALLOWED_UPLOAD_MIMES,
  AVATAR_UPLOAD_MIMES,
  MIME_TO_EXT,
  sanitizeHexColor,
  type AuthContext,
  type AuthedRequest,
  type RecentUploadEntry,
} from './types.ts';

function generateRecoveryCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(12);
  let out = '';
  for (let i = 0; i < 12; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return `INC-${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}`;
}

function hasValidMagicBytes(filePath: string, mime: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(512);
    const bytesRead = fs.readSync(fd, buf, 0, 512, 0);
    if (bytesRead <= 0) return false;
    const head = buf.subarray(0, bytesRead);

    if (mime === 'image/jpeg') return bytesRead >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    if (mime === 'image/png') return bytesRead >= 4 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    if (mime === 'image/gif') return bytesRead >= 4 && head.subarray(0, 4).toString('ascii') === 'GIF8';
    if (mime === 'image/webp') {
      return bytesRead >= 12 && head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WEBP';
    }
    if (mime === 'application/pdf') return bytesRead >= 4 && head.subarray(0, 4).toString('ascii') === '%PDF';
    if (
      mime === 'application/zip' ||
      mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ) {
      return bytesRead >= 2 && head[0] === 0x50 && head[1] === 0x4b;
    }
    if (mime === 'audio/wav') return bytesRead >= 12 && head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WAVE';
    if (mime === 'audio/ogg') return bytesRead >= 4 && head.subarray(0, 4).toString('ascii') === 'OggS';
    if (mime === 'audio/webm' || mime === 'video/webm') {
      return bytesRead >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
    }
    if (mime === 'video/mp4' || mime === 'video/quicktime' || mime === 'audio/mp4' || mime === 'audio/x-m4a') {
      return bytesRead >= 8 && head.subarray(4, 8).toString('ascii') === 'ftyp';
    }
    if (mime === 'audio/mpeg') {
      return (
        (bytesRead >= 3 && head.subarray(0, 3).toString('ascii') === 'ID3') ||
        (bytesRead >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0)
      );
    }
    if (mime === 'audio/aac') {
      return bytesRead >= 2 && ((head[0] === 0xff && (head[1] & 0xf0) === 0xf0) || head.subarray(0, 4).toString('ascii') === 'ADIF');
    }
    if (mime === 'text/plain' || mime === 'text/csv') {
      return !head.includes(0x00);
    }
    return false;
  } catch {
    return false;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

export function createApiRouter(db: Database.Database, uploadDir: string, getHub: () => RealtimeHub | undefined) {
  const router = express.Router();
  const recentUploadOwners = new Map<string, RecentUploadEntry>();
  const presenceTouchCache = new Map<string, number>();

  const authLimiter = createRateLimiter({ windowMs: 60_000, max: 60, keyPrefix: 'auth' });
  const pinLimiter = createRateLimiter({ windowMs: 60_000, max: 25, keyPrefix: 'pin' });
  const writeLimiter = createRateLimiter({ windowMs: 60_000, max: 220, keyPrefix: 'write' });

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, uploadDir),
      filename: (_req, file, cb) => {
        const ext = MIME_TO_EXT[file.mimetype] || '.bin';
        cb(null, `${crypto.randomUUID()}${ext}`);
      },
    }),
    limits: { fileSize: 50 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (!ALLOWED_UPLOAD_MIMES.has(file.mimetype)) {
        cb(new Error('Tipo de arquivo não permitido.'));
        return;
      }
      cb(null, true);
    },
  });

  const verifyCsrfIfCookie = (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    const usesBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
    const hasCookie = Boolean(req.headers.cookie?.includes(SESSION_COOKIE_NAME));
    if (!usesBearer && hasCookie) {
      const requestedWith = req.headers['x-requested-with'];
      if (requestedWith !== 'INCONCHAT') {
        res.status(403).json({ error: 'Solicitação CSRF inválida.' });
        return;
      }
    }
    next();
  };

  router.use(verifyCsrfIfCookie);

  const requireAuth = (req: AuthedRequest, res: Response, next: NextFunction) => {
    const rawToken = extractTokenFromRequest(req);
    if (!rawToken) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }

    const tokenHash = hashToken(rawToken);
    const nowIso = new Date().toISOString();
    const row = db
      .prepare(`
        SELECT s.id AS session_id, u.id AS user_id, u.incon_id, u.display_name, u.avatar_url, u.is_guest
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ?
      `)
      .get(tokenHash, nowIso) as
      | {
          session_id: string;
          user_id: string;
          incon_id: string;
          display_name: string;
          avatar_url: string | null;
          is_guest: number;
        }
      | undefined;

    if (!row) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return;
    }

    const nowMs = Date.now();
    const lastTouched = presenceTouchCache.get(row.session_id) || 0;
    if (nowMs - lastTouched >= 20_000) {
      presenceTouchCache.set(row.session_id, nowMs);
      db.prepare('UPDATE sessions SET last_active_at = ? WHERE id = ?').run(nowIso, row.session_id);
      db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(nowIso, row.user_id);
      if (presenceTouchCache.size > 5000) {
        const cutoff = nowMs - 120_000;
        for (const [k, v] of presenceTouchCache.entries()) {
          if (v < cutoff) presenceTouchCache.delete(k);
        }
      }
    }

    req.auth = {
      userId: row.user_id,
      sessionId: row.session_id,
      inconId: row.incon_id,
      displayName: row.display_name,
      avatarUrl: row.avatar_url,
      isGuest: row.is_guest === 1,
    };
    next();
  };

  const parseDeviceFromRequest = (req: Request, explicitLabel?: string) => {
    const hdrName = sanitizeDisplayText(req.headers['x-device-name'], 64);
    const hdrType = sanitizeDisplayText(req.headers['x-device-type'], 20).toLowerCase();
    const hdrOs = sanitizeDisplayText(req.headers['x-device-os'], 40);
    const hdrBrowser = sanitizeDisplayText(req.headers['x-device-browser'], 40);

    const ua = sanitizeDisplayText(req.headers['user-agent'] || '', 260);
    const chPlatform = sanitizeDisplayText(req.headers['sec-ch-ua-platform'], 40).replace(/"/g, '');
    const chModel = sanitizeDisplayText(req.headers['sec-ch-ua-model'], 50).replace(/"/g, '');
    const chMobile = String(req.headers['sec-ch-ua-mobile'] || '').includes('1');

    let browserName = hdrBrowser;
    if (!browserName) {
      if (/Edg\//i.test(ua) || /EdgiOS|EdgA/i.test(ua)) browserName = 'Microsoft Edge';
      else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browserName = 'Opera';
      else if (/SamsungBrowser/i.test(ua)) browserName = 'Samsung Internet';
      else if (/Firefox|FxiOS/i.test(ua)) browserName = 'Firefox';
      else if (/CriOS/i.test(ua)) browserName = 'Chrome';
      else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browserName = 'Chrome';
      else if (/Safari\//i.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg/i.test(ua)) browserName = 'Safari';
      else browserName = 'Navegador Web';
    }

    let deviceType: 'mobile' | 'tablet' | 'desktop' =
      hdrType === 'mobile' || hdrType === 'tablet' || hdrType === 'desktop' ? hdrType : 'desktop';
    let osName = hdrOs;
    let detectedLabel = hdrName;

    if (!detectedLabel || !osName) {
      if (/iPad/i.test(ua)) {
        deviceType = 'tablet';
        osName = osName || 'iPadOS';
        detectedLabel = detectedLabel || 'iPad';
      } else if (/iPhone/i.test(ua)) {
        deviceType = 'mobile';
        osName = osName || 'iOS';
        detectedLabel = detectedLabel || 'iPhone';
      } else if (/Android/i.test(ua) || chPlatform.toLowerCase() === 'android') {
        const isTab = /tablet|sm-t|sm-x|lenovo tab/i.test(ua) || (!/mobile/i.test(ua) && !chMobile);
        deviceType = isTab ? 'tablet' : 'mobile';
        const ver = ua.match(/Android\s([\d.]+)/i)?.[1];
        osName = osName || (ver ? `Android ${ver.split('.').slice(0, 2).join('.')}` : 'Android');
        const uaModel = ua.match(/Android[^;)]*;\s*([^;)]+?)\s*(?:Build\/|\))/i)?.[1]?.trim();
        const model = chModel || (uaModel && !/^wv$|^k$|^linux/i.test(uaModel) ? uaModel : '');
        detectedLabel = detectedLabel || model || (isTab ? 'Tablet Android' : 'Celular Android');
      } else if (/Windows/i.test(ua) || chPlatform.toLowerCase() === 'windows') {
        deviceType = 'desktop';
        osName = osName || 'Windows';
        detectedLabel = detectedLabel || 'PC Windows';
      } else if (/CrOS/i.test(ua) || chPlatform.toLowerCase() === 'chrome os') {
        deviceType = 'desktop';
        osName = osName || 'ChromeOS';
        detectedLabel = detectedLabel || 'Chromebook';
      } else if (/Macintosh|Mac OS X/i.test(ua) || chPlatform.toLowerCase() === 'macos') {
        deviceType = 'desktop';
        osName = osName || 'macOS';
        detectedLabel = detectedLabel || 'Mac (macOS)';
      } else if (/Linux/i.test(ua) || chPlatform.toLowerCase() === 'linux') {
        deviceType = 'desktop';
        osName = osName || 'Linux';
        detectedLabel = detectedLabel || 'PC Linux';
      } else {
        deviceType = chMobile ? 'mobile' : 'desktop';
        osName = osName || 'Web';
        detectedLabel = detectedLabel || (chMobile ? 'Dispositivo Mobile' : 'Computador');
      }
    }

    const label = sanitizeDisplayText(explicitLabel || '', 60) || detectedLabel;
    return { label, deviceType, osName, browserName };
  };

  const createSessionForUser = (req: Request, res: Response, userId: string, deviceLabel?: string) => {
    const { rawToken, tokenHash } = generateSessionToken();
    const sessionId = crypto.randomUUID();
    const now = new Date();
    const maxAgeSeconds = 60 * 60 * 24 * 14;
    const expiresAt = new Date(now.getTime() + maxAgeSeconds * 1000).toISOString();
    const dev = parseDeviceFromRequest(req, deviceLabel);

    db.prepare(`
      INSERT INTO sessions (id, token_hash, user_id, device_label, device_type, os_name, browser_name, ip_address, created_at, last_active_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      sessionId,
      tokenHash,
      userId,
      dev.label,
      dev.deviceType,
      dev.osName,
      dev.browserName,
      req.ip || null,
      now.toISOString(),
      now.toISOString(),
      expiresAt
    );

    setSessionCookie(req, res, rawToken, maxAgeSeconds);
    return { rawToken, sessionId };
  };

  router.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'inconchat', timestamp: new Date().toISOString() });
  });

  // ===========================================================================
  // AUTHENTICATION & SESSIONS
  // ===========================================================================
  router.post('/auth/register', authLimiter, (req, res) => {
    const email = sanitizeDisplayText(req.body?.email, 160).toLowerCase();
    const displayName = sanitizeDisplayText(req.body?.displayName, 60);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const bio = sanitizeDisplayText(req.body?.bio, 180);

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Informe um e-mail válido.' });
      return;
    }
    if (!displayName || displayName.length < 2) {
      res.status(400).json({ error: 'Nome de exibição deve ter pelo menos 2 caracteres.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'A senha deve ter no mínimo 8 caracteres.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      res.status(409).json({ error: 'Este e-mail já está cadastrado.' });
      return;
    }

    const userId = crypto.randomUUID();
    const inconId = generateInconId(db);
    const passwordHash = hashPassword(password);
    const recoveryCode = generateRecoveryCode();
    const recoveryCodeHash = hashToken(recoveryCode);
    const nowIso = new Date().toISOString();

    db.transaction(() => {
      db.prepare(`
        INSERT INTO users (id, incon_id, email, password_hash, recovery_code_hash, display_name, bio, is_guest, last_seen_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `).run(userId, inconId, email, passwordHash, recoveryCodeHash, displayName, bio, nowIso, nowIso);

      db.prepare(`INSERT INTO user_settings (user_id) VALUES (?)`).run(userId);
      db.prepare(`INSERT INTO chat_themes (user_id, updated_at) VALUES (?, ?)`).run(userId, nowIso);
    })();

    ensureLiveTestLinkForUser(db, userId);

    const { rawToken } = createSessionForUser(req, res, userId, req.body?.deviceLabel);
    logAuditEvent(db, userId, 'auth.register', { inconId }, req.ip);

    const userRow = db
      .prepare('SELECT u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about FROM users u LEFT JOIN user_settings us ON us.user_id = u.id WHERE u.id = ?')
      .get(userId) as Record<string, unknown>;

    res.status(201).json({
      token: rawToken,
      recoveryCode,
      user: mapUserRow(userRow, getHub(), true),
      settings: getUserSettings(db, userId),
      globalTheme: getGlobalChatTheme(db, userId),
      chatPreferences: {},
    });
  });

  router.post('/auth/login', authLimiter, (req, res) => {
    const identifier = sanitizeDisplayText(req.body?.identifier || req.body?.email, 160);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!identifier || !password) {
      res.status(400).json({ error: 'Informe e-mail ou INCONID e sua senha.' });
      return;
    }

    const normalizedEmail = identifier.toLowerCase();
    const normalizedIncon = identifier.toUpperCase();
    const userRow = db
      .prepare(`
        SELECT u.*, us.privacy_last_seen
        FROM users u
        LEFT JOIN user_settings us ON us.user_id = u.id
        WHERE u.is_guest = 0 AND (u.email = ? OR u.incon_id = ?)
      `)
      .get(normalizedEmail, normalizedIncon) as Record<string, unknown> | undefined;

    if (!userRow || !verifyPassword(password, String(userRow.password_hash))) {
      logAuditEvent(db, null, 'auth.login_failed', { identifier }, req.ip);
      res.status(401).json({ error: 'Credenciais inválidas.' });
      return;
    }

    const userId = String(userRow.id);
    const { rawToken } = createSessionForUser(req, res, userId, req.body?.deviceLabel);
    logAuditEvent(db, userId, 'auth.login', {}, req.ip);

    res.json({
      token: rawToken,
      user: mapUserRow(userRow, getHub(), true),
      settings: getUserSettings(db, userId),
      globalTheme: getGlobalChatTheme(db, userId),
      chatPreferences: getChatPreferencesMap(db, userId),
    });
  });

  router.post('/auth/guest', authLimiter, (_req, res) => {
    res.status(410).json({ error: 'O modo convidado foi desativado. Crie sua conta gratuita com INCONID.' });
  });

  router.post('/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    db.prepare('DELETE FROM sessions WHERE id = ?').run(auth.sessionId);
    if (auth.isGuest) {
      cleanupGuestSandbox(db, auth.userId);
    }
    clearSessionCookie(req, res);
    logAuditEvent(db, auth.isGuest ? null : auth.userId, 'auth.logout', { wasGuest: auth.isGuest }, req.ip);
    res.json({ ok: true });
  });

  router.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const userRow = db
      .prepare('SELECT u.*, us.privacy_last_seen FROM users u LEFT JOIN user_settings us ON us.user_id = u.id WHERE u.id = ?')
      .get(auth.userId) as Record<string, unknown> | undefined;

    if (!userRow) {
      res.status(404).json({ error: 'Usuário não encontrado.' });
      return;
    }

    const unreadNotifications = (
      db.prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0').get(auth.userId) as {
        cnt: number;
      }
    ).cnt;

    const pendingRequests = (
      db
        .prepare(`SELECT COUNT(*) AS cnt FROM contact_requests WHERE receiver_id = ? AND status = 'pending'`)
        .get(auth.userId) as { cnt: number }
    ).cnt;

    res.json({
      user: mapUserRow(userRow, getHub(), true),
      settings: getUserSettings(db, auth.userId),
      globalTheme: getGlobalChatTheme(db, auth.userId),
      chatPreferences: getChatPreferencesMap(db, auth.userId),
      unreadNotifications,
      pendingRequests,
    });
  });

  router.post('/auth/password', requireAuth, authLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    if (auth.isGuest) {
      res.status(403).json({ error: 'Crie uma conta real para definir uma senha.' });
      return;
    }
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'A nova senha deve ter no mínimo 8 caracteres.' });
      return;
    }
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(auth.userId) as
      | { password_hash: string }
      | undefined;
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      res.status(403).json({ error: 'Senha atual incorreta.' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), auth.userId);
    logAuditEvent(db, auth.userId, 'auth.password_changed', {}, req.ip);
    res.json({ ok: true });
  });

  router.post('/auth/pin', requireAuth, pinLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    const currentPin = typeof req.body?.currentPin === 'string' ? req.body.currentPin.trim() : '';
    if (!/^\d{4,6}$/.test(pin)) {
      res.status(400).json({ error: 'O PIN deve conter entre 4 e 6 dígitos numéricos.' });
      return;
    }

    const row = db.prepare('SELECT pin_hash FROM users WHERE id = ?').get(auth.userId) as
      | { pin_hash: string | null }
      | undefined;

    if (row?.pin_hash) {
      if (!currentPin || !verifyPassword(currentPin, row.pin_hash)) {
        res.status(403).json({ error: 'PIN atual incorreto.' });
        return;
      }
    }

    const pinHash = hashPassword(pin);
    db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(pinHash, auth.userId);
    if (req.body?.pinAutoLockMinutes !== undefined) {
      const mins = Number(req.body.pinAutoLockMinutes);
      if ([0, 1, 5, 15, 30].includes(mins)) {
        db.prepare('UPDATE user_settings SET pin_auto_lock_minutes = ? WHERE user_id = ?').run(mins, auth.userId);
      }
    }
    logAuditEvent(db, auth.userId, 'auth.pin_updated', {}, req.ip);
    res.json({ ok: true, settings: getUserSettings(db, auth.userId) });
  });

  router.post('/auth/pin/verify', requireAuth, pinLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!/^\d{4,6}$/.test(pin)) {
      res.status(400).json({ error: 'Informe um PIN de 4 a 6 dígitos.' });
      return;
    }

    const row = db.prepare('SELECT pin_hash FROM users WHERE id = ?').get(auth.userId) as
      | { pin_hash: string | null }
      | undefined;

    if (!row?.pin_hash) {
      res.status(400).json({ error: 'Nenhum PIN configurado nesta conta.' });
      return;
    }

    if (!verifyPassword(pin, row.pin_hash)) {
      logAuditEvent(db, auth.userId, 'auth.pin_verify_failed', {}, req.ip);
      res.status(401).json({ error: 'PIN incorreto.' });
      return;
    }

    res.json({ ok: true });
  });

  router.delete('/auth/pin', requireAuth, pinLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const currentPin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : typeof req.body?.currentPin === 'string' ? req.body.currentPin.trim() : '';
    const row = db.prepare('SELECT pin_hash FROM users WHERE id = ?').get(auth.userId) as
      | { pin_hash: string | null }
      | undefined;

    if (row?.pin_hash) {
      if (!currentPin || !verifyPassword(currentPin, row.pin_hash)) {
        res.status(403).json({ error: 'PIN atual incorreto.' });
        return;
      }
    }

    db.transaction(() => {
      db.prepare('UPDATE users SET pin_hash = NULL WHERE id = ?').run(auth.userId);
      db.prepare('UPDATE user_settings SET pin_auto_lock_minutes = 0 WHERE user_id = ?').run(auth.userId);
    })();
    logAuditEvent(db, auth.userId, 'auth.pin_removed', {}, req.ip);
    res.json({ ok: true, settings: getUserSettings(db, auth.userId) });
  });

  router.post('/auth/recovery-code', requireAuth, authLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    if (auth.isGuest) {
      res.status(403).json({ error: 'Crie uma conta real para gerar código de recuperação.' });
      return;
    }
    const recoveryCode = generateRecoveryCode();
    const recoveryCodeHash = hashToken(recoveryCode);
    db.prepare('UPDATE users SET recovery_code_hash = ? WHERE id = ?').run(recoveryCodeHash, auth.userId);
    logAuditEvent(db, auth.userId, 'auth.recovery_code_rotated', {}, req.ip);
    res.json({ recoveryCode });
  });

  router.post('/auth/reset-password', authLimiter, (req, res) => {
    const identifier = sanitizeDisplayText(req.body?.identifier, 160);
    const recoveryCode = sanitizeDisplayText(req.body?.recoveryCode, 40).toUpperCase();
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!identifier || !recoveryCode) {
      res.status(400).json({ error: 'Informe seu e-mail/INCONID e o código de recuperação.' });
      return;
    }
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'A nova senha deve ter no mínimo 8 caracteres.' });
      return;
    }

    const row = db
      .prepare(`
        SELECT id, recovery_code_hash
        FROM users
        WHERE is_guest = 0 AND (LOWER(email) = LOWER(?) OR UPPER(incon_id) = UPPER(?) OR LOWER(COALESCE(username, '')) = LOWER(?))
      `)
      .get(identifier, identifier, identifier.replace(/^@/, '')) as
      | { id: string; recovery_code_hash: string | null }
      | undefined;

    if (!row || !row.recovery_code_hash) {
      res.status(401).json({ error: 'Código de recuperação inválido ou não configurado.' });
      return;
    }

    const candidateHash = Buffer.from(hashToken(recoveryCode), 'hex');
    const storedHash = Buffer.from(row.recovery_code_hash, 'hex');
    if (candidateHash.length !== storedHash.length || !crypto.timingSafeEqual(candidateHash, storedHash)) {
      logAuditEvent(db, row.id, 'auth.recovery_failed', {}, req.ip);
      res.status(401).json({ error: 'Código de recuperação incorreto.' });
      return;
    }

    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ?, recovery_code_hash = NULL WHERE id = ?').run(
        hashPassword(newPassword),
        row.id
      );
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.id);
    })();

    logAuditEvent(db, row.id, 'auth.password_reset', {}, req.ip);
    res.json({ ok: true });
  });

  router.patch('/auth/email', requireAuth, authLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    if (auth.isGuest) {
      res.status(403).json({ error: 'Crie uma conta real para alterar o e-mail.' });
      return;
    }
    const newEmail = sanitizeDisplayText(req.body?.email, 160).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!newEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
      res.status(400).json({ error: 'Informe um e-mail válido.' });
      return;
    }
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(auth.userId) as
      | { password_hash: string }
      | undefined;
    if (!row || !verifyPassword(password, row.password_hash)) {
      res.status(403).json({ error: 'Confirme sua senha atual.' });
      return;
    }
    const dup = db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(newEmail, auth.userId);
    if (dup) {
      res.status(409).json({ error: 'Este e-mail já está em uso.' });
      return;
    }
    db.prepare('UPDATE users SET email = ? WHERE id = ?').run(newEmail, auth.userId);
    const updated = db
      .prepare('SELECT u.*, us.privacy_last_seen FROM users u LEFT JOIN user_settings us ON us.user_id = u.id WHERE u.id = ?')
      .get(auth.userId) as Record<string, unknown>;
    res.json({ user: mapUserRow(updated, getHub(), true) });
  });

  const mapSessionRow = (r: Record<string, unknown>, currentSessionId: string) => {
    const id = String(r.id);
    const rawType = String(r.device_type || 'desktop');
    const deviceType: 'mobile' | 'tablet' | 'desktop' =
      rawType === 'mobile' || rawType === 'tablet' ? rawType : 'desktop';
    const isCurrent = id === currentSessionId;
    const isOnlineNow = isCurrent || Boolean(getHub()?.isSessionOnline(id));
    return {
      id,
      deviceLabel: String(r.device_label || 'Navegador Web'),
      deviceType,
      osName: String(r.os_name || ''),
      browserName: String(r.browser_name || ''),
      customName: r.custom_name ? String(r.custom_name) : null,
      createdAt: String(r.created_at),
      lastActiveAt: String(r.last_active_at),
      expiresAt: String(r.expires_at),
      isCurrent,
      isOnlineNow,
    };
  };

  router.get('/sessions', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const rows = db
      .prepare(`
        SELECT id, device_label, device_type, os_name, browser_name, custom_name, created_at, last_active_at, expires_at
        FROM sessions
        WHERE user_id = ? AND expires_at > ?
        ORDER BY last_active_at DESC
      `)
      .all(auth.userId, new Date().toISOString()) as Array<Record<string, unknown>>;

    res.json({
      sessions: rows.map((r) => mapSessionRow(r, auth.sessionId)),
    });
  });

  router.patch('/sessions/current', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const dev = parseDeviceFromRequest(req, typeof req.body?.deviceLabel === 'string' ? req.body.deviceLabel : undefined);
    const nextType =
      req.body?.deviceType === 'mobile' || req.body?.deviceType === 'tablet' || req.body?.deviceType === 'desktop'
        ? req.body.deviceType
        : dev.deviceType;
    const nextOs = sanitizeDisplayText(req.body?.osName, 40) || dev.osName;
    const nextBrowser = sanitizeDisplayText(req.body?.browserName, 40) || dev.browserName;

    db.prepare(`
      UPDATE sessions
      SET device_label = ?, device_type = ?, os_name = ?, browser_name = ?
      WHERE id = ? AND user_id = ?
    `).run(dev.label, nextType, nextOs, nextBrowser, auth.sessionId, auth.userId);

    const row = db
      .prepare(`
        SELECT id, device_label, device_type, os_name, browser_name, custom_name, created_at, last_active_at, expires_at
        FROM sessions
        WHERE id = ? AND user_id = ?
      `)
      .get(auth.sessionId, auth.userId) as Record<string, unknown>;
    res.json({ session: mapSessionRow(row, auth.sessionId) });
  });

  router.patch('/sessions/:id', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const sessionId = String(req.params.id);
    const customName =
      req.body?.customName === null
        ? null
        : sanitizeDisplayText(req.body?.customName, 50) || null;

    const info = db
      .prepare('UPDATE sessions SET custom_name = ? WHERE id = ? AND user_id = ?')
      .run(customName, sessionId, auth.userId);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Sessão não encontrada.' });
      return;
    }
    const row = db
      .prepare(`
        SELECT id, device_label, device_type, os_name, browser_name, custom_name, created_at, last_active_at, expires_at
        FROM sessions
        WHERE id = ? AND user_id = ?
      `)
      .get(sessionId, auth.userId) as Record<string, unknown>;
    res.json({ session: mapSessionRow(row, auth.sessionId) });
  });

  router.delete('/sessions/:id', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const sessionId = String(req.params.id);
    if (sessionId === 'others') {
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(auth.userId, auth.sessionId);
      res.json({ ok: true });
      return;
    }
    const info = db.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').run(sessionId, auth.userId);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Sessão não encontrada.' });
      return;
    }
    res.json({ ok: true });
  });

  // ===========================================================================
  // PROFILE, EXTENDED SETTINGS, STORAGE, EXPORT & ACCOUNT DELETION
  // ===========================================================================
  router.patch('/profile', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const displayName = sanitizeDisplayText(req.body?.displayName, 60);
    const bio = sanitizeDisplayText(req.body?.bio, 180);

    let nextUsername: string | null | undefined = undefined;
    if (req.body?.username !== undefined) {
      if (req.body.username === null || String(req.body.username).trim() === '') {
        nextUsername = null;
      } else {
        const cleaned = String(req.body.username).trim().replace(/^@/, '').toLowerCase();
        if (!/^[a-z0-9_]{3,24}$/.test(cleaned)) {
          res.status(400).json({ error: 'Nome de usuário deve ter 3 a 24 caracteres (a-z, 0-9 ou _).' });
          return;
        }
        const dup = db
          .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ?')
          .get(cleaned, auth.userId);
        if (dup) {
          res.status(409).json({ error: 'Este nome de usuário já está em uso.' });
          return;
        }
        nextUsername = cleaned;
      }
    }

    const avatarUrl =
      req.body?.avatarUrl === null
        ? null
        : typeof req.body?.avatarUrl === 'string' && req.body.avatarUrl.startsWith('/api/uploads/')
          ? req.body.avatarUrl
          : undefined;
    const bannerUrl =
      req.body?.bannerUrl === null
        ? null
        : typeof req.body?.bannerUrl === 'string' && req.body.bannerUrl.startsWith('/api/uploads/')
          ? req.body.bannerUrl
          : undefined;
    const statusEmoji =
      req.body?.statusEmoji === null
        ? null
        : typeof req.body?.statusEmoji === 'string'
          ? sanitizeDisplayText(req.body.statusEmoji, 16) || null
          : undefined;
    const statusText =
      req.body?.statusText === null
        ? null
        : typeof req.body?.statusText === 'string'
          ? sanitizeDisplayText(req.body.statusText, 80) || null
          : undefined;

    if (displayName && displayName.length < 2) {
      res.status(400).json({ error: 'Nome deve ter pelo menos 2 caracteres.' });
      return;
    }

    const current = db
      .prepare('SELECT display_name, username, bio, avatar_url, banner_url, status_emoji, status_text FROM users WHERE id = ?')
      .get(auth.userId) as {
      display_name: string;
      username: string | null;
      bio: string;
      avatar_url: string | null;
      banner_url: string | null;
      status_emoji: string | null;
      status_text: string | null;
    };

    db.prepare(
      'UPDATE users SET display_name = ?, username = ?, bio = ?, avatar_url = ?, banner_url = ?, status_emoji = ?, status_text = ? WHERE id = ?'
    ).run(
      displayName || current.display_name,
      nextUsername !== undefined ? nextUsername : current.username,
      req.body?.bio !== undefined ? bio : current.bio,
      avatarUrl !== undefined ? avatarUrl : current.avatar_url,
      bannerUrl !== undefined ? bannerUrl : current.banner_url,
      statusEmoji !== undefined ? statusEmoji : current.status_emoji,
      statusText !== undefined ? statusText : current.status_text,
      auth.userId
    );

    const updated = db
      .prepare('SELECT u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about FROM users u LEFT JOIN user_settings us ON us.user_id = u.id WHERE u.id = ?')
      .get(auth.userId) as Record<string, unknown>;

    res.json({ user: mapUserRow(updated, getHub(), true) });
  });

  router.patch('/settings', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const cur = getUserSettings(db, auth.userId);
    const b = req.body || {};

    const next = {
      privacyLastSeen: ['everyone', 'contacts', 'nobody'].includes(b.privacyLastSeen) ? b.privacyLastSeen : cur.privacyLastSeen,
      privacyOnline: ['everyone', 'same_as_last_seen'].includes(b.privacyOnline) ? b.privacyOnline : cur.privacyOnline,
      privacyPhoto: ['everyone', 'contacts', 'nobody'].includes(b.privacyPhoto) ? b.privacyPhoto : cur.privacyPhoto,
      privacyAbout: ['everyone', 'contacts', 'nobody'].includes(b.privacyAbout) ? b.privacyAbout : cur.privacyAbout,
      privacyGroups: ['everyone', 'contacts', 'nobody'].includes(b.privacyGroups) ? b.privacyGroups : cur.privacyGroups,
      privacyStories: ['contacts', 'everyone', 'except', 'only'].includes(b.privacyStories) ? b.privacyStories : cur.privacyStories,
      privacyReadReceipts: typeof b.privacyReadReceipts === 'boolean' ? b.privacyReadReceipts : cur.privacyReadReceipts,
      profileVisibility: ['public', 'private'].includes(b.profileVisibility) ? b.profileVisibility : cur.profileVisibility,
      notificationsEnabled: typeof b.notificationsEnabled === 'boolean' ? b.notificationsEnabled : cur.notificationsEnabled,
      notificationsGroups: typeof b.notificationsGroups === 'boolean' ? b.notificationsGroups : cur.notificationsGroups,
      notificationsCalls: typeof b.notificationsCalls === 'boolean' ? b.notificationsCalls : cur.notificationsCalls,
      notificationsSound: typeof b.notificationsSound === 'boolean' ? b.notificationsSound : cur.notificationsSound,
      notificationsVibration: typeof b.notificationsVibration === 'boolean' ? b.notificationsVibration : cur.notificationsVibration,
      notificationsPreview: typeof b.notificationsPreview === 'boolean' ? b.notificationsPreview : cur.notificationsPreview,
      appTheme: ['dark', 'light', 'auto'].includes(b.appTheme) ? b.appTheme : cur.appTheme,
      accentColor: sanitizeHexColor(b.accentColor, cur.accentColor),
      language: ['pt-BR', 'en-US', 'es-ES', 'fr-FR'].includes(b.language) ? b.language : cur.language,
      fontScale: ['small', 'medium', 'large'].includes(b.fontScale) ? b.fontScale : cur.fontScale,
      highContrast: typeof b.highContrast === 'boolean' ? b.highContrast : cur.highContrast,
      reduceMotion: typeof b.reduceMotion === 'boolean' ? b.reduceMotion : cur.reduceMotion,
      boldText: typeof b.boldText === 'boolean' ? b.boldText : Boolean(cur.boldText),
      largeTouchTargets: typeof b.largeTouchTargets === 'boolean' ? b.largeTouchTargets : Boolean(cur.largeTouchTargets),
      toggleLabels: typeof b.toggleLabels === 'boolean' ? b.toggleLabels : Boolean(cur.toggleLabels),
      enterToSend: typeof b.enterToSend === 'boolean' ? b.enterToSend : cur.enterToSend,
      saveToGallery: typeof b.saveToGallery === 'boolean' ? b.saveToGallery : cur.saveToGallery,
      autoArchiveMuted: typeof b.autoArchiveMuted === 'boolean' ? b.autoArchiveMuted : cur.autoArchiveMuted,
      autoDownloadWifi: typeof b.autoDownloadWifi === 'boolean' ? b.autoDownloadWifi : cur.autoDownloadWifi,
      autoDownloadMobile: typeof b.autoDownloadMobile === 'boolean' ? b.autoDownloadMobile : cur.autoDownloadMobile,
      compressMedia: typeof b.compressMedia === 'boolean' ? b.compressMedia : cur.compressMedia,
      lowDataCalls: typeof b.lowDataCalls === 'boolean' ? b.lowDataCalls : cur.lowDataCalls,
      securityAlerts: typeof b.securityAlerts === 'boolean' ? b.securityAlerts : cur.securityAlerts,
      pinAutoLockMinutes: [0, 1, 5, 15, 30].includes(Number(b.pinAutoLockMinutes))
        ? Number(b.pinAutoLockMinutes)
        : (cur.pinAutoLockMinutes ?? 0),
      e2eePublicKey: typeof b.e2eePublicKey === 'string' && b.e2eePublicKey.length < 1000 ? b.e2eePublicKey : cur.e2eePublicKey,
    };

    db.prepare(`
      UPDATE user_settings
      SET privacy_last_seen = ?, privacy_online = ?, privacy_photo = ?, privacy_about = ?, privacy_groups = ?, privacy_stories = ?,
          privacy_read_receipts = ?, profile_visibility = ?, notifications_enabled = ?, notifications_groups = ?, notifications_calls = ?,
          notifications_sound = ?, notifications_vibration = ?, notifications_preview = ?,
          dark_theme = ?, app_theme = ?, accent_color = ?, language = ?, font_scale = ?, high_contrast = ?, reduce_motion = ?,
          bold_text = ?, large_touch_targets = ?, toggle_labels = ?,
          enter_to_send = ?, save_to_gallery = ?, auto_archive_muted = ?, auto_download_wifi = ?,
          auto_download_mobile = ?, compress_media = ?, low_data_calls = ?, security_alerts = ?, pin_auto_lock_minutes = ?, e2ee_public_key = ?
      WHERE user_id = ?
    `).run(
      next.privacyLastSeen,
      next.privacyOnline,
      next.privacyPhoto,
      next.privacyAbout,
      next.privacyGroups,
      next.privacyStories,
      next.privacyReadReceipts ? 1 : 0,
      next.profileVisibility,
      next.notificationsEnabled ? 1 : 0,
      next.notificationsGroups ? 1 : 0,
      next.notificationsCalls ? 1 : 0,
      next.notificationsSound ? 1 : 0,
      next.notificationsVibration ? 1 : 0,
      next.notificationsPreview ? 1 : 0,
      next.appTheme === 'light' ? 0 : 1,
      next.appTheme,
      next.accentColor,
      next.language,
      next.fontScale,
      next.highContrast ? 1 : 0,
      next.reduceMotion ? 1 : 0,
      next.boldText ? 1 : 0,
      next.largeTouchTargets ? 1 : 0,
      next.toggleLabels ? 1 : 0,
      next.enterToSend ? 1 : 0,
      next.saveToGallery ? 1 : 0,
      next.autoArchiveMuted ? 1 : 0,
      next.autoDownloadWifi ? 1 : 0,
      next.autoDownloadMobile ? 1 : 0,
      next.compressMedia ? 1 : 0,
      next.lowDataCalls ? 1 : 0,
      next.securityAlerts ? 1 : 0,
      next.pinAutoLockMinutes,
      next.e2eePublicKey,
      auth.userId
    );

    res.json({ settings: getUserSettings(db, auth.userId) });
  });

  // ===========================================================================
  // CHAT THEMES & PER-CONVERSATION PREFERENCES (PARTE 3)
  // ===========================================================================
  router.get('/themes', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    res.json({
      globalTheme: getGlobalChatTheme(db, auth.userId),
      chatPreferences: getChatPreferencesMap(db, auth.userId),
    });
  });

  router.put('/themes', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const b = req.body || {};
    const cur = getGlobalChatTheme(db, auth.userId);
    const nowIso = new Date().toISOString();

    const next = {
      wallpaperType: ['none', 'solid', 'minimal', 'image'].includes(b.wallpaperType) ? b.wallpaperType : cur.wallpaperType,
      wallpaperValue: typeof b.wallpaperValue === 'string' ? b.wallpaperValue.slice(0, 300) : cur.wallpaperValue,
      wallpaperOpacity: typeof b.wallpaperOpacity === 'number' ? Math.min(1, Math.max(0.15, b.wallpaperOpacity)) : cur.wallpaperOpacity,
      sentBubbleColor: sanitizeHexColor(b.sentBubbleColor, cur.sentBubbleColor),
      sentTextColor: sanitizeHexColor(b.sentTextColor, cur.sentTextColor),
      receivedBubbleColor: sanitizeHexColor(b.receivedBubbleColor, cur.receivedBubbleColor),
      receivedTextColor: sanitizeHexColor(b.receivedTextColor, cur.receivedTextColor),
      textSize: ['small', 'medium', 'large', 'xlarge'].includes(b.textSize) ? b.textSize : cur.textSize,
      bubbleStyle: ['ios', 'classic', 'compact'].includes(b.bubbleStyle) ? b.bubbleStyle : cur.bubbleStyle,
      themeMode: ['inherit', 'dark', 'light'].includes(b.themeMode) ? b.themeMode : cur.themeMode,
      groupWallpaperType: ['none', 'solid', 'minimal', 'image'].includes(b.groupWallpaperType)
        ? b.groupWallpaperType
        : cur.groupWallpaperType || 'none',
      groupWallpaperValue:
        typeof b.groupWallpaperValue === 'string'
          ? b.groupWallpaperValue.slice(0, 300)
          : cur.groupWallpaperValue || '#000000',
    };

    db.transaction(() => {
      db.prepare(`
        INSERT INTO chat_themes (
          user_id, wallpaper_type, wallpaper_value, wallpaper_opacity,
          sent_bubble_color, sent_text_color, received_bubble_color, received_text_color,
          text_size, bubble_style, theme_mode, group_wallpaper_type, group_wallpaper_value, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
          group_wallpaper_type = excluded.group_wallpaper_type,
          group_wallpaper_value = excluded.group_wallpaper_value,
          updated_at = excluded.updated_at
      `).run(
        auth.userId,
        next.wallpaperType,
        next.wallpaperValue,
        next.wallpaperOpacity,
        next.sentBubbleColor,
        next.sentTextColor,
        next.receivedBubbleColor,
        next.receivedTextColor,
        next.textSize,
        next.bubbleStyle,
        next.themeMode,
        next.groupWallpaperType,
        next.groupWallpaperValue,
        nowIso
      );

      if (b.applyToAll === true) {
        db.prepare('DELETE FROM chat_preferences WHERE user_id = ?').run(auth.userId);
      }
    })();

    res.json({
      globalTheme: getGlobalChatTheme(db, auth.userId),
      chatPreferences: getChatPreferencesMap(db, auth.userId),
    });
  });

  router.post('/themes/reset', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const conversationId = typeof req.body?.conversationId === 'string' ? req.body.conversationId : null;
    if (conversationId) {
      db.prepare('DELETE FROM chat_preferences WHERE user_id = ? AND conversation_id = ?').run(auth.userId, conversationId);
    } else {
      db.transaction(() => {
        db.prepare('DELETE FROM chat_themes WHERE user_id = ?').run(auth.userId);
        db.prepare('DELETE FROM chat_preferences WHERE user_id = ?').run(auth.userId);
        db.prepare('INSERT INTO chat_themes (user_id, updated_at) VALUES (?, ?)').run(auth.userId, new Date().toISOString());
      })();
    }

    res.json({
      globalTheme: getGlobalChatTheme(db, auth.userId),
      chatPreferences: getChatPreferencesMap(db, auth.userId),
    });
  });

  router.put('/themes/:conversationId', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const conversationId = String(req.params.conversationId);
    const isMember = db
      .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(conversationId, auth.userId);
    if (!isMember) {
      res.status(403).json({ error: 'Conversa não encontrada ou sem acesso.' });
      return;
    }

    const b = req.body || {};
    const existing = getChatPreferencesMap(db, auth.userId)[conversationId] || getGlobalChatTheme(db, auth.userId) || DEFAULT_CHAT_THEME;
    const nowIso = new Date().toISOString();

    const next = {
      wallpaperType: ['none', 'solid', 'minimal', 'image'].includes(b.wallpaperType) ? b.wallpaperType : existing.wallpaperType,
      wallpaperValue: typeof b.wallpaperValue === 'string' ? b.wallpaperValue.slice(0, 300) : existing.wallpaperValue,
      wallpaperOpacity: typeof b.wallpaperOpacity === 'number' ? Math.min(1, Math.max(0.15, b.wallpaperOpacity)) : existing.wallpaperOpacity,
      sentBubbleColor: sanitizeHexColor(b.sentBubbleColor, existing.sentBubbleColor),
      sentTextColor: sanitizeHexColor(b.sentTextColor, existing.sentTextColor),
      receivedBubbleColor: sanitizeHexColor(b.receivedBubbleColor, existing.receivedBubbleColor),
      receivedTextColor: sanitizeHexColor(b.receivedTextColor, existing.receivedTextColor),
      textSize: ['small', 'medium', 'large', 'xlarge'].includes(b.textSize) ? b.textSize : existing.textSize,
      bubbleStyle: ['ios', 'classic', 'compact'].includes(b.bubbleStyle) ? b.bubbleStyle : existing.bubbleStyle,
      themeMode: ['inherit', 'dark', 'light'].includes(b.themeMode) ? b.themeMode : existing.themeMode,
    };

    db.prepare(`
      INSERT INTO chat_preferences (
        user_id, conversation_id, wallpaper_type, wallpaper_value, wallpaper_opacity,
        sent_bubble_color, sent_text_color, received_bubble_color, received_text_color,
        text_size, bubble_style, theme_mode, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, conversation_id) DO UPDATE SET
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
      conversationId,
      next.wallpaperType,
      next.wallpaperValue,
      next.wallpaperOpacity,
      next.sentBubbleColor,
      next.sentTextColor,
      next.receivedBubbleColor,
      next.receivedTextColor,
      next.textSize,
      next.bubbleStyle,
      next.themeMode,
      nowIso
    );

    res.json({
      globalTheme: getGlobalChatTheme(db, auth.userId),
      chatPreferences: getChatPreferencesMap(db, auth.userId),
    });
  });

  // ===========================================================================
  // STORAGE STATS & CLEANUP
  // ===========================================================================
  router.get('/storage', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const mediaRows = db
      .prepare(`
        SELECT m.type, COALESCE(m.media_size, 0) AS sz
        FROM messages m
        JOIN conversation_participants cp ON cp.conversation_id = m.conversation_id AND cp.user_id = ?
        WHERE m.is_deleted = 0
      `)
      .all(auth.userId) as Array<{ type: string; sz: number }>;

    let imagesBytes = 0;
    let videosBytes = 0;
    let audioBytes = 0;
    let filesBytes = 0;
    for (const r of mediaRows) {
      if (r.type === 'image' || r.type === 'gif') imagesBytes += r.sz;
      else if (r.type === 'video') videosBytes += r.sz;
      else if (r.type === 'audio') audioBytes += r.sz;
      else if (r.type === 'file') filesBytes += r.sz;
    }

    const storiesCount = (
      db.prepare('SELECT COUNT(*) AS cnt FROM stories WHERE user_id = ?').get(auth.userId) as { cnt: number }
    ).cnt;
    const archivedCount = (
      db
        .prepare('SELECT COUNT(*) AS cnt FROM conversation_participants WHERE user_id = ? AND is_archived = 1')
        .get(auth.userId) as { cnt: number }
    ).cnt;

    res.json({
      totalBytes: imagesBytes + videosBytes + audioBytes + filesBytes,
      imagesBytes,
      videosBytes,
      audioBytes,
      filesBytes,
      messagesCount: mediaRows.length,
      storiesCount,
      archivedCount,
    });
  });

  router.post('/storage/clear-archived', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    db.prepare('DELETE FROM conversation_participants WHERE user_id = ? AND is_archived = 1').run(auth.userId);
    res.json({ ok: true });
  });

  router.get('/account/export', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const userRow = db
      .prepare('SELECT id, incon_id, email, display_name, bio, avatar_url, is_guest, created_at FROM users WHERE id = ?')
      .get(auth.userId);
    const settings = getUserSettings(db, auth.userId);
    const globalTheme = getGlobalChatTheme(db, auth.userId);
    const chatPreferences = getChatPreferencesMap(db, auth.userId);
    const contacts = db
      .prepare(`
        SELECT u.incon_id, u.display_name, c.is_favorite, c.nickname, c.created_at
        FROM contacts c JOIN users u ON u.id = c.contact_user_id WHERE c.user_id = ?
      `)
      .all(auth.userId);
    const conversations = getUserConversations(db, auth.userId, getHub());
    const messages = db
      .prepare(`
        SELECT m.id, m.conversation_id, m.type, m.content, m.created_at
        FROM messages m
        JOIN conversation_participants cp ON cp.conversation_id = m.conversation_id
        WHERE cp.user_id = ?
        ORDER BY m.created_at DESC
        LIMIT 2000
      `)
      .all(auth.userId);
    const calls = getUserCalls(db, auth.userId, getHub());

    res.setHeader('Content-Disposition', `attachment; filename="inconchat-export-${auth.inconId}.json"`);
    res.json({
      exportedAt: new Date().toISOString(),
      user: userRow,
      settings,
      globalTheme,
      chatPreferences,
      contacts,
      conversations,
      messages,
      calls,
    });
  });

  router.delete('/account', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    if (!auth.isGuest) {
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(auth.userId) as
        | { password_hash: string }
        | undefined;
      if (!row || !verifyPassword(password, row.password_hash)) {
        res.status(403).json({ error: 'Confirme sua senha atual para excluir a conta.' });
        return;
      }
    }

    if (auth.isGuest) {
      cleanupGuestSandbox(db, auth.userId);
    } else {
      db.prepare('DELETE FROM users WHERE id = ?').run(auth.userId);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // ===========================================================================
  // CONTACTS, INCONID SEARCH, REQUESTS & BLOCKS
  // ===========================================================================
  router.get('/users/search', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const q = sanitizeDisplayText(req.query.q, 80);
    if (q.length < 2) {
      res.json({ users: [] });
      return;
    }

    const pattern = `%${q}%`;
    const cleanExactHandle = q.replace(/^@/, '');
    const cleanHandle = `%${cleanExactHandle}%`;
    const contactSet = getViewerContactIds(db, auth.userId);
    const rows = db
      .prepare(`
        SELECT u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about
        FROM users u
        LEFT JOIN user_settings us ON us.user_id = u.id
        WHERE u.id != ?
          AND u.is_guest = ?
          AND (? = 0 OR u.guest_owner_id = ?)
          AND (UPPER(u.incon_id) LIKE UPPER(?) OR LOWER(u.display_name) LIKE LOWER(?) OR LOWER(COALESCE(u.username, '')) LIKE LOWER(?))
          AND (
            COALESCE(us.profile_visibility, 'public') = 'public'
            OR EXISTS (SELECT 1 FROM contacts c WHERE c.user_id = ? AND c.contact_user_id = u.id)
            OR UPPER(u.incon_id) = UPPER(?)
            OR LOWER(COALESCE(u.username, '')) = LOWER(?)
          )
          AND NOT EXISTS (
            SELECT 1 FROM blocks b
            WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
               OR (b.blocker_id = u.id AND b.blocked_id = ?)
          )
        LIMIT 25
      `)
      .all(
        auth.userId,
        auth.isGuest ? 1 : 0,
        auth.isGuest ? 1 : 0,
        auth.userId,
        pattern,
        pattern,
        cleanHandle,
        auth.userId,
        q,
        cleanExactHandle,
        auth.userId,
        auth.userId
      ) as Array<Record<string, unknown>>;

    res.json({
      users: rows.map((r) => mapUserRow(r, getHub(), false, contactSet.has(String(r.id)))),
    });
  });

  router.get('/users/:id/profile', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const targetId = String(req.params.id);

    const row = db
      .prepare(`
        SELECT u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about, us.profile_visibility
        FROM users u
        LEFT JOIN user_settings us ON us.user_id = u.id
        WHERE u.id = ?
      `)
      .get(targetId) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Usuário não encontrado.' });
      return;
    }

    const isSelf = targetId === auth.userId;
    if (!isSelf) {
      const targetIsGuest = Number(row.is_guest) === 1;
      if (auth.isGuest !== targetIsGuest || (auth.isGuest && row.guest_owner_id !== auth.userId)) {
        res.status(403).json({ error: 'Perfil indisponível neste modo.' });
        return;
      }
      const blockedByOther = db
        .prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?')
        .get(targetId, auth.userId);
      if (blockedByOther) {
        res.status(403).json({ error: 'Perfil indisponível.' });
        return;
      }
    }

    const isContact = Boolean(
      db.prepare('SELECT 1 FROM contacts WHERE user_id = ? AND contact_user_id = ?').get(auth.userId, targetId)
    );
    const isBlocked = Boolean(
      db.prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?').get(auth.userId, targetId)
    );
    const pendingReq = db
      .prepare(`
        SELECT id, sender_id, receiver_id
        FROM contact_requests
        WHERE ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
          AND status = 'pending'
        LIMIT 1
      `)
      .get(auth.userId, targetId, targetId, auth.userId) as
      | { id: string; sender_id: string; receiver_id: string }
      | undefined;

    let requestStatus: 'none' | 'sent' | 'received' = 'none';
    if (pendingReq) {
      requestStatus = pendingReq.sender_id === auth.userId ? 'sent' : 'received';
    }

    const isPrivateProfile = !isSelf && !isContact && row.profile_visibility === 'private';
    const userObj = mapUserRow(row, getHub(), isSelf, isContact);
    if (isPrivateProfile) {
      userObj.bio = '';
      userObj.bannerUrl = null;
      userObj.statusEmoji = null;
      userObj.statusText = null;
      userObj.lastSeenAt = null;
    }

    res.json({
      user: userObj,
      isContact,
      isBlocked,
      isPrivateProfile,
      requestStatus,
      requestId: pendingReq?.id || null,
    });
  });

  router.get('/contacts', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const hub = getHub();
    const contactSet = getViewerContactIds(db, auth.userId);

    const contactRows = db
      .prepare(`
        SELECT c.is_favorite, c.nickname, c.created_at AS contact_created_at,
               u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about
        FROM contacts c
        JOIN users u ON u.id = c.contact_user_id
        LEFT JOIN user_settings us ON us.user_id = u.id
        WHERE c.user_id = ?
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = ? AND b.blocked_id = u.id)
        ORDER BY c.is_favorite DESC, u.display_name ASC
      `)
      .all(auth.userId, auth.userId) as Array<Record<string, unknown>>;

    const reqRows = db
      .prepare(`
        SELECT cr.*,
               s.id AS s_id, s.incon_id AS s_incon_id, s.username AS s_username, s.display_name AS s_display_name, s.bio AS s_bio, s.avatar_url AS s_avatar_url, s.is_guest AS s_is_guest, s.last_seen_at AS s_last_seen_at, s.created_at AS s_created_at,
               sus.privacy_last_seen AS s_privacy_last_seen, sus.privacy_online AS s_privacy_online, sus.privacy_photo AS s_privacy_photo, sus.privacy_about AS s_privacy_about,
               r.id AS r_id, r.incon_id AS r_incon_id, r.username AS r_username, r.display_name AS r_display_name, r.bio AS r_bio, r.avatar_url AS r_avatar_url, r.is_guest AS r_is_guest, r.last_seen_at AS r_last_seen_at, r.created_at AS r_created_at,
               rus.privacy_last_seen AS r_privacy_last_seen, rus.privacy_online AS r_privacy_online, rus.privacy_photo AS r_privacy_photo, rus.privacy_about AS r_privacy_about
        FROM contact_requests cr
        JOIN users s ON s.id = cr.sender_id
        LEFT JOIN user_settings sus ON sus.user_id = s.id
        JOIN users r ON r.id = cr.receiver_id
        LEFT JOIN user_settings rus ON rus.user_id = r.id
        WHERE (cr.sender_id = ? OR cr.receiver_id = ?) AND cr.status = 'pending'
        ORDER BY cr.created_at DESC
      `)
      .all(auth.userId, auth.userId) as Array<Record<string, unknown>>;

    const blockedRows = db
      .prepare(`
        SELECT u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about, b.created_at AS blocked_at
        FROM blocks b
        JOIN users u ON u.id = b.blocked_id
        LEFT JOIN user_settings us ON us.user_id = u.id
        WHERE b.blocker_id = ?
        ORDER BY b.created_at DESC
      `)
      .all(auth.userId) as Array<Record<string, unknown>>;

    res.json({
      contacts: contactRows.map((row) => ({
        user: mapUserRow(row, hub, false, true),
        isFavorite: Number(row.is_favorite) === 1,
        nickname: row.nickname ? String(row.nickname) : null,
        createdAt: String(row.contact_created_at),
      })),
      requests: reqRows.map((row) => ({
        id: String(row.id),
        sender: mapUserRow(
          {
            id: row.s_id,
            incon_id: row.s_incon_id,
            username: row.s_username,
            display_name: row.s_display_name,
            bio: row.s_bio,
            avatar_url: row.s_avatar_url,
            is_guest: row.s_is_guest,
            last_seen_at: row.s_last_seen_at,
            created_at: row.s_created_at,
            privacy_last_seen: row.s_privacy_last_seen,
            privacy_online: row.s_privacy_online,
            privacy_photo: row.s_privacy_photo,
            privacy_about: row.s_privacy_about,
          },
          hub,
          String(row.s_id) === auth.userId,
          contactSet.has(String(row.s_id))
        ),
        receiver: mapUserRow(
          {
            id: row.r_id,
            incon_id: row.r_incon_id,
            username: row.r_username,
            display_name: row.r_display_name,
            bio: row.r_bio,
            avatar_url: row.r_avatar_url,
            is_guest: row.r_is_guest,
            last_seen_at: row.r_last_seen_at,
            created_at: row.r_created_at,
            privacy_last_seen: row.r_privacy_last_seen,
            privacy_online: row.r_privacy_online,
            privacy_photo: row.r_privacy_photo,
            privacy_about: row.r_privacy_about,
          },
          hub,
          String(row.r_id) === auth.userId,
          contactSet.has(String(row.r_id))
        ),
        status: String(row.status),
        message: String(row.message || ''),
        createdAt: String(row.created_at),
      })),
      blocked: blockedRows.map((r) => mapUserRow(r, undefined, false, false)),
    });
  });

  router.post('/contacts/request', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const targetUserIdInput = sanitizeDisplayText(req.body?.targetUserId, 80);
    const inconIdInput = sanitizeDisplayText(req.body?.inconId, 40).toUpperCase();
    const message = sanitizeDisplayText(req.body?.message, 140);

    const target = (
      targetUserIdInput
        ? db.prepare('SELECT id, is_guest, guest_owner_id, display_name FROM users WHERE id = ?').get(targetUserIdInput)
        : db.prepare('SELECT id, is_guest, guest_owner_id, display_name FROM users WHERE UPPER(incon_id) = ?').get(inconIdInput)
    ) as { id: string; is_guest: number; guest_owner_id: string | null; display_name: string } | undefined;

    if (!target || target.id === auth.userId) {
      res.status(404).json({ error: 'Usuário INCONID não encontrado.' });
      return;
    }

    if (auth.isGuest !== (target.is_guest === 1) || (auth.isGuest && target.guest_owner_id !== auth.userId)) {
      res.status(403).json({ error: 'Não é possível conectar contas entre modos diferentes.' });
      return;
    }

    const blocked = db
      .prepare('SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)')
      .get(auth.userId, target.id, target.id, auth.userId);
    if (blocked) {
      res.status(403).json({ error: 'Usuário indisponível.' });
      return;
    }

    const alreadyContact = db
      .prepare('SELECT 1 FROM contacts WHERE user_id = ? AND contact_user_id = ?')
      .get(auth.userId, target.id);
    if (alreadyContact) {
      res.status(409).json({ error: 'Este usuário já está na sua lista de contatos.' });
      return;
    }

    const existingReq = db
      .prepare(`
        SELECT id FROM contact_requests
        WHERE ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
          AND status = 'pending'
      `)
      .get(auth.userId, target.id, target.id, auth.userId);
    if (existingReq) {
      res.status(409).json({ error: 'Já existe uma solicitação pendente entre vocês.' });
      return;
    }

    const reqId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    db.prepare(`
      INSERT INTO contact_requests (id, sender_id, receiver_id, status, message, created_at, updated_at)
      VALUES (?, ?, ?, 'pending', ?, ?, ?)
    `).run(reqId, auth.userId, target.id, message, nowIso, nowIso);

    db.prepare(`
      INSERT INTO notifications (id, user_id, type, title, body, ref_id, created_at)
      VALUES (?, ?, 'contact_request', ?, ?, ?, ?)
    `).run(crypto.randomUUID(), target.id, 'Nova solicitação de contato', `${auth.displayName} quer se conectar com você.`, reqId, nowIso);

    getHub()?.sendToUser(target.id, 'contact:request', { requestId: reqId, fromUserId: auth.userId, fromName: auth.displayName });

    res.status(201).json({ id: reqId, status: 'pending' });
  });

  router.post('/contacts/requests/:id/respond', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const reqId = String(req.params.id);
    const action = req.body?.action === 'accept' ? 'accept' : req.body?.action === 'decline' ? 'decline' : null;
    if (!action) {
      res.status(400).json({ error: 'Ação inválida.' });
      return;
    }

    const row = db
      .prepare(`SELECT * FROM contact_requests WHERE id = ? AND receiver_id = ? AND status = 'pending'`)
      .get(reqId, auth.userId) as { id: string; sender_id: string; receiver_id: string } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Solicitação não encontrada.' });
      return;
    }

    const nowIso = new Date().toISOString();
    if (action === 'decline') {
      db.prepare(`UPDATE contact_requests SET status = 'declined', updated_at = ? WHERE id = ?`).run(nowIso, reqId);
      res.json({ status: 'declined' });
      return;
    }

    db.transaction(() => {
      db.prepare(`UPDATE contact_requests SET status = 'accepted', updated_at = ? WHERE id = ?`).run(nowIso, reqId);
      db.prepare(`INSERT OR IGNORE INTO contacts (user_id, contact_user_id, created_at) VALUES (?, ?, ?)`).run(
        auth.userId,
        row.sender_id,
        nowIso
      );
      db.prepare(`INSERT OR IGNORE INTO contacts (user_id, contact_user_id, created_at) VALUES (?, ?, ?)`).run(
        row.sender_id,
        auth.userId,
        nowIso
      );
    })();

    getHub()?.sendToUser(row.sender_id, 'contact:accepted', { userId: auth.userId, displayName: auth.displayName });
    res.json({ status: 'accepted' });
  });

  router.delete('/contacts/requests/:id', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const reqId = String(req.params.id);
    const info = db
      .prepare(`DELETE FROM contact_requests WHERE id = ? AND sender_id = ? AND status = 'pending'`)
      .run(reqId, auth.userId);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Solicitação pendente não encontrada.' });
      return;
    }
    res.json({ ok: true });
  });

  router.patch('/contacts/:contactId', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const contactId = String(req.params.contactId);
    const isFavorite = typeof req.body?.isFavorite === 'boolean' ? (req.body.isFavorite ? 1 : 0) : undefined;
    const nickname = req.body?.nickname !== undefined ? sanitizeDisplayText(req.body.nickname, 60) : undefined;

    const existing = db
      .prepare('SELECT is_favorite, nickname FROM contacts WHERE user_id = ? AND contact_user_id = ?')
      .get(auth.userId, contactId) as { is_favorite: number; nickname: string | null } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Contato não encontrado.' });
      return;
    }

    db.prepare('UPDATE contacts SET is_favorite = ?, nickname = ? WHERE user_id = ? AND contact_user_id = ?').run(
      isFavorite !== undefined ? isFavorite : existing.is_favorite,
      nickname !== undefined ? nickname || null : existing.nickname,
      auth.userId,
      contactId
    );
    res.json({ ok: true });
  });

  router.delete('/contacts/:contactId', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const contactId = String(req.params.contactId);
    db.prepare('DELETE FROM contacts WHERE (user_id = ? AND contact_user_id = ?) OR (user_id = ? AND contact_user_id = ?)').run(
      auth.userId,
      contactId,
      contactId,
      auth.userId
    );
    res.json({ ok: true });
  });

  router.post('/blocks', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const targetUserId = sanitizeDisplayText(req.body?.targetUserId, 80);
    if (!targetUserId || targetUserId === auth.userId) {
      res.status(400).json({ error: 'Usuário inválido.' });
      return;
    }
    db.prepare('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)').run(
      auth.userId,
      targetUserId,
      new Date().toISOString()
    );
    res.json({ ok: true });
  });

  router.delete('/blocks/:targetUserId', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(auth.userId, String(req.params.targetUserId));
    res.json({ ok: true });
  });

  router.post('/reports', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const targetUserId = sanitizeDisplayText(req.body?.targetUserId, 80);
    const conversationId =
      typeof req.body?.conversationId === 'string' && req.body.conversationId.trim()
        ? req.body.conversationId.trim()
        : null;
    const reason = sanitizeDisplayText(req.body?.reason, 80);
    const details = sanitizeDisplayText(req.body?.details, 500);

    if (!targetUserId || targetUserId === auth.userId) {
      res.status(400).json({ error: 'Usuário alvo inválido.' });
      return;
    }
    if (!reason || reason.length < 3) {
      res.status(400).json({ error: 'Informe um motivo válido para a denúncia.' });
      return;
    }

    const target = db.prepare('SELECT id FROM users WHERE id = ?').get(targetUserId);
    if (!target) {
      res.status(404).json({ error: 'Usuário não encontrado.' });
      return;
    }

    if (conversationId) {
      const isMember = db
        .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
        .get(conversationId, auth.userId);
      if (!isMember) {
        res.status(403).json({ error: 'Conversa inválida para denúncia.' });
        return;
      }
    }

    const reportId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO user_reports (id, reporter_id, target_user_id, conversation_id, reason, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(reportId, auth.userId, targetUserId, conversationId, reason, details, nowIso);

    logAuditEvent(db, 'user.report', auth.userId, { reportId, targetUserId, conversationId, reason }, req.ip);
    res.status(201).json({ ok: true, id: reportId });
  });

  // ===========================================================================
  // CONVERSATIONS, BATCH ARCHIVE/MUTE/FAVORITE & GROUPS
  // ===========================================================================
  router.get('/conversations', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    res.json({ conversations: getUserConversations(db, auth.userId, getHub()) });
  });

  router.post('/conversations/batch', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const ids: string[] = Array.isArray(req.body?.conversationIds) ? req.body.conversationIds.map(String) : [];
    const action = typeof req.body?.action === 'string' ? req.body.action : '';

    if (ids.length === 0) {
      res.status(400).json({ error: 'Selecione pelo menos uma conversa.' });
      return;
    }

    db.transaction(() => {
      for (const convId of ids) {
        if (action === 'archive') {
          db.prepare('UPDATE conversation_participants SET is_archived = 1 WHERE conversation_id = ? AND user_id = ?').run(convId, auth.userId);
        } else if (action === 'unarchive') {
          db.prepare('UPDATE conversation_participants SET is_archived = 0 WHERE conversation_id = ? AND user_id = ?').run(convId, auth.userId);
        } else if (action === 'mute') {
          db.prepare('UPDATE conversation_participants SET is_muted = 1, muted_until = NULL WHERE conversation_id = ? AND user_id = ?').run(convId, auth.userId);
        } else if (action === 'unmute') {
          db.prepare('UPDATE conversation_participants SET is_muted = 0, muted_until = NULL WHERE conversation_id = ? AND user_id = ?').run(convId, auth.userId);
        } else if (action === 'favorite') {
          db.prepare('UPDATE conversation_participants SET is_favorite = 1 WHERE conversation_id = ? AND user_id = ?').run(convId, auth.userId);
        } else if (action === 'unfavorite') {
          db.prepare('UPDATE conversation_participants SET is_favorite = 0 WHERE conversation_id = ? AND user_id = ?').run(convId, auth.userId);
        } else if (action === 'pin') {
          db.prepare('UPDATE conversation_participants SET is_pinned = 1 WHERE conversation_id = ? AND user_id = ?').run(convId, auth.userId);
        } else if (action === 'unpin') {
          db.prepare('UPDATE conversation_participants SET is_pinned = 0 WHERE conversation_id = ? AND user_id = ?').run(convId, auth.userId);
        } else if (action === 'unread') {
          db.prepare('UPDATE conversation_participants SET is_marked_unread = 1 WHERE conversation_id = ? AND user_id = ?').run(convId, auth.userId);
        } else if (action === 'read') {
          const nowIso = new Date().toISOString();
          db.prepare('UPDATE conversation_participants SET is_marked_unread = 0 WHERE conversation_id = ? AND user_id = ?').run(convId, auth.userId);
          db.prepare(`
            INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at)
            SELECT m.id, ?, COALESCE(mr.delivered_at, ?), ?
            FROM messages m
            LEFT JOIN message_receipts mr ON mr.message_id = m.id AND mr.user_id = ?
            WHERE m.conversation_id = ? AND m.sender_id != ? AND mr.read_at IS NULL
            ON CONFLICT(message_id, user_id) DO UPDATE SET read_at = excluded.read_at
          `).run(auth.userId, nowIso, nowIso, auth.userId, convId, auth.userId);
        } else if (action === 'leave') {
          db.prepare('DELETE FROM conversation_participants WHERE conversation_id = ? AND user_id = ?').run(convId, auth.userId);
        }
      }
    })();

    res.json({ conversations: getUserConversations(db, auth.userId, getHub()) });
  });

  router.post('/conversations/direct', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const targetUserId = sanitizeDisplayText(req.body?.targetUserId, 80);

    const target = db
      .prepare('SELECT id, is_guest, guest_owner_id FROM users WHERE id = ?')
      .get(targetUserId) as { id: string; is_guest: number; guest_owner_id: string | null } | undefined;

    if (!target || target.id === auth.userId) {
      res.status(404).json({ error: 'Destinatário não encontrado.' });
      return;
    }
    if (auth.isGuest !== (target.is_guest === 1) || (auth.isGuest && target.guest_owner_id !== auth.userId)) {
      res.status(403).json({ error: 'Conversa não permitida entre contas isoladas.' });
      return;
    }

    const blocked = db
      .prepare('SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)')
      .get(auth.userId, target.id, target.id, auth.userId);
    if (blocked) {
      res.status(403).json({ error: 'Conversa bloqueada.' });
      return;
    }

    const existing = db
      .prepare(`
        SELECT c.id
        FROM conversations c
        JOIN conversation_participants p1 ON p1.conversation_id = c.id AND p1.user_id = ?
        JOIN conversation_participants p2 ON p2.conversation_id = c.id AND p2.user_id = ?
        WHERE c.type = 'direct'
        LIMIT 1
      `)
      .get(auth.userId, target.id) as { id: string } | undefined;

    if (existing) {
      db.prepare('UPDATE conversation_participants SET is_hidden_for_user = 0 WHERE conversation_id = ? AND user_id = ?').run(
        existing.id,
        auth.userId
      );
      const conv = getUserConversations(db, auth.userId, getHub()).find((c) => c.id === existing.id);
      res.json({ conversation: conv });
      return;
    }

    const convId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    db.transaction(() => {
      db.prepare(`INSERT INTO conversations (id, type, created_by, created_at, updated_at) VALUES (?, 'direct', ?, ?, ?)`).run(
        convId,
        auth.userId,
        nowIso,
        nowIso
      );
      db.prepare(`INSERT INTO conversation_participants (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`).run(
        convId,
        auth.userId,
        nowIso
      );
      db.prepare(`INSERT INTO conversation_participants (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`).run(
        convId,
        target.id,
        nowIso
      );
    })();

    const conv = getUserConversations(db, auth.userId, getHub()).find((c) => c.id === convId);
    res.status(201).json({ conversation: conv });
  });

  router.post('/conversations/group', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const title = sanitizeDisplayText(req.body?.title, 80);
    const description = sanitizeDisplayText(req.body?.description, 240);
    const avatarUrl =
      typeof req.body?.avatarUrl === 'string' && req.body.avatarUrl.startsWith('/api/uploads/')
        ? req.body.avatarUrl
        : null;
    const memberIds: string[] = Array.isArray(req.body?.memberIds) ? req.body.memberIds.map(String) : [];

    if (!title || title.length < 2) {
      res.status(400).json({ error: 'Informe um nome para o grupo.' });
      return;
    }

    const convId = crypto.randomUUID();
    const inviteCode = `INC-GRP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const nowIso = new Date().toISOString();

    const validMembers = memberIds.filter((uid) => {
      if (uid === auth.userId) return false;
      const u = db
        .prepare(`
          SELECT u.id, u.is_guest, u.guest_owner_id, COALESCE(us.privacy_groups, 'everyone') AS privacy_groups
          FROM users u
          LEFT JOIN user_settings us ON us.user_id = u.id
          WHERE u.id = ?
        `)
        .get(uid) as
        | { id: string; is_guest: number; guest_owner_id: string | null; privacy_groups: string }
        | undefined;
      if (!u) return false;
      if (auth.isGuest !== (u.is_guest === 1)) return false;
      if (auth.isGuest && u.guest_owner_id !== auth.userId) return false;
      if (u.privacy_groups === 'nobody') return false;
      if (u.privacy_groups === 'contacts') {
        const isContact = db.prepare('SELECT 1 FROM contacts WHERE user_id = ? AND contact_user_id = ?').get(u.id, auth.userId);
        if (!isContact) return false;
      }
      return true;
    });

    const isLockedForAnnouncements =
      req.body?.permissions?.sendMessages === 'admins' || Boolean(req.body?.lockedForAnnouncements);
    const permSend = isLockedForAnnouncements ? 'admins' : 'all';
    const permMedia = isLockedForAnnouncements ? 'admins' : 'all';
    const rawPrivacy = req.body?.privacy;
    const requireJoinApproval =
      rawPrivacy === 'private' || Boolean(req.body?.permissions?.requireJoinApproval);
    const groupPrivacy: 'public' | 'private' | 'closed' =
      rawPrivacy === 'closed' ? 'closed' : requireJoinApproval ? 'private' : 'public';
    const communityId = typeof req.body?.communityId === 'string' ? req.body.communityId : null;

    if (communityId) {
      const commMembership = db
        .prepare('SELECT role FROM community_members WHERE community_id = ? AND user_id = ?')
        .get(communityId, auth.userId) as { role: string } | undefined;
      if (!commMembership || (commMembership.role !== 'owner' && commMembership.role !== 'admin')) {
        res.status(403).json({ error: 'Apenas proprietário ou administradores da comunidade podem criar grupos nela.' });
        return;
      }
    }

    db.transaction(() => {
      db.prepare(`
        INSERT INTO conversations (
          id, type, title, description, privacy, avatar_url, invite_code, created_by, created_at, updated_at,
          perm_send_messages, perm_send_media, require_join_approval
        )
        VALUES (?, 'group', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        convId,
        title,
        description,
        groupPrivacy,
        avatarUrl,
        inviteCode,
        auth.userId,
        nowIso,
        nowIso,
        permSend,
        permMedia,
        requireJoinApproval ? 1 : 0
      );

      if (communityId) {
        db.prepare('INSERT OR IGNORE INTO community_groups (community_id, conversation_id, added_at) VALUES (?, ?, ?)').run(
          communityId,
          convId,
          nowIso
        );
        db.prepare('UPDATE communities SET updated_at = ? WHERE id = ?').run(nowIso, communityId);
      }

      db.prepare(`
        INSERT INTO conversation_participants (conversation_id, user_id, role, joined_at)
        VALUES (?, ?, 'owner', ?)
      `).run(convId, auth.userId, nowIso);

      for (const uid of validMembers) {
        db.prepare(`
          INSERT OR IGNORE INTO conversation_participants (conversation_id, user_id, role, joined_at)
          VALUES (?, ?, 'member', ?)
        `).run(convId, uid, nowIso);

        db.prepare(`
          INSERT INTO notifications (id, user_id, type, title, body, ref_id, created_at)
          VALUES (?, ?, 'group_join', ?, ?, ?, ?)
        `).run(crypto.randomUUID(), uid, 'Adicionado a um grupo', `${auth.displayName} adicionou você ao grupo "${title}"`, convId, nowIso);
      }

      db.prepare(`
        INSERT INTO group_audit_logs (id, conversation_id, actor_id, actor_name, action, details, created_at)
        VALUES (?, ?, ?, ?, 'group_created', ?, ?)
      `).run(crypto.randomUUID(), convId, auth.userId, auth.displayName, `Grupo "${title}" criado`, nowIso);

      db.prepare(`
        INSERT INTO messages (id, conversation_id, sender_id, type, content, created_at)
        VALUES (?, ?, ?, 'system', ?, ?)
      `).run(crypto.randomUUID(), convId, auth.userId, `${auth.displayName} criou o grupo "${title}"`, nowIso);
    })();

    const conv = getUserConversations(db, auth.userId, getHub()).find((c) => c.id === convId);
    getHub()?.broadcastToConversation(convId, 'conversation:created', conv, auth.userId);
    res.status(201).json({ conversation: conv });
  });

  router.post('/conversations/join/:inviteCode', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const code = sanitizeDisplayText(req.params.inviteCode, 40).toUpperCase();
    const group = db
      .prepare(`
        SELECT c.*, u.is_guest AS creator_guest
        FROM conversations c
        LEFT JOIN users u ON u.id = c.created_by
        WHERE UPPER(c.invite_code) = ? AND c.type = 'group'
      `)
      .get(code) as
      | {
          id: string;
          title: string;
          creator_guest: number | null;
          require_join_approval: number | null;
          privacy: string | null;
          invite_expires_at: string | null;
        }
      | undefined;

    if (!group) {
      res.status(404).json({ error: 'Link de convite inválido ou expirado.' });
      return;
    }
    if (auth.isGuest !== (group.creator_guest === 1)) {
      res.status(403).json({ error: 'Convite indisponível neste modo.' });
      return;
    }
    if (group.privacy === 'closed') {
      res.status(403).json({ error: 'Este grupo é fechado e não aceita novos membros por convite.' });
      return;
    }

    const nowIso = new Date().toISOString();
    if (group.invite_expires_at && group.invite_expires_at <= nowIso) {
      res.status(410).json({ error: 'Este link de convite expirou. Peça um novo convite a um administrador.' });
      return;
    }

    const isBanned = db
      .prepare('SELECT 1 FROM group_bans WHERE conversation_id = ? AND user_id = ?')
      .get(group.id, auth.userId);
    if (isBanned) {
      res.status(403).json({ error: 'Você foi banido deste grupo e não pode entrar novamente.' });
      return;
    }

    const alreadyMember = db
      .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(group.id, auth.userId);

    if (!alreadyMember && (group.privacy === 'private' || Number(group.require_join_approval ?? 0) === 1)) {
      db.prepare(`
        INSERT INTO group_join_requests (id, conversation_id, user_id, status, created_at, updated_at)
        VALUES (?, ?, ?, 'pending', ?, ?)
        ON CONFLICT(conversation_id, user_id) DO UPDATE SET status = 'pending', updated_at = excluded.updated_at
      `).run(crypto.randomUUID(), group.id, auth.userId, nowIso, nowIso);

      const admins = db
        .prepare(`SELECT user_id FROM conversation_participants WHERE conversation_id = ? AND role IN ('owner', 'admin')`)
        .all(group.id) as Array<{ user_id: string }>;
      for (const a of admins) {
        db.prepare(`
          INSERT INTO notifications (id, user_id, type, title, body, ref_id, created_at)
          VALUES (?, ?, 'group_join', ?, ?, ?, ?)
        `).run(
          crypto.randomUUID(),
          a.user_id,
          'Solicitação de entrada no grupo',
          `${auth.displayName} solicitou entrar em "${group.title}"`,
          group.id,
          nowIso
        );
        getHub()?.sendToUser(a.user_id, 'group:join_request', { conversationId: group.id, userId: auth.userId });
      }

      res.status(202).json({ pendingApproval: true, groupTitle: group.title, conversationId: group.id });
      return;
    }

    db.prepare(`
      INSERT OR IGNORE INTO conversation_participants (conversation_id, user_id, role, joined_at)
      VALUES (?, ?, 'member', ?)
    `).run(group.id, auth.userId, nowIso);

    if (!alreadyMember) {
      db.prepare(`
        INSERT INTO group_audit_logs (id, conversation_id, actor_id, actor_name, action, details, created_at)
        VALUES (?, ?, ?, ?, 'member_joined_via_link', ?, ?)
      `).run(crypto.randomUUID(), group.id, auth.userId, auth.displayName, `${auth.displayName} entrou via link`, nowIso);
    }

    const conv = getUserConversations(db, auth.userId, getHub()).find((c) => c.id === group.id);
    res.json({ conversation: conv });
  });

  router.get('/conversations/:id/join-requests', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);
    const membership = db
      .prepare('SELECT role FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId) as { role: string } | undefined;

    if (!membership || (membership.role !== 'owner' && membership.role !== 'admin')) {
      res.status(403).json({ error: 'Apenas administradores podem visualizar solicitações.' });
      return;
    }

    const contactSet = getViewerContactIds(db, auth.userId);
    const rows = db
      .prepare(`
        SELECT gjr.id AS req_id, gjr.user_id AS req_user_id, gjr.conversation_id, gjr.status, gjr.created_at AS req_created_at,
               u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about
        FROM group_join_requests gjr
        JOIN users u ON u.id = gjr.user_id
        LEFT JOIN user_settings us ON us.user_id = u.id
        WHERE gjr.conversation_id = ? AND gjr.status = 'pending'
        ORDER BY gjr.created_at DESC
      `)
      .all(convId) as Array<Record<string, unknown>>;

    res.json({
      requests: rows.map((r) => ({
        id: String(r.req_id),
        conversationId: String(r.conversation_id),
        user: mapUserRow(r, getHub(), false, contactSet.has(String(r.req_user_id || r.id))),
        status: String(r.status),
        createdAt: String(r.req_created_at),
      })),
    });
  });

  router.post('/conversations/:id/join-requests/:reqId/respond', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);
    const reqId = String(req.params.reqId);
    const action = req.body?.action === 'approve' ? 'approve' : req.body?.action === 'reject' ? 'reject' : null;
    if (!action) {
      res.status(400).json({ error: 'Ação inválida.' });
      return;
    }

    const membership = db
      .prepare('SELECT role FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId) as { role: string } | undefined;
    if (!membership || (membership.role !== 'owner' && membership.role !== 'admin')) {
      res.status(403).json({ error: 'Apenas administradores podem responder solicitações.' });
      return;
    }

    const row = db
      .prepare(`
        SELECT gjr.*, u.display_name, c.title
        FROM group_join_requests gjr
        JOIN users u ON u.id = gjr.user_id
        JOIN conversations c ON c.id = gjr.conversation_id
        WHERE gjr.id = ? AND gjr.conversation_id = ? AND gjr.status = 'pending'
      `)
      .get(reqId, convId) as { id: string; user_id: string; display_name: string; title: string } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Solicitação não encontrada.' });
      return;
    }

    const nowIso = new Date().toISOString();
    if (action === 'reject') {
      db.prepare(`UPDATE group_join_requests SET status = 'rejected', updated_at = ? WHERE id = ?`).run(nowIso, reqId);
      res.json({ status: 'rejected' });
      return;
    }

    db.transaction(() => {
      db.prepare(`UPDATE group_join_requests SET status = 'approved', updated_at = ? WHERE id = ?`).run(nowIso, reqId);
      db.prepare(`
        INSERT OR IGNORE INTO conversation_participants (conversation_id, user_id, role, joined_at)
        VALUES (?, ?, 'member', ?)
      `).run(convId, row.user_id, nowIso);
      db.prepare(`
        INSERT INTO group_audit_logs (id, conversation_id, actor_id, actor_name, action, details, created_at)
        VALUES (?, ?, ?, ?, 'join_approved', ?, ?)
      `).run(crypto.randomUUID(), convId, auth.userId, auth.displayName, `${row.display_name} aprovado para entrar no grupo`, nowIso);
      db.prepare(`
        INSERT INTO notifications (id, user_id, type, title, body, ref_id, created_at)
        VALUES (?, ?, 'group_join', ?, ?, ?, ?)
      `).run(crypto.randomUUID(), row.user_id, 'Entrada aprovada', `Sua entrada em "${row.title}" foi aprovada.`, convId, nowIso);
    })();

    const convForUser = getUserConversations(db, row.user_id, getHub()).find((c) => c.id === convId);
    if (convForUser) {
      getHub()?.sendToUser(row.user_id, 'conversation:created', convForUser);
    }
    res.json({ status: 'approved' });
  });

  router.get('/conversations/:id', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);
    const conv = getUserConversations(db, auth.userId, getHub()).find((c) => c.id === convId);
    if (!conv) {
      res.status(404).json({ error: 'Conversa não encontrada.' });
      return;
    }

    const auditLogs =
      conv.type === 'group'
        ? (db
            .prepare(`
              SELECT id, actor_name, action, details, created_at
              FROM group_audit_logs WHERE conversation_id = ?
              ORDER BY created_at DESC LIMIT 40
            `)
            .all(convId) as Array<Record<string, unknown>>).map((l) => ({
            id: String(l.id),
            actorName: String(l.actor_name),
            action: String(l.action),
            details: String(l.details),
            createdAt: String(l.created_at),
          }))
        : [];

    const pinnedRows = db
      .prepare(`
        SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar
        FROM messages m
        JOIN users u ON u.id = m.sender_id
        WHERE m.conversation_id = ? AND m.is_pinned = 1 AND m.is_deleted = 0
        ORDER BY m.created_at DESC
      `)
      .all(convId) as Array<Record<string, unknown>>;

    res.json({
      conversation: conv,
      auditLogs,
      pinnedMessages: pinnedRows.map((r) => hydrateMessageRow(db, r, auth.userId, conv.participants.length)),
    });
  });

  router.patch('/conversations/:id', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);

    const membership = db
      .prepare('SELECT role, is_archived, is_muted, muted_until, is_favorite, is_pinned, draft_text FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId) as
      | { role: string; is_archived: number; is_muted: number; muted_until: string | null; is_favorite: number; is_pinned: number; draft_text: string }
      | undefined;

    if (!membership) {
      res.status(403).json({ error: 'Acesso negado à conversa.' });
      return;
    }

    const isArchived = typeof req.body?.isArchived === 'boolean' ? (req.body.isArchived ? 1 : 0) : membership.is_archived;
    const isMuted = typeof req.body?.isMuted === 'boolean' ? (req.body.isMuted ? 1 : 0) : membership.is_muted;
    let mutedUntil: string | null = membership.muted_until;
    if (req.body?.mutedUntil !== undefined) {
      mutedUntil =
        req.body.mutedUntil === null || req.body.mutedUntil === ''
          ? null
          : typeof req.body.mutedUntil === 'string' && !Number.isNaN(Date.parse(req.body.mutedUntil))
            ? new Date(req.body.mutedUntil).toISOString()
            : membership.muted_until;
    }
    if (isMuted === 0) {
      mutedUntil = null;
    }
    const isFavorite = typeof req.body?.isFavorite === 'boolean' ? (req.body.isFavorite ? 1 : 0) : membership.is_favorite;
    const isPinned = typeof req.body?.isPinned === 'boolean' ? (req.body.isPinned ? 1 : 0) : membership.is_pinned;
    const draftText =
      typeof req.body?.draftText === 'string' ? req.body.draftText.slice(0, 4000) : membership.draft_text;

    db.prepare(`
      UPDATE conversation_participants
      SET is_archived = ?, is_muted = ?, muted_until = ?, is_favorite = ?, is_pinned = ?, draft_text = ?
      WHERE conversation_id = ? AND user_id = ?
    `).run(isArchived, isMuted, mutedUntil, isFavorite, isPinned, draftText, convId, auth.userId);

    const conv = db
      .prepare(`
        SELECT type, title, description, privacy, avatar_url, invite_code, invite_expires_at, disappearing_seconds,
               perm_send_messages, perm_send_media, perm_edit_info, perm_add_members, require_join_approval
        FROM conversations WHERE id = ?
      `)
      .get(convId) as {
      type: string;
      title: string;
      description: string;
      privacy: string;
      avatar_url: string | null;
      invite_code: string | null;
      invite_expires_at: string | null;
      disappearing_seconds: number | null;
      perm_send_messages: string;
      perm_send_media: string;
      perm_edit_info: string;
      perm_add_members: string;
      require_join_approval: number;
    };

    const wantsPermissionsEdit = req.body?.permissions !== undefined;
    if (wantsPermissionsEdit) {
      if (conv.type !== 'group' || (membership.role !== 'owner' && membership.role !== 'admin')) {
        res.status(403).json({ error: 'Apenas administradores podem alterar permissões do grupo.' });
        return;
      }
      const p = req.body.permissions || {};
      const nextSendMessages = p.sendMessages === 'admins' ? 'admins' : p.sendMessages === 'all' ? 'all' : conv.perm_send_messages;
      const nextSendMedia = p.sendMedia === 'admins' ? 'admins' : p.sendMedia === 'all' ? 'all' : conv.perm_send_media;
      const nextEditInfo = p.editInfo === 'all' ? 'all' : p.editInfo === 'admins' ? 'admins' : conv.perm_edit_info;
      const nextAddMembers = p.addMembers === 'all' ? 'all' : p.addMembers === 'admins' ? 'admins' : conv.perm_add_members;
      const nextApproval = typeof p.requireJoinApproval === 'boolean' ? (p.requireJoinApproval ? 1 : 0) : conv.require_join_approval;
      const nextPrivacyFromPerm =
        conv.privacy === 'closed' ? 'closed' : nextApproval === 1 ? 'private' : 'public';

      db.prepare(`
        UPDATE conversations
        SET perm_send_messages = ?, perm_send_media = ?, perm_edit_info = ?, perm_add_members = ?, require_join_approval = ?, privacy = ?
        WHERE id = ?
      `).run(nextSendMessages, nextSendMedia, nextEditInfo, nextAddMembers, nextApproval, nextPrivacyFromPerm, convId);

      db.prepare(`
        INSERT INTO group_audit_logs (id, conversation_id, actor_id, actor_name, action, details, created_at)
        VALUES (?, ?, ?, ?, 'permissions_updated', ?, ?)
      `).run(crypto.randomUUID(), convId, auth.userId, auth.displayName, 'Permissões do grupo atualizadas', new Date().toISOString());

      if (nextSendMessages !== conv.perm_send_messages) {
        const noticeNow = new Date().toISOString();
        const noticeMsgId = crypto.randomUUID();
        const noticeText =
          nextSendMessages === 'admins'
            ? `🔒 Grupo fechado por ${auth.displayName}. Somente administradores ou o dono podem enviar mensagens.`
            : `🔓 Grupo aberto por ${auth.displayName}. Todos os participantes podem enviar mensagens.`;

        db.prepare(`
          INSERT INTO messages (id, conversation_id, sender_id, type, content, created_at)
          VALUES (?, ?, ?, 'system', ?, ?)
        `).run(noticeMsgId, convId, auth.userId, noticeText, noticeNow);
        db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(noticeNow, convId);

        const groupMembers = db
          .prepare('SELECT user_id FROM conversation_participants WHERE conversation_id = ?')
          .all(convId) as Array<{ user_id: string }>;
        const noticeRawRow = db
          .prepare(`SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`)
          .get(noticeMsgId) as Record<string, unknown> | undefined;
        if (noticeRawRow) {
          const hub = getHub();
          for (const gm of groupMembers) {
            const hydrated = hydrateMessageRow(db, noticeRawRow, gm.user_id, groupMembers.length);
            hub?.sendToUser(gm.user_id, 'message:new', hydrated);
          }
        }
      }
    }

    const wantsAdminGroupChange =
      req.body?.privacy !== undefined ||
      req.body?.regenerateInvite === true ||
      req.body?.revokeInvite === true ||
      req.body?.inviteExpiresInHours !== undefined;
    const wantsGroupEdit =
      req.body?.title !== undefined ||
      req.body?.description !== undefined ||
      req.body?.avatarUrl !== undefined ||
      wantsAdminGroupChange;

    if (wantsGroupEdit) {
      const isAdmin = membership.role === 'owner' || membership.role === 'admin';
      const canEditInfo = isAdmin || (conv.perm_edit_info === 'all' && !wantsAdminGroupChange);
      if (conv.type !== 'group' || !canEditInfo) {
        res.status(403).json({ error: 'Apenas administradores podem editar este grupo.' });
        return;
      }

      const nextTitle = req.body?.title !== undefined ? sanitizeDisplayText(req.body.title, 80) : conv.title;
      const nextDesc = req.body?.description !== undefined ? sanitizeDisplayText(req.body.description, 240) : conv.description;
      const nextAvatar =
        req.body?.avatarUrl !== undefined
          ? typeof req.body.avatarUrl === 'string' && req.body.avatarUrl.startsWith('/api/uploads/')
            ? req.body.avatarUrl
            : null
          : conv.avatar_url;

      if (nextTitle.length < 2) {
        res.status(400).json({ error: 'Nome do grupo inválido.' });
        return;
      }

      let nextPrivacy = conv.privacy || 'public';
      let nextRequireApproval = conv.require_join_approval;
      if (req.body?.privacy !== undefined) {
        if (!['public', 'private', 'closed'].includes(req.body.privacy)) {
          res.status(400).json({ error: 'Modo de privacidade inválido.' });
          return;
        }
        nextPrivacy = req.body.privacy;
        if (nextPrivacy === 'private') nextRequireApproval = 1;
        else if (nextPrivacy === 'public') nextRequireApproval = 0;
      }

      let nextInviteCode = conv.invite_code;
      let nextInviteExpiresAt = conv.invite_expires_at;
      if (req.body?.revokeInvite === true) {
        nextInviteCode = null;
        nextInviteExpiresAt = null;
      } else {
        if (req.body?.regenerateInvite === true || (!nextInviteCode && req.body?.inviteExpiresInHours !== undefined)) {
          nextInviteCode = `INC-GRP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        }
        if (req.body?.inviteExpiresInHours !== undefined) {
          const hrs = req.body.inviteExpiresInHours === null ? null : Number(req.body.inviteExpiresInHours);
          if (hrs === null || hrs === 0) {
            nextInviteExpiresAt = null;
          } else if (Number.isFinite(hrs) && hrs > 0 && hrs <= 8760) {
            nextInviteExpiresAt = new Date(Date.now() + hrs * 3600_000).toISOString();
          }
        }
      }

      db.prepare(`
        UPDATE conversations
        SET title = ?, description = ?, privacy = ?, require_join_approval = ?,
            avatar_url = ?, invite_code = ?, invite_expires_at = ?, updated_at = ?
        WHERE id = ?
      `).run(
        nextTitle,
        nextDesc,
        nextPrivacy,
        nextRequireApproval,
        nextAvatar,
        nextInviteCode,
        nextInviteExpiresAt,
        new Date().toISOString(),
        convId
      );

      const auditAction = req.body?.revokeInvite === true ? 'invite_revoked' : 'group_updated';
      const auditDetails =
        req.body?.revokeInvite === true
          ? 'Link de convite revogado'
          : req.body?.regenerateInvite === true
            ? 'Novo link de convite gerado'
            : 'Configurações do grupo atualizadas';

      db.prepare(`
        INSERT INTO group_audit_logs (id, conversation_id, actor_id, actor_name, action, details, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(crypto.randomUUID(), convId, auth.userId, auth.displayName, auditAction, auditDetails, new Date().toISOString());
    }

    if (req.body?.disappearingSeconds !== undefined) {
      const sec = req.body.disappearingSeconds === null ? null : Number(req.body.disappearingSeconds);
      if (sec !== null && (!Number.isFinite(sec) || sec < 5 || sec > 604800)) {
        res.status(400).json({ error: 'Temporizador inválido.' });
        return;
      }
      db.prepare('UPDATE conversations SET disappearing_seconds = ? WHERE id = ?').run(sec, convId);
    }

    if (wantsGroupEdit || wantsPermissionsEdit || req.body?.disappearingSeconds !== undefined) {
      getHub()?.broadcastToConversation(convId, 'conversation:updated', { conversationId: convId });
    }

    const updated = getUserConversations(db, auth.userId, getHub()).find((c) => c.id === convId);
    res.json({ conversation: updated });
  });

  router.post('/conversations/:id/command', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);
    const rawCmd = typeof req.body?.command === 'string' ? req.body.command.trim().toLowerCase() : '';
    const cmd = rawCmd.replace(/^\//, '').split(/\s+/)[0] || '';

    const membership = db
      .prepare('SELECT role FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId) as { role: string } | undefined;

    if (!membership) {
      res.status(403).json({ error: 'Você não participa desta conversa.' });
      return;
    }

    const conv = db
      .prepare(`
        SELECT id, type, title, perm_send_messages, perm_send_media, require_join_approval
        FROM conversations WHERE id = ?
      `)
      .get(convId) as
      | {
          id: string;
          type: string;
          title: string;
          perm_send_messages: string;
          perm_send_media: string;
          require_join_approval: number;
        }
      | undefined;

    if (!conv) {
      res.status(404).json({ error: 'Conversa não encontrada.' });
      return;
    }

    if (conv.type !== 'group') {
      res.status(400).json({ error: 'Este comando está disponível apenas em grupos.' });
      return;
    }

    const isAdmin = membership.role === 'owner' || membership.role === 'admin';
    if (!isAdmin) {
      res.status(403).json({ error: 'Somente administradores ou o dono do grupo podem usar este comando.' });
      return;
    }

    let systemText = '';
    let auditAction = '';
    let auditDetails = '';
    const nowIso = new Date().toISOString();

    if (cmd === 'fechar' || cmd === 'close' || cmd === 'trancar') {
      db.prepare(`UPDATE conversations SET perm_send_messages = 'admins', perm_send_media = 'admins', updated_at = ? WHERE id = ?`).run(
        nowIso,
        convId
      );
      auditAction = 'group_closed';
      auditDetails = `Grupo fechado via comando por ${auth.displayName}`;
      systemText = `🔒 Grupo fechado por ${auth.displayName}. Somente administradores ou o dono podem enviar mensagens.`;
    } else if (cmd === 'abrir' || cmd === 'open' || cmd === 'destrancar') {
      db.prepare(`UPDATE conversations SET perm_send_messages = 'all', perm_send_media = 'all', updated_at = ? WHERE id = ?`).run(
        nowIso,
        convId
      );
      auditAction = 'group_opened';
      auditDetails = `Grupo aberto via comando por ${auth.displayName}`;
      systemText = `🔓 Grupo aberto por ${auth.displayName}. Todos os participantes podem enviar mensagens.`;
    } else if (cmd === 'aprovacao' || cmd === 'approval') {
      const nextApproval = conv.require_join_approval === 1 ? 0 : 1;
      db.prepare(`UPDATE conversations SET require_join_approval = ?, updated_at = ? WHERE id = ?`).run(
        nextApproval,
        nowIso,
        convId
      );
      auditAction = 'permissions_updated';
      auditDetails = nextApproval
        ? `Aprovação de novos membros ativada por ${auth.displayName}`
        : `Aprovação de novos membros desativada por ${auth.displayName}`;
      systemText = nextApproval
        ? `🛡️ Aprovação de entrada ativada por ${auth.displayName}. Novos participantes precisam de autorização.`
        : `✅ Aprovação de entrada desativada por ${auth.displayName}. Novos participantes entram diretamente.`;
    } else {
      res.status(400).json({ error: `Comando /${cmd || '...'} não reconhecido.` });
      return;
    }

    const msgId = crypto.randomUUID();
    const participants = db
      .prepare('SELECT user_id FROM conversation_participants WHERE conversation_id = ?')
      .all(convId) as Array<{ user_id: string }>;

    const hub = getHub();
    db.transaction(() => {
      db.prepare(`
        INSERT INTO group_audit_logs (id, conversation_id, actor_id, actor_name, action, details, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(crypto.randomUUID(), convId, auth.userId, auth.displayName, auditAction, auditDetails, nowIso);

      db.prepare(`
        INSERT INTO messages (id, conversation_id, sender_id, type, content, created_at)
        VALUES (?, ?, ?, 'system', ?, ?)
      `).run(msgId, convId, auth.userId, systemText, nowIso);

      for (const p of participants) {
        if (p.user_id === auth.userId) continue;
        const deliveredAt = hub?.isUserOnline(p.user_id) ? nowIso : null;
        db.prepare(`
          INSERT INTO message_receipts (message_id, user_id, delivered_at)
          VALUES (?, ?, ?)
        `).run(msgId, p.user_id, deliveredAt);
      }
    })();

    const rawRow = db
      .prepare(`SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`)
      .get(msgId) as Record<string, unknown>;

    const messageForSender = hydrateMessageRow(db, rawRow, auth.userId, participants.length);

    for (const p of participants) {
      if (p.user_id === auth.userId) continue;
      const msgForPeer = hydrateMessageRow(db, rawRow, p.user_id, participants.length);
      hub?.sendToUser(p.user_id, 'message:new', msgForPeer);
    }
    hub?.broadcastToConversation(convId, 'conversation:updated', { conversationId: convId });

    const updatedConv = getUserConversations(db, auth.userId, hub).find((c) => c.id === convId);
    res.json({
      ok: true,
      command: cmd,
      message: messageForSender,
      conversation: updatedConv,
    });
  });

  router.post('/conversations/:id/clear', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);
    const membership = db
      .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId);
    if (!membership) {
      res.status(403).json({ error: 'Acesso negado à conversa.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.transaction(() => {
      db.prepare(`
        INSERT OR IGNORE INTO hidden_messages (user_id, message_id, created_at)
        SELECT ?, id, ? FROM messages WHERE conversation_id = ?
      `).run(auth.userId, nowIso, convId);
      db.prepare(`
        UPDATE conversation_participants
        SET is_marked_unread = 0, draft_text = ''
        WHERE conversation_id = ? AND user_id = ?
      `).run(convId, auth.userId);
    })();

    res.json({ ok: true });
  });

  router.delete('/conversations/:id', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);
    const conv = db.prepare('SELECT type FROM conversations WHERE id = ?').get(convId) as { type: string } | undefined;
    if (!conv) {
      res.status(404).json({ error: 'Conversa não encontrada.' });
      return;
    }

    const membership = db
      .prepare('SELECT role FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId) as { role: string } | undefined;

    if (!membership) {
      res.status(403).json({ error: 'Acesso negado à conversa.' });
      return;
    }

    if (conv.type === 'direct') {
      const nowIso = new Date().toISOString();
      db.transaction(() => {
        db.prepare(`
          INSERT OR IGNORE INTO hidden_messages (user_id, message_id, created_at)
          SELECT ?, id, ? FROM messages WHERE conversation_id = ?
        `).run(auth.userId, nowIso, convId);
        db.prepare(`
          UPDATE conversation_participants
          SET is_hidden_for_user = 1, is_archived = 0, is_marked_unread = 0, draft_text = ''
          WHERE conversation_id = ? AND user_id = ?
        `).run(convId, auth.userId);
      })();

      getHub()?.sendToUser(auth.userId, 'conversation:deleted', { conversationId: convId, scope: 'self' });
      res.json({ ok: true, scope: 'self' });
      return;
    }

    if (membership.role !== 'owner') {
      res.status(403).json({ error: 'Apenas o proprietário pode encerrar e excluir o grupo.' });
      return;
    }

    const memberIds = (
      db.prepare('SELECT user_id FROM conversation_participants WHERE conversation_id = ?').all(convId) as Array<{ user_id: string }>
    ).map((m) => m.user_id);

    db.prepare('DELETE FROM conversations WHERE id = ?').run(convId);

    const hub = getHub();
    for (const uid of memberIds) {
      hub?.sendToUser(uid, 'conversation:deleted', { conversationId: convId, scope: 'everyone' });
    }

    res.json({ ok: true, scope: 'everyone' });
  });

  router.post('/conversations/:id/participants', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);

    const conv = db
      .prepare('SELECT type, perm_add_members FROM conversations WHERE id = ?')
      .get(convId) as { type: string; perm_add_members: string } | undefined;
    const membership = db
      .prepare('SELECT role FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId) as { role: string } | undefined;

    if (!conv || !membership) {
      res.status(403).json({ error: 'Permissão insuficiente.' });
      return;
    }

    if (conv.type !== 'group') {
      res.status(400).json({ error: 'Somente grupos permitem adicionar participantes.' });
      return;
    }

    const isAdmin = membership.role === 'owner' || membership.role === 'admin';
    const canAdd = isAdmin || conv.perm_add_members === 'all';
    if (!canAdd) {
      res.status(403).json({ error: 'Permissão insuficiente.' });
      return;
    }

    const rawList = Array.isArray(req.body?.userIds)
      ? (req.body.userIds as unknown[])
          .map((item) => sanitizeDisplayText(item, 80))
          .filter(Boolean)
      : [];
    const singleUserId = sanitizeDisplayText(req.body?.userId, 80);
    const singleIdentifier = sanitizeDisplayText(req.body?.identifier, 80);

    const isBatch = rawList.length > 0;
    const candidates = isBatch
      ? Array.from(new Set(rawList)).slice(0, 30)
      : singleUserId
        ? [singleUserId]
        : singleIdentifier
          ? [singleIdentifier]
          : [];

    if (candidates.length === 0) {
      res.status(400).json({ error: 'Informe um usuário, @usuário ou INCONID para adicionar.' });
      return;
    }

    const lookupTarget = (token: string) => {
      const cleanHandle = token.replace(/^@/, '');
      return db
        .prepare(`
          SELECT u.id, u.display_name, u.is_guest, u.guest_owner_id, COALESCE(us.privacy_groups, 'everyone') AS privacy_groups
          FROM users u
          LEFT JOIN user_settings us ON us.user_id = u.id
          WHERE u.id = ?
             OR UPPER(u.incon_id) = UPPER(?)
             OR (u.username IS NOT NULL AND LOWER(u.username) = LOWER(?))
        `)
        .get(token, token, cleanHandle) as
        | { id: string; display_name: string; is_guest: number; guest_owner_id: string | null; privacy_groups: string }
        | undefined;
    };

    const hub = getHub();
    const addedUsers: Array<{ id: string; displayName: string }> = [];
    const skipped: Array<{ token: string; reason: string; status: number }> = [];

    for (const token of candidates) {
      const target = lookupTarget(token);
      if (!target || auth.isGuest !== (target.is_guest === 1) || (auth.isGuest && target.guest_owner_id !== auth.userId)) {
        skipped.push({ token, reason: 'Usuário não encontrado.', status: 404 });
        continue;
      }

      if (target.id !== auth.userId) {
        const isBanned = db
          .prepare('SELECT 1 FROM group_bans WHERE conversation_id = ? AND user_id = ?')
          .get(convId, target.id);
        if (isBanned) {
          skipped.push({ token, reason: `${target.display_name} está banido deste grupo.`, status: 403 });
          continue;
        }
        if (target.privacy_groups === 'nobody') {
          skipped.push({
            token,
            reason: `As configurações de privacidade de ${target.display_name} impedem adição automática a grupos.`,
            status: 403,
          });
          continue;
        }
        if (target.privacy_groups === 'contacts') {
          const isContact = db
            .prepare('SELECT 1 FROM contacts WHERE user_id = ? AND contact_user_id = ?')
            .get(target.id, auth.userId);
          if (!isContact) {
            skipped.push({
              token,
              reason: `Somente contatos de ${target.display_name} podem adicioná-lo a grupos.`,
              status: 403,
            });
            continue;
          }
        }
      }

      const existing = db
        .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
        .get(convId, target.id);
      if (existing) {
        if (!isBatch) {
          res.json({ ok: true, alreadyMember: true });
          return;
        }
        continue;
      }

      const nowIso = new Date().toISOString();
      const noticeMsgId = crypto.randomUUID();
      const noticeText = `👤 ${auth.displayName} adicionou ${target.display_name} ao grupo`;

      db.transaction(() => {
        db.prepare(`
          INSERT INTO conversation_participants (conversation_id, user_id, role, joined_at)
          VALUES (?, ?, 'member', ?)
        `).run(convId, target.id, nowIso);
        db.prepare(`
          INSERT INTO group_audit_logs (id, conversation_id, actor_id, actor_name, action, details, created_at)
          VALUES (?, ?, ?, ?, 'member_added', ?, ?)
        `).run(crypto.randomUUID(), convId, auth.userId, auth.displayName, `${target.display_name} adicionado ao grupo`, nowIso);
        db.prepare(`
          INSERT INTO messages (id, conversation_id, sender_id, type, content, created_at)
          VALUES (?, ?, ?, 'system', ?, ?)
        `).run(noticeMsgId, convId, auth.userId, noticeText, nowIso);
        db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(nowIso, convId);
      })();

      addedUsers.push({ id: target.id, displayName: target.display_name });

      const convForAdded = getUserConversations(db, target.id, hub).find((c) => c.id === convId);
      if (convForAdded) {
        hub?.sendToUser(target.id, 'conversation:created', convForAdded);
      }

      const groupMembers = db
        .prepare('SELECT user_id FROM conversation_participants WHERE conversation_id = ?')
        .all(convId) as Array<{ user_id: string }>;
      const noticeRawRow = db
        .prepare(`SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`)
        .get(noticeMsgId) as Record<string, unknown> | undefined;
      if (noticeRawRow) {
        for (const gm of groupMembers) {
          const hydrated = hydrateMessageRow(db, noticeRawRow, gm.user_id, groupMembers.length);
          hub?.sendToUser(gm.user_id, 'message:new', hydrated);
        }
      }
    }

    if (addedUsers.length === 0 && skipped.length > 0) {
      res.status(skipped[0].status).json({ error: skipped[0].reason, skipped });
      return;
    }

    if (addedUsers.length > 0) {
      hub?.broadcastToConversation(convId, 'conversation:updated', { conversationId: convId });
    }

    res.json({
      ok: true,
      addedCount: addedUsers.length,
      addedUsers,
      skipped,
    });
  });

  router.patch('/conversations/:id/participants/:userId', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);
    const targetUserId = String(req.params.userId);
    const nextRole = req.body?.role === 'admin' ? 'admin' : req.body?.role === 'member' ? 'member' : null;
    if (!nextRole) {
      res.status(400).json({ error: 'Papel inválido.' });
      return;
    }

    const membership = db
      .prepare('SELECT role FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId) as { role: string } | undefined;
    if (!membership || membership.role !== 'owner') {
      res.status(403).json({ error: 'Apenas o proprietário pode alterar administradores.' });
      return;
    }

    db.prepare(`UPDATE conversation_participants SET role = ? WHERE conversation_id = ? AND user_id = ? AND role != 'owner'`).run(
      nextRole,
      convId,
      targetUserId
    );
    db.prepare(`
      INSERT INTO group_audit_logs (id, conversation_id, actor_id, actor_name, action, details, created_at)
      VALUES (?, ?, ?, ?, 'role_changed', ?, ?)
    `).run(crypto.randomUUID(), convId, auth.userId, auth.displayName, `Permissão alterada para ${nextRole}`, new Date().toISOString());

    getHub()?.broadcastToConversation(convId, 'conversation:updated', { conversationId: convId });

    res.json({ ok: true });
  });

  router.delete('/conversations/:id/participants/:userId', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);
    const targetUserId = String(req.params.userId);

    const actor = db
      .prepare('SELECT role FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId) as { role: string } | undefined;

    if (!actor) {
      res.status(403).json({ error: 'Acesso negado.' });
      return;
    }
    if (targetUserId !== auth.userId && actor.role !== 'owner' && actor.role !== 'admin') {
      res.status(403).json({ error: 'Permissão insuficiente para remover participantes.' });
      return;
    }

    const target = db
      .prepare(`
        SELECT cp.role, u.display_name
        FROM conversation_participants cp JOIN users u ON u.id = cp.user_id
        WHERE cp.conversation_id = ? AND cp.user_id = ?
      `)
      .get(convId, targetUserId) as { role: string; display_name: string } | undefined;

    if (!target) {
      res.status(404).json({ error: 'Participante não encontrado.' });
      return;
    }
    if (target.role === 'owner' && targetUserId !== auth.userId) {
      res.status(403).json({ error: 'Não é possível remover o proprietário do grupo.' });
      return;
    }

    db.prepare('DELETE FROM conversation_participants WHERE conversation_id = ? AND user_id = ?').run(convId, targetUserId);
    db.prepare(`
      INSERT INTO group_audit_logs (id, conversation_id, actor_id, actor_name, action, details, created_at)
      VALUES (?, ?, ?, ?, 'member_removed', ?, ?)
    `).run(
      crypto.randomUUID(),
      convId,
      auth.userId,
      auth.displayName,
      targetUserId === auth.userId ? `${auth.displayName} saiu do grupo` : `${target.display_name} removido do grupo`,
      new Date().toISOString()
    );

    const hub = getHub();
    hub?.sendToUser(targetUserId, 'conversation:deleted', { conversationId: convId });
    hub?.broadcastToConversation(convId, 'conversation:updated', { conversationId: convId });

    res.json({ ok: true });
  });

  router.get('/conversations/:id/bans', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);
    const actor = db
      .prepare('SELECT role FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId) as { role: string } | undefined;

    if (!actor || (actor.role !== 'owner' && actor.role !== 'admin')) {
      res.status(403).json({ error: 'Apenas administradores podem visualizar banidos.' });
      return;
    }

    const contactSet = getViewerContactIds(db, auth.userId);
    const rows = db
      .prepare(`
        SELECT gb.reason, gb.created_at AS banned_at,
               COALESCE(bu.display_name, 'Administrador') AS banned_by_name,
               u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about
        FROM group_bans gb
        JOIN users u ON u.id = gb.user_id
        LEFT JOIN user_settings us ON us.user_id = u.id
        LEFT JOIN users bu ON bu.id = gb.banned_by
        WHERE gb.conversation_id = ?
        ORDER BY gb.created_at DESC
      `)
      .all(convId) as Array<Record<string, unknown>>;

    res.json({
      bans: rows.map((r) => ({
        user: mapUserRow(r, getHub(), false, contactSet.has(String(r.id))),
        reason: String(r.reason || ''),
        bannedByName: String(r.banned_by_name || 'Administrador'),
        createdAt: String(r.banned_at),
      })),
    });
  });

  router.post('/conversations/:id/bans', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);
    const targetUserId = sanitizeDisplayText(req.body?.userId, 80);
    const reason = sanitizeDisplayText(req.body?.reason, 200);

    if (!targetUserId || targetUserId === auth.userId) {
      res.status(400).json({ error: 'Usuário inválido para banimento.' });
      return;
    }

    const actor = db
      .prepare('SELECT role FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId) as { role: string } | undefined;
    if (!actor || (actor.role !== 'owner' && actor.role !== 'admin')) {
      res.status(403).json({ error: 'Apenas administradores podem banir participantes.' });
      return;
    }

    const conv = db.prepare('SELECT type FROM conversations WHERE id = ?').get(convId) as { type: string } | undefined;
    if (!conv || conv.type !== 'group') {
      res.status(400).json({ error: 'Banimentos estão disponíveis apenas em grupos.' });
      return;
    }

    const targetParticipant = db
      .prepare('SELECT role FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, targetUserId) as { role: string } | undefined;
    if (targetParticipant?.role === 'owner') {
      res.status(403).json({ error: 'Não é possível banir o proprietário do grupo.' });
      return;
    }
    if (targetParticipant?.role === 'admin' && actor.role !== 'owner') {
      res.status(403).json({ error: 'Apenas o proprietário pode banir outro administrador.' });
      return;
    }

    const targetUser = db.prepare('SELECT id, display_name FROM users WHERE id = ?').get(targetUserId) as
      | { id: string; display_name: string }
      | undefined;
    if (!targetUser) {
      res.status(404).json({ error: 'Usuário não encontrado.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.transaction(() => {
      db.prepare('DELETE FROM conversation_participants WHERE conversation_id = ? AND user_id = ?').run(convId, targetUserId);
      db.prepare(`DELETE FROM group_join_requests WHERE conversation_id = ? AND user_id = ?`).run(convId, targetUserId);
      db.prepare(`
        INSERT INTO group_bans (conversation_id, user_id, banned_by, reason, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(conversation_id, user_id) DO UPDATE SET banned_by = excluded.banned_by, reason = excluded.reason, created_at = excluded.created_at
      `).run(convId, targetUserId, auth.userId, reason, nowIso);
      db.prepare(`
        INSERT INTO group_audit_logs (id, conversation_id, actor_id, actor_name, action, details, created_at)
        VALUES (?, ?, ?, ?, 'member_banned', ?, ?)
      `).run(
        crypto.randomUUID(),
        convId,
        auth.userId,
        auth.displayName,
        `${targetUser.display_name} banido do grupo${reason ? ` (${reason})` : ''}`,
        nowIso
      );
    })();

    const hub = getHub();
    hub?.sendToUser(targetUserId, 'conversation:deleted', { conversationId: convId });
    hub?.broadcastToConversation(convId, 'conversation:updated', { conversationId: convId });
    res.json({ ok: true });
  });

  router.delete('/conversations/:id/bans/:userId', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);
    const targetUserId = String(req.params.userId);

    const actor = db
      .prepare('SELECT role FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId) as { role: string } | undefined;
    if (!actor || (actor.role !== 'owner' && actor.role !== 'admin')) {
      res.status(403).json({ error: 'Apenas administradores podem revogar banimentos.' });
      return;
    }

    const info = db.prepare('DELETE FROM group_bans WHERE conversation_id = ? AND user_id = ?').run(convId, targetUserId);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Banimento não encontrado.' });
      return;
    }

    const targetUser = db.prepare('SELECT display_name FROM users WHERE id = ?').get(targetUserId) as { display_name?: string } | undefined;
    db.prepare(`
      INSERT INTO group_audit_logs (id, conversation_id, actor_id, actor_name, action, details, created_at)
      VALUES (?, ?, ?, ?, 'member_unbanned', ?, ?)
    `).run(
      crypto.randomUUID(),
      convId,
      auth.userId,
      auth.displayName,
      `Banimento de ${targetUser?.display_name || 'usuário'} revogado`,
      new Date().toISOString()
    );

    getHub()?.broadcastToConversation(convId, 'conversation:updated', { conversationId: convId });
    res.json({ ok: true });
  });

  router.post('/conversations/:id/transfer-owner', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);
    const targetUserId = sanitizeDisplayText(req.body?.targetUserId, 80);

    if (!targetUserId || targetUserId === auth.userId) {
      res.status(400).json({ error: 'Escolha outro participante do grupo para receber a propriedade.' });
      return;
    }

    const conv = db.prepare('SELECT type FROM conversations WHERE id = ?').get(convId) as { type: string } | undefined;
    if (!conv || conv.type !== 'group') {
      res.status(400).json({ error: 'Transferência disponível apenas para grupos.' });
      return;
    }

    const actor = db
      .prepare('SELECT role FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId) as { role: string } | undefined;
    if (!actor || actor.role !== 'owner') {
      res.status(403).json({ error: 'Apenas o proprietário atual pode transferir a propriedade do grupo.' });
      return;
    }

    const target = db
      .prepare(`
        SELECT cp.user_id, u.display_name
        FROM conversation_participants cp
        JOIN users u ON u.id = cp.user_id
        WHERE cp.conversation_id = ? AND cp.user_id = ?
      `)
      .get(convId, targetUserId) as { user_id: string; display_name: string } | undefined;
    if (!target) {
      res.status(404).json({ error: 'Participante não encontrado no grupo.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const sysMsgId = crypto.randomUUID();
    const sysText = `👑 ${auth.displayName} transferiu a propriedade do grupo para ${target.display_name}.`;

    db.transaction(() => {
      db.prepare(`UPDATE conversation_participants SET role = 'admin' WHERE conversation_id = ? AND user_id = ?`).run(convId, auth.userId);
      db.prepare(`UPDATE conversation_participants SET role = 'owner' WHERE conversation_id = ? AND user_id = ?`).run(convId, targetUserId);
      db.prepare(`UPDATE conversations SET created_by = ?, updated_at = ? WHERE id = ?`).run(targetUserId, nowIso, convId);
      db.prepare(`
        INSERT INTO group_audit_logs (id, conversation_id, actor_id, actor_name, action, details, created_at)
        VALUES (?, ?, ?, ?, 'ownership_transferred', ?, ?)
      `).run(crypto.randomUUID(), convId, auth.userId, auth.displayName, `Propriedade transferida para ${target.display_name}`, nowIso);
      db.prepare(`
        INSERT INTO messages (id, conversation_id, sender_id, type, content, created_at)
        VALUES (?, ?, ?, 'system', ?, ?)
      `).run(sysMsgId, convId, auth.userId, sysText, nowIso);
    })();

    const hub = getHub();
    const members = db.prepare('SELECT user_id FROM conversation_participants WHERE conversation_id = ?').all(convId) as Array<{ user_id: string }>;
    const rawRow = db
      .prepare(`SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`)
      .get(sysMsgId) as Record<string, unknown> | undefined;
    if (rawRow) {
      for (const m of members) {
        hub?.sendToUser(m.user_id, 'message:new', hydrateMessageRow(db, rawRow, m.user_id, members.length));
      }
    }
    hub?.broadcastToConversation(convId, 'conversation:updated', { conversationId: convId });
    const updated = getUserConversations(db, auth.userId, hub).find((c) => c.id === convId);
    res.json({ ok: true, conversation: updated });
  });

  // ===========================================================================
  // MESSAGES, REACTIONS, PINS & READ RECEIPTS
  // ===========================================================================
  router.get('/conversations/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);
    const q = sanitizeDisplayText(req.query.q, 80);
    const limit = Math.min(100, Math.max(10, Number(req.query.limit) || 50));
    const before = sanitizeDisplayText(req.query.before, 50);

    const isMember = db
      .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId);
    if (!isMember) {
      res.status(403).json({ error: 'Você não participa desta conversa.' });
      return;
    }

    const participantCount = (
      db.prepare('SELECT COUNT(*) AS cnt FROM conversation_participants WHERE conversation_id = ?').get(convId) as { cnt: number }
    ).cnt;

    const nowIso = new Date().toISOString();
    let sql = `
      SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar
      FROM messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = ?
        AND (m.expires_at IS NULL OR m.expires_at > ?)
        AND NOT EXISTS (SELECT 1 FROM hidden_messages hm WHERE hm.message_id = m.id AND hm.user_id = ?)
    `;
    const params: unknown[] = [convId, nowIso, auth.userId];

    if (before) {
      sql += ` AND m.created_at < ?`;
      params.push(before);
    }
    if (q) {
      sql += ` AND m.is_deleted = 0 AND m.type != 'e2ee' AND (LOWER(m.content) LIKE LOWER(?) OR LOWER(COALESCE(m.media_name, '')) LIKE LOWER(?))`;
      params.push(`%${q}%`, `%${q}%`);
    }

    sql += ` ORDER BY m.created_at DESC LIMIT ?`;
    params.push(limit + 1);

    const fetchedRows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    const hasMore = fetchedRows.length > limit;
    const rows = hasMore ? fetchedRows.slice(0, limit) : fetchedRows;
    const messages = rows.reverse().map((r) => hydrateMessageRow(db, r, auth.userId, participantCount));

    res.json({ messages, hasMore });
  });

  router.post('/conversations/:id/messages', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);

    const memberRow = db
      .prepare('SELECT role FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId) as { role: string } | undefined;
    if (!memberRow) {
      res.status(403).json({ error: 'Você não participa desta conversa.' });
      return;
    }

    const conv = db
      .prepare(`
        SELECT type, title, disappearing_seconds, perm_send_messages, perm_send_media
        FROM conversations WHERE id = ?
      `)
      .get(convId) as {
      type: string;
      title: string;
      disappearing_seconds: number | null;
      perm_send_messages: string;
      perm_send_media: string;
    };

    const participants = db
      .prepare(`
        SELECT cp.user_id, u.display_name, u.username
        FROM conversation_participants cp
        JOIN users u ON u.id = cp.user_id
        WHERE cp.conversation_id = ?
      `)
      .all(convId) as Array<{ user_id: string; display_name: string; username: string | null }>;

    if (conv.type === 'direct') {
      const other = participants.find((p) => p.user_id !== auth.userId);
      if (other) {
        const blocked = db
          .prepare('SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)')
          .get(auth.userId, other.user_id, other.user_id, auth.userId);
        if (blocked) {
          res.status(403).json({ error: 'Não é possível enviar mensagens para este usuário.' });
          return;
        }
      }
    }

    const msgType = ['text', 'image', 'video', 'audio', 'file', 'gif', 'sticker', 'location', 'contact', 'e2ee', 'poll'].includes(
      req.body?.type
    )
      ? req.body.type
      : 'text';

    const rawReplyToId = typeof req.body?.replyToId === 'string' && req.body.replyToId.trim() ? req.body.replyToId.trim() : null;

    if (conv.type === 'group' && memberRow.role === 'member') {
      if (conv.perm_send_messages === 'admins') {
        const isAllowedCommentReply =
          (msgType === 'text' || msgType === 'e2ee') &&
          Boolean(rawReplyToId) &&
          Boolean(
            db
              .prepare(
                `SELECT 1 FROM messages WHERE id = ? AND conversation_id = ? AND is_deleted = 0 AND reply_to_id IS NULL AND type != 'system'`
              )
              .get(rawReplyToId, convId)
          );
        if (!isAllowedCommentReply) {
          res.status(403).json({ error: 'Apenas administradores podem publicar mensagens; membros podem comentar em um aviso.' });
          return;
        }
      }
      if (
        conv.perm_send_media === 'admins' &&
        ['image', 'video', 'audio', 'file', 'gif', 'sticker'].includes(msgType)
      ) {
        res.status(403).json({ error: 'Apenas administradores podem enviar mídias neste grupo.' });
        return;
      }
    }

    let content = typeof req.body?.content === 'string' ? req.body.content.trim().slice(0, 8000) : '';
    let pollQuestion = '';
    if (msgType === 'poll') {
      try {
        const parsed = typeof req.body?.poll === 'object' && req.body?.poll ? req.body.poll : JSON.parse(content || '{}');
        const question = sanitizeDisplayText(parsed?.question, 240);
        const rawOptions = Array.isArray(parsed?.options) ? parsed.options : [];
        const cleanOptions = rawOptions
          .map((o: unknown) =>
            typeof o === 'string'
              ? sanitizeDisplayText(o, 100)
              : sanitizeDisplayText((o as { text?: unknown })?.text, 100)
          )
          .filter(Boolean)
          .slice(0, 6);
        if (!question || cleanOptions.length < 2) {
          res.status(400).json({ error: 'A enquete precisa de uma pergunta e pelo menos 2 opções.' });
          return;
        }
        pollQuestion = question;
        content = JSON.stringify({
          question,
          allowMultiple: Boolean(parsed?.allowMultiple),
          options: cleanOptions.map((text: string, idx: number) => ({
            id: `opt_${idx}`,
            text,
            voterIds: [],
          })),
        });
      } catch {
        res.status(400).json({ error: 'Dados da enquete inválidos.' });
        return;
      }
    }

    const mediaUrl =
      typeof req.body?.mediaUrl === 'string' &&
      (req.body.mediaUrl.startsWith('/api/uploads/') ||
        req.body.mediaUrl.startsWith('/src/assets/') ||
        req.body.mediaUrl.startsWith('/gifs/'))
        ? req.body.mediaUrl
        : null;
    const mediaMime = sanitizeDisplayText(req.body?.mediaMime, 120) || null;
    const mediaSize = typeof req.body?.mediaSize === 'number' ? req.body.mediaSize : null;
    const mediaName = sanitizeDisplayText(req.body?.mediaName, 160) || null;
    const replyToId = typeof req.body?.replyToId === 'string' ? req.body.replyToId : null;
    const forwardedFromId = typeof req.body?.forwardedFromId === 'string' ? req.body.forwardedFromId : null;

    if (!content && !mediaUrl) {
      res.status(400).json({ error: 'A mensagem não pode estar vazia.' });
      return;
    }

    const msgId = crypto.randomUUID();
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt = conv.disappearing_seconds
      ? new Date(now.getTime() + conv.disappearing_seconds * 1000).toISOString()
      : null;

    const hub = getHub();
    const lowerContent = content.toLowerCase();

    db.transaction(() => {
      db.prepare(`
        INSERT INTO messages (
          id, conversation_id, sender_id, reply_to_id, forwarded_from_id,
          type, content, media_url, media_mime, media_size, media_name, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(msgId, convId, auth.userId, replyToId, forwardedFromId, msgType, content, mediaUrl, mediaMime, mediaSize, mediaName, expiresAt, nowIso);

      db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(nowIso, convId);
      db.prepare(`UPDATE conversation_participants SET is_hidden_for_user = 0 WHERE conversation_id = ?`).run(convId);
      db.prepare(`UPDATE conversation_participants SET draft_text = '' WHERE conversation_id = ? AND user_id = ?`).run(
        convId,
        auth.userId
      );

      for (const p of participants) {
        if (p.user_id === auth.userId) continue;
        const deliveredAt = hub?.isUserOnline(p.user_id) ? nowIso : null;
        db.prepare(`
          INSERT INTO message_receipts (message_id, user_id, delivered_at)
          VALUES (?, ?, ?)
        `).run(msgId, p.user_id, deliveredAt);

        const archiveRow = db
          .prepare(`
            SELECT cp.is_archived, cp.is_muted, COALESCE(us.auto_archive_muted, 0) AS auto_archive_muted
            FROM conversation_participants cp
            LEFT JOIN user_settings us ON us.user_id = cp.user_id
            WHERE cp.conversation_id = ? AND cp.user_id = ?
          `)
          .get(convId, p.user_id) as { is_archived: number; is_muted: number; auto_archive_muted: number } | undefined;

        if (archiveRow && archiveRow.is_archived === 1 && !(archiveRow.is_muted === 1 && archiveRow.auto_archive_muted === 1)) {
          db.prepare('UPDATE conversation_participants SET is_archived = 0 WHERE conversation_id = ? AND user_id = ?').run(
            convId,
            p.user_id
          );
        }

        const isMentioned =
          msgType === 'text' &&
          (lowerContent.includes(`@${p.display_name.toLowerCase()}`) ||
            (Boolean(p.username) && lowerContent.includes(`@${String(p.username).toLowerCase()}`)));
        db.prepare(`
          INSERT INTO notifications (id, user_id, type, title, body, ref_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          crypto.randomUUID(),
          p.user_id,
          replyToId ? 'reply' : isMentioned ? 'mention' : 'message',
          conv.type === 'group' ? conv.title : auth.displayName,
          msgType === 'e2ee'
            ? 'Mensagem criptografada'
            : msgType === 'poll'
              ? `Enquete: ${pollQuestion}`
              : msgType === 'location'
                ? 'Localização compartilhada'
                : msgType === 'contact'
                  ? 'Cartão de contato'
                  : content || `[${msgType}]`,
          convId,
          nowIso
        );
      }
    })();

    const rawRow = db
      .prepare(`SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`)
      .get(msgId) as Record<string, unknown>;

    const messageForSender = hydrateMessageRow(db, rawRow, auth.userId, participants.length);

    const pushPreviewBody =
      msgType === 'e2ee'
        ? 'Mensagem criptografada'
        : msgType === 'poll'
          ? `Enquete: ${pollQuestion}`
          : msgType === 'location'
            ? 'Localização compartilhada'
            : msgType === 'contact'
              ? 'Cartão de contato'
              : msgType === 'sticker'
                ? 'Figurinha'
                : msgType === 'gif'
                  ? 'GIF'
                  : msgType === 'audio'
                    ? 'Mensagem de voz'
                    : content || `[${msgType}]`;

    for (const p of participants) {
      if (p.user_id === auth.userId) continue;
      const msgForPeer = hydrateMessageRow(db, rawRow, p.user_id, participants.length);
      hub?.sendToUser(p.user_id, 'message:new', msgForPeer);

      if (!hub?.isUserOnline(p.user_id)) {
        const peerPrefs = db
          .prepare(`
            SELECT COALESCE(us.notifications_enabled, 1) AS notifications_enabled,
                   COALESCE(us.notifications_groups, 1) AS notifications_groups,
                   COALESCE(us.notifications_preview, 1) AS notifications_preview,
                   cp.is_muted
            FROM conversation_participants cp
            LEFT JOIN user_settings us ON us.user_id = cp.user_id
            WHERE cp.conversation_id = ? AND cp.user_id = ?
          `)
          .get(convId, p.user_id) as
          | {
              notifications_enabled: number;
              notifications_groups: number;
              notifications_preview: number;
              is_muted: number;
            }
          | undefined;

        const allowPush =
          peerPrefs &&
          peerPrefs.is_muted === 0 &&
          peerPrefs.notifications_enabled === 1 &&
          (conv.type === 'direct' || peerPrefs.notifications_groups === 1);

        if (allowPush) {
          void sendPushToUser(db, p.user_id, {
            title: conv.type === 'group' ? `${conv.title} · ${auth.displayName}` : auth.displayName,
            body: peerPrefs.notifications_preview === 1 ? pushPreviewBody : 'Nova mensagem recebida',
            tag: `conv-${convId}`,
            conversationId: convId,
          });
        }
      }
    }

    res.status(201).json({ message: messageForSender });
    maybeRespondAsLiveTestPeer(db, hub, convId, auth.userId, auth.displayName, msgId, msgType, content);
  });

  router.post('/conversations/:id/messages/batch-delete', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);
    const scope = req.body?.scope === 'me' ? 'me' : 'everyone';
    const ids: string[] = Array.isArray(req.body?.messageIds) ? req.body.messageIds.map(String).slice(0, 100) : [];
    if (ids.length === 0) {
      res.status(400).json({ error: 'Selecione pelo menos uma mensagem.' });
      return;
    }

    const part = db
      .prepare('SELECT role FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId) as { role: string } | undefined;
    if (!part) {
      res.status(403).json({ error: 'Acesso negado.' });
      return;
    }

    const canModerate = part.role === 'owner' || part.role === 'admin';
    const deletedIds: string[] = [];
    const nowIso = new Date().toISOString();
    const limitMs = 48 * 60 * 60 * 1000;

    db.transaction(() => {
      for (const msgId of ids) {
        const row = db
          .prepare('SELECT id, sender_id, created_at FROM messages WHERE id = ? AND conversation_id = ?')
          .get(msgId, convId) as { id: string; sender_id: string; created_at: string } | undefined;
        if (!row) continue;

        if (scope === 'me') {
          db.prepare('INSERT OR IGNORE INTO hidden_messages (user_id, message_id, created_at) VALUES (?, ?, ?)').run(
            auth.userId,
            msgId,
            nowIso
          );
          deletedIds.push(msgId);
          continue;
        }

        if (row.sender_id !== auth.userId && !canModerate) continue;
        if (!canModerate && Date.now() - new Date(row.created_at).getTime() > limitMs) continue;

        db.prepare(`UPDATE messages SET is_deleted = 1, content = '', media_url = NULL, updated_at = ? WHERE id = ? AND is_deleted = 0`).run(
          nowIso,
          msgId
        );
        deletedIds.push(msgId);
      }
    })();

    if (scope === 'everyone') {
      const hub = getHub();
      for (const msgId of deletedIds) {
        hub?.broadcastToConversation(convId, 'message:delete', { id: msgId, conversationId: convId });
      }
    }

    res.json({ deletedIds, scope });
  });

  router.patch('/messages/:id', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const msgId = String(req.params.id);
    const content = sanitizeDisplayText(req.body?.content, 8000);
    if (!content) {
      res.status(400).json({ error: 'Conteúdo inválido.' });
      return;
    }

    const row = db.prepare('SELECT conversation_id, sender_id, is_deleted FROM messages WHERE id = ?').get(msgId) as
      | { conversation_id: string; sender_id: string; is_deleted: number }
      | undefined;

    if (!row || row.is_deleted === 1) {
      res.status(404).json({ error: 'Mensagem não encontrada.' });
      return;
    }
    if (row.sender_id !== auth.userId) {
      res.status(403).json({ error: 'Apenas o autor pode editar esta mensagem.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE messages SET content = ?, is_edited = 1, updated_at = ? WHERE id = ?').run(content, nowIso, msgId);
    getHub()?.broadcastToConversation(row.conversation_id, 'message:edit', { id: msgId, conversationId: row.conversation_id, content, updatedAt: nowIso });
    res.json({ ok: true, content, updatedAt: nowIso });
  });

  router.delete('/messages/:id', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const msgId = String(req.params.id);
    const scope = req.query.scope === 'me' || req.body?.scope === 'me' ? 'me' : 'everyone';
    const row = db.prepare('SELECT conversation_id, sender_id, created_at FROM messages WHERE id = ?').get(msgId) as
      | { conversation_id: string; sender_id: string; created_at: string }
      | undefined;

    if (!row) {
      res.status(404).json({ error: 'Mensagem não encontrada.' });
      return;
    }

    const part = db
      .prepare('SELECT role FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(row.conversation_id, auth.userId) as { role: string } | undefined;

    if (!part) {
      res.status(403).json({ error: 'Sem permissão para acessar esta mensagem.' });
      return;
    }

    const nowIso = new Date().toISOString();
    if (scope === 'me') {
      db.prepare('INSERT OR IGNORE INTO hidden_messages (user_id, message_id, created_at) VALUES (?, ?, ?)').run(
        auth.userId,
        msgId,
        nowIso
      );
      res.json({ ok: true, scope: 'me' });
      return;
    }

    const canModerate = part.role === 'owner' || part.role === 'admin';
    if (row.sender_id !== auth.userId && !canModerate) {
      res.status(403).json({ error: 'Sem permissão para apagar esta mensagem para todos.' });
      return;
    }

    const limitMs = 48 * 60 * 60 * 1000;
    if (!canModerate && Date.now() - new Date(row.created_at).getTime() > limitMs) {
      res.status(403).json({ error: 'O prazo de 48h para apagar para todos expirou. Use Apagar para mim.' });
      return;
    }

    db.prepare(`UPDATE messages SET is_deleted = 1, content = '', media_url = NULL, updated_at = ? WHERE id = ?`).run(
      nowIso,
      msgId
    );

    getHub()?.broadcastToConversation(row.conversation_id, 'message:delete', { id: msgId, conversationId: row.conversation_id });
    res.json({ ok: true, scope: 'everyone' });
  });

  router.post('/messages/:id/reactions', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const msgId = String(req.params.id);
    const emoji = sanitizeDisplayText(req.body?.emoji, 16);
    if (!emoji) {
      res.status(400).json({ error: 'Reação inválida.' });
      return;
    }

    const msg = db.prepare('SELECT conversation_id, sender_id FROM messages WHERE id = ?').get(msgId) as
      | { conversation_id: string; sender_id: string }
      | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Mensagem não encontrada.' });
      return;
    }

    const isMember = db
      .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(msg.conversation_id, auth.userId);
    if (!isMember) {
      res.status(403).json({ error: 'Acesso negado.' });
      return;
    }

    const userAlreadyReacted = db
      .prepare('SELECT emoji FROM message_reactions WHERE message_id = ? AND user_id = ?')
      .get(msgId, auth.userId) as { emoji: string } | undefined;

    if (userAlreadyReacted) {
      res.status(400).json({ error: 'Você já reagiu a esta mensagem.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare('INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(
      msgId,
      auth.userId,
      emoji,
      nowIso
    );
    if (msg.sender_id !== auth.userId) {
      db.prepare(`INSERT INTO notifications (id, user_id, type, title, body, ref_id, created_at) VALUES (?, ?, 'reaction', ?, ?, ?, ?)`).run(
        crypto.randomUUID(),
        msg.sender_id,
        'Nova reação',
        `${auth.displayName} reagiu com ${emoji}`,
        msg.conversation_id,
        nowIso
      );
    }

    const members = db
      .prepare('SELECT user_id FROM conversation_participants WHERE conversation_id = ?')
      .all(msg.conversation_id) as Array<{ user_id: string }>;
    const rawRow = db
      .prepare(`SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`)
      .get(msgId) as Record<string, unknown>;
    const updatedMsg = hydrateMessageRow(db, rawRow, auth.userId, members.length);

    const hub = getHub();
    for (const m of members) {
      const hydratedForMember = hydrateMessageRow(db, rawRow, m.user_id, members.length);
      hub?.sendToUser(m.user_id, 'message:reaction', {
        messageId: msgId,
        conversationId: msg.conversation_id,
        reactions: hydratedForMember.reactions,
      });
    }
    res.json({ reactions: updatedMsg.reactions });
  });

  router.put('/messages/:id/reactions', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const msgId = String(req.params.id);
    const emoji = sanitizeDisplayText(req.body?.emoji, 16);
    if (!emoji) {
      res.status(400).json({ error: 'Reação inválida.' });
      return;
    }

    const msg = db.prepare('SELECT conversation_id, sender_id FROM messages WHERE id = ?').get(msgId) as
      | { conversation_id: string; sender_id: string }
      | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Mensagem não encontrada.' });
      return;
    }

    const isMember = db
      .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(msg.conversation_id, auth.userId);
    if (!isMember) {
      res.status(403).json({ error: 'Acesso negado.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.transaction(() => {
      db.prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?').run(msgId, auth.userId);
      db.prepare('INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(
        msgId,
        auth.userId,
        emoji,
        nowIso
      );
    })();

    const members = db
      .prepare('SELECT user_id FROM conversation_participants WHERE conversation_id = ?')
      .all(msg.conversation_id) as Array<{ user_id: string }>;
    const rawRow = db
      .prepare(`SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`)
      .get(msgId) as Record<string, unknown>;
    const updatedMsg = hydrateMessageRow(db, rawRow, auth.userId, members.length);

    const hub = getHub();
    for (const m of members) {
      const hydratedForMember = hydrateMessageRow(db, rawRow, m.user_id, members.length);
      hub?.sendToUser(m.user_id, 'message:reaction', {
        messageId: msgId,
        conversationId: msg.conversation_id,
        reactions: hydratedForMember.reactions,
      });
    }
    res.json({ reactions: updatedMsg.reactions });
  });

  router.delete('/messages/:id/reactions', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const msgId = String(req.params.id);

    const msg = db.prepare('SELECT conversation_id FROM messages WHERE id = ?').get(msgId) as
      | { conversation_id: string }
      | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Mensagem não encontrada.' });
      return;
    }

    const isMember = db
      .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(msg.conversation_id, auth.userId);
    if (!isMember) {
      res.status(403).json({ error: 'Acesso negado.' });
      return;
    }

    db.prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?').run(msgId, auth.userId);

    const members = db
      .prepare('SELECT user_id FROM conversation_participants WHERE conversation_id = ?')
      .all(msg.conversation_id) as Array<{ user_id: string }>;
    const rawRow = db
      .prepare(`SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`)
      .get(msgId) as Record<string, unknown>;
    const updatedMsg = hydrateMessageRow(db, rawRow, auth.userId, members.length);

    const hub = getHub();
    for (const m of members) {
      const hydratedForMember = hydrateMessageRow(db, rawRow, m.user_id, members.length);
      hub?.sendToUser(m.user_id, 'message:reaction', {
        messageId: msgId,
        conversationId: msg.conversation_id,
        reactions: hydratedForMember.reactions,
      });
    }
    res.json({ reactions: updatedMsg.reactions });
  });

  router.post('/messages/:id/poll-vote', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const msgId = String(req.params.id);
    const optionId = typeof req.body?.optionId === 'string' ? req.body.optionId : '';
    if (!optionId) {
      res.status(400).json({ error: 'Opção inválida.' });
      return;
    }

    const msg = db
      .prepare('SELECT conversation_id, type, content FROM messages WHERE id = ? AND is_deleted = 0')
      .get(msgId) as { conversation_id: string; type: string; content: string } | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Enquete não encontrada.' });
      return;
    }
    if (msg.type !== 'poll') {
      res.status(400).json({ error: 'Esta mensagem não é uma enquete.' });
      return;
    }

    const isMember = db
      .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(msg.conversation_id, auth.userId);
    if (!isMember) {
      res.status(403).json({ error: 'Acesso negado.' });
      return;
    }

    let poll: {
      question: string;
      allowMultiple?: boolean;
      options: Array<{ id: string; text: string; voterIds: string[] }>;
    };
    try {
      poll = JSON.parse(msg.content);
    } catch {
      res.status(400).json({ error: 'Enquete corrompida.' });
      return;
    }

    const targetOpt = Array.isArray(poll.options) ? poll.options.find((o) => o.id === optionId) : undefined;
    if (!targetOpt) {
      res.status(400).json({ error: 'Opção de enquete inexistente.' });
      return;
    }

    const alreadyVoted = Array.isArray(targetOpt.voterIds) && targetOpt.voterIds.includes(auth.userId);
    poll.options = poll.options.map((opt) => {
      const voters = Array.isArray(opt.voterIds) ? opt.voterIds.filter((uid) => uid !== auth.userId) : [];
      if (opt.id === optionId) {
        if (!alreadyVoted) voters.push(auth.userId);
        return { ...opt, voterIds: voters };
      }
      return poll.allowMultiple ? { ...opt, voterIds: Array.isArray(opt.voterIds) ? opt.voterIds : [] } : { ...opt, voterIds: voters };
    });

    const nextContent = JSON.stringify(poll);
    db.prepare('UPDATE messages SET content = ?, updated_at = ? WHERE id = ?').run(
      nextContent,
      new Date().toISOString(),
      msgId
    );

    const participantCount = (
      db.prepare('SELECT COUNT(*) AS cnt FROM conversation_participants WHERE conversation_id = ?').get(msg.conversation_id) as { cnt: number }
    ).cnt;
    const rawRow = db
      .prepare(`SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`)
      .get(msgId) as Record<string, unknown>;
    const updatedMsg = hydrateMessageRow(db, rawRow, auth.userId, participantCount);

    getHub()?.broadcastToConversation(msg.conversation_id, 'message:poll', {
      messageId: msgId,
      conversationId: msg.conversation_id,
      content: nextContent,
    });

    res.json({ message: updatedMsg });
  });

  router.post('/messages/:id/pin', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const msgId = String(req.params.id);
    const msg = db.prepare('SELECT conversation_id, is_pinned FROM messages WHERE id = ? AND is_deleted = 0').get(msgId) as
      | { conversation_id: string; is_pinned: number }
      | undefined;

    if (!msg) {
      res.status(404).json({ error: 'Mensagem não encontrada.' });
      return;
    }

    const isMember = db
      .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(msg.conversation_id, auth.userId);
    if (!isMember) {
      res.status(403).json({ error: 'Acesso negado.' });
      return;
    }

    const nextPinned = msg.is_pinned === 1 ? 0 : 1;
    db.prepare('UPDATE messages SET is_pinned = ? WHERE id = ?').run(nextPinned, msgId);
    getHub()?.broadcastToConversation(msg.conversation_id, 'message:pin', {
      messageId: msgId,
      conversationId: msg.conversation_id,
      isPinned: nextPinned === 1,
    });
    res.json({ isPinned: nextPinned === 1 });
  });

  router.post('/messages/:id/star', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const msgId = String(req.params.id);
    const msg = db
      .prepare('SELECT conversation_id FROM messages WHERE id = ? AND is_deleted = 0')
      .get(msgId) as { conversation_id: string } | undefined;

    if (!msg) {
      res.status(404).json({ error: 'Mensagem não encontrada.' });
      return;
    }

    const isMember = db
      .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(msg.conversation_id, auth.userId);
    if (!isMember) {
      res.status(403).json({ error: 'Acesso negado.' });
      return;
    }

    const existing = db
      .prepare('SELECT 1 FROM starred_messages WHERE user_id = ? AND message_id = ?')
      .get(auth.userId, msgId);

    if (existing) {
      db.prepare('DELETE FROM starred_messages WHERE user_id = ? AND message_id = ?').run(auth.userId, msgId);
      res.json({ isStarred: false });
    } else {
      db.prepare('INSERT INTO starred_messages (user_id, message_id, created_at) VALUES (?, ?, ?)').run(
        auth.userId,
        msgId,
        new Date().toISOString()
      );
      res.json({ isStarred: true });
    }
  });

  router.get('/messages/starred', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const nowIso = new Date().toISOString();
    const rows = db
      .prepare(`
        SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar,
               c.title AS conv_title, c.type AS conv_type, sm.created_at AS starred_at
        FROM starred_messages sm
        JOIN messages m ON m.id = sm.message_id
        JOIN users u ON u.id = m.sender_id
        JOIN conversations c ON c.id = m.conversation_id
        JOIN conversation_participants cp ON cp.conversation_id = c.id AND cp.user_id = ?
        WHERE sm.user_id = ?
          AND m.is_deleted = 0
          AND (m.expires_at IS NULL OR m.expires_at > ?)
        ORDER BY sm.created_at DESC
        LIMIT 100
      `)
      .all(auth.userId, auth.userId, nowIso) as Array<Record<string, unknown>>;

    const items = rows.map((r) => {
      let conversationTitle = String(r.conv_title || '');
      if (r.conv_type === 'direct') {
        const other = db
          .prepare(`
            SELECT u.display_name
            FROM conversation_participants cp
            JOIN users u ON u.id = cp.user_id
            WHERE cp.conversation_id = ? AND cp.user_id != ?
            LIMIT 1
          `)
          .get(String(r.conversation_id), auth.userId) as { display_name?: string } | undefined;
        conversationTitle = other?.display_name || 'Conversa privada';
      }
      return {
        message: hydrateMessageRow(db, r, auth.userId, 2),
        conversationTitle,
        starredAt: String(r.starred_at),
      };
    });

    res.json({ items });
  });

  router.post('/conversations/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const convId = String(req.params.id);

    const isMember = db
      .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
      .get(convId, auth.userId);
    if (!isMember) {
      res.status(403).json({ error: 'Acesso negado.' });
      return;
    }

    const settings = getUserSettings(db, auth.userId);
    const nowIso = new Date().toISOString();

    db.prepare('UPDATE conversation_participants SET is_marked_unread = 0 WHERE conversation_id = ? AND user_id = ?').run(
      convId,
      auth.userId
    );
    db.prepare(`
      INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at)
      SELECT m.id, ?, COALESCE(mr.delivered_at, ?), ?
      FROM messages m
      LEFT JOIN message_receipts mr ON mr.message_id = m.id AND mr.user_id = ?
      WHERE m.conversation_id = ? AND m.sender_id != ? AND (mr.read_at IS NULL)
      ON CONFLICT(message_id, user_id) DO UPDATE SET
        delivered_at = COALESCE(message_receipts.delivered_at, excluded.delivered_at),
        read_at = excluded.read_at
    `).run(auth.userId, nowIso, nowIso, auth.userId, convId, auth.userId);

    if (settings.privacyReadReceipts) {
      getHub()?.broadcastToConversation(convId, 'message:read', { conversationId: convId, readerId: auth.userId, readAt: nowIso }, auth.userId);
    }

    res.json({ ok: true });
  });

  // ===========================================================================
  // UPLOADS (AUTH-GATED, MAGIC-BYTE VALIDATED & AUTHORIZATION-CHECKED)
  // ===========================================================================
  router.post('/uploads', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    upload.single('file')(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err.message || 'Falha no upload do arquivo.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'Nenhum arquivo enviado.' });
        return;
      }

      const purpose = typeof req.query.purpose === 'string' ? req.query.purpose : '';
      if ((purpose === 'avatar' || purpose === 'banner') && !AVATAR_UPLOAD_MIMES.has(req.file.mimetype)) {
        fs.rmSync(req.file.path, { force: true });
        res.status(400).json({ error: 'Formato inválido para perfil. Use JPEG, PNG, WebP, GIF, MP4 ou WebM.' });
        return;
      }
      if ((purpose === 'avatar' || purpose === 'banner') && req.file.size > 50 * 1024 * 1024) {
        fs.rmSync(req.file.path, { force: true });
        res.status(400).json({ error: 'O vídeo ou GIF do perfil deve ter no máximo 50 MB.' });
        return;
      }

      if (!hasValidMagicBytes(req.file.path, req.file.mimetype)) {
        fs.rmSync(req.file.path, { force: true });
        res.status(400).json({ error: 'Conteúdo do arquivo não corresponde ao formato declarado.' });
        return;
      }

      recentUploadOwners.set(req.file.filename, {
        userId: auth.userId,
        isGuest: auth.isGuest,
        createdAt: Date.now(),
      });
      if (recentUploadOwners.size > 2000) {
        const cutoff = Date.now() - 2 * 60 * 60 * 1000;
        for (const [k, v] of recentUploadOwners.entries()) {
          if (v.createdAt < cutoff) recentUploadOwners.delete(k);
        }
      }

      res.status(201).json({
        url: `/api/uploads/${req.file.filename}`,
        mime: req.file.mimetype,
        size: req.file.size,
        name: sanitizeDisplayText(req.file.originalname, 160),
      });
    });
  });

  router.post('/uploads/inline', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const mime = typeof req.body?.mime === 'string' ? req.body.mime.trim().toLowerCase() : '';
    const purpose = typeof req.body?.purpose === 'string' ? req.body.purpose : '';
    const rawName = sanitizeDisplayText(req.body?.name, 160) || 'arquivo';
    const rawBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64 : '';

    if (!ALLOWED_UPLOAD_MIMES.has(mime)) {
      res.status(400).json({ error: 'Tipo de arquivo não permitido.' });
      return;
    }
    if ((purpose === 'avatar' || purpose === 'banner') && !AVATAR_UPLOAD_MIMES.has(mime)) {
      res.status(400).json({ error: 'Formato inválido para perfil. Use JPEG, PNG, WebP, GIF, MP4 ou WebM.' });
      return;
    }

    const commaIdx = rawBase64.indexOf(',');
    const cleanB64 = (commaIdx !== -1 && rawBase64.startsWith('data:') ? rawBase64.slice(commaIdx + 1) : rawBase64).replace(/\s+/g, '');
    if (!cleanB64) {
      res.status(400).json({ error: 'Nenhum arquivo enviado.' });
      return;
    }

    const buffer = Buffer.from(cleanB64, 'base64');
    if (buffer.length === 0 || buffer.length > 2 * 1024 * 1024) {
      res.status(400).json({ error: 'Tamanho de arquivo inválido para envio direto.' });
      return;
    }

    const ext = MIME_TO_EXT[mime] || '.bin';
    const filename = `${crypto.randomUUID()}${ext}`;
    const destPath = path.join(uploadDir, filename);
    fs.writeFileSync(destPath, buffer);

    if (!hasValidMagicBytes(destPath, mime)) {
      fs.rmSync(destPath, { force: true });
      res.status(400).json({ error: 'Conteúdo do arquivo não corresponde ao formato declarado.' });
      return;
    }

    recentUploadOwners.set(filename, {
      userId: auth.userId,
      isGuest: auth.isGuest,
      createdAt: Date.now(),
    });
    if (recentUploadOwners.size > 2000) {
      const cutoff = Date.now() - 2 * 60 * 60 * 1000;
      for (const [k, v] of recentUploadOwners.entries()) {
        if (v.createdAt < cutoff) recentUploadOwners.delete(k);
      }
    }

    res.status(201).json({
      url: `/api/uploads/${filename}`,
      mime,
      size: buffer.length,
      name: rawName,
    });
  });

  router.get('/uploads/:filename', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const filename = path.basename(String(req.params.filename));
    const resolved = path.resolve(uploadDir, filename);
    if (!resolved.startsWith(uploadDir + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Arquivo não encontrado.' });
      return;
    }

    const mediaUrl = `/api/uploads/${filename}`;
    let authorized = false;

    const msgRefs = db
      .prepare('SELECT conversation_id FROM messages WHERE media_url = ?')
      .all(mediaUrl) as Array<{ conversation_id: string }>;

    if (msgRefs.length > 0) {
      authorized = msgRefs.some((m) =>
        Boolean(
          db
            .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
            .get(m.conversation_id, auth.userId)
        )
      );
    } else {
      const storyRef = db
        .prepare(`
          SELECT s.user_id, s.privacy, u.is_guest, u.guest_owner_id, COALESCE(us.privacy_stories, 'contacts') AS privacy_stories
          FROM stories s
          JOIN users u ON u.id = s.user_id
          LEFT JOIN user_settings us ON us.user_id = s.user_id
          WHERE s.media_url = ?
          LIMIT 1
        `)
        .get(mediaUrl) as
        | {
            user_id: string;
            privacy: string;
            is_guest: number;
            guest_owner_id: string | null;
            privacy_stories: string;
          }
        | undefined;

      if (storyRef) {
        if (storyRef.user_id === auth.userId) {
          authorized = true;
        } else if (auth.isGuest === (storyRef.is_guest === 1) && (!auth.isGuest || storyRef.guest_owner_id === auth.userId)) {
          const blocked = db
            .prepare('SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)')
            .get(auth.userId, storyRef.user_id, storyRef.user_id, auth.userId);
          const excluded = db
            .prepare(`SELECT 1 FROM story_privacy_targets WHERE user_id = ? AND target_user_id = ? AND mode = 'except'`)
            .get(storyRef.user_id, auth.userId);
          if (!blocked && !excluded) {
            if (storyRef.privacy_stories === 'only') {
              authorized = Boolean(
                db
                  .prepare(`SELECT 1 FROM story_privacy_targets WHERE user_id = ? AND target_user_id = ? AND mode = 'only'`)
                  .get(storyRef.user_id, auth.userId)
              );
            } else if (storyRef.privacy === 'public') {
              authorized = true;
            } else {
              authorized = Boolean(
                db.prepare('SELECT 1 FROM contacts WHERE user_id = ? AND contact_user_id = ?').get(auth.userId, storyRef.user_id)
              );
            }
          }
        }
      } else {
        const convAvatar = db
          .prepare('SELECT id FROM conversations WHERE avatar_url = ? LIMIT 1')
          .get(mediaUrl) as { id: string } | undefined;
        if (convAvatar) {
          authorized = Boolean(
            db
              .prepare('SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?')
              .get(convAvatar.id, auth.userId)
          );
        } else {
          const userAvatar = db
            .prepare('SELECT id, is_guest, guest_owner_id FROM users WHERE avatar_url = ? OR banner_url = ? LIMIT 1')
            .get(mediaUrl, mediaUrl) as { id: string; is_guest: number; guest_owner_id: string | null } | undefined;
          if (userAvatar) {
            authorized =
              userAvatar.id === auth.userId ||
              (auth.isGuest === (userAvatar.is_guest === 1) && (!auth.isGuest || userAvatar.guest_owner_id === auth.userId));
          } else {
            const stickerRef = db
              .prepare(`
                SELECT 1
                FROM stickers s
                JOIN sticker_packs sp ON sp.id = s.pack_id
                WHERE s.media_url = ? AND (sp.is_system = 1 OR sp.user_id = ?)
                LIMIT 1
              `)
              .get(mediaUrl, auth.userId);
            if (stickerRef) {
              authorized = true;
            } else {
              const themeRef = db
                .prepare(`
                  SELECT 1 FROM chat_themes WHERE user_id = ? AND (wallpaper_value = ? OR group_wallpaper_value = ?)
                  UNION
                  SELECT 1 FROM chat_preferences WHERE user_id = ? AND wallpaper_value = ?
                `)
                .get(auth.userId, mediaUrl, mediaUrl, auth.userId, mediaUrl);
              if (themeRef) {
                authorized = true;
              } else {
                const owner = recentUploadOwners.get(filename);
                if (owner && owner.userId === auth.userId) {
                  authorized = true;
                }
              }
            }
          }
        }
      }
    }

    if (!authorized) {
      res.status(403).json({ error: 'Sem permissão para acessar este arquivo.' });
      return;
    }

    res.sendFile(resolved);
  });

  // ===========================================================================
  // STORIES (ATUALIZAÇÕES, PRIVACIDADE GRANULAR, SILENCIAR, OVERLAYS)
  // ===========================================================================
  router.get('/stories', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    res.json({ groups: getActiveStoriesForUser(db, auth.userId, auth.isGuest, getHub()) });
  });

  router.get('/stories/privacy', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const settings = getUserSettings(db, auth.userId);
    const targets = db
      .prepare('SELECT target_user_id, mode FROM story_privacy_targets WHERE user_id = ?')
      .all(auth.userId) as Array<{ target_user_id: string; mode: 'except' | 'only' }>;
    const muted = db
      .prepare(`
        SELECT u.id, u.display_name, u.avatar_url, u.incon_id
        FROM muted_stories ms JOIN users u ON u.id = ms.muted_user_id
        WHERE ms.user_id = ?
      `)
      .all(auth.userId) as Array<{ id: string; display_name: string; avatar_url: string | null; incon_id: string }>;

    res.json({
      privacyMode: settings.privacyStories,
      exceptUserIds: targets.filter((t) => t.mode === 'except').map((t) => t.target_user_id),
      onlyUserIds: targets.filter((t) => t.mode === 'only').map((t) => t.target_user_id),
      mutedUsers: muted.map((m) => ({
        id: m.id,
        displayName: m.display_name,
        avatarUrl: m.avatar_url,
        inconId: m.incon_id,
      })),
    });
  });

  router.put('/stories/privacy', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const mode = ['contacts', 'everyone', 'except', 'only'].includes(req.body?.privacyMode)
      ? req.body.privacyMode
      : 'contacts';
    const exceptIds: string[] = Array.isArray(req.body?.exceptUserIds) ? req.body.exceptUserIds.map(String) : [];
    const onlyIds: string[] = Array.isArray(req.body?.onlyUserIds) ? req.body.onlyUserIds.map(String) : [];

    db.transaction(() => {
      db.prepare('UPDATE user_settings SET privacy_stories = ? WHERE user_id = ?').run(mode, auth.userId);
      db.prepare('DELETE FROM story_privacy_targets WHERE user_id = ?').run(auth.userId);
      const ins = db.prepare('INSERT OR IGNORE INTO story_privacy_targets (user_id, target_user_id, mode) VALUES (?, ?, ?)');
      for (const tid of exceptIds) ins.run(auth.userId, tid, 'except');
      for (const tid of onlyIds) ins.run(auth.userId, tid, 'only');
    })();

    res.json({ ok: true, privacyMode: mode });
  });

  router.post('/stories/mute/:targetUserId', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const targetId = String(req.params.targetUserId);
    if (targetId === auth.userId) {
      res.status(400).json({ error: 'Não é possível silenciar seus próprios stories.' });
      return;
    }
    db.prepare('INSERT OR IGNORE INTO muted_stories (user_id, muted_user_id, created_at) VALUES (?, ?, ?)').run(
      auth.userId,
      targetId,
      new Date().toISOString()
    );
    res.json({ ok: true });
  });

  router.delete('/stories/mute/:targetUserId', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    db.prepare('DELETE FROM muted_stories WHERE user_id = ? AND muted_user_id = ?').run(
      auth.userId,
      String(req.params.targetUserId)
    );
    res.json({ ok: true });
  });

  router.post('/stories', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const type = ['image', 'video', 'text'].includes(req.body?.type) ? req.body.type : 'text';
    const mediaUrl =
      typeof req.body?.mediaUrl === 'string' && req.body.mediaUrl.startsWith('/api/uploads/')
        ? req.body.mediaUrl
        : null;
    const textContent = sanitizeDisplayText(req.body?.textContent, 400);
    const bgColor = sanitizeDisplayText(req.body?.bgColor, 20) || '#101010';
    const filterCss = sanitizeDisplayText(req.body?.filterCss, 120) || null;
    const overlays = Array.isArray(req.body?.overlays) ? req.body.overlays.slice(0, 20) : [];
    const privacy = req.body?.privacy === 'public' ? 'public' : 'contacts';

    if (type !== 'text' && !mediaUrl) {
      res.status(400).json({ error: 'Envie uma imagem ou vídeo para este story.' });
      return;
    }
    if (type === 'text' && !textContent && overlays.length === 0) {
      res.status(400).json({ error: 'Escreva um texto ou adicione figurinhas para publicar sua atualização.' });
      return;
    }

    const storyId = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();

    db.prepare(`
      INSERT INTO stories (id, user_id, type, media_url, text_content, bg_color, filter_css, overlays_json, privacy, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      storyId,
      auth.userId,
      type,
      mediaUrl,
      textContent || null,
      bgColor,
      filterCss,
      overlays.length > 0 ? JSON.stringify(overlays) : null,
      privacy,
      expiresAt,
      now.toISOString()
    );

    const contactRows = db.prepare('SELECT contact_user_id FROM contacts WHERE user_id = ?').all(auth.userId) as Array<{
      contact_user_id: string;
    }>;
    const hub = getHub();
    for (const c of contactRows) {
      hub?.sendToUser(c.contact_user_id, 'story:new', { storyId, userId: auth.userId });
    }

    res.status(201).json({ id: storyId, expiresAt });
  });

  router.post('/stories/:id/view', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const storyId = String(req.params.id);
    db.prepare(`INSERT OR IGNORE INTO story_views (story_id, viewer_id, viewed_at) VALUES (?, ?, ?)`).run(
      storyId,
      auth.userId,
      new Date().toISOString()
    );
    res.json({ ok: true });
  });

  router.post('/stories/:id/react', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const storyId = String(req.params.id);
    const emoji = sanitizeDisplayText(req.body?.emoji, 16) || '❤️';
    const story = db.prepare('SELECT user_id FROM stories WHERE id = ?').get(storyId) as { user_id: string } | undefined;
    if (!story) {
      res.status(404).json({ error: 'Story expirado ou não encontrado.' });
      return;
    }

    const existing = db
      .prepare('SELECT 1 FROM story_reactions WHERE story_id = ? AND user_id = ? AND emoji = ?')
      .get(storyId, auth.userId, emoji);
    let convId: string | null = null;
    const nowIso = new Date().toISOString();

    if (existing) {
      db.prepare('DELETE FROM story_reactions WHERE story_id = ? AND user_id = ? AND emoji = ?').run(storyId, auth.userId, emoji);
    } else {
      db.prepare('INSERT INTO story_reactions (id, story_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?, ?)').run(
        crypto.randomUUID(),
        storyId,
        auth.userId,
        emoji,
        nowIso
      );
      if (story.user_id !== auth.userId) {
        getHub()?.sendToUser(story.user_id, 'story:reaction', { storyId, fromName: auth.displayName, emoji });

        // Forward reaction as a direct message in chat with story author
        let conv = db
          .prepare(`
            SELECT c.id FROM conversations c
            JOIN conversation_participants p1 ON p1.conversation_id = c.id AND p1.user_id = ?
            JOIN conversation_participants p2 ON p2.conversation_id = c.id AND p2.user_id = ?
            WHERE c.type = 'direct' LIMIT 1
          `)
          .get(auth.userId, story.user_id) as { id: string } | undefined;

        if (!conv) {
          const newConvId = crypto.randomUUID();
          db.transaction(() => {
            db.prepare(`INSERT INTO conversations (id, type, created_by, created_at, updated_at) VALUES (?, 'direct', ?, ?, ?)`).run(
              newConvId,
              auth.userId,
              nowIso,
              nowIso
            );
            db.prepare(`INSERT INTO conversation_participants (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`).run(
              newConvId,
              auth.userId,
              nowIso
            );
            db.prepare(`INSERT INTO conversation_participants (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`).run(
              newConvId,
              story.user_id,
              nowIso
            );
          })();
          conv = { id: newConvId };
        }
        convId = conv.id;

        const msgId = crypto.randomUUID();
        const content = `Reagiu ao seu story: ${emoji}`;
        db.prepare(`INSERT INTO messages (id, conversation_id, sender_id, type, content, created_at) VALUES (?, ?, ?, 'text', ?, ?)`).run(
          msgId,
          conv.id,
          auth.userId,
          content,
          nowIso
        );
        db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(nowIso, conv.id);

        const rawRow = db
          .prepare(`SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`)
          .get(msgId) as Record<string, unknown>;
        const msg = hydrateMessageRow(db, rawRow, story.user_id, 2);
        getHub()?.sendToUser(story.user_id, 'message:new', msg);
        getHub()?.sendToUser(auth.userId, 'message:new', msg);
      }
    }
    res.json({ ok: true, conversationId: convId });
  });

  router.post('/stories/:id/reply', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const storyId = String(req.params.id);
    const text = sanitizeDisplayText(req.body?.content, 1000);
    if (!text) {
      res.status(400).json({ error: 'Mensagem vazia.' });
      return;
    }

    const story = db.prepare('SELECT user_id, text_content FROM stories WHERE id = ?').get(storyId) as
      | { user_id: string; text_content: string | null }
      | undefined;
    if (!story) {
      res.status(404).json({ error: 'Story não encontrado.' });
      return;
    }
    if (story.user_id === auth.userId) {
      res.status(400).json({ error: 'Você não pode responder ao próprio story.' });
      return;
    }

    let conv = db
      .prepare(`
        SELECT c.id FROM conversations c
        JOIN conversation_participants p1 ON p1.conversation_id = c.id AND p1.user_id = ?
        JOIN conversation_participants p2 ON p2.conversation_id = c.id AND p2.user_id = ?
        WHERE c.type = 'direct' LIMIT 1
      `)
      .get(auth.userId, story.user_id) as { id: string } | undefined;

    const nowIso = new Date().toISOString();
    if (!conv) {
      const convId = crypto.randomUUID();
      db.transaction(() => {
        db.prepare(`INSERT INTO conversations (id, type, created_by, created_at, updated_at) VALUES (?, 'direct', ?, ?, ?)`).run(
          convId,
          auth.userId,
          nowIso,
          nowIso
        );
        db.prepare(`INSERT INTO conversation_participants (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`).run(
          convId,
          auth.userId,
          nowIso
        );
        db.prepare(`INSERT INTO conversation_participants (conversation_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`).run(
          convId,
          story.user_id,
          nowIso
        );
      })();
      conv = { id: convId };
    }

    const msgId = crypto.randomUUID();
    const content = `Resposta ao story: "${text}"`;
    db.prepare(`INSERT INTO messages (id, conversation_id, sender_id, type, content, created_at) VALUES (?, ?, ?, 'text', ?, ?)`).run(
      msgId,
      conv.id,
      auth.userId,
      content,
      nowIso
    );
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(nowIso, conv.id);

    const rawRow = db
      .prepare(`SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`)
      .get(msgId) as Record<string, unknown>;
    const msg = hydrateMessageRow(db, rawRow, story.user_id, 2);
    getHub()?.sendToUser(story.user_id, 'message:new', msg);

    res.status(201).json({ conversationId: conv.id, messageId: msgId });
  });

  router.delete('/stories/:id', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const info = db.prepare('DELETE FROM stories WHERE id = ? AND user_id = ?').run(String(req.params.id), auth.userId);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Story não encontrado.' });
      return;
    }
    res.json({ ok: true });
  });

  // ===========================================================================
  // CALLS HISTORY, NOTIFICATIONS & GLOBAL SEARCH
  // ===========================================================================
  router.get('/calls', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    res.json({ calls: getUserCalls(db, auth.userId, getHub()) });
  });

  router.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const rows = db
      .prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`)
      .all(auth.userId) as Array<Record<string, unknown>>;

    res.json({
      notifications: rows.map((r) => ({
        id: String(r.id),
        type: String(r.type),
        title: String(r.title),
        body: String(r.body),
        refId: r.ref_id ? String(r.ref_id) : null,
        isRead: Number(r.is_read) === 1,
        createdAt: String(r.created_at),
      })),
    });
  });

  router.post('/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(auth.userId);
    res.json({ ok: true });
  });

  router.get('/search', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const q = sanitizeDisplayText(req.query.q, 80);
    if (q.length < 2) {
      res.json({ users: [], conversations: [], messages: [] });
      return;
    }

    const pattern = `%${q}%`;
    const cleanExactHandle = q.replace(/^@/, '');
    const cleanHandle = `%${cleanExactHandle}%`;
    const contactSet = getViewerContactIds(db, auth.userId);
    const users = (
      db
        .prepare(`
          SELECT u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about
          FROM users u
          LEFT JOIN user_settings us ON us.user_id = u.id
          WHERE u.id != ?
            AND u.is_guest = ?
            AND (? = 0 OR u.guest_owner_id = ?)
            AND (UPPER(u.incon_id) LIKE UPPER(?) OR LOWER(u.display_name) LIKE LOWER(?) OR LOWER(COALESCE(u.username, '')) LIKE LOWER(?))
            AND (
              COALESCE(us.profile_visibility, 'public') = 'public'
              OR EXISTS (SELECT 1 FROM contacts c WHERE c.user_id = ? AND c.contact_user_id = u.id)
              OR UPPER(u.incon_id) = UPPER(?)
              OR LOWER(COALESCE(u.username, '')) = LOWER(?)
            )
            AND NOT EXISTS (
              SELECT 1 FROM blocks b
              WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
                 OR (b.blocker_id = u.id AND b.blocked_id = ?)
            )
          LIMIT 15
        `)
        .all(
          auth.userId,
          auth.isGuest ? 1 : 0,
          auth.isGuest ? 1 : 0,
          auth.userId,
          pattern,
          pattern,
          cleanHandle,
          auth.userId,
          q,
          cleanExactHandle,
          auth.userId,
          auth.userId
        ) as Array<Record<string, unknown>>
    ).map((r) => mapUserRow(r, getHub(), false, contactSet.has(String(r.id))));

    const nowIso = new Date().toISOString();
    const allConversations = getUserConversations(db, auth.userId, getHub());
    const convTitleMap = new Map(allConversations.map((c) => [c.id, c.title]));
    const conversations = allConversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q.toLowerCase()) ||
        c.participants.some(
          (p) =>
            p.user.inconId.toLowerCase().includes(q.toLowerCase()) ||
            (p.user.username || '').toLowerCase().includes(q.toLowerCase())
        )
    );

    const msgRows = db
      .prepare(`
        SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar
        FROM messages m
        JOIN users u ON u.id = m.sender_id
        JOIN conversation_participants cp ON cp.conversation_id = m.conversation_id AND cp.user_id = ?
        WHERE m.is_deleted = 0
          AND m.type != 'e2ee'
          AND (m.expires_at IS NULL OR m.expires_at > ?)
          AND (LOWER(m.content) LIKE LOWER(?) OR LOWER(COALESCE(m.media_name, '')) LIKE LOWER(?))
          AND NOT EXISTS (SELECT 1 FROM hidden_messages hm WHERE hm.message_id = m.id AND hm.user_id = ?)
        ORDER BY m.created_at DESC
        LIMIT 30
      `)
      .all(auth.userId, nowIso, pattern, pattern, auth.userId) as Array<Record<string, unknown>>;

    res.json({
      users,
      conversations,
      messages: msgRows.map((r) => {
        const hydrated = hydrateMessageRow(db, r, auth.userId, 2);
        return {
          ...hydrated,
          conversationTitle: convTitleMap.get(hydrated.conversationId) || undefined,
        };
      }),
    });
  });

  const subDeps = {
    db,
    uploadDir,
    getHub,
    requireAuth,
    writeLimiter,
    authLimiter,
    recentUploadOwners,
    createSessionForUser,
  };
  router.use(createPushRouter(subDeps));
  router.use(createStickersRouter(subDeps));
  router.use(createCommunitiesRouter(subDeps));
  router.use(createExtraRouter(subDeps));

  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const rawStatus =
      typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : typeof (err as { statusCode?: unknown })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
    const status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
    const message = err instanceof Error && err.message ? err.message : 'Erro interno no servidor.';
    if (!res.headersSent) {
      res.status(status).json({ error: message });
    }
  });

  return router;
}
