// The harmony and the arrangement of a song.
// chart: the chords as written once, read from a Jazzbook or iReal Pro link: { title, composer, style, key, music, barScale, edits }.
//        edits: corrected bars, { written bar number: 'D-7 G7' }, in the key of the chart.
// plan:  how the band plays it, a list of blocks: { part, bars, note, memberId, chords, key }. `part` names a part of the
//        chart ('A', 'A2', 'all'…). A block can have its own chords instead: 'D-7 G7 | C^7 | %', written in `key`. With neither
//        it has no chords. An empty plan means the form of the chart goes round to the end.
import { findLinks, parseLink } from '../vendor/jazzbook/ireal.js';
import { parseMusic, buildMeasures, expandForm, resolvedChords, slotDurations, timeBeats } from '../vendor/jazzbook/chart.js';
import { displayChord, chordParts, transposeKey, MAJOR_KEYS, MINOR_KEYS } from '../vendor/jazzbook/chords.js';
import { normalizeChord } from '../vendor/jazzbook/textchart.js';
import { parseKey, keyDistance, tidyKey } from './keys.js';
import { readMeters } from './tempo.js';

const LIBRARY = 'https://jazzbook.app/data/library.json';
const MAX_BARS = 3000;

/** Reads a pasted link. Throws an error that can be shown to the user. */
export async function readChart(text) {
  const links = findLinks(text);
  let song;
  if (links.length) {
    const { songs, truncated } = parseLink(links[0]);
    if (!songs.length) throw new Error(truncated ? 'This link was cut off. Copy it again and paste the whole link.' : 'There is no song in this link.');
    if (songs.length > 1) throw new Error(`This link holds ${songs.length} songs. Share just the one you need.`);
    [song] = songs;
  } else {
    // The address bar of Jazzbook shows #s=<song id>: the chart is in their public library.
    const id = /jazzbook\.app\S*[#&]s=([\w-]+)/i.exec(text)?.[1];
    if (!id) throw new Error('This is not a Jazzbook link. In Jazzbook open the song menu and choose Copy Share Link.');
    let library;
    try { library = await fetch(LIBRARY).then(r => r.json()); } catch { throw new Error('Jazzbook did not answer. Choose Copy Share Link there instead: that link works by itself.'); }
    const row = library.songs.find(s => s[9] === id);
    if (!row) throw new Error('This song is only in your own Jazzbook. Choose Copy Share Link there and paste that link.');
    const [title, composer, style, key, , music] = row;
    song = { title, composer, style, key, music };
  }
  const chart = { title: song.title, composer: song.composer, style: song.style, key: song.key, music: song.music, barScale: 1 };
  if (!measuresOf(chart).some(m => m.chords.length)) throw new Error('There are no chords in this link.');
  return chart;
}

const originalOf = chart => buildMeasures(parseMusic(chart.music));
function measuresOf(chart) {
  const measures = originalOf(chart);
  for (const [i, text] of Object.entries(chart.edits || {})) {
    const m = measures[i], { slots } = parseBar(text);
    if (m && slots.length) { m.chords = slotDurations(slots, m.time); m.edited = true; delete m.repeatSym; }
  }
  return measures;
}

/** Reads typed chords: "D-7 G7", "Dm7 / / G7" (a slash holds the chord for one more beat), "N.C.". `wrong` is the first word that is not a chord. */
export function parseBar(text) {
  const slots = [];
  for (const word of String(text).trim().split(/[\s|,]+/).filter(Boolean)) {
    const chord = /^\/+$|^n\.?c\.?$/i.test(word) ? null : normalizeChord(word);
    if (!chord && !/^\/$|^n\.?c\.?$/i.test(word)) return { slots: [], wrong: word };
    slots.push(word === '/' ? { chord: null, hold: true } : { chord });
  }
  return { slots, wrong: null };
}
const plain = c => c.root + c.quality + (c.bass ? '/' + c.bass : '');
/** The same typed chords moved by `shift` semitones, spelled for the given key. */
export function transposeBar(text, shift, key) {
  return parseBar(text).slots.map(s => s.hold ? '/' : s.chord ? plain(displayChord(s.chord, shift, key, 'auto')) : 'N.C.').join(' ');
}
/** A written bar as text that can be typed again. */
export function barText(measures, i, shift, key) {
  const m = measures[i], chords = chordsIn(measures, i), beats = Math.round(m.beats), even = chords.every(c => Math.abs(c.beats - m.beats / chords.length) < 0.01);
  const name = c => c.chord ? plain(displayChord(c.chord, shift, key, 'auto')) : 'N.C.';
  if (even || chords.some(c => c.beats % 1)) return chords.map(name).join(' ');
  return chords.length > beats ? chords.map(name).join(' ') : chords.map(c => [name(c), ...Array(Math.round(c.beats) - 1).fill('/')].join(' ')).join(' ');
}
/** The chords that sound in a written bar. An empty bar, or one that starts with slashes, goes on with the last chord before it. */
function chordsIn(measures, i) {
  const chords = resolvedChords(measures, i), free = chords.length ? chords[0].beat : measures[i].beats;
  if (!free || i === 0) return chords;
  const before = chordsIn(measures, i - 1).at(-1);
  return before ? [{ ...before, beat: 0, beats: free }, ...chords] : chords;
}
const round = n => Math.round(n * 100) / 100;

/** The meter most bars are in. */
export function meterOf(chart) {
  const count = {};
  for (const m of measuresOf(chart)) count[m.time] = (count[m.time] || 0) + 1;
  const t = Object.keys(count).sort((a, b) => count[b] - count[a])[0] || '44';
  return { time: t, label: t === '12' ? '12/8' : `${t[0]}/${t[1]}`, beats: t === '12' ? 12 : Number(t[0]) };
}

/** Semitones from the key the chart is written in to the key of the song. A minor and C major count as the same key. */
export function chartShift(chart, songKey) {
  const from = parseKey(chart.key), to = parseKey(songKey);
  if (!from || !to) return 0;
  if (from.minor === to.minor) return keyDistance(chart.key, songKey);
  const pc = from.minor ? from.pc + 3 : from.pc + 9, d = ((to.pc - pc) % 12 + 12) % 12;
  return d > 6 ? d - 12 : d;
}

const sectionName = s => s === 'i' ? 'Intro' : s === 'v' ? 'Verse' : s;

/**
 * Cuts the chart into the parts an arrangement is built from: [{ id, label, bars, order }], order = measure indexes.
 * Repeats and endings are played out first, so an A with another ending becomes a part of its own (A and A2).
 */
export function partsOf(chart) {
  // The names come from the original chart, so correcting a chord never renames a part that the arrangement uses.
  const measures = originalOf(chart), fixed = measuresOf(chart), scale = chart.barScale / timeBeats(meterOf(chart).time);
  const bars = order => round(order.reduce((n, i) => n + measures[i].beats * scale, 0));
  const sound = (order, from) => order.map(i => chordsIn(from, i).map(c => `${c.chord ? c.chord.root + c.chord.quality + '/' + (c.chord.bass || '') : '-'}@${c.beat}`).join(' ')).join('|');
  const round1 = expandForm(measures, { first: true, last: false }), final = expandForm(measures, { first: true, last: true });
  const later = expandForm(measures, { first: false, last: false });
  const parts = [], add = (id, label, order) => { if (order.length && !parts.some(p => p.id === id)) parts.push({ id, label, bars: bars(order), order }); };
  add('all', 'Whole form', round1);
  if (later.join() !== round1.join()) add('later', 'Whole form, no intro', later);
  if (final.join() !== round1.join()) add('last', 'Whole form, with the ending', final);

  const named = [], count = {}, sequence = [];
  for (const order of [round1, final]) {
    const groups = [];
    for (let k = 0; k < order.length; k++) {
      // A part starts at a section letter; jumping back (a repeat) to the bar with that letter starts it again.
      if (!groups.length || measures[order[k]].section) groups.push({ name: measures[order[k]].section ? sectionName(measures[order[k]].section) : 'Start', order: [] });
      groups.at(-1).order.push(order[k]);
    }
    if (groups.length < 2) continue;
    for (const g of groups) {
      const original = sound(g.order, measures), now = sound(g.order, fixed);
      const known = named.find(x => x.name === g.name && x.original === original && x.now === now);
      if (known) { if (order === round1) sequence.push(known.id); continue; }
      count[g.name] = (count[g.name] || 0) + 1;
      const id = count[g.name] === 1 ? g.name : g.name + count[g.name];
      named.push({ name: g.name, original, now, id });
      if (order === round1) sequence.push(id);
      add(id, id, g.order);
    }
  }
  parts.sequence = sequence;
  return parts;
}
/** The parts of one round of the form in the order they are played: ['A', 'A2', 'B', 'A']. The whole form when it has no parts. */
export const formOf = chart => { const { sequence } = partsOf(chart); return sequence.length ? sequence : ['all']; };

/** Chords for an input field, the way people type them: Fmaj7 and Bø7 for the F^7 and Bh7 of the chart format. */
export const typedText = text => text.replace(/\^(?=\d)/g, 'maj').replace(/\^/g, 'Δ').replace(/h/g, 'ø');
/** "A minor" as the chart format writes it: "A-". */
const shortKey = key => { const k = parseKey(key); return k ? (k.minor ? MINOR_KEYS : MAJOR_KEYS)[k.pc] : 'C'; };
const wordsOf = slots => slots.map(x => x.hold ? '/' : x.chord ? plain(x.chord) : 'N.C.').join(' ');

/** Reads the own chords of a block: bars separated by |, % repeats the bar before. `wrong` is the first word that is not a chord. */
export function parseBars(text) {
  const bars = [];
  for (const piece of String(text || '').trim().replace(/^\||\|$/g, '').split('|')) {
    if (/^\s*[%x]\s*$/i.test(piece)) { bars.push(bars.at(-1) || []); continue; }
    const { slots, wrong } = parseBar(piece);
    if (wrong) return { bars: [], wrong };
    bars.push(slots);
  }
  return { bars: bars.some(b => b.length) ? bars : [], wrong: null };
}
/** Own chords moved by `shift` semitones, spelled for `key` ("C minor"). */
export function transposeBars(text, shift, key) {
  return parseBars(text).bars.map(slots => wordsOf(slots.map(x => x.chord ? { chord: displayChord(x.chord, shift, shortKey(key), 'auto') } : x))).join(' | ');
}

/**
 * What sounds where. Positions are in bars of the song; 0 is the first bar after the count-in.
 * bars: { at, length, measure, block, round } of the written chart, events: { at, length, chord, key },
 * blocks: { at, length, own, missing, ...plan item }.
 */
export class Harmony {
  constructor(chart, plan = [], { key = '', beats = 4 } = {}) {
    this.chart = chart || null;
    this.key = key || (chart ? chartKey(chart) : '');
    this.beats = beats;
    // Beats in a bar can change from a bar of a part on (`meters`); before the blocks are played their places are known from `bars`.
    let at = 0;
    this.meterMarks = plan.flatMap(item => { const list = readMeters(item.meters).map(m => ({ bar: at + m.bar, beats: m.beats })); at += item.bars; return list; });
    this.measures = chart ? measuresOf(chart) : [];
    this.parts = chart ? partsOf(chart) : [];
    this.scale = chart ? chart.barScale / timeBeats(meterOf(chart).time) : 1;
    this.events = [];
    this.bars = [];
    this.blocks = [];
    this.end = 0;
    this.round = 0;
    this.endless = !plan.length && !!chart;
    plan.forEach((item, i) => {
      const own = parseBars(item.chords).bars, block = { ...item, index: i, at: this.end, length: item.bars, own: own.length > 0, missing: !own.length && !!item.part && !this.part(item.part) };
      this.blocks.push(block);
      const order = own.length ? [] : this.part(item.part)?.order || [], stop = this.end + item.bars;
      // Chords that are shorter than their block go round again, longer ones are cut.
      for (let n = 0; own.length && n < item.bars; n++) this.playOwn(own[n % own.length], block.at + n, Math.min(1, item.bars - n), item.key);
      while (order.length && this.end < stop - 1e-6 && this.bars.length < MAX_BARS) this.play(order, i, stop);
      this.end = stop;
    });
  }
  part(id) { return this.parts.find(p => p.id === id); }
  /** Beats in the bar at this position. */
  beatsAt(bar) { let n = this.beats; for (const m of this.meterMarks) if (m.bar <= bar + 1e-9 && m.bar >= 1) n = m.beats; return n; }
  /** Bars of a block where the sections of the form start (A, A, B, A); an intro is not counted. */
  sectionsOf(block) {
    const at = this.bars.filter(b => b.block === block.index && this.measures[b.measure].section && this.measures[b.measure].section !== 'i').map(b => Math.floor(b.at - block.at + 1e-6));
    return at.length ? [...new Set(at)] : [0];
  }
  add(event) { if (event.length > 1e-6) this.events.push(event); }
  playOwn(slots, at, length, key) {
    const before = this.events.at(-1), total = this.beatsAt(at), hold = chord => ({ at, length, chord: chord.chord, key: chord.key });
    if (!slots.length) { if (before && Math.abs(before.at + before.length - at) < 1e-6) this.add(hold(before)); return; }
    const chords = slotDurations(slots, total < 10 ? `${total}4` : '44'), beats = total < 10 ? total : 4;
    if (chords[0]?.beat !== 0 && before && Math.abs(before.at + before.length - at) < 1e-6) this.add({ ...hold(before), length: Math.min(length, (chords[0]?.beat ?? beats) / beats) });
    for (const c of chords) if (c.beat / beats < length) this.add({ at: at + c.beat / beats, length: Math.min(c.beats / beats, length - c.beat / beats), chord: c.chord, key });
  }
  play(order, block, stop = Infinity) {
    for (const i of order) {
      if (this.end >= stop - 1e-6) return;
      const m = this.measures[i], full = m.beats * this.scale * this.beats / this.beatsAt(this.end), length = Math.min(full, stop - this.end);
      this.bars.push({ at: this.end, length, measure: i, block, round: this.round });
      for (const c of chordsIn(this.measures, i)) {
        const at = c.beat / m.beats * full;
        this.add({ at: this.end + at, length: Math.min(c.beats / m.beats * full, length - at), chord: c.chord, key: this.chart.key });
      }
      this.end += length;
    }
    this.round++;
  }
  reach(bar) {
    while (this.endless && this.end <= bar && this.bars.length < MAX_BARS) this.play(this.part(this.round ? 'later' : 'all')?.order || this.part('all').order, null);
  }

  at(bar) {
    this.reach(bar + 8);
    const i = find(this.events, bar), now = sounding(this.events[i], bar);
    let k = i + 1;
    while (now && this.events[k] && sameChord(this.events[k].chord, now.chord) && this.events[k].key === now.key) k++;
    const b = find(this.blocks, bar), block = sounding(this.blocks[b], bar);
    return { now, next: this.events[k] || null, bar: sounding(this.bars[find(this.bars, bar)], bar), block, nextBlock: this.blocks[b + 1] || null };
  }
  /** What to prepare for: the next chord of this bar, or else all chords of the next bar, also when they stay the same. */
  upcoming(bar) {
    const { now, block, next } = this.at(bar), start = block ? block.at : 0, at = bar < 0 ? 0 : start + Math.floor(bar - start + 1e-6) + 1, end = block ? Math.min(at, block.at + block.length) : at;
    if (bar >= 0) {
      const inside = this.events.slice(find(this.events, bar) + 1).find(e => e.at > bar + 1e-6);
      if (inside && inside.at < end - 1e-6 && !(now && sameChord(inside.chord, now.chord) && inside.key === now.key)) return [inside];
    }
    this.reach(end + 1);
    const chords = this.slotsAt(end).filter(x => !x.hold);
    return chords.some(x => x.chord) ? chords : now ? [] : next ? [next] : [];
  }
  /** Where in the song a written bar is played: in this block or round if possible, otherwise the next time, otherwise the first. */
  whereIs(measure, from) {
    this.reach(from + 1);
    const here = this.at(from).bar, all = this.bars.filter(b => b.measure === measure);
    return (all.find(b => here && b.block === here.block && b.round === here.round) || all.find(b => b.at >= from) || all[0])?.at ?? null;
  }

  /** What is played in one bar of the song, beat by beat: [{ chord, key } or { hold }], empty when there are no chords. */
  slotsAt(bar) {
    const slots = [];
    let last = null;
    const n = this.beatsAt(bar);
    for (let b = 0; b < n; b++) {
      const at = bar + b / n, event = sounding(this.events[find(this.events, at)], at);
      if (!event) { if (last) slots.push({ chord: null }); last = null; continue; }
      slots.push(last && sameChord(event.chord, last.chord) && event.key === last.key ? { hold: true } : { chord: event.chord, key: event.key });
      last = event;
    }
    // "D-7 / G7 /" reads easier as "D-7 G7", and one chord needs no slashes at all.
    const chords = slots.filter(x => !x.hold), each = n / chords.length;
    return slots.length === n && chords.every((_, k) => !slots[Math.round(k * each)].hold) && Number.isInteger(each) ? chords : slots;
  }
  /** The same bar as text that can be typed again, in the key of the song moved by `transpose`. */
  textAt(bar, transpose = 0) { return wordsOf(this.slotsAt(bar).map(x => x.chord ? { chord: this.move(x, transpose) } : x)); }

  /** A chord of an event in the key the listener hears: the key of the song moved by `transpose` semitones. */
  move({ chord, key }, transpose) {
    const shift = chartShift({ key }, this.key) + transpose;
    return displayChord(chord, shift, transposeKey(shortKey(key), shift), 'auto');
  }
  /** The same, taken apart for showing: { root, acc, qual, bass }. */
  symbol(event, transpose) { return event?.chord ? chordParts(this.move(event, transpose)) : { root: 'N.C.', acc: '', qual: '' }; }
}

const sounding = (item, bar) => item && bar < item.at + item.length - 1e-6 ? item : null;
const sameChord = (a, b) => a === b || (!!a && !!b && a.root === b.root && a.quality === b.quality && a.bass === b.bass);
/** Index of the last item that starts at or before `bar`, −1 when there is none. */
function find(list, bar) {
  let lo = 0, hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].at <= bar + 1e-6) lo = mid + 1; else hi = mid; }
  return lo - 1;
}

export const chartKey = chart => tidyKey(chart.key);
export const barsText = n => `${round(n)} ${n === 1 ? 'bar' : 'bars'}`;
