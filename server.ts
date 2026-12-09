import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { ensureCloudflarePackage, getCloudflarePackageStatus } from './src/server/cloudflarePackage.ts';
import { initDatabase } from './src/server/db.ts';
import { clearPendingLiveTestTimers, ensureLiveTestEnvironment } from './src/server/liveTest.ts';
import { RealtimeHub } from './src/server/realtime.ts';
import { createApiRouter } from './src/server/routes.ts';
import { extractTokenFromRequest, hashToken, isOwnerEmail } from './src/server/security.ts';

export async function createServerApp(options?: { dbPath?: string; uploadDir?: string; skipVite?: boolean }) {
  const { db, uploadDir } = initDatabase(options?.dbPath, options?.uploadDir);
  if (!options?.dbPath) {
    ensureLiveTestEnvironment(db);
  }
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  const appleEmojisDir = path.resolve(process.cwd(), 'node_modules/emoji-datasource-apple/img/apple/64');
  if (fs.existsSync(appleEmojisDir)) {
    app.use(
      '/assets/emojis/apple',
      (_req, res, next) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        next();
      },
      express.static(appleEmojisDir, {
        maxAge: '30d',
        immutable: true,
      })
    );
  }

  const srcAssetsDir = path.resolve(process.cwd(), 'src/assets');
  if (fs.existsSync(srcAssetsDir)) {
    app.use(
      '/src/assets',
      (_req, res, next) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        next();
      },
      express.static(srcAssetsDir, {
        maxAge: '30d',
        immutable: true,
      })
    );
  }

  const server = http.createServer(app);
  const hub = new RealtimeHub(server, db);

  app.get('/sitemap.xml', (_req, res) => {
    const sitemapPath = path.resolve(process.cwd(), 'public/sitemap.xml');
    if (fs.existsSync(sitemapPath)) {
      res.type('application/xml').sendFile(sitemapPath);
    } else {
      res.status(404).send('Sitemap not found');
    }
  });

  app.get('/robots.txt', (_req, res) => {
    const robotsPath = path.resolve(process.cwd(), 'public/robots.txt');
    if (fs.existsSync(robotsPath)) {
      res.type('text/plain').sendFile(robotsPath);
    } else {
      res.status(404).send('Robots not found');
    }
  });

  app.get('/inconchat.zip', (_req, res) => {
    const zipPath = path.resolve(process.cwd(), 'data/exports/inconchat.zip');
    if (fs.existsSync(zipPath)) {
      res.setHeader('Content-Disposition', 'attachment; filename="inconchat.zip"');
      res.type('application/zip').sendFile(zipPath);
    } else {
      res.status(404).send('Arquivo não encontrado');
    }
  });

  const requireOwnerAuth = (req: express.Request, res: express.Response): boolean => {
    const rawToken = extractTokenFromRequest(req);
    if (!rawToken) {
      res.status(401).json({ error: 'Autenticação do proprietário necessária.' });
      return false;
    }
    const tokenHash = hashToken(rawToken);
    const nowIso = new Date().toISOString();
    const row = db
      .prepare(`
        SELECT u.email
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ?
      `)
      .get(tokenHash, nowIso) as { email?: string | null } | undefined;
    if (!row) {
      res.status(401).json({ error: 'Sessão inválida ou expirada.' });
      return false;
    }
    if (!isOwnerEmail(row.email)) {
      res.status(403).json({ error: 'Apenas o dono (Rinzler) tem permissão para esta ação.' });
      return false;
    }
    return true;
  };

  const serveCloudflareZip = async (req: express.Request, res: express.Response, filename: string) => {
    try {
      const forceRebuild = req.query.rebuild === '1' || req.query.rebuild === 'true';
      if (forceRebuild && !requireOwnerAuth(req, res)) {
        return;
      }
      let status = getCloudflarePackageStatus();
      if (forceRebuild || !status.ready) {
        status = await ensureCloudflarePackage({ forceRebuild });
      }
      const targetZip = fs.existsSync(status.zipPath) ? status.zipPath : status.distZipPath;
      if (!fs.existsSync(targetZip)) {
        res.status(404).send('Pacote Cloudflare não encontrado');
        return;
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.type('application/zip').sendFile(targetZip);
    } catch (err) {
      console.error('[CloudflareZip] erro ao gerar pacote:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erro ao gerar pacote Cloudflare.',
      });
    }
  };

  app.get('/inconchat-dist.zip', (req, res) => {
    void serveCloudflareZip(req, res, 'inconchat-dist.zip');
  });

  app.get(['/inconchat-cloudflare.zip', '/inconchat-cloudflare-pages.zip'], (req, res) => {
    void serveCloudflareZip(req, res, 'inconchat-cloudflare-pages.zip');
  });

  app.use(express.static(path.resolve(process.cwd(), 'public')));

  app.use('/api', (req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const extraOrigins = (process.env.CORS_ORIGIN || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const isAllowedOrigin =
      origin &&
      (extraOrigins.includes('*') ||
        extraOrigins.includes(origin) ||
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) ||
        /^capacitor:\/\/localhost$/i.test(origin) ||
        /^https:\/\/([a-z0-9-]+\.)?rinzler\.com$/i.test(origin) ||
        /^https:\/\/[a-z0-9.-]+\.(pages\.dev|workers\.dev|trycloudflare\.com|cfargotunnel\.com|vercel\.app|onrender\.com|run\.app|netlify\.app|github\.io)$/i.test(origin));

    if (isAllowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-Requested-With, X-Inconchat-Device, X-Device-Name, X-Device-Type, X-Device-OS, X-Device-Browser'
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, service: 'inconchat', uptimeSeconds: Math.round(process.uptime()), now: new Date().toISOString() });
  });

  app.get('/api/cloudflare/status', (_req, res) => {
    const status = getCloudflarePackageStatus();
    res.json({
      ready: status.ready,
      distReady: status.distReady,
      directUploadReady: status.directUploadReady,
      typescriptFilesFound: status.typescriptFilesFound,
      wranglerFilesFound: status.wranglerFilesFound,
      sizeBytes: status.sizeBytes,
      fileCount: status.fileCount,
      builtAt: status.builtAt,
      backendOrigin: status.backendOrigin,
      downloadUrl: '/inconchat-cloudflare-pages.zip',
      rebuildDownloadUrl: '/inconchat-cloudflare-pages.zip?rebuild=1',
    });
  });

  app.post('/api/cloudflare/rebuild', async (req, res) => {
    if (!requireOwnerAuth(req, res)) {
      return;
    }
    try {
      const status = await ensureCloudflarePackage({ forceRebuild: true });
      res.json({
        ok: true,
        ready: status.ready,
        distReady: status.distReady,
        directUploadReady: status.directUploadReady,
        typescriptFilesFound: status.typescriptFilesFound,
        wranglerFilesFound: status.wranglerFilesFound,
        sizeBytes: status.sizeBytes,
        fileCount: status.fileCount,
        builtAt: status.builtAt,
        backendOrigin: status.backendOrigin,
        downloadUrl: '/inconchat-cloudflare-pages.zip',
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Falha ao reconstruir pacote Cloudflare.',
      });
    }
  });

  app.get('/api/cloudflare/download', (req, res) => {
    void serveCloudflareZip(req, res, 'inconchat-cloudflare-pages.zip');
  });

  app.use('/api', createApiRouter(db, uploadDir, () => hub));

  if (!options?.skipVite) {
    if (process.env.NODE_ENV === 'production') {
      const distDir = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: 'spa',
      });
      // HMR is intentionally disabled in this runtime; prevent @vite/client from opening a doomed WS to :24678
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result) return next();
          const code = result.code
            .replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* Vite HMR WebSocket disabled */'
            )
            .replace(
              'else throw new SendBeforeConnectError("send was called before connect");',
              'else return;'
            )
            .replace(
              'else throw new SendBeforeConnectError("invoke was called before connect");',
              'else return;'
            );
          res.setHeader('Cache-Control', 'no-cache');
          res.type('application/javascript').send(code);
        } catch (err) {
          next(err);
        }
      });
      app.use(vite.middlewares);
      app.use('*', async (req, res, next) => {
        if (req.originalUrl.startsWith('/api') || req.originalUrl.startsWith('/@')) return next();
        try {
          const indexPath = path.resolve(process.cwd(), 'index.html');
          let html = fs.readFileSync(indexPath, 'utf-8');
          html = await vite.transformIndexHtml(req.originalUrl, html);
          res.status(200).set({ 'Content-Type': 'text/html' }).send(html);
        } catch (e) {
          next(e);
        }
      });
    }
  }

  return { app, server, db, hub };
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename || '');

if (isMainModule) {
  const PORT = Number(process.env.PORT) || 3000;
  createServerApp().then(({ server, db }) => {
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`INCONCHAT server listening on http://0.0.0.0:${PORT}`);
    });

    const shutdown = () => {
      clearPendingLiveTestTimers();
      try {
        db.pragma('wal_checkpoint(TRUNCATE)');
        db.close();
      } catch {
        // ignore shutdown db errors
      }
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 1500).unref();
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  });
}
