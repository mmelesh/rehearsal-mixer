// The big view: one screen that can be read from where the player stands, from the first click to the last bar.
// Below, the beats run to a line that stands still, so the claps, the start and the next chords are seen coming.
// Above it the instruction of the count-in makes room for the first chord. Nothing changes at once.
import { h, sizeCanvas, cssColor } from './ui.js';
import { countIn, countdown } from './countin.js';

const FONT = '"Sofia Sans Condensed", "Arial Narrow", sans-serif';
const colors = {}, colorOf = name => colors[name] ??= cssColor(name); // asked for in every frame
const smooth = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

export class BigView {
  /** panel: the ChordsPanel with the harmony, the grid and the lyrics of the page. */
  constructor(panel) {
    this.panel = panel;
    this.el = h('div.cue.bigchords', { hidden: true });
  }
  /** Called once the panel has its lyrics. */
  build() {
    const { page, lyrics } = this.panel;
    this.info = h('div.info.num');
    this.note = h('div.note');
    this.place = h('div.place.num');
    this.word = h('strong');
    this.sub = h('span.num');
    this.count = h('div.count', this.word, this.sub);
    this.now = h('div.current');
    this.next = h('div.next');
    this.soon = h('div.soon');
    this.road = h('canvas.road', { 'aria-hidden': 'true' });
    this.play = h('button', { onclick: () => page.toggle() });
    this.chords = h('div.chords', this.now, this.next);
    this.el.replaceChildren(h('div.title', this.info, this.note), h('div.stage', this.place, this.chords, this.count), lyrics.big, this.soon, this.road, h('div.row', this.play, h('button', { onclick: () => this.show(false) }, 'Close')));
  }
  show(on) {
    this.panel.page.bigOpen = on;
    this.el.hidden = !on;
    this.state = this.step = null;
    this.word.textContent = this.sub.textContent = ''; // not the last word of the time before
    this.panel.lyrics.shown();
  }

  /** Called for every frame: t is the song time that is heard now. recording: the count-in of a new recording runs. */
  paint(t, playing, recording) {
    if (this.el.hidden) return;
    const { panel } = this, { harmony, grid, page } = panel, { song } = page, position = grid.posOf(t) + 0.002, counting = position < 0;
    this.paintChords(position, playing);
    const c = recording || playing ? countdown(song, t, recording) : null, { beat, musicStart } = countIn(song), u = (t - musicStart) / beat; // beats from the first bar
    // The instruction stands large in the middle; for the last bar it goes up and leaves the place to the first chord.
    const up = c ? c.up : 1, music = counting ? smooth(-0.4, 0, u) : 1, words = c ? 1 - smooth(0.7, 1.1, u) : 0;
    const box = this.count.offsetHeight, strip = this.place.offsetHeight, scale = 1 - 0.56 * up;
    this.count.style.opacity = words;
    this.count.style.transform = `translateY(${-up * (box - strip) / 2}px) scale(${scale})`;
    this.place.style.opacity = 1 - (c ? words : 0);
    this.chords.style.opacity = Math.max(music, 0.42 * up);
    panel.lyrics.big.style.opacity = Math.max(music, 0.5);
    this.info.style.opacity = 1 - music;
    this.note.style.opacity = this.soon.style.opacity = music;
    const text = c && `${c.word}|${c.sub}`;
    if (text !== this.step) {
      if (c) {
        if (this.word.dataset.step !== c.step) this.word.animate?.([{ opacity: 0.15 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
        this.word.dataset.step = c.step;
        this.word.textContent = c.word;
        this.sub.textContent = c.sub;
        this.sub.hidden = !c.sub;
      }
      this.step = text;
    }
    this.paintRoad(t, recording);
  }

  paintChords(position, playing) {
    const { panel } = this, { harmony } = panel, at = Math.max(0, position), found = harmony?.at(at), state = `${Math.floor(position)} ${found?.now?.at} ${found?.block?.index} ${playing}`;
    if (state === this.state) return;
    this.state = state;
    this.play.textContent = playing ? 'Stop' : 'Play';
    this.info.textContent = panel.page.playedIn;
    const bar = Math.floor(position) + 1, hasChords = !!panel.chart || harmony?.events.length > 0;
    this.next.hidden = !hasChords;
    this.place.textContent = position < 0 ? 'Count-in' : found?.block ? `bar ${Math.floor(position - found.block.at) + 1} of ${found.block.length}` : found?.bar || !harmony ? `bar ${bar}` : 'After the end';
    if (!hasChords) this.now.replaceChildren(h('span.chord.bare', position < 0 ? '1' : String(bar))); // nothing but bars to show
    else {
      this.now.replaceChildren(found.now ? panel.symbol(found.now) : h('span.chord.dim', '–'));
      const next = harmony.upcoming(at);
      this.next.replaceChildren(...(next.length ? [h('span.arrow', '→'), ...next.map(e => panel.symbol(e))] : []));
    }
    const block = found?.block, left = block ? Math.ceil(block.at + block.length - at) : 0;
    this.note.textContent = block ? panel.titleOf(block) : '';
    this.note.hidden = !block;
    this.note.style.setProperty('--c', `var(--${block ? panel.colorOf(block) : 'white'})`);
    this.soon.textContent = found?.nextBlock && left <= 4 ? `${left === 1 ? 'Next bar' : `In ${left} bars`}: ${panel.titleOf(found.nextBlock)}` : '';
  }

  /** The beats, one circle each, on their way to the line on the left. */
  paintRoad(t, recording) {
    const { c, w, h: height, dpr } = sizeCanvas(this.road), { panel } = this, { grid, harmony, page } = panel, { song } = page;
    const { beat, clapStart, musicStart } = countIn(song), step = Math.min(118 * dpr, Math.max(46 * dpr, w * 0.085)), line = Math.min(w * 0.2, 260 * dpr), now = t / beat;
    const x = k => line + (k - now) * step, mid = height * 0.46, big = Math.min(height * 0.25, step * 0.42), first = Math.round(musicStart / beat), clap = song.countBars && recording ? Math.round(clapStart / beat) : -99;
    const size = Math.max(15 * dpr, Math.min(height * 0.2, 30 * dpr)), gone = k => k < now ? Math.max(0.2, 1 - (now - k) * 1.2) : 1;
    const say = (text, at, y, color) => { c.fillStyle = color; c.fillText(text, at, y); };
    c.textBaseline = 'middle';
    for (let k = Math.max(0, Math.floor(now - line / step) - 1); x(k) < w + step; k++) {
      const clapped = k >= clap && k < clap + song.beats, start = k === first, down = grid.downbeat(k), at = x(k), hit = now >= k && now < k + 1 ? 1 + 0.28 * Math.exp(-(now - k) * 7) : 1;
      if (down) { c.fillStyle = '#3a4147'; c.fillRect(at - dpr / 2, mid - height * 0.3, dpr, height * 0.6); }
      c.globalAlpha = gone(k);
      c.fillStyle = clapped ? colorOf('yellow') : start ? '#4cc38a' : down ? '#8b969e' : '#59626a';
      c.beginPath();
      c.arc(at, mid, (clapped || start ? big : big * (down ? 0.42 : 0.3)) * hit, 0, 7);
      c.fill();
      c.font = `800 ${big * 1.15}px ${FONT}`;
      c.textAlign = 'center';
      if (clapped) say(k - clap + 1, at, mid + dpr, '#171300');
      if (start) say('1', at, mid + dpr, '#07150e');
      c.globalAlpha = 1;
    }
    c.fillStyle = '#eceff1';
    c.fillRect(line - 1.5 * dpr, mid - height * 0.34, 3 * dpr, height * 0.68);
    // What is ahead, by name: claps and parts above the beats, chords below them.
    c.textAlign = 'left';
    c.font = `700 ${size}px ${FONT}`;
    const top = size * 0.62, bottom = height - size * 0.62, shown = at => at > -w * 0.4 && at < w;
    if (clap >= 0 && shown(x(clap))) { c.globalAlpha = gone(clap + song.beats - 1); say('Clap', x(clap) - big, top, colorOf('yellow')); c.globalAlpha = 1; }
    if (!harmony) { if (shown(x(first))) say('Play', x(first) - big, top, '#4cc38a'); return; }
    const pos = p => x(grid.timeOf(p) / beat), last = grid.posOf((now + (w - line) / step) * beat);
    harmony.reach(last + 1);
    for (const b of harmony.blocks) if (shown(pos(b.at))) { c.globalAlpha = gone(grid.timeOf(b.at) / beat); say(panel.titleOf(b), pos(b.at) - (b.at ? 0 : big), top, colorOf(panel.colorOf(b))); }
    for (const e of harmony.events) {
      if (e.at > last) break;
      if (!e.chord || !shown(pos(e.at))) continue;
      const p = harmony.symbol(e, page.transpose);
      c.globalAlpha = gone(grid.timeOf(e.at) / beat);
      say(`${p.root}${p.acc}${p.qual}${p.bass ? `/${p.bass}` : ''}`, pos(e.at) - (e.at ? size * 0.3 : big), bottom, '#dfe4e8');
    }
    c.globalAlpha = 1;
  }
}
