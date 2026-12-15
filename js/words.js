// Lyrics on the song page: the text, laying its words over the bars of the arrangement, and the line to sing while it plays.
import { h, toast, busy, dialog, ask, field } from './ui.js';
import { save } from './store.js';
import { versesOf, readWords, writeWords, linesOf, moveWord, shiftFrom, setVerses, addVerse, removeVerse, takeOut, versesIn, unsungIn, layOut, retext, singing, lineAt } from './lyrics.js';

const short = text => text.length > 24 ? `${text.slice(0, 22).trim()}…` : text;

export class LyricsPanel {
  /** panel: the ChordsPanel, which draws the bars. What is being laid out now lives on the page, so it survives a rebuild. */
  constructor(panel) {
    this.panel = panel;
    this.page = panel.page;
    const { song } = this.page;
    this.blocks = panel.harmony?.blocks || [];
    this.counts = this.blocks.map(b => Math.ceil(b.length));
    this.starts = this.counts.map((_, i) => this.counts.slice(0, i).reduce((a, n) => a + n, 0));
    this.parts = this.blocks.map(b => ({ note: b.note, sections: panel.harmony.sectionsOf(b) }));
    this.verses = versesOf(song.lyrics);
    this.saved = readWords(this.blocks.map(b => b.lyrics), this.counts);
    if (this.draft && this.draft.counts.join() !== this.counts.join()) { this.page.layout = null; toast('The arrangement has changed, so the unsaved bars of the lyrics are gone.', true); }
    this.section = h('section.chart');
    this.tools = h('div.wordtools', { hidden: true, role: 'toolbar', 'aria-label': 'Lyrics' });
    this.line = h('div.singline', { hidden: true });
    this.big = h('div.singbig', { hidden: true });
    this.refresh();
    this.buildSection();
  }
  get draft() { return this.page.layout; }
  get words() { return this.draft?.words || this.saved; }
  /** The words of one bar as [word, index in the chain]. */
  inBar(block, n) { const cell = this.starts[block] + n; return this.byCell.get(cell) || []; }
  /** Whether a part has any words at all. */
  has(block) { return this.parts[block] && Array.from({ length: this.counts[block] }, (_, n) => this.inBar(block, n)).some(x => x.length); }
  refresh() {
    this.byCell = new Map();
    this.words.forEach((w, i) => { if (!this.byCell.has(w.cell)) this.byCell.set(w.cell, []); this.byCell.get(w.cell).push([w, i]); });
    const texts = writeWords(this.words, this.counts);
    this.lines = singing(this.blocks.map((b, i) => ({ at: b.at, length: b.length, lyrics: texts[i] })));
    this.state = null;
    this.line.hidden = this.big.hidden = !this.lines.length;
    this.panel.big.classList.toggle('sung', this.lines.length > 0); // leaves room for the words in the big view
    this.buildTools();
  }

  // ---- the text ----
  buildSection() {
    const { song } = this.page, { verses } = this, add = h('button', { onclick: () => this.editText() }, verses.length ? 'Edit text' : 'Add lyrics');
    if (!verses.length) {
      this.section.replaceChildren(h('div.row', h('h2.grow', 'Lyrics'), add), h('p.dim', 'Paste the words of the song or load a text file, and lay them over the bars of the arrangement. They are shown line by line while the song plays.'));
      return;
    }
    const placed = this.saved.length > 0, spare = this.words.length ? this.unsung() : [], details = h('details', { open: !!this.page.lyricsOpen, ontoggle: () => { this.page.lyricsOpen = details.open; } }, h('summary', h('h2', 'Lyrics'), ' ', h('span.dim', `${verses.length} ${verses.length === 1 ? 'verse' : 'verses'}`)),
      h('div.verses', verses.map((v, i) => h('p' + (spare.includes(i) ? '.spare' : ''), (v.title || spare.includes(i)) && h('b', !spare.includes(i) ? v.title : v.title ? `${v.title}, not sung` : 'Not sung'), v.lines.join('\n')))));
    this.section.replaceChildren(h('div.row', h('span.dim.grow', !this.blocks.length ? 'Build the arrangement, then lay the words over its bars.' : placed ? 'The words are laid over the bars of the arrangement.' : 'The words are not in the arrangement yet.'),
      this.blocks.length > 0 && h('button' + (placed ? '' : '.primary'), { onclick: () => this.open() }, placed ? 'Edit lyrics' : 'Lay over the bars'), add), details);
    if (song.lyrics && this.draft) this.section.replaceChildren(details);
  }
  editText() {
    const { song } = this.page, text = h('textarea.lyrics', { value: song.lyrics || '', maxLength: 20000, rows: 14, placeholder: '[Verse 1]\nFirst line\nSecond line\n\n[Chorus]\n…' }), btn = h('button.primary', 'Save');
    const file = h('input', { type: 'file', accept: '.txt,.lrc,.md,text/plain', onchange: async () => { if (file.files[0]) text.value = (await file.files[0].text()).slice(0, 20000); } });
    const store = async value => {
      const after = versesOf(value), first = after.length > 0 && !this.saved.length && this.blocks.length > 0;
      const words = !after.length ? [] : first ? layOut(after, this.parts, this.counts) : retext(this.saved, this.counts, this.verses, after);
      await this.store(words, value);
      d.close();
      if (first) this.page.layout = this.newDraft();
      this.page.updated();
      toast(first ? 'The words are spread over the bars. Now put them in their places.' : after.length ? 'Lyrics saved' : 'Lyrics removed');
      if (first) this.page.chords.arrangement.scrollIntoView({ block: 'start', behavior: 'smooth' });
    };
    const d = dialog(h('form', { onsubmit: async e => { e.preventDefault(); await busy(btn, 'Saving…', () => store(text.value)); } }, h('h2', 'Lyrics'),
      field('Text, with an empty line between verses', text), field('Or load a text file', file),
      h('p.dim.small', this.saved.length ? 'Words that stay the same keep their bars.' : 'Headings like [Chorus] help to find the right part of the arrangement.'),
      h('div.end', song.lyrics && h('button.quiet.danger.left', { type: 'button', onclick: async e => { const b = e.currentTarget; if (await ask('Remove the lyrics?', 'The text and its places in the bars will be gone for the whole band.', 'Remove lyrics')) await busy(b, 'Removing…', () => store('')); } }, 'Remove lyrics'),
        h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), btn)), { wide: true });
    text.setSelectionRange(0, 0);
  }
  /** text: undefined leaves the plain text alone. */
  store(words, text) {
    const lyrics = writeWords(words, this.counts);
    return save('saveLyrics', { songId: this.page.song.id, text, parts: this.blocks.map((b, i) => ({ bars: b.bars, lyrics: lyrics[i] })) });
  }

  // ---- laying the words over the bars ----
  newDraft(words = null) { return { counts: this.counts, words, undo: [], selected: null }; }
  open() {
    // The draft starts from what is saved; only a song without any placed words starts from an even spread.
    this.page.layout = this.newDraft(this.saved.length ? this.saved : layOut(this.verses, this.parts, this.counts));
    this.page.layout.fresh = !this.saved.length;
    this.page.editing = false;
    this.refresh();
    this.buildSection();
    this.panel.redraw();
    this.panel.arrangement.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  get changed() { return !!this.draft && (this.draft.fresh || this.draft.undo.length > 0); }
  change(words, selected = null) {
    this.draft.undo.push(this.words);
    this.draft.words = words;
    this.select(selected);
  }
  select(i) {
    this.draft.selected = i;
    this.refresh();
    this.buildSection();
    this.panel.redraw();
    if (i !== null) this.panel.arrangement.querySelector('.word.picked')?.focus({ preventScroll: true });
  }
  close() {
    this.page.layout = null;
    this.refresh();
    this.buildSection();
    this.panel.redraw();
  }
  async keep(button) {
    if (!this.changed) { this.close(); return; }
    await busy(button, 'Saving…', async () => {
      await this.store(this.words);
      this.page.layout = null;
      this.page.updated();
      toast('Lyrics saved');
    });
  }
  /** The page is being left: what was laid out is worth keeping. */
  leave() { if (this.changed) { this.store(this.words).catch(e => toast(`The lyrics were not saved: ${e.message}`, true)); this.page.layout = null; } }

  /** Some words left the bars. */
  out(words) {
    const n = this.words.length - words.length;
    this.change(words);
    toast(`${n} ${n === 1 ? 'word is' : 'words are'} off the bars. The text under Lyrics keeps ${n === 1 ? 'it' : 'them'}.`);
  }
  buildTools() {
    const { draft } = this;
    this.tools.hidden = !draft;
    if (!draft) return;
    const i = draft.selected, word = i === null ? null : this.words[i], last = this.counts.reduce((a, n) => a + n, 0) - 1;
    const tool = (label, sign, act, disabled) => h('button', { 'aria-label': label, title: label, disabled, onclick: act }, sign);
    const one = by => () => this.change(moveWord(this.words, i, word.cell + by), i), rest = by => () => this.change(shiftFrom(this.words, i, by, this.counts), i);
    this.tools.replaceChildren(h('div.inner',
      word ? h('div.row', h('b', short(word.text)), h('div.seg', tool('This word one bar earlier', '←', one(-1), word.cell <= 0), tool('This word one bar later', '→', one(1), word.cell >= last)),
        h('span.dim', 'from here on'), h('div.seg', tool('This word and the rest of the part one bar earlier', '←', rest(-1)), tool('This word and the rest of the part one bar later', '→', rest(1))), h('button', { title: 'Take this word and the rest of the part off the bars', onclick: () => this.out(takeOut(this.words, i, this.counts)) }, 'Take out'))
        : h('span.dim', 'Drag a word to its bar, or out of the bars to remove it with the rest of that bar. Or press the word, then the bar.'),
      h('span.grow', ''), h('button', { disabled: !draft.undo.length, onclick: () => { draft.words = draft.undo.pop(); this.select(null); } }, 'Undo'),
      h('button', { onclick: async () => { if (draft.undo.length < 3 || await ask('Throw the changes away?', 'The words go back to where they were.', 'Throw away')) this.close(); } }, 'Cancel'),
      h('button.primary', { onclick: e => this.keep(e.currentTarget) }, 'Save lyrics')));
  }
  /** Under the name of a part while the lyrics are laid out: which verses it has. */
  verseButtons(b) {
    const mine = versesIn(this.words, this.counts, this.verses)[b];
    const spread = () => this.change(setVerses(this.words, b, this.counts, mine.map(i => this.verses[i]), this.parts[b].sections));
    const add = i => {
      const { words, crowded } = addVerse(this.words, b, this.counts, this.verses, i, this.parts[b].sections);
      this.change(words);
      if (crowded) toast('This part had no free bars, so the verse is in one bar. Drag its words, or press Spread evenly to lay out the whole part again.');
    };
    return h('div.versepick', h('span.dim.small', 'Verses'), this.verses.map((_, i) => { const on = mine.includes(i); return h('button', { 'aria-pressed': on, title: this.verses[i].lines.join('\n'), onclick: () => on ? this.change(removeVerse(this.words, b, this.counts, this.verses, i)) : add(i) }, this.nameOf(i)); }),
      mine.length > 0 && h('button.quiet', { onclick: spread, title: 'Lay the words of this part evenly over its bars again' }, 'Spread evenly'));
  }
  nameOf(i) { const v = this.verses[i]; return v.title || `${i + 1}. ${short(v.lines[0])}`; }
  /** Verses that no part sings, as indexes. That is fine: they wait in the text. */
  unsung() { return unsungIn(this.words, this.counts, this.verses); }
  /** The words of a bar, for reading or for moving. */
  cellWords(block, n) {
    const list = this.inBar(block, n), starts = ([w, i]) => i === 0 || this.words[i - 1].line !== w.line;
    if (!this.draft) return list.length ? h('span.words', list.map((x, k) => [k ? starts(x) ? h('br') : ' ' : '', x[0].text])) : '';
    return h('span.words', list.map(x => {
      const [w, i] = x, picked = this.draft.selected === i;
      return h('button.word' + (starts(x) ? '.first' : '') + (picked ? '.picked' : ''), { 'aria-pressed': picked, 'aria-label': `${w.text}, bar ${n + 1}`, onpointerdown: e => this.grab(e, i),
        onclick: e => { e.stopPropagation(); if (!this.dropped) this.select(picked ? null : i); },
        onkeydown: e => { const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key], cell = w.cell + by; if (!by) return; e.preventDefault(); if (cell >= 0 && cell <= this.counts.reduce((a, c) => a + c, 0) - 1) this.change(moveWord(this.words, i, cell), i); } }, w.text);
    }));
  }
  /** A bar was pressed while the words are laid out: the chosen word goes there. Returns false when no word is chosen. */
  press(block, n) {
    if (this.dropped) return true;
    const i = this.draft.selected;
    if (i === null) return false;
    this.change(moveWord(this.words, i, this.starts[block] + n));
    return true;
  }
  /**
   * The mouse drags any word; a finger drags the chosen one, so that the page can still be scrolled.
   * A word dropped well outside the bars leaves them, together with the words after it in its bar. Just beside a bar nothing happens.
   */
  grab(e, i) {
    if (e.button || (e.pointerType !== 'mouse' && this.draft.selected !== i)) return;
    // The window is watched, not the word: a quick mouse leaves the word before it has begun to move.
    const el = e.currentTarget, from = { x: e.clientX, y: e.clientY };
    const row = [...el.parentNode.children], leaving = row.slice(row.indexOf(el));
    let moving = false, over = null, out = false;
    const cellAt = (x, y) => document.elementFromPoint(x, y)?.closest('.bar.laying') || null, near = (x, y) => [[-16, 0], [16, 0], [0, -16], [0, 16]].some(([dx, dy]) => cellAt(x + dx, y + dy));
    const move = ev => {
      if (!moving && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 6) return;
      if (!moving) { moving = true; el.classList.add('flying'); }
      el.style.transform = `translate(${ev.clientX - from.x}px, ${ev.clientY - from.y}px)`;
      const now = cellAt(ev.clientX, ev.clientY);
      out = !now && !near(ev.clientX, ev.clientY);
      for (const w of leaving) w.classList.toggle('leaving', out);
      if (now !== over) { over?.classList.remove('target'); now?.classList.add('target'); over = now; }
    };
    const end = ev => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      if (!moving) return;
      this.dropped = true; // the click that follows belongs to the drag
      setTimeout(() => { this.dropped = false; }, 50);
      over?.classList.remove('target');
      el.classList.remove('flying');
      for (const w of leaving) w.classList.remove('leaving');
      el.style.transform = '';
      if (ev.type === 'pointerup' && out) this.out(takeOut(this.words, i, this.counts, true));
      else if (ev.type === 'pointerup' && over && over.cell !== this.words[i].cell) this.change(moveWord(this.words, i, over.cell));
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  }

  // ---- singing ----
  /** bar: the bar of the song that sounds now, counted from 0; negative during the count-in. */
  sing(bar) {
    if (!this.lines.length || this.state === bar) return;
    this.state = bar;
    const now = lineAt(this.lines, bar);
    const paint = line => line.words.map((w, k) => [k ? ' ' : '', h('span' + (w.at === bar ? '.sounds' : w.at < bar ? '.past' : ''), w.text)]);
    const wait = !now?.wait ? '' : now.wait === 1 ? 'Next bar' : `In ${now.wait} bars`;
    this.line.replaceChildren(...(now ? [h('p', paint(now.line), wait && h('span.wait', wait))] : []));
    const size = (line, el) => { el.style.setProperty('--n', Math.max(14, line.words.reduce((n, w) => n + w.text.length + 1, 0))); return el; };
    this.big.replaceChildren(...(now ? [h('div.wait', wait), size(now.line, h('p', paint(now.line))), now.next ? size(now.next, h('p.after', paint(now.next))) : ''] : []));
  }
}
