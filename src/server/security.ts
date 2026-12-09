import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type Database from 'better-sqlite3';

export const SESSION_COOKIE_NAME = 'inconchat_session';

export function getAppOwnerEmail(): string {
  return (process.env.APP_OWNER_EMAIL || 'dhcarlinfull@gmail.com').trim().toLowerCase();
}

export function isOwnerEmail(email: unknown): boolean {
  if (typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  return Boolean(normalized) && normalized === getAppOwnerEmail();
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateSessionToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawToken);
  return { rawToken, tokenHash };
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateInconId(db: Database.Database): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 20; attempt++) {
    let block1 = '';
    let block2 = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 4; i++) block1 += chars[bytes[i] % chars.length];
    for (let i = 4; i < 6; i++) block2 += chars[bytes[i] % chars.length];
    const candidate = `INC-${block1}-${block2}`;
    const existing = db.prepare('SELECT 1 FROM users WHERE incon_id = ?').get(candidate);
    if (!existing) return candidate;
  }
  return `INC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

export function setSessionCookie(req: Request, res: Response, rawToken: string, maxAgeSeconds: number) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function extractTokenFromRequest(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) return cookies[SESSION_COOKIE_NAME];
  if (typeof req.query?.token === 'string' && req.query.token) {
    return req.query.token;
  }
  return null;
}

export function createRateLimiter(options: { windowMs: number; max: number; keyPrefix: string }) {
  const buckets = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${options.keyPrefix}:${ip}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const timestamps = (buckets.get(key) || []).filter((t) => t > cutoff);

    if (timestamps.length >= options.max) {
      res.status(429).json({
        error: 'Muitas solicitações. Aguarde alguns instantes antes de tentar novamente.',
      });
      return;
    }

    timestamps.push(now);
    buckets.set(key, timestamps);
    if (buckets.size > 5000) {
      for (const [k, v] of buckets.entries()) {
        if (v.every((t) => t <= cutoff)) buckets.delete(k);
      }
    }
    next();
  };
}

export function logAuditEvent(
  db: Database.Database,
  userId: string | null,
  eventType: string,
  metadata: Record<string, unknown>,
  ipAddress?: string | null
) {
  try {
    db.prepare(`
      INSERT INTO audit_events (id, user_id, event_type, metadata, ip_address, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(crypto.randomUUID(), userId, eventType, JSON.stringify(metadata), ipAddress || null, new Date().toISOString());
  } catch {
    // Non-fatal logging guard
  }
}

export function sanitizeDisplayText(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, maxLen);
}
