// The harmony and the arrangement of a song.
// chart: the chords as written once, read from a Jazzbook or iReal Pro link: { title, composer, style, key, music, barScale, edits }.
//        edits: corrected bars, { written bar number: 'D-7 G7' }, in the key of the chart.
// plan:  how the band plays it, a list of blocks: { part, bars, note, memberId }. `part` names a part of the chart
//        ('A', 'A2', 'all'…) or is '' for bars without chords. An empty plan means the form goes round to the end.
import { findLinks, parseLink } from '../vendor/jazzbook/ireal.js';
import { parseMusic, buildMeasures, expandForm, resolvedChords, slotDurations, timeBeats } from '../vendor/jazzbook/chart.js';
import { displayChord, chordParts, transposeKey } from '../vendor/jazzbook/chords.js';
import { normalizeChord } from '../vendor/jazzbook/textchart.js';
import { parseKey, keyDistance, tidyKey } from './keys.js';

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

  const named = [], count = {};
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
      if (named.some(x => x.name === g.name && x.original === original && x.now === now)) continue;
      named.push({ name: g.name, original, now });
      count[g.name] = (count[g.name] || 0) + 1;
      const id = count[g.name] === 1 ? g.name : g.name + count[g.name];
      add(id, id, g.order);
    }
  }
  return parts;
}

/**
 * What sounds where. Positions are in bars of the song; 0 is the first bar after the count-in.
 * bars: { at, length, measure, block, round }, events: { at, length, chord }, blocks: { at, length, ...plan item }.
 */
export class Harmony {
  constructor(chart, plan = []) {
    this.chart = chart || null;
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
      const block = { ...item, index: i, at: this.end, length: item.bars, missing: !!item.part && !this.part(item.part) };
      this.blocks.push(block);
      const order = this.part(item.part)?.order || [], stop = this.end + item.bars;
      // A part shorter than its block goes round again, a longer one is cut.
      while (order.length && this.end < stop - 1e-6 && this.bars.length < MAX_BARS) this.play(order, i, stop);
      this.end = stop;
    });
  }
  part(id) { return this.parts.find(p => p.id === id); }
  play(order, block, stop = Infinity) {
    for (const i of order) {
      if (this.end >= stop - 1e-6) return;
      const m = this.measures[i], full = m.beats * this.scale, length = Math.min(full, stop - this.end);
      this.bars.push({ at: this.end, length, measure: i, block, round: this.round });
      for (const c of chordsIn(this.measures, i)) {
        const at = c.beat / m.beats * full;
        if (at < length - 1e-6) this.events.push({ at: this.end + at, length: Math.min(c.beats / m.beats * full, length - at), chord: c.chord });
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
    while (now && this.events[k] && sameChord(this.events[k].chord, now.chord)) k++;
    const b = find(this.blocks, bar), block = sounding(this.blocks[b], bar);
    return { now, next: this.events[k] || null, bar: sounding(this.bars[find(this.bars, bar)], bar), block, nextBlock: this.blocks[b + 1] || null };
  }
  /** Where in the song a written bar is played: in this block or round if possible, otherwise the next time, otherwise the first. */
  whereIs(measure, from) {
    this.reach(from + 1);
    const here = this.at(from).bar, all = this.bars.filter(b => b.measure === measure);
    return (all.find(b => here && b.block === here.block && b.round === here.round) || all.find(b => b.at >= from) || all[0])?.at ?? null;
  }
  /** The parts of a chord symbol, moved by `shift` semitones from the written key. */
  symbol(chord, shift) {
    if (!chord) return { root: 'N.C.', acc: '', qual: '' };
    return chordParts(displayChord(chord, shift, transposeKey(this.chart.key, shift), 'auto'));
  }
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
