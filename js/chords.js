// Harmony and arrangement on the song page: the chord of the moment, who plays what and for how long,
// the written chords with corrections, and a view that can be read from a distance.
import { h, toast, busy, dialog, ask, field, clock } from './ui.js';
import { S, save, member } from './store.js';
import { keyAt, tidyKey } from './keys.js';
import { countIn } from './countin.js';
import { Harmony, readChart, chartShift, chartKey, meterOf, barsText, parseBar, barText, transposeBar } from './harmony.js';
import { transposeKey } from '../vendor/jazzbook/chords.js';

const JAZZBOOK = 'https://jazzbook.app';

export class ChordsPanel {
  /** page: the song page. It has song, transpose, time, trackEnd, and can seek(), toggle() and updated(). */
  constructor(page) {
    this.page = page;
    this.chart = page.song.chart || null;
    this.plan = page.song.plan || [];
    this.harmony = this.chart || this.plan.length ? new Harmony(this.chart, this.plan) : null;
    this.line = h('div.now', { hidden: !this.harmony });
    this.strip = h('div.ch.ruler.parts', { hidden: !this.plan.length }, h('span.dim.small', 'Arrangement'), this.stripWave = h('div.wave'), h('span', ''));
    this.arrangement = h('section.chart');
    this.chords = h('section.chart');
    this.section = h('div', this.arrangement, this.chords);
    this.big = h('div.cue.bigchords', { hidden: true });
    if (this.harmony) this.buildLine();
    this.buildArrangement();
    this.paintKey();
    if (page.bigOpen) this.showBig(true);
  }
  /** Bars the arrangement takes; 0 when there is none. */
  get planBars() { return this.plan.length ? this.harmony.end : 0; }
  get shift() { return chartShift(this.chart, this.page.song.key) + this.page.transpose; }
  symbol(chord) {
    const p = this.harmony.symbol(chord, this.shift), width = p.root.length + 0.5 * p.acc.length + 0.55 * p.qual.length + (p.bass ? 0.9 * (p.bass.length + 1) : 0);
    const el = h('span.chord', p.root, p.acc && h('span.acc', p.acc), p.qual && h('sup', p.qual), p.bass && h('span.bass', `/${p.bass}`));
    el.style.setProperty('--n', Math.max(1.6, width));
    return el;
  }
  colorOf(block) { return block.memberId ? member(block.memberId).color : 'white'; }
  titleOf(block) { return block.note || (block.part ? `Part ${block.part}` : 'No chords').replace('Part all', 'Whole form').replace(/Part (later|last)/, 'Whole form'); }

  // ---- the line under the transport and the big view ----
  buildLine() {
    this.noteEl = h('span.note');
    this.nowEl = h('span.current', { hidden: !this.chart });
    this.nextEl = h('span.next');
    this.placeEl = h('span.dim.num');
    this.soonEl = h('span.soon.grow');
    this.line.replaceChildren(this.nowEl, this.nextEl, this.noteEl, this.placeEl, this.soonEl, h('button', { onclick: () => this.showBig(true) }, 'Big view'));
    this.bigNote = h('div.note');
    this.bigPlace = h('div.place.num');
    this.bigNow = h('div.current', { hidden: !this.chart });
    this.bigNext = h('div.next', { hidden: !this.chart });
    this.bigSoon = h('div.soon');
    this.bigPlay = h('button', { onclick: () => this.page.toggle() });
    this.big.replaceChildren(this.bigNote, this.bigPlace, this.bigNow, this.bigNext, this.bigSoon, h('div.row', this.bigPlay, h('button', { onclick: () => this.showBig(false) }, 'Close')));
  }

  // ---- arrangement ----
  buildArrangement() {
    const { song } = this.page, { bar } = countIn(song), edit = h('button' + (this.plan.length ? '' : '.primary'), { onclick: () => this.editPlan() }, this.plan.length ? 'Edit arrangement' : 'Build the arrangement');
    const hint = this.chart ? 'The form goes round until the song ends. Build the arrangement to choose the parts, how many bars each one lasts, and who plays what.' : 'Write down the parts of the song: how many bars each one lasts and who plays what. You see it while the song plays.';
    this.rows = this.plan.length ? this.harmony.blocks.map(b => h('button.part', { color: this.colorOf(b), title: 'Play from here', onclick: () => this.seekBar(b.at) },
      h('span.num.dim', `${b.at + 1}–${b.at + b.length}`), h('b', this.titleOf(b)), h('span.dim', b.missing ? h('span.warn', `Part ${b.part} is not in these chords`) : [b.note && b.part && `${b.part === 'all' ? 'whole form' : `part ${b.part}`}`, barsText(b.length)].filter(Boolean).join(', ')), b.memberId && h('span.chip', { color: this.colorOf(b) }, member(b.memberId).name))) : [];
    this.arrangement.replaceChildren(h('div.row', h('h2', 'Arrangement'), h('span.dim.grow.num', this.plan.length ? `${barsText(this.planBars)}, ${clock(this.planBars * bar)}` : ''), edit),
      this.plan.length ? h('div.partlist', this.rows) : h('p.dim', hint));
    this.segments = this.plan.length ? this.harmony.blocks.map(b => h('button', { color: this.colorOf(b), title: `${this.titleOf(b)}, ${barsText(b.length)}`, onclick: () => this.seekBar(b.at) }, this.titleOf(b))) : [];
    this.stripWave.replaceChildren(...this.segments);
  }
  /** Lays the parts out above the tracks; span is the length of the picture in seconds. */
  placeStrip(span) {
    const { bar, musicStart } = countIn(this.page.song);
    this.segments.forEach((el, i) => { const b = this.harmony.blocks[i]; el.style.left = `${(musicStart + b.at * bar) / span * 100}%`; el.style.width = `${b.length * bar / span * 100}%`; });
  }
  editPlan() {
    const { song } = this.page, { bar } = countIn(song), parts = this.chart ? new Harmony(this.chart).parts : [], barsOf = id => parts.find(p => p.id === id)?.bars || 8;
    const first = parts[0]?.id || '';
    let rows = this.plan.length ? this.plan.map(b => ({ ...b })) : [{ part: first, bars: barsOf(first), note: '', memberId: '' }];
    const list = h('div.planrows'), total = h('p.dim.num', { role: 'status' }), btn = h('button.primary', 'Save arrangement');
    const ideas = ['Intro', 'Head', 'Verse 1', 'Verse 2', 'Chorus', 'Bridge', 'Interlude', 'Trading fours', 'Last chorus', 'Ending', ...S.db.members.flatMap(m => [`${m.name} solo`, m.instrument === 'Vocals' ? `${m.name} sings` : null]).filter(Boolean)];
    const count = () => {
      let at = 1;
      rows.forEach((r, i) => { const n = +r.bars || 0; list.children[i].querySelector('.range').textContent = `${at}–${Math.round((at + n - 1) * 100) / 100}`; at += n; });
      const seconds = (at - 1) * bar, rest = this.page.trackEnd - countIn(song).musicStart;
      total.textContent = `${barsText(at - 1)}, ${clock(seconds)} at ${song.bpm} BPM.${rest > bar ? ` The music in the tracks lasts about ${Math.round(rest / bar)} bars.` : ''}`;
    };
    const draw = focus => {
      list.replaceChildren(...rows.map((r, i) => {
        const bars = h('input', { type: 'number', min: 0.5, max: 400, step: 0.5, value: r.bars, required: true, inputMode: 'decimal', 'aria-label': 'Bars', oninput: () => { r.bars = +bars.value; count(); } });
        const known = !r.part || parts.some(p => p.id === r.part);
        const part = h('select', { 'aria-label': 'Part of the chords', value: r.part, onchange: () => { r.part = part.value; if (r.part) { r.bars = barsOf(r.part); bars.value = r.bars; } count(); } },
          h('option', { value: '' }, 'No chords'), parts.map(p => h('option', { value: p.id }, `${p.label}, ${barsText(p.bars)}`)), !known && h('option', { value: r.part }, `${r.part} (missing)`));
        const note = h('input', { value: r.note || '', maxLength: 80, placeholder: 'Sax solo, verse 2…', 'aria-label': 'Note', list: 'ideas', oninput: () => { r.note = note.value; } });
        const who = h('select', { 'aria-label': 'Who leads', value: r.memberId || '', onchange: () => { r.memberId = who.value; } }, h('option', { value: '' }, 'Everybody'), S.db.members.map(m => h('option', { value: m.id }, m.name)));
        const tool = (label, text, act, disabled) => h('button.quiet', { type: 'button', 'aria-label': label, title: label, disabled, onclick: act }, text);
        return h('div.planrow', h('span.range.num'), part, h('label.row.bars', bars, h('span.dim', 'bars')), note, who, h('span.tools',
          tool('Move up', '↑', () => { rows.splice(i - 1, 0, ...rows.splice(i, 1)); draw(); }, !i), tool('Move down', '↓', () => { rows.splice(i + 1, 0, ...rows.splice(i, 1)); draw(); }, i === rows.length - 1),
          tool('Copy this part', '⧉', () => { rows.splice(i + 1, 0, { ...r }); draw(i + 1); }), tool('Remove this part', '×', () => { rows.splice(i, 1); draw(); })));
      }));
      count();
      if (focus !== undefined) { const el = list.children[focus]; el.scrollIntoView({ block: 'nearest' }); el.querySelector('select').focus(); }
    };
    const d = dialog(h('form', { onsubmit: async e => {
      e.preventDefault();
      await busy(btn, 'Saving…', async () => { await save('savePlan', { songId: song.id, plan: rows }); d.close(); this.page.updated(); toast('Arrangement saved'); });
    } }, h('h2', 'Arrangement'), h('p.dim', this.chart ? 'Put the parts in the order you play them. A part that is shorter than its bars goes round again, a longer one is cut.' : 'Put the parts in the order you play them. Add chords from Jazzbook to choose parts of the chart here.'),
    h('datalist', { id: 'ideas' }, ideas.map(value => h('option', { value }))), list,
    h('div.row', h('button', { type: 'button', onclick: () => {
      // Go on with the part that follows in the chart.
      const last = rows.at(-1)?.part, singles = parts.filter(p => !['all', 'later', 'last'].includes(p.id)).map(p => p.id), next = singles.includes(last) ? singles[(singles.indexOf(last) + 1) % singles.length] : last ?? first;
      rows.push({ part: next, bars: next ? barsOf(next) : 8, note: '', memberId: '' });
      draw(rows.length - 1);
    } }, 'Add a part'), total),
    h('div.end', h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), btn)), { wide: true });
    draw();
  }

  // ---- chords ----
  /** Everything that depends on the key the listener chose. */
  paintKey() {
    this.state = null;
    if (!this.chart) { this.chords.replaceChildren(...this.addForm()); return; }
    const { measures } = this.harmony, { song } = this.page, meter = meterOf(this.chart);
    this.cells = measures.map((m, i) => h('button.bar' + (m.open === '{' ? '.from' : '') + (m.close === '}' ? '.to' : '') + (m.chords.length > 1 ? '.many' : '') + (m.edited ? '.edited' : ''), { title: m.edited ? 'Corrected by the band' : '', onclick: () => this.page.fixing ? this.fixBar(i) : this.jump(i) },
      m.section && h('span.mark', m.section === 'i' ? 'Intro' : m.section === 'v' ? 'Verse' : m.section), m.ending && m.ending !== '0' && h('span.mark.ending', `${m.ending}.`),
      m.chords.length ? m.chords.map(c => this.symbol(c.chord)) : h('span.dim', m.repeatSym ? '٪' : ''), m.text && h('small.dim', m.text)));
    this.lit = null;
    const form = h('div.form' + (this.page.fixing ? '.fixing' : ''), this.cells.flatMap((cell, i) => i && measures[i].section ? [h('span.break'), cell] : [cell])); // a new section starts a new line, like on paper
    const about = [this.chart.title !== song.title && this.chart.title, this.chart.composer, keyAt(chartKey(this.chart), this.shift)].filter(Boolean).join(', ');
    this.chords.replaceChildren(
      h('div.row', h('h2', 'Chords'), h('span.dim.grow', about), h('button', { 'aria-pressed': !!this.page.fixing, onclick: () => { this.page.fixing = !this.page.fixing; this.paintKey(); } }, this.page.fixing ? 'Done' : 'Correct chords'), h('button', { onclick: () => this.settings() }, 'Settings')),
      meter.beats !== song.beats ? h('p.warn', `These chords are in ${meter.label}, but the song has ${song.beats} beats in a bar. Change that in Details, or the bars will not match.`) : '',
      h('p.dim', this.page.fixing ? 'Press a bar to change its chords.' : 'Press a bar to play from it.'), form);
  }
  addForm() {
    const input = h('input', { placeholder: `${JAZZBOOK}/#import=…`, autocomplete: 'off', required: true, 'aria-label': 'Jazzbook or iReal Pro link' }), btn = h('button', 'Add chords');
    return [h('h2', 'Chords'),
      h('p.dim', 'See the chord of every bar while the song plays. Open the song in ', h('a', { href: JAZZBOOK, target: '_blank', rel: 'noopener' }, 'Jazzbook'), ', choose Copy Share Link in its menu, and paste the link here. Links from iReal Pro work too.'),
      h('form.row.paste', { onsubmit: async e => { e.preventDefault(); await busy(btn, 'Reading…', async () => this.store(await readChart(input.value))); } }, h('div.grow', input), btn)];
  }
  async store(chart, message = chart ? 'Chords saved' : 'Chords removed') {
    const { song } = this.page;
    await save('saveChart', { songId: song.id, chart, key: song.key || (chart ? chartKey(chart) : '') });
    this.page.updated();
    toast(message);
  }
  settings() {
    const c = this.chart, link = h('input', { autocomplete: 'off', placeholder: 'Leave empty to keep these chords' }), btn = h('button.primary', 'Save');
    const scale = h('select', { value: String(c.barScale) }, [['1', 'One bar of the song'], ['2', 'Two bars of the song'], ['0.5', 'Half a bar of the song']].map(([value, label]) => h('option', { value }, label)));
    const d = dialog(h('form', { onsubmit: async e => {
      e.preventDefault();
      await busy(btn, 'Saving…', async () => { const chart = link.value.trim() ? await readChart(link.value) : c; await this.store({ ...chart, barScale: +scale.value }); d.close(); });
    } }, h('h2', 'Chords'), h('p.dim', `${c.title}${c.composer ? `, ${c.composer}` : ''}. Written in ${tidyKey(c.key)}, shown in the key you hear.`),
    field('One bar of the chart lasts', scale), field('New link from Jazzbook or iReal Pro', link), Object.keys(c.edits || {}).length > 0 && h('p.dim.small', 'A new link replaces the corrected bars too.'),
    h('div.end', h('button.quiet.danger.left', { type: 'button', onclick: async e => { const b = e.currentTarget; if (await ask('Remove the chords?', 'The tracks and the notes of the arrangement stay. Corrected bars are lost.', 'Remove chords') && await busy(b, 'Removing…', async () => { await this.store(null); return true; })) d.close(); } }, 'Remove chords'),
      h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), btn)));
  }
  fixBar(i) {
    const { chart, shift } = this, { measures } = this.harmony, shown = transposeKey(chart.key, shift), original = new Harmony({ ...chart, edits: {} }).measures;
    const input = h('input', { value: barText(measures, i, shift, shown), required: true, autocomplete: 'off', autocapitalize: 'off', spellcheck: false, maxLength: 80, oninput: () => preview() });
    const look = h('div.look'), err = h('p.error', { role: 'alert' }), btn = h('button.primary', 'Save bar'), times = this.harmony.bars.filter(b => b.measure === i).length;
    const preview = () => {
      const { slots, wrong } = parseBar(input.value);
      err.textContent = wrong ? `“${wrong}” is not a chord I can read.` : '';
      btn.disabled = !!wrong || !slots.length;
      look.replaceChildren(...slots.map(s => s.hold ? h('span.dim', '/') : this.plainSymbol(s.chord)));
    };
    const keep = async (edits, message) => { await this.store({ ...chart, edits }, message); d.close(); };
    const d = dialog(h('form', { onsubmit: async e => {
      e.preventDefault();
      await busy(btn, 'Saving…', async () => {
        const text = transposeBar(input.value, -shift, chart.key), edits = { ...chart.edits };
        if (text === barText(original, i, 0, chart.key)) delete edits[i]; else edits[i] = text;
        await keep(edits, 'Bar saved');
      });
    } }, h('h2', `Bar ${i + 1} of the chart`), field(`Chords in ${keyAt(chartKey(chart), shift)}`, input), look, err,
    h('p.dim.small', 'For example D-7 G7, Dm7 G7#9, Fmaj7/A or N.C. Chords share the bar evenly; a slash holds a chord for one more beat: D-7 / / G7.'),
    this.plan.length > 0 && times > 1 && h('p.dim.small', `The arrangement plays this bar ${times} times. It changes everywhere.`),
    h('div.end', measures[i].edited && h('button.quiet.left', { type: 'button', onclick: e => busy(e.currentTarget, 'Restoring…', () => { const edits = { ...chart.edits }; delete edits[i]; return keep(edits, 'The original chords are back'); }) }, 'Back to the original'),
      h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), btn)));
    preview();
    input.select();
  }
  /** A chord as typed, not transposed. */
  plainSymbol(chord) { const p = this.harmony.symbol(chord, 0); return h('span.chord', p.root, p.acc && h('span.acc', p.acc), p.qual && h('sup', p.qual), p.bass && h('span.bass', `/${p.bass}`)); }

  // ---- playing ----
  seekBar(at) { const { bar, musicStart } = countIn(this.page.song); this.page.seek(musicStart + at * bar); }
  jump(measure) {
    const { bar, musicStart } = countIn(this.page.song), at = this.harmony.whereIs(measure, Math.max(0, (this.page.time - musicStart) / bar));
    if (at !== null) this.seekBar(at); else toast('The arrangement does not play this bar.');
  }
  showBig(on) { this.page.bigOpen = on && !!this.harmony; this.big.hidden = !this.page.bigOpen; this.state = null; }
  firstChord() { const first = this.chart && this.harmony.at(0).now; return first ? this.symbol(first.chord) : null; }

  /** Called for every frame: t is the song time that is heard now. */
  update(t, playing) {
    if (!this.harmony) return;
    const { bar, musicStart } = countIn(this.page.song), position = (t - musicStart) / bar + 0.002, { now, next, bar: written, block, nextBlock } = this.harmony.at(position);
    const state = `${now?.at} ${next?.at} ${Math.floor(position)} ${written?.at} ${block?.index} ${playing}`;
    if (state === this.state) return;
    this.state = state;
    const number = Math.floor(position) + 1, left = block ? Math.ceil(block.at + block.length - position) : 0;
    const place = position < 0 ? 'Count-in' : block ? `bar ${Math.floor(position - block.at) + 1} of ${block.length}` : written ? `bar ${number}` : this.plan.length ? 'After the end' : '';
    const soon = nextBlock && (position < 0 || left <= 4) ? `${position < 0 ? 'First' : left === 1 ? 'Next bar' : `In ${left} bars`}: ${this.titleOf(nextBlock)}` : '';
    for (const el of [this.noteEl, this.bigNote]) { el.textContent = block ? this.titleOf(block) : ''; el.hidden = !block; el.style.setProperty('--c', `var(--${block ? this.colorOf(block) : 'white'})`); }
    for (const el of [this.nowEl, this.bigNow]) el.replaceChildren(now ? this.symbol(now.chord) : h('span.chord.dim', '–'));
    for (const el of [this.nextEl, this.bigNext]) el.replaceChildren(...(next ? [h('span.arrow', '→ '), this.symbol(next.chord)] : []));
    this.placeEl.textContent = this.bigPlace.textContent = place;
    this.soonEl.textContent = this.bigSoon.textContent = soon;
    this.bigPlay.textContent = playing ? 'Stop' : 'Play';
    const cell = written && this.cells ? this.cells[written.measure] : null;
    if (cell !== this.lit) { this.lit?.classList.remove('lit'); cell?.classList.add('lit'); this.lit = cell; }
    if (this.litBlock !== block?.index) { for (const list of [this.rows, this.segments]) list.forEach((el, i) => el.classList.toggle('lit', i === block?.index)); this.litBlock = block?.index; }
  }
}
