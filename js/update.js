// Notices that a newer version of the page has been published and offers to load it.
import { h, $ } from './ui.js';
import { VERSION } from './version.js';

const CHECK_EVERY = 5 * 60 * 1000;
let checked = 0, dismissed = null;

async function check() {
  if (document.hidden || Date.now() - checked < CHECK_EVERY) return;
  checked = Date.now();
  try {
    const res = await fetch(`${new URL('./version.js', import.meta.url)}?t=${checked}`, { cache: 'no-store' });
    const latest = res.ok && (await res.text()).match(/VERSION = '([^']+)'/)?.[1];
    if (latest && latest !== VERSION && latest !== dismissed) show(latest);
  } catch { /* offline: look again later */ }
}

function show(latest) {
  if ($('#update')) return;
  const button = h('button.primary', { onclick: () => update(button) }, 'Update');
  document.body.append(h('div', { id: 'update', role: 'status' }, h('span.grow', 'A new version is ready.'), button,
    h('button.quiet', { 'aria-label': 'Not now', onclick: () => { dismissed = latest; $('#update').remove(); } }, '×')));
}

/** A plain reload may reuse files that the browser keeps for ten minutes, so fetch every file of the page again first. */
async function update(button) {
  button.disabled = true;
  button.textContent = 'Updating…';
  const loaded = performance.getEntriesByType('resource').map(e => e.name.split('?')[0]).filter(u => u.startsWith(location.origin) && /\.(m?js|css|svg)$/.test(u));
  const files = new Set([...loaded, location.origin + location.pathname, String(new URL('./mp3-worker.js', import.meta.url)), String(new URL('./version.js', import.meta.url))]);
  await Promise.allSettled([...files].map(u => fetch(u, { cache: 'reload' })));
  location.reload();
}

export function watchForUpdates() {
  check();
  setInterval(check, CHECK_EVERY + 1000);
  document.addEventListener('visibilitychange', check);
}
