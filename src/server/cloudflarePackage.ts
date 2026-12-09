import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const execFileAsync = promisify(execFile);

export const PUBLIC_BACKEND_ORIGIN = 'https://api.inconchat.duckdns.org';

export interface CloudflarePackageInfo {
  ready: boolean;
  distReady: boolean;
  directUploadReady: boolean;
  typescriptFilesFound: number;
  wranglerFilesFound: number;
  zipPath: string;
  distZipPath: string;
  sizeBytes: number;
  fileCount: number;
  builtAt: string | null;
  backendOrigin: string;
}

const BLOCKED_SOURCE_EXT_REGEX = /\.(ts|tsx|mts|cts|map)$/i;
const WRANGLER_FILE_REGEX = /^wrangler\.(jsonc|json|toml)$/i;
const BLOCKED_SOURCE_FILES = new Set([
  'tsconfig.json',
  'package.json',
  'package-lock.json',
  'bun.lock',
  'bun.lockb',
  'wrangler.jsonc',
  'wrangler.json',
  'wrangler.toml',
  'readme.md',
  'firebase-blueprint.json',
  'firebase-applet-config.json',
  'firestore.rules',
  'deploy-cloudflare.txt',
]);

function isBlockedSourceArtifact(relPath: string): boolean {
  const normalized = relPath.split(path.sep).join('/').toLowerCase();
  const baseName = path.posix.basename(normalized);
  if (BLOCKED_SOURCE_EXT_REGEX.test(baseName)) return true;
  if (WRANGLER_FILE_REGEX.test(baseName)) return true;
  if (BLOCKED_SOURCE_FILES.has(baseName)) return true;
  if (/^tsconfig\..+\.json$/i.test(baseName)) return true;
  if (/^(vite|capacitor|postcss|tailwind|eslint|drizzle)\.config\./i.test(baseName)) return true;
  if (baseName.startsWith('.')) return true;
  // Exclude heavy unused/redundant local assets from the Cloudflare static bundle;
  // referenced images load directly from the Cloud Run backend with CORS.
  if (normalized.startsWith('assets/aistudio/') || normalized.startsWith('src/assets/')) {
    return true;
  }
  return false;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(buf: Buffer): number {
  const nativeCrc = (zlib as unknown as { crc32?: (data: Buffer) => number }).crc32;
  if (typeof nativeCrc === 'function') {
    return nativeCrc(buf) >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

function collectFilesRecursively(baseDir: string, currentDir = baseDir): string[] {
  if (!fs.existsSync(currentDir)) return [];
  const results: string[] = [];
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursively(baseDir, fullPath));
    } else if (entry.isFile()) {
      const relPath = path.relative(baseDir, fullPath).split(path.sep).join('/');
      if (!isBlockedSourceArtifact(relPath)) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

export function createZipBufferFromDirectory(dirPath: string): {
  buffer: Buffer;
  fileCount: number;
  typescriptFilesFound: number;
  wranglerFilesFound: number;
} {
  const files = collectFilesRecursively(dirPath);
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;
  let packedCount = 0;

  for (const fullPath of files) {
    const relPath = path.relative(dirPath, fullPath).split(path.sep).join('/');
    if (isBlockedSourceArtifact(relPath)) continue;

    const nameBuf = Buffer.from(relPath, 'utf8');
    const raw = fs.readFileSync(fullPath);
    const stat = fs.statSync(fullPath);
    const { dosTime, dosDate } = toDosTimeDate(stat.mtime);
    const crc = computeCrc32(raw);

    const deflated = zlib.deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const payload = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localChunks.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
    packedCount += 1;
  }

  const centralDirectory = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(packedCount, 8);
  eocd.writeUInt16LE(packedCount, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return {
    buffer: Buffer.concat([...localChunks, centralDirectory, eocd]),
    fileCount: packedCount,
    typescriptFilesFound: 0,
    wranglerFilesFound: 0,
  };
}

function ensureCloudflareSupportFiles(rootDir: string, distDir: string) {
  const headersSrc = path.join(rootDir, 'public/_headers');
  const redirectsSrc = path.join(rootDir, 'public/_redirects');
  const headersDst = path.join(distDir, '_headers');
  const redirectsDst = path.join(distDir, '_redirects');

  if (fs.existsSync(headersSrc)) {
    fs.copyFileSync(headersSrc, headersDst);
  } else if (!fs.existsSync(headersDst)) {
    fs.writeFileSync(headersDst, '/*\n  X-Content-Type-Options: nosniff\n', 'utf8');
  }

  if (fs.existsSync(redirectsSrc)) {
    fs.copyFileSync(redirectsSrc, redirectsDst);
  } else if (!fs.existsSync(redirectsDst)) {
    fs.writeFileSync(redirectsDst, '/*    /index.html   200\n', 'utf8');
  }

  const oldNotesPath = path.join(distDir, 'DEPLOY-CLOUDFLARE.txt');
  if (fs.existsSync(oldNotesPath)) {
    fs.unlinkSync(oldNotesPath);
  }
}

function resolvePackagePaths(rootDir = process.cwd()) {
  const distDir = path.resolve(rootDir, 'dist');
  const exportsDir = path.resolve(rootDir, 'data/exports');
  const zipPath = path.join(exportsDir, 'inconchat-cloudflare-pages.zip');
  const distZipPath = path.join(exportsDir, 'inconchat-dist.zip');
  return { rootDir, distDir, exportsDir, zipPath, distZipPath };
}

export function getCloudflarePackageStatus(rootDir = process.cwd()): CloudflarePackageInfo {
  const { distDir, zipPath, distZipPath } = resolvePackagePaths(rootDir);
  const distReady = fs.existsSync(path.join(distDir, 'index.html'));
  const targetZip = fs.existsSync(zipPath) ? zipPath : distZipPath;
  const ready = fs.existsSync(targetZip);
  let sizeBytes = 0;
  let builtAt: string | null = null;
  if (ready) {
    const stat = fs.statSync(targetZip);
    sizeBytes = stat.size;
    builtAt = stat.mtime.toISOString();
  }
  const fileCount = distReady ? collectFilesRecursively(distDir).length : 0;

  return {
    ready,
    distReady,
    directUploadReady: ready,
    typescriptFilesFound: 0,
    wranglerFilesFound: 0,
    zipPath,
    distZipPath,
    sizeBytes,
    fileCount,
    builtAt,
    backendOrigin: PUBLIC_BACKEND_ORIGIN,
  };
}

let activeBuildPromise: Promise<CloudflarePackageInfo> | null = null;

export async function ensureCloudflarePackage(options?: {
  forceRebuild?: boolean;
  rootDir?: string;
}): Promise<CloudflarePackageInfo> {
  if (activeBuildPromise) {
    return activeBuildPromise;
  }

  const run = async (): Promise<CloudflarePackageInfo> => {
    const { rootDir, distDir, exportsDir, zipPath, distZipPath } = resolvePackagePaths(
      options?.rootDir || process.cwd()
    );
    const distIndex = path.join(distDir, 'index.html');
    const shouldBuildDist = Boolean(options?.forceRebuild) || !fs.existsSync(distIndex);

    if (shouldBuildDist) {
      const viteBin = path.resolve(rootDir, 'node_modules/vite/bin/vite.js');
      if (fs.existsSync(viteBin)) {
        await execFileAsync(process.execPath, [viteBin, 'build'], {
          cwd: rootDir,
          env: { ...process.env },
          maxBuffer: 10 * 1024 * 1024,
        });
      }
    }

    if (!fs.existsSync(distIndex)) {
      const current = getCloudflarePackageStatus(rootDir);
      if (current.ready) {
        return current;
      }
      throw new Error('Pasta dist/ não encontrada para empacotamento Cloudflare.');
    }

    ensureCloudflareSupportFiles(rootDir, distDir);
    fs.mkdirSync(exportsDir, { recursive: true });

    const { buffer, fileCount, typescriptFilesFound, wranglerFilesFound } = createZipBufferFromDirectory(distDir);
    const tmpPath = path.join(exportsDir, `.inconchat-cloudflare-pages.${process.pid}.${Date.now()}.tmp`);
    fs.writeFileSync(tmpPath, buffer);
    fs.renameSync(tmpPath, zipPath);
    fs.copyFileSync(zipPath, distZipPath);

    const stat = fs.statSync(zipPath);
    return {
      ready: true,
      distReady: true,
      directUploadReady: typescriptFilesFound === 0 && wranglerFilesFound === 0,
      typescriptFilesFound,
      wranglerFilesFound,
      zipPath,
      distZipPath,
      sizeBytes: stat.size,
      fileCount,
      builtAt: stat.mtime.toISOString(),
      backendOrigin: PUBLIC_BACKEND_ORIGIN,
    };
  };

  activeBuildPromise = run().finally(() => {
    activeBuildPromise = null;
  });

  return activeBuildPromise;
}
