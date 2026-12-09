// Real WebCrypto ECDH (P-256) + AES-256-GCM End-to-End Encryption module

const DB_NAME = 'inconchat_keystore';
const STORE_NAME = 'keys';

function openKeyDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openKeyDb();
  if (!db) return null;
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve((req.result as T) ?? null);
    req.onerror = () => resolve(null);
  });
}

async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await openKeyDb();
  if (!db) return;
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(str: string): Uint8Array {
  const binary = atob(str);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export async function getOrCreateIdentityKeyPair(userId: string): Promise<{
  publicKeyJwk: string;
  privateKey: CryptoKey;
} | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;

  const stored = await idbGet<{ publicJwk: JsonWebKey; privateJwk: JsonWebKey }>(`e2ee_${userId}`);
  if (stored?.publicJwk && stored?.privateJwk) {
    try {
      const privateKey = await crypto.subtle.importKey(
        'jwk',
        stored.privateJwk,
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        ['deriveKey']
      );
      return { publicKeyJwk: JSON.stringify(stored.publicJwk), privateKey };
    } catch {
      // Regenerate below if corrupted
    }
  }

  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
  const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  await idbSet(`e2ee_${userId}`, { publicJwk, privateJwk });

  const nonExtractablePrivate = await crypto.subtle.importKey(
    'jwk',
    privateJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey']
  );

  return { publicKeyJwk: JSON.stringify(publicJwk), privateKey: nonExtractablePrivate };
}

export async function deriveSharedAesKey(privateKey: CryptoKey, peerPublicJwkStr: string): Promise<CryptoKey> {
  const peerJwk = JSON.parse(peerPublicJwkStr) as JsonWebKey;
  const peerPublicKey = await crypto.subtle.importKey(
    'jwk',
    peerJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  return crypto.subtle.deriveKey(
    { name: 'ECDH', public: peerPublicKey },
    privateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptMessagePayload(sharedKey: CryptoKey, plaintext: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, sharedKey, encoded));
  return JSON.stringify({
    v: 1,
    alg: 'ECDH-P256-AES256-GCM',
    iv: toBase64(iv),
    ct: toBase64(ciphertext),
  });
}

export async function decryptMessagePayload(sharedKey: CryptoKey, payloadStr: string): Promise<string> {
  const parsed = JSON.parse(payloadStr) as { v: number; iv: string; ct: string };
  const iv = fromBase64(parsed.iv);
  const ct = fromBase64(parsed.ct);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv.buffer as ArrayBuffer }, sharedKey, ct.buffer as ArrayBuffer);
  return new TextDecoder().decode(plainBuf);
}

export async function computeKeyFingerprint(publicKeyJwkStr: string): Promise<string> {
  const data = new TextEncoder().encode(publicKeyJwkStr);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(hash.slice(0, 8))
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(':');
}
