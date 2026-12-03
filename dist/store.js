// Opslag: alles staat versleuteld in IndexedDB op het toestel.
// De sleutel wordt afgeleid van de pincode (PBKDF2-SHA256) en versleutelt met AES-GCM.
// Zonder juiste pincode is de data onleesbaar; er gaat niets naar een server.
const DB = 'huishoudbudget';
const STORE = 'kv';
const KEY = 'vault';
const ITERATIONS = 310_000;
const b64 = (buf) => {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let s = '';
    bytes.forEach(b => (s += String.fromCharCode(b)));
    return btoa(s);
};
const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
function openDb() {
    return new Promise((res, rej) => {
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => r.result.createObjectStore(STORE);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
    });
}
async function idb(mode, fn) {
    const db = await openDb();
    return new Promise((res, rej) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
    });
}
export const loadVault = () => idb('readonly', s => s.get(KEY));
const putVault = (v) => idb('readwrite', s => s.put(v, KEY));
export const wipe = () => idb('readwrite', s => s.delete(KEY));
async function deriveKey(pin, salt) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: ITERATIONS, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** Een geopende kluis: houdt de sleutel alleen in het geheugen zolang de app ontgrendeld is. */
export class Session {
    key;
    salt;
    constructor(key, salt) {
        this.key = key;
        this.salt = salt;
    }
    static async create(pin) {
        const salt = crypto.getRandomValues(new Uint8Array(16));
        return new Session(await deriveKey(pin, salt), salt);
    }
    /** Probeert te ontgrendelen; gooit een fout bij een verkeerde pincode. */
    static async unlock(pin, v) {
        const salt = unb64(v.salt);
        const key = await deriveKey(pin, salt);
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(v.iv) }, key, unb64(v.data));
        return { session: new Session(key, salt), state: JSON.parse(new TextDecoder().decode(plain)) };
    }
    async seal(state) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, new TextEncoder().encode(JSON.stringify(state)));
        return { v: 1, salt: b64(this.salt), iv: b64(iv), data: b64(data), savedAt: new Date().toISOString() };
    }
    async save(state) {
        await putVault(await this.seal(state));
    }
}
/** Zet een geïmporteerde back-up terug (blijft versleuteld met de pincode van die back-up). */
export async function restoreVault(text) {
    const v = JSON.parse(text);
    if (v?.v !== 1 || !v.salt || !v.iv || !v.data)
        throw new Error('Dit is geen geldig back-upbestand.');
    await putVault(v);
}
