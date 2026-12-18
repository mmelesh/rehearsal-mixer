// The bar grid: the song starts with the beats in a bar of the song, and from any bar on another number of beats can be
// set (4/4 that turns into a waltz). A beat always lasts the same song time, so only the starts of the bars move.
//
// The tempo map: the song starts at its own tempo, and from any bar on another tempo can be set. The change is
// gradual, over the bar before the mark, so the marked bar is played at the new tempo.
//
// "Song time" stays what it always was: seconds counted at the tempo of the song, so bars, chords and words keep their
// places. "Real time" is what is heard at the tempo of the song with the marks. toReal and toSong convert between them.
import { countIn } from './countin.js';

/** "4:150 9:140": the bar inside the part, counted from 0, and the value from that bar on (a tempo, or beats in a bar). */
const readPairs = text => String(text || '').split(/\s+/).flatMap(x => { const m = /^(\d+):(\d+(?:\.\d+)?)$/.exec(x); return m ? [[+m[1], +m[2]]] : []; });
const writePairs = (list, key) => [...list].sort((a, b) => a.bar - b.bar).map(m => `${m.bar}:${m[key]}`).join(' ');
export const readMarks = text => readPairs(text).map(([bar, bpm]) => ({ bar, bpm }));
export const writeMarks = marks => writePairs(marks, 'bpm');
export const readMeters = text => readPairs(text).filter(([, beats]) => Number.isInteger(beats) && beats >= 1 && beats <= 16).map(([bar, beats]) => ({ bar, beats }));
export const writeMeters = marks => writePairs(marks, 'beats');
/** The marks of all parts, at bars of the song (0 is the first bar after the count-in). blocks: { at, tempos }. */
export const marksOf = blocks => blocks.flatMap(b => readMarks(b.tempos).map(m => ({ bar: b.at + m.bar, bpm: m.bpm })));
export const metersOf = blocks => blocks.flatMap(b => readMeters(b.meters).map(m => ({ bar: b.at + m.bar, beats: m.beats })));
/** How a meter is shown: 3/4, 6/8. */
export const meterLabel = beats => beats >= 9 || beats === 6 ? `${beats}/8` : `${beats}/4`;

/**
 * Bars of the song in song time. marks: [{ bar, beats }] from that bar of the music on. Positions are bars counted from the
 * first bar after the count-in and can have a fraction: 2.5 is the middle of the third bar, whatever its length.
 */
export function barGrid(song, marks = []) {
  const beat = 60 / song.bpm, { musicStart } = countIn(song), countBeats = song.countBars * song.beats, list = [{ bar: 0, beats: song.beats, start: 0 }];
  for (const m of [...marks].filter(m => m.bar >= 1).sort((a, b) => a.bar - b.bar)) {
    const last = list.at(-1);
    if (m.beats === last.beats) continue;
    list.push({ bar: m.bar, beats: m.beats, start: last.start + (m.bar - last.bar) * last.beats }); // start: beats from the first bar
  }
  const at = pos => { let i = list.length - 1; while (i > 0 && list[i].bar > pos + 1e-9) i--; return list[i]; };
  const atBeat = b => { let i = list.length - 1; while (i > 0 && list[i].start > b + 1e-9) i--; return list[i]; };
  const beatOf = pos => { const s = at(pos); return s.start + (pos - s.bar) * s.beats; };
  const posOf = t => { const b = (t - musicStart) / beat, s = atBeat(b); return s.bar + (b - s.start) / s.beats; };
  return {
    empty: list.length === 1,
    beatsAt: pos => at(pos).beats,
    timeOf: pos => musicStart + beatOf(pos) * beat,
    posOf,
    /** Whether click number k of the song (counted from 0, count-in included) starts a bar. */
    downbeat: k => {
      if (k < countBeats) return k % song.beats === 0;
      const s = atBeat(k - countBeats), d = (k - countBeats - s.start) % s.beats;
      return Math.abs(d) < 1e-6 || Math.abs(d - s.beats) < 1e-6;
    },
    /** The whole bars that hold song times a and b. */
    around: (a, b) => {
      const lo = Math.min(a, b), hi = Math.max(a, b), countIn = t => t < musicStart;
      const down = t => countIn(t) ? Math.floor((t - musicStart) / (beat * song.beats) + 0.02) * beat * song.beats + musicStart : musicStart + beatOf(Math.floor(posOf(t) + 0.02)) * beat;
      const up = t => countIn(t) ? Math.ceil((t - musicStart) / (beat * song.beats) - 0.02) * beat * song.beats + musicStart : musicStart + beatOf(Math.ceil(posOf(t) - 0.02)) * beat;
      const first = Math.max(0, down(lo));
      return { a: first, b: Math.max(up(hi), first + 0.001) };
    }
  };
}

/**
 * song: { bpm, beats, countBars }, marks: [{ bar, bpm }]. Returns { toReal(t), toSong(r), tempoAt(t), empty, rampAt(bar) }.
 * During a change the tempo grows evenly, beat by beat.
 */
export function tempoMap(song, marks, grid = barGrid(song)) {
  const B = song.bpm, parts = [];
  let s = -Infinity, t = B;
  for (const m of [...marks].filter(m => m.bar >= 1 && m.bpm > 0).sort((a, b) => a.bar - b.bar)) {
    const to = grid.timeOf(m.bar), from = Math.max(s, grid.timeOf(m.bar - 1)); // marks closer than a bar share what is left
    if (m.bpm === t || to <= from) continue;
    parts.push({ from: s, to: from, t0: t, t1: t });
    parts.push({ from, to, t0: t, t1: m.bpm });
    s = to;
    t = m.bpm;
  }
  parts.push({ from: s, to: Infinity, t0: t, t1: t });
  // Real time of song time x inside one part, counted from its start; and back.
  const k = p => (p.t1 - p.t0) / (p.to - p.from);
  const tempo = (p, x) => p.t0 === p.t1 ? p.t0 : p.t0 + k(p) * (x - p.from);
  const along = (p, x) => p.t0 === p.t1 ? (x - (p.from === -Infinity ? 0 : p.from)) * B / p.t0 : B / k(p) * Math.log(tempo(p, x) / p.t0);
  const back = (p, r) => p.t0 === p.t1 ? (p.from === -Infinity ? 0 : p.from) + r * p.t0 / B : p.from + (p.t0 * Math.exp(r * k(p) / B) - p.t0) / k(p);
  // The first part runs from minus infinity, so it is measured from 0: before the first change real time is song time.
  let real = 0;
  for (const p of parts) { p.real = p.from === -Infinity ? 0 : real; if (p.to !== Infinity) real = p.real + along(p, p.to); }
  const partAt = x => parts.find(p => x < p.to) || parts.at(-1);
  const partAtReal = r => parts.find(p => p.to === Infinity || r < p.real + along(p, p.to)) || parts.at(-1);
  return {
    empty: parts.length === 1,
    toReal: x => { const p = partAt(x); return p.real + along(p, x); },
    toSong: r => { const p = partAtReal(r); return back(p, r - p.real); },
    tempoAt: x => tempo(partAt(x), x),
    /** For a bar of the song that has a change in it: { from, to } tempos; otherwise null. */
    rampAt: n => { const x = grid.timeOf(n + 0.5), p = partAt(x); return p.t0 !== p.t1 ? { from: p.t0, to: p.t1 } : null; }
  };
}
