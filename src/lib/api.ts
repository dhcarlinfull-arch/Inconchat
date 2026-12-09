import { Capacitor } from '@capacitor/core';
import { getDetectedDeviceSnapshot } from './deviceDetect.ts';

export const DEFAULT_CLOUD_RUN_ORIGIN = 'https://api.inconchat.duckdns.org';
const DEFAULT_NATIVE_API_ORIGIN = DEFAULT_CLOUD_RUN_ORIGIN;

const API_ORIGIN_STORAGE_KEY = 'inconchat_api_origin';

const DOMAINLESS_STATIC_HOST_SUFFIXES = [
  '.pages.dev',
  '.workers.dev',
  '.trycloudflare.com',
  '.cfargotunnel.com',
  '.vercel.app',
  '.netlify.app',
  '.github.io',
  '.rinzler.com',
];

function isValidPublicApiOrigin(origin: string): boolean {
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)) return false;
  // Never route public/Cloudflare clients through the private AI Studio dev gateway
  if (/^https:\/\/ais-dev-/i.test(origin)) return false;
  return true;
}

function isDomainlessStaticHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'rinzler.com') return true;
  return DOMAINLESS_STATIC_HOST_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

function shouldAutoFallbackToPublicOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  if (!host || host === 'localhost' || host === '127.0.0.1') return false;
  if (host.startsWith('ais-dev-') || host.startsWith('ais-pre-')) return false;
  return true;
}

export function getApiBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  const envOrigin = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_ORIGIN?.trim();
  if (envOrigin) return envOrigin.replace(/\/+$/, '');
  try {
    const params = new URLSearchParams(window.location.search);
    const paramOrigin = params.get('api')?.trim();
    if (paramOrigin && isValidPublicApiOrigin(paramOrigin)) {
      const cleaned = paramOrigin.replace(/\/+$/, '');
      window.localStorage?.setItem(API_ORIGIN_STORAGE_KEY, cleaned);
      return cleaned;
    }
    const storedOrigin = window.localStorage?.getItem(API_ORIGIN_STORAGE_KEY)?.trim();
    if (storedOrigin && isValidPublicApiOrigin(storedOrigin)) {
      return storedOrigin.replace(/\/+$/, '');
    }
    if (storedOrigin && !isValidPublicApiOrigin(storedOrigin)) {
      window.localStorage?.removeItem(API_ORIGIN_STORAGE_KEY);
    }
  } catch {
    // ignore storage/query errors
  }
  try {
    if (isDomainlessStaticHost(window.location.hostname)) {
      return DEFAULT_CLOUD_RUN_ORIGIN;
    }
    if (Capacitor.isNativePlatform()) {
      if (window.location.hostname === 'localhost' || window.location.protocol === 'capacitor:') {
        return DEFAULT_NATIVE_API_ORIGIN;
      }
    }
  } catch {
    // ignore detection errors
  }
  return '';
}

export function resolveApiUrl(path: string): string {
  if (!path || /^https?:\/\//i.test(path)) return path;
  const base = getApiBaseUrl();
  if (!base) return path;
  return path.startsWith('/') ? `${base}${path}` : `${base}/${path}`;
}

const SESSION_TOKEN_STORAGE_KEY = 'inconchat_session_token';

function loadStoredAuthToken(): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(SESSION_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

let memoryBearerToken: string | null = loadStoredAuthToken();

export function setMemoryAuthToken(token: string | null) {
  memoryBearerToken = token;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (token) {
        window.localStorage.setItem(SESSION_TOKEN_STORAGE_KEY, token);
      } else {
        window.localStorage.removeItem(SESSION_TOKEN_STORAGE_KEY);
      }
    }
  } catch {
    // ignore storage errors
  }
}

export function getMemoryAuthToken(): string | null {
  if (!memoryBearerToken) {
    memoryBearerToken = loadStoredAuthToken();
  }
  return memoryBearerToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiFetch<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {});
  headers.set('X-Requested-With', 'INCONCHAT');
  if (typeof window !== 'undefined') {
    const dev = getDetectedDeviceSnapshot();
    if (!headers.has('X-Device-Name')) headers.set('X-Device-Name', dev.deviceLabel);
    if (!headers.has('X-Device-Type')) headers.set('X-Device-Type', dev.deviceType);
    if (!headers.has('X-Device-OS')) headers.set('X-Device-OS', dev.osName);
    if (!headers.has('X-Device-Browser')) headers.set('X-Device-Browser', dev.browserName);
  }
  if (memoryBearerToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryBearerToken}`);
  }
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res = await fetch(resolveApiUrl(path), {
    ...init,
    headers,
    credentials: 'include',
  });

  let contentType = res.headers.get('content-type') || '';
  let text = await res.text();
  if (
    (contentType.includes('text/html') || /^\s*<!doctype\s+html/i.test(text)) &&
    !getApiBaseUrl() &&
    shouldAutoFallbackToPublicOrigin()
  ) {
    try {
      window.localStorage?.setItem(API_ORIGIN_STORAGE_KEY, DEFAULT_CLOUD_RUN_ORIGIN);
    } catch {
      // ignore storage errors
    }
    const fallbackUrl = path.startsWith('/') ? `${DEFAULT_CLOUD_RUN_ORIGIN}${path}` : `${DEFAULT_CLOUD_RUN_ORIGIN}/${path}`;
    res = await fetch(fallbackUrl, {
      ...init,
      headers,
      credentials: 'include',
    });
    contentType = res.headers.get('content-type') || '';
    text = await res.text();
  }

  if (contentType.includes('text/html') || /^\s*<!doctype\s+html/i.test(text)) {
    throw new ApiError(
      'Servidor backend (/api) não respondeu neste endereço. Configure VITE_API_ORIGIN para conectar ao servidor.',
      res.status >= 400 ? res.status : 502
    );
  }

  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = {};
  }

  if (!res.ok) {
    throw new ApiError(
      typeof data.error === 'string' ? data.error : `Erro na requisição (${res.status})`,
      res.status
    );
  }

  return data as T;
}

export interface UploadedFileInfo {
  url: string;
  mime: string;
  size: number;
  name: string;
}

function tryParseJsonRecord(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const idx = reader.result.indexOf(',');
        resolve(idx !== -1 ? reader.result.slice(idx + 1) : reader.result);
      } else {
        reject(new Error('Falha ao ler arquivo para envio.'));
      }
    };
    reader.onerror = () => reject(new Error('Falha ao ler arquivo para envio.'));
    reader.readAsDataURL(file);
  });
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || err.message === 'upload_aborted');
}

function uploadViaXhr(
  url: string,
  file: File,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal
): Promise<{ status: number; json: Record<string, unknown> | null; rawText: string }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const abortErr = new Error('Envio cancelado.');
      abortErr.name = 'AbortError';
      reject(abortErr);
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'INCONCHAT');
    if (memoryBearerToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${memoryBearerToken}`);
    }

    const onAbort = () => {
      xhr.abort();
      const abortErr = new Error('Envio cancelado.');
      abortErr.name = 'AbortError';
      reject(abortErr);
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };

    xhr.onload = () => {
      signal?.removeEventListener('abort', onAbort);
      const rawText = xhr.responseText || '';
      resolve({
        status: xhr.status,
        json: tryParseJsonRecord(rawText),
        rawText,
      });
    };

    xhr.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('network_error'));
    };
    xhr.ontimeout = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('network_timeout'));
    };
    xhr.onabort = () => {
      signal?.removeEventListener('abort', onAbort);
      const abortErr = new Error('Envio cancelado.');
      abortErr.name = 'AbortError';
      reject(abortErr);
    };

    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}

export async function uploadFileWithProgress(
  file: File,
  onProgress?: (pct: number) => void,
  purpose?: 'avatar' | 'banner' | 'sticker',
  signal?: AbortSignal
): Promise<UploadedFileInfo> {
  const url = resolveApiUrl(
    purpose ? `/api/uploads?purpose=${encodeURIComponent(purpose)}` : '/api/uploads'
  );

  if (signal?.aborted) {
    const abortErr = new Error('Envio cancelado.');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  try {
    const xhrRes = await uploadViaXhr(url, file, onProgress, signal);
    if (xhrRes.json) {
      if (xhrRes.status >= 200 && xhrRes.status < 300 && typeof xhrRes.json.url === 'string') {
        return xhrRes.json as unknown as UploadedFileInfo;
      }
      if (xhrRes.status >= 400 && xhrRes.status < 500 && typeof xhrRes.json.error === 'string') {
        throw new ApiError(xhrRes.json.error, xhrRes.status);
      }
    }
  } catch (err) {
    if (err instanceof ApiError || isAbortError(err)) throw err;
  }

  if (signal?.aborted) {
    const abortErr = new Error('Envio cancelado.');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  // Fallback 1: retry multipart via fetch (handles proxy warmup / XHR discrepancies)
  await new Promise((r) => setTimeout(r, 350));
  if (signal?.aborted) {
    const abortErr = new Error('Envio cancelado.');
    abortErr.name = 'AbortError';
    throw abortErr;
  }
  try {
    const form = new FormData();
    form.append('file', file);
    const headers: Record<string, string> = { 'X-Requested-With': 'INCONCHAT' };
    if (memoryBearerToken) headers['Authorization'] = `Bearer ${memoryBearerToken}`;

    const res = await fetch(url, {
      method: 'POST',
      body: form,
      headers,
      credentials: 'include',
      signal,
    });
    const text = await res.text();
    const json = tryParseJsonRecord(text);
    if (json) {
      if (res.ok && typeof json.url === 'string') {
        onProgress?.(100);
        return json as unknown as UploadedFileInfo;
      }
      if (res.status >= 400 && res.status < 500 && typeof json.error === 'string') {
        throw new ApiError(json.error, res.status);
      }
    }
  } catch (err) {
    if (err instanceof ApiError || isAbortError(err)) throw err;
  }

  if (signal?.aborted) {
    const abortErr = new Error('Envio cancelado.');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  // Fallback 2: direct JSON base64 upload via apiFetch for files <= 1.5 MB (avatars, voice notes, photos)
  if (file.size <= 1.5 * 1024 * 1024) {
    const dataBase64 = await fileToBase64(file);
    const uploaded = await apiFetch<UploadedFileInfo>('/api/uploads/inline', {
      method: 'POST',
      signal,
      body: JSON.stringify({
        name: file.name || 'arquivo',
        mime: file.type || 'image/jpeg',
        dataBase64,
        purpose,
      }),
    });
    onProgress?.(100);
    return uploaded;
  }

  throw new Error('Não foi possível enviar o arquivo. Tente novamente em instantes.');
}
