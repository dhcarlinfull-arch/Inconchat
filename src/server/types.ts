import type { Request, RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import type { RealtimeHub } from './realtime.ts';

export interface AuthContext {
  userId: string;
  sessionId: string;
  inconId: string;
  displayName: string;
  avatarUrl: string | null;
  isGuest: boolean;
}

export interface AuthedRequest extends Request {
  auth?: AuthContext;
}

export interface RecentUploadEntry {
  userId: string;
  isGuest: boolean;
  createdAt: number;
}

export interface SubRouterDeps {
  db: Database.Database;
  uploadDir: string;
  getHub: () => RealtimeHub | undefined;
  requireAuth: RequestHandler;
  writeLimiter: RequestHandler;
  authLimiter: RequestHandler;
  recentUploadOwners: Map<string, RecentUploadEntry>;
  createSessionForUser: (
    req: Request,
    res: import('express').Response,
    userId: string,
    deviceLabel?: string
  ) => { rawToken: string; sessionId: string };
}

export const ALLOWED_UPLOAD_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'audio/webm',
  'audio/ogg',
  'audio/mpeg',
  'audio/mp4',
  'audio/aac',
  'audio/x-m4a',
  'audio/wav',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

export const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'audio/webm': '.weba',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/x-m4a': '.m4a',
  'audio/wav': '.wav',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'application/zip': '.zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
};

export const AVATAR_UPLOAD_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

export function sanitizeHexColor(input: unknown, fallback: string): string {
  if (typeof input !== 'string') return fallback;
  const trimmed = input.trim();
  return /^#[0-9A-Fa-f]{6}$/.test(trimmed) ? trimmed.toUpperCase() : fallback;
}
