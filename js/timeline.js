// The window that the ruler, the arrangement and the waveforms share: 16 bars of the song at a time.
// It moves with the music, with a drag of the mouse or a finger, and with the small overview under the ruler.
import { h } from './ui.js';

export const BARS = 16;
const HEAD = 0.3;        // while playing, the playhead stays this far from the left edge
const HANDS_OFF = 2500;  // ms after the last touch before the window follows the music again

export class Timeline {
  /** page: { bar, span, loop, seek(t), select({ a, b }), draw(from, seconds), moved(view, seconds, width), drafted(range) } */
  constructor(page) {
    this.page = page;
    this.view = 0;      // song time at the left edge
    this.glide = null;  // where the window is moving to while nothing plays
    this.speed = 0;     // seconds of music per second after a flick
    this.touched = -Infinity;
    this.reset();
  }
  reset() {
    this.layers = [];   // canvases three windows wide, so that they need painting only now and then
    this.main = null;
    this.painted = null;
    this.drag = null;
  }
  get seconds() { return BARS * this.page.bar; }
  get last() { return Math.max(0, this.page.span - this.seconds); }
  get width() { return this.main?.clientWidth || 1; }
  clamp(v) { return Math.max(0, Math.min(this.last, v)); }
  timeAt(x) { const r = this.main.getBoundingClientRect(); return this.view + (x - r.left) / r.width * this.seconds; }

  addLayer(canvas) { this.layers.push(canvas); return canvas; }
  /** Makes an element move the window when it is dragged. A tap calls seek, unless the element has buttons of its own. */
  attach(el, { main = false, tap = true } = {}) {
    if (main) this.main = el;
    el.addEventListener('pointerdown', e => {
      if (e.button) return;
      this.swallow = false;
      this.speed = 0;
      this.glide = null;
      this.drag = { el, x: e.clientX, view: this.view, at: performance.now(), lastX: e.clientX, from: this.timeAt(e.clientX), moving: false, select: this.selecting };
    });
    el.addEventListener('pointermove', e => {
      const d = this.drag;
      if (!d || d.el !== el) return;
      if (!d.moving) {
        if (Math.abs(e.clientX - d.x) < 7) return;
        d.moving = true;
        el.setPointerCapture(e.pointerId); // only now: a plain press must still reach the buttons inside
      }
      const now = performance.now();
      if (!d.select) {
        this.view = this.clamp(d.view - (e.clientX - d.x) / this.width * this.seconds);
        const v = -(e.clientX - d.lastX) / this.width * this.seconds / Math.max(0.004, (now - d.at) / 1000);
        const top = 1.8 * this.seconds; // a flick carries about half a window further
        this.speed = Math.max(-top, Math.min(top, 0.6 * this.speed + 0.4 * v));
        this.touched = now;
      }
      d.lastX = e.clientX;
      d.at = now;
    });
    const end = cancelled => e => {
      const d = this.drag;
      if (!d || d.el !== el) return;
      this.drag = null;
      this.swallow = d.moving;
      if (d.select) {
        const range = this.range(d.from, d.moving ? this.timeAt(d.lastX) : d.from);
        this.page.drafted(null);
        this.selecting = false;
        this.page.select(cancelled ? null : range);
        this.swallow = true;
      } else if (d.moving) {
        if (performance.now() - d.at > 80) this.speed = 0; // the finger had stopped before it was lifted
      } else if (!cancelled && tap && !e.target.closest('button')) this.page.seek(this.timeAt(e.clientX));
    };
    el.addEventListener('pointerup', end(false));
    el.addEventListener('pointercancel', end(true));
    el.addEventListener('click', e => { if (this.swallow) { e.preventDefault(); e.stopPropagation(); this.swallow = false; } }, true);
    el.addEventListener('wheel', e => {
      const by = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
      if (!by) return; // up and down still scrolls the page
      e.preventDefault();
      this.view = this.clamp(this.view + by / this.width * this.seconds);
      this.glide = null;
      this.touched = performance.now();
    }, { passive: false });
    return el;
  }
  /** Whole bars between two times. */
  range(a, b) {
    const { bar } = this.page, first = Math.floor(Math.max(0, Math.min(a, b)) / bar + 0.02), last = Math.max(first + 1, Math.ceil(Math.max(a, b) / bar - 0.02));
    return { a: first * bar, b: last * bar };
  }

  /** The whole song in miniature, with the window as a handle. parts: [{ at, length, color }] in seconds. */
  overview(parts) {
    this.thumb = h('span.thumb');
    this.dot = h('span.dot');
    this.mini = h('div.mini', { title: 'The whole song' }, parts.map(p => { const el = h('span.piece', { color: p.color }); el.style.left = `${p.at / this.page.span * 100}%`; el.style.width = `${p.length / this.page.span * 100}%`; return el; }), this.thumb, this.dot);
    const go = e => { const r = this.mini.getBoundingClientRect(); this.view = this.clamp((e.clientX - r.left) / r.width * this.page.span - this.seconds / 2); this.glide = null; this.speed = 0; this.touched = performance.now(); };
    this.mini.addEventListener('pointerdown', e => { this.mini.setPointerCapture(e.pointerId); go(e); });
    this.mini.addEventListener('pointermove', e => { if (this.mini.hasPointerCapture(e.pointerId)) go(e); });
    return this.mini;
  }

  /** Brings a moment into the window; `now` follows the music again at once. */
  reveal(t) {
    this.touched = -Infinity;
    this.speed = 0;
    const inside = t >= this.view && t <= this.view + this.seconds * 0.95;
    this.glide = inside ? null : this.clamp(t - HEAD * this.seconds); // also forgets an earlier move that has not finished
  }

  /** Called for every frame. t: the moment that is heard, dt: seconds since the last frame. */
  tick(t, playing, dt) {
    if (!this.main) return;
    const d = this.drag, { loop } = this.page;
    if (d?.moving && d.select) {
      // Near an edge the window moves on, so more than 16 bars can be chosen.
      const r = this.main.getBoundingClientRect(), x = (d.lastX - r.left) / r.width;
      if (x > 0.94) this.view = this.clamp(this.view + this.seconds * 0.5 * dt); else if (x < 0.06) this.view = this.clamp(this.view - this.seconds * 0.5 * dt);
      this.page.drafted(this.range(d.from, this.timeAt(d.lastX)));
    } else if (!d) {
      const ease = 1 - Math.exp(-dt * 6);
      if (Math.abs(this.speed) > 0.02 * this.seconds) {
        this.view = this.clamp(this.view + this.speed * dt);
        this.speed *= Math.exp(-dt * 3.5);
      } else if (playing && performance.now() - this.touched > HANDS_OFF) {
        // A loop that fits stands still in the middle; otherwise the music runs under the playhead.
        const fits = loop && loop.b - loop.a < this.seconds * 0.95;
        this.view += (this.clamp(fits ? (loop.a + loop.b - this.seconds) / 2 : t - HEAD * this.seconds) - this.view) * ease;
        this.glide = null;
      } else if (this.glide !== null) {
        this.view += (this.glide - this.view) * ease;
        if (Math.abs(this.glide - this.view) < 0.01) this.glide = null;
      }
    }
    this.view = this.clamp(this.view);
    this.move(t);
  }
  move(t) {
    const { view, seconds, width } = this;
    if (this.painted === null || view < this.painted || view + seconds > this.painted + 3 * seconds) this.repaint();
    const x = (this.painted - view) / seconds * width, span = this.page.span;
    if (x !== this.shownX || width !== this.shownWidth) {
      for (const c of this.layers) c.style.transform = `translateX(${x}px)`;
      this.page.moved(view, seconds, width);
      this.shownX = x;
      this.shownWidth = width;
      if (this.thumb) { this.thumb.style.left = `${view / span * 100}%`; this.thumb.style.width = `${Math.min(1, seconds / span) * 100}%`; }
    }
    if (this.dot) this.dot.style.left = `${Math.min(1, t / span) * 100}%`;
  }
  /** Paints one window before and one after the visible one as well. */
  repaint() {
    if (!this.main) return;
    this.painted = this.view - this.seconds;
    this.shownX = null;
    this.page.draw(this.painted, 3 * this.seconds);
  }
}
