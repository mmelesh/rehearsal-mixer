// Harmony on the song page. The arrangement is the main thing: the parts of the song in order, each with its bars, chords,
// a note and who leads. The chart from Jazzbook is a store of ready parts for it.
import { h, toast, busy, dialog, ask, field, clock } from './ui.js';
import { S, save, member, instrumentsOf, chooseArrangement, nextArrangementName } from './store.js';
import { keyAt, tidyKey } from './keys.js';
import { countIn } from './countin.js';
import { Harmony, readChart, chartShift, chartKey, meterOf, barsText, barText, parseBars, transposeBar, transposeBars, typedText, formOf } from './harmony.js';
import { LyricsPanel } from './words.js';
import { tempoMap, marksOf, readMarks, writeMarks, barGrid, readMeters, writeMeters, meterLabel } from './tempo.js';
import { transposeKey } from '../vendor/jazzbook/chords.js';
import { fits } from './fit.js';
import { tempoField } from './song.js';

const JAZZBOOK = 'https://jazzbook.app';
const OWN = 'own'; // value of "Own chords" in the list of parts
const HELP = 'For example D-7 G7, Dm7 G7#9, Fmaj7/A or N.C. Chords share the bar evenly; a slash holds a chord for one more beat: D-7 / / G7.';

const pieces = p => [p.root, p.acc && h('span.acc', p.acc), p.qual && h('sup', p.qual), p.bass && h('span.bass', `/${p.bass}`)];
const chordInput = props => h('input', { autocomplete: 'off', autocapitalize: 'off', spellcheck: false, ...props });
/** A part stores only what belongs to it. */
const cleanPlan = plan => plan.map(({ part, bars, note, memberId, lyrics, tempos, meters, chords, key }) => ({ part, bars, note, memberId, lyrics: lyrics || '', tempos: tempos || '', meters: meters || '', chords: chords || '', key: chords ? key || '' : '' }));
const onScreen = el => { const r = el.getBoundingClientRect(); return r.height > 0 && r.top >= 60 && r.bottom <= innerHeight; };

export class ChordsPanel {
  /** page: the song page. It has song, transpose, time, trackEnd, and can seek(), toggle() and updated(). */
  constructor(page) {
    this.page = page;
    this.chart = page.song.chart || null;
    this.plan = page.song.plan || [];
    this.harmony = this.chart || this.plan.length ? this.harmonyOf(this.plan) : null;
    this.grid = barGrid(page.song, this.plan.length ? this.harmony.meterMarks : []);
    this.tempo = tempoMap(page.song, this.plan.length ? marksOf(this.harmony.blocks) : [], this.grid);
    this.line = h('div.now', { hidden: !this.harmony });
    this.strip = h('div.ch.ruler.parts', { hidden: !this.plan.length }, h('span.dim.small', 'Arrangement'), this.stripWave = h('div.wave'), h('span', ''));
    this.arrangement = h('section.chart');
    this.chords = h('section.chart');
    this.big = h('div.cue.bigchords', { hidden: true });
    this.lyrics = new LyricsPanel(this);
    this.section = h('div', this.arrangement, this.lyrics.section, this.chords, this.lyrics.tools);
    if (this.harmony) this.buildLine();
    this.segments = this.plan.length ? this.harmony.blocks.map(b => h('button', { color: this.colorOf(b), title: `${this.titleOf(b)}, ${barsText(b.length)}`, onclick: () => this.seekBar(b.at) }, h('span', this.titleOf(b)))) : [];
    this.stripWave.replaceChildren(this.stripTrack = h('div.track', this.segments));
    this.paintKey();
    if (page.bigOpen) this.showBig(true);
  }
  harmonyOf(plan) { return new Harmony(this.chart, plan, { key: this.page.song.key, beats: this.page.song.beats }); }
  /** Bars the arrangement takes; 0 when there is none. */
  get planBars() { return this.plan.length ? this.harmony.end : 0; }
  get songKey() { return this.page.song.key || (this.chart ? chartKey(this.chart) : ''); }
  /** The key the listener hears, as text. */
  get heardKey() { return this.songKey ? keyAt(this.songKey, this.page.transpose) : ''; }
  symbol(event) {
    const p = this.harmony.symbol(event, this.page.transpose), width = p.root.length + 0.5 * p.acc.length + 0.55 * p.qual.length + (p.bass ? 0.9 * (p.bass.length + 1) : 0);
    const el = h('span.chord', pieces(p));
    el.style.setProperty('--n', Math.max(1.6, width));
    return el;
  }
  colorOf(block) { return block.memberId ? member(block.memberId).color : 'white'; }
  partName(b) { return b.own ? 'own chords' : !b.part ? 'no chords' : ['all', 'later', 'last'].includes(b.part) ? 'whole form' : `part ${b.part}`; }
  titleOf(block) { return block.note || this.partName(block).replace(/^./, c => c.toUpperCase()); }
  /**
   * Saves the arrangement. Chords, notes and lyrics change in place, and so do bars and tempo marks after the music of its
   * tracks. When a track would not fit the new bars any more, the change becomes a new arrangement and this one stays with
   * its tracks. movedAt: from this bar on the parts were put in another order. Returns false when nothing was saved.
   */
  async storePlan(plan, message, movedAt = Infinity) {
    const { song } = this.page, clean = cleanPlan(plan), raw = S.db.songs.find(x => x.id === song.id);
    const lost = this.plan.length ? song.tracks.filter(t => !fits(raw, t, clean, movedAt)) : [];
    if (lost.length) return this.saveAsNew(clean, lost.length);
    try {
      await save('savePlan', { songId: song.id, arrangementId: song.arrangement.id, plan: clean });
    } catch (e) {
      if (e.code === 'has_tracks') return this.saveAsNew(clean, song.tracks.length);
      throw e;
    }
    this.page.updated();
    toast(message);
    return true;
  }
  /** Asks for the name of the new arrangement and opens it. The old one stays as it was, with its tracks. */
  saveAsNew(plan, n) {
    const { song } = this.page, was = song.arrangement.name, kept = song.tracks.length - n;
    const name = h('input', { required: true, maxLength: 60, value: nextArrangementName(song) }), btn = h('button.primary', 'Save as new');
    return new Promise(resolve => {
      let made = false;
      const d = dialog(h('form', { onsubmit: async e => {
        e.preventDefault();
        const r = await busy(btn, 'Saving…', () => save('savePlan', { songId: song.id, arrangementId: song.arrangement.id, newName: name.value, plan }));
        if (!r) return;
        made = true;
        d.close();
        chooseArrangement(S.db.songs.find(x => x.id === song.id), r.arrangementId);
        this.page.updated();
        toast(`New arrangement “${name.value.trim()}”. “${was}” keeps its tracks.`);
      } }, h('h2', 'Save as a new arrangement'),
      h('p', `${n === 1 ? 'One track' : `${n} tracks`} of “${was}” would not fit the new bars or the new tempo. So the change becomes a new arrangement, and “${was}” stays as it is, with all its tracks.${kept > 0 ? ` ${kept === 1 ? 'The track' : `The ${kept} tracks`} that end${kept === 1 ? 's' : ''} before the change will be in the new one too.` : ''}`),
      field('Name of the new arrangement', name), h('div.end', h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), btn)), { onclose: () => resolve(made) });
      name.select();
    });
  }
  /** All arrangements of the song: open one, rename it, make it the main one, copy or delete it. */
  manage() {
    const { song } = this.page, raw = S.db.songs.find(x => x.id === song.id), count = a => song.allTracks.filter(t => fits(raw, t, a.plan)).length, own = a => song.allTracks.some(t => t.arrangementId === a.id);
    const act = (b, label, fn, then) => busy(b, label, fn).then(r => { if (r) { d.close(); then?.(r); this.page.updated(); } });
    const rows = song.arrangements.map(a => {
      const n = count(a), name = h('input', { value: a.name, maxLength: 60, required: true, 'aria-label': 'Name', onchange: () => { if (name.value.trim()) save('saveArrangement', { songId: song.id, id: a.id, name: name.value }).then(() => { toast('Renamed'); this.page.updated(); }, e => toast(e.message, true)); } });
      const current = a.id === song.arrangement.id, main = a.id === song.main;
      return h('div.arrrow' + (current ? '.current' : ''), name, h('span.dim.num', `${n || 'no'} ${n === 1 ? 'track' : 'tracks'}`),
        main ? h('span.chip', 'Main') : h('button', { type: 'button', title: 'It opens for everybody who has not chosen another one', onclick: e => act(e.currentTarget, '…', () => save('saveArrangement', { songId: song.id, id: a.id, main: true }), () => { chooseArrangement(S.db.songs.find(x => x.id === song.id), song.arrangement.id); toast(`“${a.name}” is the main arrangement now.`); }) }, 'Make main'),
        current ? h('span.dim', 'Opened') : h('button', { type: 'button', onclick: () => { d.close(); chooseArrangement(song, a.id); this.page.updated(); } }, 'Open'),
        song.arrangements.length > 1 && !own(a) ? h('button.quiet.danger.del', { type: 'button', 'aria-label': `Delete ${a.name}`, title: 'Delete', onclick: async e => { const b = e.currentTarget; if (await ask(`Delete “${a.name}”?`, 'Its parts, chords and mixes will be gone for everybody. No track was recorded to it.', 'Delete arrangement')) act(b, '…', () => save('deleteArrangement', { songId: song.id, id: a.id })); } }, '×') : h('span', ''));
    });
    const copyName = h('input', { required: true, maxLength: 60, value: nextArrangementName(song), 'aria-label': 'Name of the copy' }), copyBtn = h('button', 'Copy');
    const d = dialog(h('div.body', h('h2', 'Arrangements'),
      h('p.dim', 'Every arrangement has its own parts and mixes. A track shows up in every arrangement whose bars and tempo are the same as far as the track plays. The main one opens for everybody; anyone can open another one for themselves.'),
      h('div.arrrows', rows),
      h('form.row', { onsubmit: e => { e.preventDefault(); act(copyBtn, 'Copying…', () => save('savePlan', { songId: song.id, arrangementId: song.arrangement.id, newName: copyName.value, plan: cleanPlan(this.plan) }), r => { chooseArrangement(S.db.songs.find(x => x.id === song.id), r.arrangementId); toast(`“${copyName.value.trim()}” is open. Change it as you like.`); }); } },
        h('label.grow', h('span.dim.small', { style: 'display:block' }, `A copy of “${song.arrangement.name}”`), copyName), copyBtn),
      h('div.end', h('button', { type: 'button', onclick: () => d.close() }, 'Close'))));
  }

  // ---- the line under the transport and the big view ----
  buildLine() {
    this.noteEl = h('span.note');
    this.nowEl = h('span.current');
    this.nextEl = h('span.next');
    this.placeEl = h('span.dim.num');
    this.soonEl = h('span.soon.grow');
    this.line.replaceChildren(this.nowEl, this.nextEl, this.noteEl, this.placeEl, this.soonEl, h('button', { onclick: () => this.showBig(true) }, 'Big view'));
    this.bigNote = h('div.note');
    this.bigPlace = h('div.place.num');
    this.bigNow = h('div.current');
    this.bigNext = h('div.next');
    this.bigSoon = h('div.soon');
    this.bigPlay = h('button', { onclick: () => this.page.toggle() });
    this.big.replaceChildren(this.bigNote, this.bigPlace, this.bigNow, this.bigNext, this.lyrics.big, this.bigSoon, h('div.row', this.bigPlay, h('button', { onclick: () => this.showBig(false) }, 'Close')));
    const hasChords = !!this.chart || this.harmony.events.length > 0;
    for (const el of [this.nowEl, this.bigNow, this.bigNext]) el.hidden = !hasChords;
  }

  // ---- arrangement: every bar the band plays ----
  buildArrangement() {
    const { song, editing, layout, tempoEdit } = this.page, { grid } = this, real = t => this.tempo.toReal(t);
    this.lit = this.litBlock = this.state = null;
    this.rows = [];
    this.barCells = []; // [block][bar]
    const several = song.arrangements.length > 1;
    const head = h('div.row', h('h2', 'Arrangement', several && h('span.arrname', ` “${song.arrangement.name}”`)), h('span.dim.grow.num', this.plan.length ? [`${barsText(this.planBars)}, ${clock(real(grid.timeOf(this.planBars)) - real(grid.timeOf(0)))}`, this.heardKey].filter(Boolean).join(', ') : ''),
      tempoEdit && h('button', { 'aria-pressed': true, onclick: () => { this.page.tempoEdit = false; this.redraw(); } }, 'Done'),
      !layout && !tempoEdit && this.plan.length > 0 && h('button', { 'aria-pressed': !!editing, onclick: () => { this.page.editing = !editing; this.paintKey(); } }, editing ? 'Done' : 'Edit chords'),
      !layout && !editing && !tempoEdit && this.plan.length > 0 && h('button', { onclick: () => { this.page.tempoEdit = true; this.redraw(); } }, 'Tempo & meter'),
      !layout && !editing && !tempoEdit && this.plan.length > 0 && this.lyrics.verses.length > 0 && h('button', { onclick: () => this.lyrics.open() }, 'Edit lyrics'),
      !layout && !tempoEdit && h('button' + (this.plan.length ? '' : '.primary'), { onclick: () => this.editPlan() }, this.plan.length ? 'Edit parts' : 'Build the arrangement'),
      !layout && !editing && !tempoEdit && (this.plan.length > 0 || several) && h('button', { onclick: () => this.manage() }, several ? `Arrangements (${song.arrangements.length})` : 'Arrangements'));
    if (!this.plan.length) {
      this.arrangement.replaceChildren(head, h('p.dim', this.chart ? 'For now the form of the chart below goes round until the song ends. Build the arrangement to put the parts in your own order, add an intro with your own chords, and note who plays what.' : 'Write down the parts of the song in order: how many bars each one lasts, its chords, and who plays what. You see it while the song plays.'));
      return;
    }
    this.arrangement.replaceChildren(head, h('p.dim', layout ? 'Drag a word to its bar, or out of the bars to remove it with the rest of that bar. Or press the word and then the bar. Press an empty place in a bar to play from it.' : tempoEdit ? `Press a bar to set the tempo or the beats in a bar from that bar on. A tempo changes gradually over the bar before. The song starts at ${song.bpm} BPM in ${meterLabel(song.beats)}, set in Details.` : editing ? 'Press a bar to write its chords.' : 'Press a bar to play from it.'), h('div.partlist', this.harmony.blocks.map(b => {
      const row = h('button.part', { color: this.colorOf(b), title: 'Play from here', onclick: () => this.seekBar(b.at) }, h('span.num.dim', `${b.at + 1}–${b.at + b.length}`), h('b', this.titleOf(b)),
        h('span.dim', b.missing ? h('span.warn', `Part ${b.part} is not in the chart below`) : [b.note && this.partName(b), barsText(b.length)].filter(Boolean).join(', ')), b.memberId && h('span.chip', { color: this.colorOf(b) }, member(b.memberId).name));
      this.lastBar = '';
      const cells = Array.from({ length: Math.ceil(b.length) }, (_, n) => this.barCell(b, n));
      this.rows.push(row);
      this.barCells.push(cells);
      return h('div.block', { color: this.colorOf(b) }, row, cells.some(c => c.filled) || editing || layout || tempoEdit ? h('div.form' + (editing || layout || tempoEdit ? '.fixing' : ''), cells) : '');
    })));
  }
  barCell(b, n) {
    const { editing, layout } = this.page, slots = this.harmony.slotsAt(b.at + n), any = slots.some(x => x.chord), chords = slots.filter(x => !x.hold), text = this.harmony.textAt(b.at + n);
    const same = n % 4 && any && chords.length === 1 && text === this.lastBar; // a repeat sign, but never at the start of a line
    this.lastBar = text;
    const signs = same ? h('span.dim', '٪') : any ? chords.map(x => this.symbol(x)) : h('span.dim', editing ? '+' : ''), words = this.lyrics.cellWords(b.index, n), sung = words || this.lyrics.has(b.index), many = any && chords.length > 1 ? '.many' : '';
    if (layout) {
      const cell = h('div.bar.laying' + many, { onclick: () => { if (!this.lyrics.press(b.index, n)) this.seekBar(b.at + n); } }, h('span.harm', signs), words);
      cell.cell = this.lyrics.starts[b.index] + n;
      return cell;
    }
    const { tempoEdit } = this.page, mark = tempoEdit && readMarks(b.tempos).find(m => m.bar === n), ramp = tempoEdit && this.tempo.rampAt(b.at + n), meter = readMeters(b.meters).find(m => m.bar === n && b.at + n >= 1);
    const cell = h('button.bar' + many + (sung ? '.worded' : ''), { 'aria-label': `Bar ${b.at + n + 1}${text ? `, ${text}` : ''}`, onclick: () => tempoEdit ? this.writeTempo(b, n) : this.page.editing ? this.writeBar(b, n) : this.seekBar(b.at + n) },
      sung ? [h('span.harm', signs), words] : signs, h('span.marks', meter && h('span.metermark', meterLabel(meter.beats)), mark ? h('span.tempomark', `${mark.bpm}`) : ramp ? h('span.tempomark.ramp', `${Math.round(ramp.from)}→${Math.round(ramp.to)}`) : ''));
    cell.filled = any || !!words || !!meter;
    return cell;
  }
  /** Draws the bars again after something in them has changed. The bar that sounds lights up with the next frame. */
  redraw() { this.state = null; this.buildArrangement(); }
  /** Sets the tempo and the beats in a bar from one bar of a part on, or takes the marks away. */
  writeTempo(b, n) {
    const { song } = this.page, at = b.at + n, marks = readMarks(b.tempos), mark = marks.find(m => m.bar === n), meters = readMeters(b.meters), meter = meters.find(m => m.bar === n);
    if (at < 1) { toast(`The song starts at ${song.bpm} BPM in ${meterLabel(song.beats)}. Change that in Details.`); return; }
    const was = { bpm: Math.round(this.tempo.tempoAt(this.grid.timeOf(at)) * 10) / 10, beats: this.grid.beatsAt(at) }, before = { bpm: this.tempo.tempoAt(this.grid.timeOf(at - 0.01)), beats: this.grid.beatsAt(at - 1) };
    const tempo = h('input', { type: 'number', min: 20, max: 400, step: 'any', inputMode: 'decimal', value: mark?.bpm ?? was.bpm, required: true });
    const beats = h('input', { type: 'number', min: 1, max: 16, step: 1, inputMode: 'numeric', value: meter?.beats ?? was.beats, required: true });
    // While the cursor is in the tempo, a click plays it, as in Details.
    const listen = tempoField(tempo, beats, was, { label: `Tempo from bar ${at + 1} on, BPM`, min: 20, max: 400, maxBeats: 16 });
    const btn = h('button.primary', 'Save'), store = async (bpm, n2) => {
      // A mark is kept only where something changes; the same value as before the bar needs no mark.
      const keepTempo = bpm && Math.abs(bpm - before.bpm) > 0.05, keepBeats = n2 && n2 !== before.beats;
      const nextTempos = writeMarks([...marks.filter(m => m.bar !== n), ...(keepTempo ? [{ bar: n, bpm }] : [])]), nextMeters = writeMeters([...meters.filter(m => m.bar !== n), ...(keepBeats ? [{ bar: n, beats: n2 }] : [])]);
      if (nextTempos === (b.tempos || '') && nextMeters === (b.meters || '')) { d.close(); return; }
      if (await this.storePlan(this.plan.map((x, i) => i === b.index ? { ...x, tempos: nextTempos, meters: nextMeters } : x), [keepTempo && `${bpm} BPM`, keepBeats && meterLabel(n2)].filter(Boolean).join(', ').replace(/^(.)/, `From bar ${at + 1} on: $1`) || 'Marks removed')) d.close();
    };
    const d = dialog(h('form', { onsubmit: async e => {
      e.preventDefault();
      const bpm = +tempo.value, n2 = +beats.value;
      if (bpm >= 20 && bpm <= 400 && Number.isInteger(n2) && n2 >= 1 && n2 <= 16) await busy(btn, 'Saving…', () => store(Math.round(bpm * 10) / 10, n2));
    } }, h('h2', `${this.titleOf(b)}, bar ${n + 1}`), h('div.two', listen.el, field('Beats in a bar from here on', beats)),
      h('p.dim.small', `A new tempo comes gradually over bar ${at} and is there at the start of bar ${at + 1}. To change it more slowly, set marks in several bars in a row. The personal tempo of everybody follows: at 90% it is 90% of every mark. Beats in a bar change at once and stay until the next change.`),
      h('div.end', (mark || meter) && h('button.quiet.danger.left', { type: 'button', onclick: e => busy(e.currentTarget, 'Removing…', () => store(null, null)) }, 'Remove marks'), h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), btn)), { onclose: listen.close });
    tempo.select();
  }
  /** Writes the chords of one bar of the arrangement, or of several separated by |. */
  writeBar(b, n) {
    const { transpose } = this.page, at = b.at + n, written = !b.own && this.harmony.bars.find(x => x.block === b.index && x.at <= at + 1e-6 && x.at + x.length > at + 1e-6);
    const input = chordInput({ value: typedText(this.harmony.textAt(at, transpose)), maxLength: 400, placeholder: 'D-7 G7', oninput: () => preview() });
    const look = h('div.look'), err = h('p.error', { role: 'alert' }), btn = h('button.primary', 'Save'), everywhere = h('input', { type: 'checkbox' });
    const preview = () => { const { bars, wrong } = parseBars(input.value); err.textContent = wrong ? `“${wrong}” is not a chord I can read.` : ''; btn.disabled = !!wrong; this.showTyped(look, bars); };
    const d = dialog(h('form', { onsubmit: async e => {
      e.preventDefault();
      await busy(btn, 'Saving…', async () => {
        const typed = parseBars(input.value).bars.length ? transposeBars(input.value, -transpose, this.songKey).split(' | ') : [''];
        if (everywhere.checked && typed.length === 1 && typed[0]) {
          const { chart } = this, edits = { ...chart.edits, [written.measure]: transposeBar(typed[0], -chartShift(chart, this.songKey), chart.key) };
          await this.store({ ...chart, edits }, 'Saved in the chart');
        } else {
          // From now on this part has its own chords: what it played until now, with the new bars in place.
          const all = Array.from({ length: Math.ceil(b.length) }, (_, k) => this.harmony.textAt(b.at + k));
          typed.forEach((t, k) => { if (n + k < all.length) all[n + k] = t; });
          const chords = all.some(Boolean) ? all.map(t => t || 'N.C.').join(' | ') : '';
          if (!await this.storePlan(this.plan.map((x, i) => i === b.index ? { ...x, part: '', chords, key: this.songKey } : x), 'Saved')) return;
        }
        d.close();
      });
    } }, h('h2', `${this.titleOf(b)}, bar ${n + 1}`), field(this.heardKey ? `Chords in ${this.heardKey}` : 'Chords', input), look, err, h('p.dim.small', HELP, ' To write several bars at once put | between them: D-7 | G7 | Cmaj7.'),
    written && h('label.check', everywhere, h('span', 'Correct the chart itself', h('span.dim.small', { style: 'display:block' }, 'For a mistake in Jazzbook: the bar changes in every part that uses it. Otherwise only this part changes and gets its own chords.'))),
    h('div.end', h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), btn)));
    preview();
    input.select();
  }
  /** Shows typed bars as chord symbols, exactly as typed, not transposed. */
  showTyped(look, bars) {
    this.plain ??= new Harmony(null);
    const one = s => s.hold ? h('span.dim', '/') : h('span.chord', pieces(this.plain.symbol(s.chord ? { chord: s.chord, key: '' } : null, 0)));
    look.replaceChildren(...bars.slice(0, 16).flatMap((slots, i) => [...(i ? [h('span.dim', '|')] : []), ...slots.map(one)]));
  }

  /** Lays the parts out above the tracks; span is the length of the visible window in seconds. */
  placeStrip(span) {
    const { grid } = this;
    this.segments.forEach((el, i) => { const b = this.harmony.blocks[i], from = grid.timeOf(b.at); el.style.left = `${from / span * 100}%`; el.style.width = `${(grid.timeOf(b.at + b.length) - from) / span * 100}%`; });
  }

  /** Moves the parts with the window. The name of a part that began earlier stays readable at the left edge. */
  moveStrip(view, seconds, width) {
    const { grid } = this, px = t => t / seconds * width;
    this.stripTrack.style.transform = `translateX(${-px(view)}px)`;
    this.segments.forEach((el, i) => { const b = this.harmony.blocks[i], hidden = px(view - grid.timeOf(b.at)); el.firstChild.style.transform = hidden > 0 ? `translateX(${Math.min(hidden, px(grid.timeOf(b.at + b.length) - grid.timeOf(b.at)))}px)` : ''; });
  }

  editPlan() {
    const { song, transpose } = this.page, { bar } = countIn(song), parts = this.chart ? this.harmonyOf([]).parts : [], barsOf = id => parts.find(p => p.id === id)?.bars || 8;
    const chordsOf = (part, bars) => { const x = this.harmonyOf([{ part, bars }]); return typedText(Array.from({ length: Math.ceil(bars) }, (_, i) => x.textAt(i, transpose)).join(' | ')); };
    const row = (part, note = '') => ({ part, bars: part === OWN ? 4 : barsOf(part), note, memberId: '', text: '' });
    // src: where the part was, to see whether the parts were put in another order.
    const open = (b, src) => parseBars(b.chords).bars.length ? { ...b, src, part: OWN, text: typedText(transposeBars(b.chords, chartShift({ key: b.key }, this.songKey) + transpose, this.heardKey)) } : { ...b, src, text: '' };
    // A new arrangement starts with the parts of the chart in their order, ready to be changed.
    const rows = this.plan.length ? this.plan.map(open) : this.chart ? formOf(this.chart).map(id => row(id)) : [row(OWN)];
    const list = h('div.planrows'), total = h('p.dim.num', { role: 'status' }), err = h('p.error', { role: 'alert' }), btn = h('button.primary', 'Save arrangement');
    const ideas = ['Intro', 'Intro, comping', 'Head', 'Verse 1', 'Verse 2', 'Chorus', 'Bridge', 'Interlude', 'Trading fours', 'Last chorus', 'Ending', ...S.db.members.flatMap(m => [`${m.name} solo`, ...(instrumentsOf(m).some(i => /voc|voice|sing/i.test(i)) ? [`${m.name} sings`] : [])])];
    const count = () => {
      let at = 1;
      rows.forEach((r, i) => { const n = +r.bars || 0; list.children[i].querySelector('.range').textContent = `${at}–${Math.round((at + n - 1) * 100) / 100}`; at += n; });
      const rest = this.page.trackEnd - countIn(song).musicStart;
      total.textContent = `${barsText(at - 1)}, ${clock((at - 1) * bar)} at ${song.bpm} BPM.${rest > bar ? ` The music in the tracks lasts about ${Math.round(rest / bar)} bars.` : ''}`;
    };
    const drawRows = focus => {
      list.replaceChildren(...rows.map((r, i) => {
        const bars = h('input', { type: 'number', min: 0.5, max: 400, step: 0.5, value: r.bars, required: true, inputMode: 'decimal', 'aria-label': 'Bars', oninput: () => { r.bars = +bars.value; count(); } });
        const known = !r.part || r.part === OWN || parts.some(p => p.id === r.part);
        const part = h('select', { 'aria-label': 'Where the chords come from', value: r.part, onchange: () => {
          const was = r.part;
          r.part = part.value;
          if (r.part === OWN) { if (!r.text && parts.some(p => p.id === was)) r.text = chordsOf(was, r.bars); } else if (r.part) r.bars = barsOf(r.part);
          drawRows();
          if (r.part === OWN) list.children[i].querySelector('.own input').focus();
        } }, h('option', { value: OWN }, 'Own chords'), h('option', { value: '' }, 'No chords'), parts.length > 0 && h('optgroup', { label: 'From Jazzbook' }, parts.map(p => h('option', { value: p.id }, `${p.label}, ${barsText(p.bars)}`))), !known && h('option', { value: r.part }, `${r.part} (missing)`));
        const note = h('input', { value: r.note || '', maxLength: 80, placeholder: 'Sax solo, verse 2…', 'aria-label': 'Note', list: 'ideas', oninput: () => { r.note = note.value; } });
        const who = h('select', { 'aria-label': 'Who leads', value: r.memberId || '', onchange: () => { r.memberId = who.value; } }, h('option', { value: '' }, 'Everybody'), S.db.members.map(m => h('option', { value: m.id }, m.name)));
        const wrong = h('span.error'), text = chordInput({ value: r.text, maxLength: 5000, placeholder: 'D-7 | G7 | Cmaj7 | A7', 'aria-label': 'Own chords, bars separated by |', oninput: () => {
          r.text = text.value;
          const read = parseBars(r.text);
          wrong.textContent = read.wrong ? `“${read.wrong}” is not a chord I can read.` : '';
          if (read.bars.length > r.bars) { r.bars = read.bars.length; bars.value = r.bars; count(); }
        } });
        const tool = (label, sign, act, disabled) => h('button.quiet', { type: 'button', 'aria-label': label, title: label, disabled, onclick: act }, sign);
        return h('div.planrow', h('span.range.num'), part, h('label.row.bars', bars, h('span.dim', 'bars')), note, who, h('span.tools',
          tool('Move up', '↑', () => { rows.splice(i - 1, 0, ...rows.splice(i, 1)); drawRows(); }, !i), tool('Move down', '↓', () => { rows.splice(i + 1, 0, ...rows.splice(i, 1)); drawRows(); }, i === rows.length - 1),
          tool('Copy this part', '⧉', () => { rows.splice(i + 1, 0, { ...r, src: -1 }); drawRows(i + 1); }), tool('Remove this part', '×', () => { rows.splice(i, 1); drawRows(); })),
        r.part === OWN && h('label.own', h('span.dim.small', this.heardKey ? `Chords in ${this.heardKey}, with | between bars` : 'Chords, with | between bars'), text, wrong));
      }));
      count();
      if (focus !== undefined) { const el = list.children[focus]; el.scrollIntoView({ block: 'nearest' }); el.querySelector('select').focus(); }
    };
    const insert = (at, r) => { rows.splice(at, 0, r); drawRows(at); };
    const d = dialog(h('form', { onsubmit: async e => {
      e.preventDefault();
      const bad = rows.findIndex(r => r.part === OWN && parseBars(r.text).wrong);
      err.textContent = bad >= 0 ? `Check the chords of part ${bad + 1}.` : '';
      if (bad >= 0) return;
      // The first part that is not where it was: from there on the old tracks are out of place.
      let movedAt = Infinity, at = 0;
      for (let i = 0; i < rows.length; i++) { if (rows[i].src !== i && i < this.plan.length) { movedAt = at; break; } at += +rows[i].bars || 0; }
      await busy(btn, 'Saving…', async () => {
        if (await this.storePlan(rows.map(r => r.part === OWN ? { ...r, part: '', chords: transposeBars(r.text, -transpose, this.songKey), key: this.songKey } : { ...r, chords: '', key: '' }), 'Arrangement saved', movedAt)) d.close();
      });
    } }, h('h2', 'Arrangement'), song.tracks.length > 0 && this.plan.length > 0 && h('p.warn', `“${song.arrangement.name}” has tracks. Chords, notes and who leads change in place. If other bars or parts in another order do not fit a track any more, the change becomes a new arrangement, and this one stays with its tracks.`), h('p.dim', this.chart ? 'Put the parts in the order you play them. Take the chords from the Jazzbook chart or write your own. Chords shorter than the part go round again, longer ones are cut.' : 'Put the parts in the order you play them and write their chords. Chords shorter than the part go round again. With a chart from Jazzbook you can choose its parts here.'),
    h('datalist', { id: 'ideas' }, ideas.map(value => h('option', { value }))), list,
    h('div.row', h('button', { type: 'button', onclick: () => insert(rows.length, row(parts.length ? 'all' : OWN)) }, 'Add a part'), h('button', { type: 'button', onclick: () => insert(0, row(OWN, 'Intro')) }, 'Add an intro'), total), err,
    h('div.end', h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), btn)), { wide: true });
    drawRows();
  }

  // ---- the chart from Jazzbook: a store of parts ----
  /** Everything that depends on the key the listener chose. */
  paintKey() {
    this.redraw();
    if (!this.chart) { this.chords.replaceChildren(...this.addForm()); return; }
    const { measures } = this.harmony, { song, fixing } = this.page, meter = meterOf(this.chart), shift = chartShift(this.chart, this.songKey) + this.page.transpose, { key } = this.chart;
    this.cells = measures.map((m, i) => h('button.bar' + (m.open === '{' ? '.from' : '') + (m.close === '}' ? '.to' : '') + (m.chords.length > 1 ? '.many' : '') + (m.edited ? '.edited' : ''), { title: m.edited ? 'Corrected by the band' : '', onclick: () => fixing ? this.fixBar(i) : this.jump(i) },
      m.section && h('span.mark', m.section === 'i' ? 'Intro' : m.section === 'v' ? 'Verse' : m.section), m.ending && m.ending !== '0' && h('span.mark.ending', `${m.ending}.`),
      m.chords.length ? m.chords.map(c => this.symbol({ chord: c.chord, key })) : h('span.dim', m.repeatSym ? '٪' : ''), m.text && h('small.dim', m.text)));
    const form = h('div.form' + (fixing ? '.fixing' : ''), this.cells.flatMap((cell, i) => i && measures[i].section ? [h('span.break'), cell] : [cell])); // a new section starts a new line, like on paper
    const about = [this.chart.title, this.chart.composer, keyAt(chartKey(this.chart), shift)].filter(Boolean).join(', ');
    const warn = meter.beats !== song.beats ? h('p.warn', `These chords are in ${meter.label}, but the song has ${song.beats} beats in a bar. Change that in Details, or the bars will not match.`) : '';
    const body = [h('div.row', h('span.dim.grow', fixing ? 'Press a bar to correct its chords.' : this.plan.length ? 'Ready parts for the arrangement. Press a bar to play from it.' : 'Press a bar to play from it.'),
      h('button', { 'aria-pressed': !!fixing, onclick: () => { this.page.fixing = !fixing; this.paintKey(); } }, fixing ? 'Done' : 'Correct chords'), h('button', { onclick: () => this.settings() }, 'Settings')), form];
    const details = h('details', { open: !this.plan.length || !!this.page.chartOpen, ontoggle: () => { this.page.chartOpen = details.open && this.plan.length > 0; } }, h('summary', h('h2', 'Chart from Jazzbook'), ' ', h('span.dim', about)), h('div.chart', body));
    this.chords.replaceChildren(warn, details);
  }
  addForm() {
    const input = h('input', { placeholder: `${JAZZBOOK}/#import=…`, autocomplete: 'off', required: true, 'aria-label': 'Jazzbook or iReal Pro link' }), btn = h('button', 'Add chart');
    return [h('h2', 'Chart from Jazzbook'),
      h('p.dim', 'Ready chords for the parts of your arrangement. Open the song in ', h('a', { href: JAZZBOOK, target: '_blank', rel: 'noopener' }, 'Jazzbook'), ', choose Copy Share Link in its menu, and paste the link here. Links from iReal Pro work too.'),
      h('form.row.paste', { onsubmit: async e => { e.preventDefault(); await busy(btn, 'Reading…', async () => this.store(await readChart(input.value))); } }, h('div.grow', input), btn)];
  }
  async store(chart, message = chart ? 'Chart saved' : 'Chart removed') {
    const { song } = this.page;
    await save('saveChart', { songId: song.id, chart, key: song.key || (chart ? chartKey(chart) : '') });
    this.page.updated();
    toast(message);
  }
  settings() {
    const c = this.chart, link = h('input', { autocomplete: 'off', placeholder: 'Leave empty to keep these chords' }), btn = h('button.primary', 'Save');
    const scale = h('select', { value: String(c.barScale) }, [['1', 'One bar of the song'], ['2', 'Two bars of the song'], ['0.5', 'Half a bar of the song']].map(([value, label]) => h('option', { value }, label)));
    const used = this.plan.some(b => b.part && !parseBars(b.chords).bars.length);
    const d = dialog(h('form', { onsubmit: async e => {
      e.preventDefault();
      await busy(btn, 'Saving…', async () => { const chart = link.value.trim() ? await readChart(link.value) : c; await this.store({ ...chart, barScale: +scale.value }); d.close(); });
    } }, h('h2', 'Chart from Jazzbook'), h('p.dim', `${c.title}${c.composer ? `, ${c.composer}` : ''}. Written in ${tidyKey(c.key)}, shown in the key you hear.`),
    field('One bar of the chart lasts', scale), field('New link from Jazzbook or iReal Pro', link), Object.keys(c.edits || {}).length > 0 && h('p.dim.small', 'A new link replaces the corrected bars too.'),
    h('div.end', h('button.quiet.danger.left', { type: 'button', onclick: async e => { const b = e.currentTarget; if (await ask('Remove the chart?', used ? 'The parts of the arrangement that take their chords from it will have no chords. Parts with their own chords stay.' : 'The arrangement stays as it is.', 'Remove chart') && await busy(b, 'Removing…', async () => { await this.store(null); return true; })) d.close(); } }, 'Remove chart'),
      h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), btn)));
  }
  fixBar(i) {
    const { chart } = this, shift = chartShift(chart, this.songKey) + this.page.transpose, { measures } = this.harmony, shown = transposeKey(chart.key, shift), original = new Harmony({ ...chart, edits: {} }).measures;
    const input = chordInput({ value: typedText(barText(measures, i, shift, shown)), required: true, maxLength: 80, oninput: () => preview() });
    const look = h('div.look'), err = h('p.error', { role: 'alert' }), btn = h('button.primary', 'Save bar');
    const preview = () => {
      const { bars, wrong } = parseBars(input.value);
      err.textContent = wrong ? `“${wrong}” is not a chord I can read.` : bars.length > 1 ? 'One bar at a time here.' : '';
      btn.disabled = !!wrong || bars.length !== 1;
      this.showTyped(look, bars);
    };
    const keep = async (edits, message) => { await this.store({ ...chart, edits }, message); d.close(); };
    const d = dialog(h('form', { onsubmit: async e => {
      e.preventDefault();
      await busy(btn, 'Saving…', async () => {
        const text = transposeBar(input.value, -shift, chart.key), edits = { ...chart.edits };
        if (text === barText(original, i, 0, chart.key)) delete edits[i]; else edits[i] = text;
        await keep(edits, 'Bar saved');
      });
    } }, h('h2', `Bar ${i + 1} of the chart`), field(`Chords in ${keyAt(chartKey(chart), shift)}`, input), look, err, h('p.dim.small', HELP), this.plan.length > 0 && h('p.dim.small', 'The bar changes in every part that takes its chords from the chart.'),
    h('div.end', measures[i].edited && h('button.quiet.left', { type: 'button', onclick: e => busy(e.currentTarget, 'Restoring…', () => { const edits = { ...chart.edits }; delete edits[i]; return keep(edits, 'The original chords are back'); }) }, 'Back to the original'),
      h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), btn)));
    preview();
    input.select();
  }

  // ---- playing ----
  seekBar(at) { this.page.seek(this.grid.timeOf(at)); }
  jump(measure) {
    const at = this.harmony.whereIs(measure, Math.max(0, this.grid.posOf(this.page.time)));
    if (at !== null) this.seekBar(at); else toast('The arrangement does not play this bar.');
  }
  showBig(on) { this.page.bigOpen = on && !!this.harmony; this.big.hidden = !this.page.bigOpen; this.state = null; this.lyrics.shown(); }
  firstChord() { const first = this.harmony?.at(0).now; return first?.chord ? this.symbol(first) : null; }

  /** Called for every frame: t is the song time that is heard now. */
  update(t, playing) {
    if (!this.harmony) return;
    const position = this.grid.posOf(t) + 0.002, { now, bar: written, block, nextBlock } = this.harmony.at(position);
    this.lyrics.sing(block ? block.at + Math.floor(position - block.at) : Math.floor(position));
    const state = `${now?.at} ${Math.floor(position)} ${written?.at} ${block?.index} ${playing}`;
    if (state === this.state) return;
    this.state = state;
    const next = this.harmony.upcoming(position);
    const inBlock = block ? Math.floor(position - block.at) : 0, left = block ? Math.ceil(block.at + block.length - position) : 0;
    const place = position < 0 ? 'Count-in' : block ? `bar ${inBlock + 1} of ${block.length}` : written ? `bar ${Math.floor(position) + 1}` : this.plan.length ? 'After the end' : '';
    const soon = nextBlock && (position < 0 || left <= 4) ? `${position < 0 ? 'First' : left === 1 ? 'Next bar' : `In ${left} bars`}: ${this.titleOf(nextBlock)}` : '';
    for (const el of [this.noteEl, this.bigNote]) { el.textContent = block ? this.titleOf(block) : ''; el.hidden = !block; el.style.setProperty('--c', `var(--${block ? this.colorOf(block) : 'white'})`); }
    for (const el of [this.nowEl, this.bigNow]) el.replaceChildren(now ? this.symbol(now) : h('span.chord.dim', '–'));
    for (const el of [this.nextEl, this.bigNext]) el.replaceChildren(...(next.length ? [h('span.arrow', '→'), ...next.map(e => this.symbol(e))] : []));
    this.placeEl.textContent = this.bigPlace.textContent = place;
    this.soonEl.textContent = this.bigSoon.textContent = soon;
    this.bigPlay.textContent = playing ? 'Stop' : 'Play';
    // With an arrangement its own bars light up, otherwise those of the chart.
    const cell = (block ? this.barCells[block.index]?.[inBlock] : !this.plan.length && written ? this.cells?.[written.measure] : null) || null;
    if (cell !== this.lit) {
      const follow = playing && this.lit && cell && onScreen(this.lit) && !onScreen(cell); // keep up with the music while the bars are being watched
      this.lit?.classList.remove('lit');
      cell?.classList.add('lit');
      this.lit = cell;
      if (follow) cell.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    if (this.litBlock !== block?.index) { for (const list of [this.rows, this.segments]) list.forEach((el, i) => el.classList.toggle('lit', i === block?.index)); this.litBlock = block?.index; }
  }
}
