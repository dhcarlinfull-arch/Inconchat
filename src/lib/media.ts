import { useEffect, useState } from 'react';
import { getMemoryAuthToken, resolveApiUrl } from './api.ts';

interface CachedMediaEntry {
  url: string;
  mimeType: string;
}

const mediaBlobCache = new Map<string, CachedMediaEntry>();
const inflightRequests = new Map<string, Promise<CachedMediaEntry>>();

export function inferMimeFromUrl(src: string | null | undefined): string {
  if (!src) return '';
  const clean = src.split('?')[0].toLowerCase();
  if (clean.endsWith('.mp4')) return 'video/mp4';
  if (clean.endsWith('.webm')) return 'video/webm';
  if (clean.endsWith('.mov')) return 'video/quicktime';
  if (clean.endsWith('.gif')) return 'image/gif';
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  return '';
}

export function isVideoMedia(src: string | null | undefined, mimeType?: string | null): boolean {
  if (mimeType && mimeType.toLowerCase().startsWith('video/')) return true;
  if (!src) return false;
  return /\.(mp4|webm|mov)(\?|$)/i.test(src);
}

export async function fetchAuthorizedMedia(src: string): Promise<CachedMediaEntry> {
  if (!src || !src.startsWith('/api/uploads/')) {
    return { url: src ? resolveApiUrl(src) : src, mimeType: inferMimeFromUrl(src) };
  }

  const cached = mediaBlobCache.get(src);
  if (cached) return cached;

  const inflight = inflightRequests.get(src);
  if (inflight) return inflight;

  const promise = (async () => {
    const headers: Record<string, string> = {};
    const token = getMemoryAuthToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const res = await fetch(resolveApiUrl(src), {
      credentials: 'include',
      headers,
    });
    if (!res.ok) {
      throw new Error(`Erro ao carregar mídia (${res.status})`);
    }
    const blob = await res.blob();
    const headerMime = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || '';
    const mimeType =
      (blob.type && blob.type !== 'application/octet-stream' ? blob.type.toLowerCase() : '') ||
      headerMime ||
      inferMimeFromUrl(src);
    const objUrl = URL.createObjectURL(blob);
    const entry: CachedMediaEntry = { url: objUrl, mimeType };

    if (mediaBlobCache.size >= 250) {
      const oldestKey = mediaBlobCache.keys().next().value;
      if (oldestKey) {
        const oldEntry = mediaBlobCache.get(oldestKey);
        if (oldEntry) URL.revokeObjectURL(oldEntry.url);
        mediaBlobCache.delete(oldestKey);
      }
    }
    mediaBlobCache.set(src, entry);
    return entry;
  })().finally(() => {
    inflightRequests.delete(src);
  });

  inflightRequests.set(src, promise);
  return promise;
}

export async function fetchAuthorizedMediaUrl(src: string): Promise<string> {
  const entry = await fetchAuthorizedMedia(src);
  return entry.url;
}

export function isMediaCached(src: string | null | undefined): boolean {
  if (!src) return false;
  if (!src.startsWith('/api/uploads/')) return true;
  return mediaBlobCache.has(src);
}

export function clearAuthorizedMediaCache() {
  for (const entry of mediaBlobCache.values()) {
    URL.revokeObjectURL(entry.url);
  }
  mediaBlobCache.clear();
}

export function useAuthorizedMediaUrl(src: string | null | undefined): {
  resolvedUrl: string | null;
  mimeType: string;
  loading: boolean;
  failed: boolean;
} {
  const isProtected = Boolean(src && src.startsWith('/api/uploads/'));
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(() => {
    if (!src) return null;
    if (!isProtected) return resolveApiUrl(src);
    return mediaBlobCache.get(src)?.url || null;
  });
  const [mimeType, setMimeType] = useState<string>(() => {
    if (!src) return '';
    if (!isProtected) return inferMimeFromUrl(src);
    return mediaBlobCache.get(src)?.mimeType || inferMimeFromUrl(src);
  });
  const [loading, setLoading] = useState<boolean>(() => Boolean(isProtected && src && !mediaBlobCache.get(src)));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!src) {
      setResolvedUrl(null);
      setMimeType('');
      setLoading(false);
      return;
    }
    if (!src.startsWith('/api/uploads/')) {
      setResolvedUrl(resolveApiUrl(src));
      setMimeType(inferMimeFromUrl(src));
      setLoading(false);
      return;
    }
    const cached = mediaBlobCache.get(src);
    if (cached) {
      setResolvedUrl(cached.url);
      setMimeType(cached.mimeType);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setResolvedUrl(null);
    setMimeType(inferMimeFromUrl(src));
    setLoading(true);
    fetchAuthorizedMedia(src)
      .then((entry) => {
        if (!cancelled) {
          setResolvedUrl(entry.url);
          setMimeType(entry.mimeType);
          setLoading(false);
          setFailed(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedUrl(null);
          setMimeType('');
          setLoading(false);
          setFailed(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [src]);

  return { resolvedUrl, mimeType, loading, failed };
}
