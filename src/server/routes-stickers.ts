import crypto from 'node:crypto';
import express from 'express';
import { sanitizeDisplayText } from './security.ts';
import type { StickerItem, StickerPackItem } from '../types.ts';
import type { AuthedRequest, SubRouterDeps } from './types.ts';

export function createStickersRouter({ db, requireAuth, writeLimiter }: SubRouterDeps) {
  const router = express.Router();

  router.get('/stickers/packs', requireAuth, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const packRows = db
      .prepare(`
        SELECT sp.*
        FROM sticker_packs sp
        WHERE sp.is_system = 1 OR sp.user_id = ?
        ORDER BY sp.is_system DESC, sp.created_at DESC
      `)
      .all(auth.userId) as Array<Record<string, unknown>>;

    const packs: StickerPackItem[] = packRows.map((p) => {
      const packId = String(p.id);
      const itemRows = db
        .prepare('SELECT * FROM stickers WHERE pack_id = ? ORDER BY created_at DESC')
        .all(packId) as Array<Record<string, unknown>>;

      const items: StickerItem[] = itemRows.map((s) => ({
        id: String(s.id),
        packId,
        kind: (String(s.kind) as StickerItem['kind']) || 'image',
        label: String(s.label || ''),
        content: String(s.content || ''),
        mediaUrl: s.media_url ? String(s.media_url) : null,
        createdAt: String(s.created_at),
      }));

      return {
        id: packId,
        userId: p.user_id ? String(p.user_id) : null,
        name: String(p.name),
        kind: p.kind === 'gif' ? 'gif' : 'sticker',
        isSystem: Number(p.is_system) === 1,
        items,
        createdAt: String(p.created_at),
      };
    });

    res.json({ packs });
  });

  router.post('/stickers/packs', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const name = sanitizeDisplayText(req.body?.name, 50);
    const kind = req.body?.kind === 'gif' ? 'gif' : 'sticker';
    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Informe um nome para o pacote (mínimo 2 caracteres).' });
      return;
    }

    const packId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    db.prepare(`
      INSERT INTO sticker_packs (id, user_id, name, kind, is_system, created_at)
      VALUES (?, ?, ?, ?, 0, ?)
    `).run(packId, auth.userId, name, kind, nowIso);

    const pack: StickerPackItem = {
      id: packId,
      userId: auth.userId,
      name,
      kind,
      isSystem: false,
      items: [],
      createdAt: nowIso,
    };

    res.status(201).json({ pack });
  });

  router.delete('/stickers/packs/:id', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const packId = String(req.params.id);
    const pack = db
      .prepare('SELECT id, user_id, is_system FROM sticker_packs WHERE id = ?')
      .get(packId) as { id: string; user_id: string | null; is_system: number } | undefined;

    if (!pack) {
      res.status(404).json({ error: 'Pacote não encontrado.' });
      return;
    }
    if (pack.is_system === 1 || pack.user_id !== auth.userId) {
      res.status(403).json({ error: 'Sem permissão para excluir este pacote.' });
      return;
    }

    db.prepare('DELETE FROM sticker_packs WHERE id = ?').run(packId);
    res.json({ ok: true });
  });

  router.post('/stickers', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const requestedPackId = sanitizeDisplayText(req.body?.packId, 80);
    const kind = ['emoji', 'image', 'gif'].includes(req.body?.kind) ? req.body.kind : 'image';
    const label = sanitizeDisplayText(req.body?.label, 40) || 'Figurinha';
    const content = sanitizeDisplayText(req.body?.content, 80);
    const mediaUrl =
      typeof req.body?.mediaUrl === 'string' &&
      (req.body.mediaUrl.startsWith('/api/uploads/') || req.body.mediaUrl.startsWith('/gifs/'))
        ? req.body.mediaUrl
        : null;

    if (kind !== 'emoji' && !mediaUrl) {
      res.status(400).json({ error: 'Envie uma imagem ou GIF válido.' });
      return;
    }
    if (kind === 'emoji' && !content) {
      res.status(400).json({ error: 'Informe um emoji válido.' });
      return;
    }

    let packId = requestedPackId;
    if (packId) {
      const pack = db
        .prepare('SELECT id, user_id, is_system FROM sticker_packs WHERE id = ?')
        .get(packId) as { id: string; user_id: string | null; is_system: number } | undefined;
      if (!pack || pack.is_system === 1 || pack.user_id !== auth.userId) {
        res.status(403).json({ error: 'Pacote inválido ou sem permissão.' });
        return;
      }
    } else {
      const packKind = kind === 'gif' ? 'gif' : 'sticker';
      const defaultName = kind === 'gif' ? 'Meus GIFs' : 'Minhas Figurinhas';
      const existing = db
        .prepare('SELECT id FROM sticker_packs WHERE user_id = ? AND kind = ? AND is_system = 0 ORDER BY created_at ASC LIMIT 1')
        .get(auth.userId, packKind) as { id: string } | undefined;

      if (existing) {
        packId = existing.id;
      } else {
        packId = crypto.randomUUID();
        db.prepare(`
          INSERT INTO sticker_packs (id, user_id, name, kind, is_system, created_at)
          VALUES (?, ?, ?, ?, 0, ?)
        `).run(packId, auth.userId, defaultName, packKind, new Date().toISOString());
      }
    }

    const stickerId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    db.prepare(`
      INSERT INTO stickers (id, pack_id, kind, label, content, media_url, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(stickerId, packId, kind, label, content, mediaUrl, nowIso);

    const sticker: StickerItem = {
      id: stickerId,
      packId,
      kind,
      label,
      content,
      mediaUrl,
      createdAt: nowIso,
    };

    res.status(201).json({ sticker });
  });

  router.delete('/stickers/:id', requireAuth, writeLimiter, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const stickerId = String(req.params.id);
    const row = db
      .prepare(`
        SELECT s.id, sp.user_id, sp.is_system
        FROM stickers s
        JOIN sticker_packs sp ON sp.id = s.pack_id
        WHERE s.id = ?
      `)
      .get(stickerId) as { id: string; user_id: string | null; is_system: number } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Item não encontrado.' });
      return;
    }
    if (row.is_system === 1 || row.user_id !== auth.userId) {
      res.status(403).json({ error: 'Sem permissão para remover este item.' });
      return;
    }

    db.prepare('DELETE FROM stickers WHERE id = ?').run(stickerId);
    res.json({ ok: true });
  });

  return router;
}
