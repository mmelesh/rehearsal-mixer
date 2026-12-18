export const $ = (s, r = document) => r.querySelector(s);
export const COLORS = ['cyan', 'yellow', 'magenta', 'green', 'red', 'blue', 'white'];

/** h('div.cls', {props}, ...children): text is always inserted as text, never as HTML. */
export function h(tag, props, ...children) {
  if (props === null || props === undefined || typeof props !== 'object' || props instanceof Node || Array.isArray(props)) { children.unshift(props); props = {}; }
  const [name, ...cls] = tag.split('.'), el = document.createElement(name);
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'color') el.style.setProperty('--c', `var(--${COLORS.includes(v) ? v : 'white'})`);
    else if (k.startsWith('aria-') || k === 'for' || k === 'list' || k === 'role') el.setAttribute(k, v);
    else el[k] = v;
  }
  el.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false));
  if ('value' in props) el.value = props.value ?? ''; // a <select> needs its options first
  return el;
}

let toastTimer;
export function toast(text, bad = false) {
  const t = $('#toast');
  t.textContent = text;
  t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, bad ? 7000 : Math.max(3000, text.length * 60));
}

/** Runs a save: locks the button, reports errors, returns undefined on failure. */
export async function busy(button, label, fn) {
  const old = [...button.childNodes];
  button.disabled = true;
  button.replaceChildren(label);
  try { return await fn(); } catch (e) { console.error(e); toast(e.message || 'Something went wrong', true); } finally { button.disabled = false; button.replaceChildren(...old); }
}

export function dialog(content, { wide = false, onclose } = {}) {
  const d = h('dialog' + (wide ? '.wide' : ''), {}, content);
  // The browser reports "close" a little later; take the window off the page at once so nobody can press its buttons again.
  const finish = () => { if (!d.isConnected) return; d.remove(); onclose?.(); };
  d.addEventListener('close', finish);
  d.close = () => { HTMLDialogElement.prototype.close.call(d); finish(); };
  document.body.append(d);
  d.showModal();
  return d;
}

export function ask(title, text, yes) {
  return new Promise(resolve => {
    let answer = false;
    const d = dialog(h('div.body', h('h2', title), h('p', text), h('div.end',
      h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'),
      h('button.danger', { type: 'button', onclick: () => { answer = true; d.close(); } }, yes))), { onclose: () => resolve(answer) });
  });
}

export const field = (label, control) => h('label.field', label, control);
export const clock = t => `${Math.floor(Math.max(0, t) / 60)}:${String(Math.floor(Math.max(0, t) % 60)).padStart(2, '0')}`;
export function shortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? iso + 'T12:00' : iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}
export const decibels = g => g <= 0.001 ? '−∞' : `${g > 1.001 ? '+' : g < 0.999 ? '−' : ''}${Math.abs(20 * Math.log10(g)).toFixed(1)}`;
export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { prompt('Copy this:', text); }
}

/** Min/max overview of a buffer, so drawing never walks through millions of samples. */
const overviews = new WeakMap();
function overview(buffer) {
  let o = overviews.get(buffer);
  if (!o) {
    const step = 256, d = buffer.getChannelData(0), n = Math.ceil(d.length / step), lo = new Float32Array(n), hi = new Float32Array(n);
    for (let b = 0; b < n; b++) {
      let a = 0, z = 0;
      for (let i = b * step, e = Math.min(d.length, i + step); i < e; i++) { if (d[i] < a) a = d[i]; if (d[i] > z) z = d[i]; }
      lo[b] = a; hi[b] = z;
    }
    overviews.set(buffer, o = { lo, hi, step, rate: buffer.sampleRate });
  }
  return o;
}

export function sizeCanvas(canvas) {
  const r = canvas.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
  const w = Math.max(1, Math.round(r.width * dpr)), height = Math.max(1, Math.round(r.height * dpr));
  if (canvas.width !== w || canvas.height !== height) { canvas.width = w; canvas.height = height; }
  const c = canvas.getContext('2d');
  c.clearRect(0, 0, w, height);
  return { c, w, h: height, dpr };
}

/**
 * Draws the part of `buffer` between a and b across the whole canvas. at(t) turns a and b into times of the recording,
 * which need not be even: with a tempo map a bar can take more or less of the recording. mutedUntil is a time of the recording.
 */
export function drawWave({ c, w, h: height }, buffer, a, b, color, mutedUntil = -Infinity, at = t => t) {
  const o = overview(buffer), d = buffer.getChannelData(0), mid = height / 2;
  let next = at(a);
  for (let x = 0; x < w; x++) {
    const from = next, s = from * o.rate, e = (next = at(a + (x + 1) / w * (b - a))) * o.rate, perPx = e - s;
    let lo = 0, hi = 0;
    if (e < 0 || s >= d.length) continue;
    if (perPx >= o.step) for (let i = Math.max(0, Math.floor(s / o.step)); i <= e / o.step && i < o.lo.length; i++) { lo = Math.min(lo, o.lo[i]); hi = Math.max(hi, o.hi[i]); }
    else for (let i = Math.max(0, Math.floor(s)); i <= e && i < d.length; i++) { lo = Math.min(lo, d[i]); hi = Math.max(hi, d[i]); }
    c.fillStyle = from < mutedUntil ? '#59626a' : color;
    c.fillRect(x, mid - hi * mid * 0.95, 1, Math.max(1, (hi - lo) * mid * 0.95));
  }
}
export const cssColor = name => getComputedStyle(document.documentElement).getPropertyValue(`--${COLORS.includes(name) ? name : 'white'}`).trim();
