// Which recorded tracks fit an arrangement. A track is recorded to one arrangement. It fits another one as long as both
// have the same parts, bars, tempo and meter for as long as the track plays: a shorter ending or parts added after the
// recorded music keep the tracks, a longer intro or another tempo halfway moves everything after it.
import { barGrid, tempoMap, marksOf, metersOf, readMarks, readMeters } from './tempo.js';
import { placeInSong } from './countin.js';

/** A recording may run on a little after the music; this much of it may hang over into bars that differ. */
const SLACK = 1;

const blocksOf = plan => { let at = 0; return plan.map(p => { const b = { at, length: +p.bars, tempos: p.tempos, meters: p.meters }; at += +p.bars; return b; }); };
export const endOf = plan => plan.reduce((n, p) => n + +p.bars, 0);

/** The bar of the music (from 0, may have a fraction) up to which two plans have the same parts, tempo and meter. */
export function sameUntil(a, b) {
  const events = plan => {
    const m = new Map(), add = (pos, x) => { const k = Math.round(pos * 1000) / 1000; m.set(k, [...(m.get(k) || []), x].sort()); };
    for (const blk of blocksOf(plan)) {
      add(blk.at, 'part');
      for (const t of readMarks(blk.tempos)) add(blk.at + t.bar, `tempo ${t.bpm}`);
      for (const x of readMeters(blk.meters)) add(blk.at + x.bar, `meter ${x.beats}`);
    }
    return m;
  };
  const A = events(a), B = events(b), end = Math.min(endOf(a), endOf(b));
  const places = [...new Set([...A.keys(), ...B.keys()])].filter(p => p < end - 1e-9).sort((x, y) => x - y);
  for (const p of places) {
    const x = (A.get(p) || []).join(), y = (B.get(p) || []).join();
    if (x !== y) return /tempo/.test(x + y) ? Math.max(0, p - 1) : p; // a new tempo already comes over the bar before
  }
  return end;
}

/** The bar of the music in which a track stops, counted with the bars of the arrangement it was recorded to. */
export function endBarOf(song, track, plan) {
  const blocks = blocksOf(plan), grid = barGrid(song, metersOf(blocks)), tempo = tempoMap(song, marksOf(blocks), grid);
  const { speed, offset } = placeInSong(song, track);
  return grid.posOf(tempo.toSong(offset + (track.duration || 0) / speed));
}

/**
 * Whether a track of the song fits a plan. The arrangement it was recorded to fits it, until somebody changes its bars.
 * upTo: from this bar on the parts were put in another order, so nothing there is the same any more.
 */
export function fits(song, track, plan, upTo = Infinity) {
  const own = song.arrangements.find(a => a.id === track.arrangementId)?.plan || [];
  if (!own.length || !plan.length) return !own.length && !plan.length; // without parts the chart goes round: only like for like
  const same = Math.min(sameUntil(own, plan), upTo);
  if (same >= endOf(plan) - 1e-9) return true; // the plan is the same, or the same with a shorter end
  return endBarOf(song, track, own) <= same + SLACK;
}
