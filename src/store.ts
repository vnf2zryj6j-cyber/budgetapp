// Opslag: alles staat versleuteld in IndexedDB op het toestel.
// De sleutel wordt afgeleid van de pincode (PBKDF2-SHA256) en versleutelt met AES-GCM.
// Zonder juiste pincode is de data onleesbaar; er gaat niets naar een server.

import type { State } from './calc.ts';

export interface Vault { v: 1; salt: string; iv: string; data: string; savedAt: string }

const DB = 'huishoudbudget';
const STORE = 'kv';
const KEY = 'vault';
const ITERATIONS = 310_000;

const b64 = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = ''; bytes.forEach(b => (s += String.fromCharCode(b)));
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

function openDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    req.onsuccess = () => res(req.result as T);
    req.onerror = () => rej(req.error);
  });
}

export const loadVault = () => idb<Vault | undefined>('readonly', s => s.get(KEY));
const putVault = (v: Vault) => idb<unknown>('readwrite', s => s.put(v, KEY));
export const wipe = () => idb<unknown>('readwrite', s => s.delete(KEY));

async function deriveKey(pin: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: ITERATIONS, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

/** Een geopende kluis: houdt de sleutel alleen in het geheugen zolang de app ontgrendeld is. */
export class Session {
  private constructor(private key: CryptoKey, private salt: Uint8Array) {}

  static async create(pin: string): Promise<Session> {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    return new Session(await deriveKey(pin, salt), salt);
  }

  /** Probeert te ontgrendelen; gooit een fout bij een verkeerde pincode. */
  static async unlock(pin: string, v: Vault): Promise<{ session: Session; state: State }> {
    const salt = unb64(v.salt);
    const key = await deriveKey(pin, salt);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(v.iv) as BufferSource }, key, unb64(v.data) as BufferSource);
    return { session: new Session(key, salt), state: JSON.parse(new TextDecoder().decode(plain)) };
  }

  async seal(state: State): Promise<Vault> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, new TextEncoder().encode(JSON.stringify(state)));
    return { v: 1, salt: b64(this.salt), iv: b64(iv), data: b64(data), savedAt: new Date().toISOString() };
  }

  async save(state: State): Promise<void> {
    await putVault(await this.seal(state));
  }
}

/** Zet een geïmporteerde back-up terug (blijft versleuteld met de pincode van die back-up). */
export async function restoreVault(text: string): Promise<void> {
  const v = JSON.parse(text) as Vault;
  if (v?.v !== 1 || !v.salt || !v.iv || !v.data) throw new Error('Dit is geen geldig back-upbestand.');
  await putVault(v);
}
