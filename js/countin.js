// The count-in: listen to the click, clap for one bar, let one bar go by, play.
// The claps are in the bar before the last one: with 4 bars you listen to 2, clap in the 3rd and get ready in the 4th.
export const DEFAULT_BARS = 4;

export function countIn({ bpm, beats, countBars }) {
  const beat = 60 / bpm, bar = beat * beats, clapBar = Math.max(0, countBars - 2);
  return { beat, bar, listenBars: clapBar, clapStart: clapBar * bar, readyBars: Math.max(0, countBars - 1 - clapBar), musicStart: countBars * bar };
}

/** Where a recording sits when its first clap is `clap` seconds into it: its offset, and the moment until which it stays silent (the claps). */
export function placeByClaps(song, clap) {
  const { beat, clapStart } = countIn(song);
  return { offset: clapStart - clap, cut: clapStart + (song.beats - 0.5) * beat };
}
/**
 * The place of a track on the time line of the song. A track keeps its offset and cut in seconds at the tempo it was played at,
 * the song may have another tempo by now: then the recording is played faster or slower by `speed`.
 */
export function placeInSong(song, track) {
  const speed = song.bpm / (track.bpm || song.bpm);
  return { speed, offset: track.offset / speed, cut: track.cut / speed };
}

/** What the player should be doing at song time t: { step, beat, barsLeft }, or null once the first bar has been played. */
export function cueAt(song, t) {
  const { beat, bar, clapStart, musicStart } = countIn(song), at = t + 0.001;
  if (!song.countBars || at >= musicStart + bar) return null;
  const step = at >= musicStart ? 'play' : at >= clapStart + bar ? 'ready' : at >= clapStart ? 'clap' : 'listen';
  return { step, beat: Math.floor(at / beat) % song.beats + 1 };
}
