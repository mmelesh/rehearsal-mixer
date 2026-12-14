// Talks to the Google Apps Script and keeps downloaded recordings in the browser, so each one is fetched only once.
const URL_KEY = 'mixer.connection';

/** The invite link ends with #<script id>.<band key>. "local" is the test server. */
export function parseConnection(text) {
  const raw = String(text || '').trim().replace(/^.*#/, '');
  const m = raw.match(/^([\w-]+)\.([\w]{16,})$/);
  return m ? { script: m[1], key: m[2] } : null;
}
export function getConnection() {
  const c = parseConnection(location.hash) || parseConnection(localStorage.getItem(URL_KEY));
  if (c) localStorage.setItem(URL_KEY, `${c.script}.${c.key}`);
  return c;
}
export function inviteLink(c) { return `${location.origin}${location.pathname}#${c.script}.${c.key}`; }
export function forgetConnection() { localStorage.removeItem(URL_KEY); }

export class ApiError extends Error { constructor(code, message) { super(message); this.code = code; } }

let connection;
export function useConnection(c) { connection = c; }

export async function call(action, args = {}) {
  const url = connection.script === 'local' ? '/api' : `https://script.google.com/macros/s/${connection.script}/exec`;
  let res, data;
  try {
    // A plain-text body keeps this a "simple" request: Apps Script cannot answer CORS preflights.
    res = await fetch(url, { method: 'POST', body: JSON.stringify({ key: connection.key, action, args }) });
  } catch { throw new ApiError('offline', 'No connection to Google Drive. Check the internet and try again.'); }
  try { data = await res.json(); } catch { throw new ApiError('bad_reply', `Google did not answer properly (${res.status}). Try again in a minute.`); }
  if (!data.ok) throw new ApiError(data.code, data.error);
  return data.result;
}

// ---- recordings cache ----
let dbPromise;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('rehearsal-mixer', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('audio');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbPromise;
}
async function cache(mode, fn) {
  const store = (await db()).transaction('audio', mode).objectStore('audio');
  return new Promise((resolve, reject) => { const r = fn(store); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}
export async function rememberAudio(fileId, blob) {
  try { await cache('readwrite', s => s.put(blob, fileId)); } catch (e) { console.info('Not cached:', e?.message); }
}
export async function getAudio(fileId) {
  try { const hit = await cache('readonly', s => s.get(fileId)); if (hit) return hit; } catch {}
  const { data } = await call('file', { fileId });
  const bin = atob(data), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: 'audio/mpeg' });
  rememberAudio(fileId, blob);
  return blob;
}
export async function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.slice(r.result.indexOf(',') + 1));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
