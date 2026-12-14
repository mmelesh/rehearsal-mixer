// The count-in: listen to the click, clap for one bar, let one bar go by, play.
// The claps are in the bar before the last one: with 4 bars you listen to 2, clap in the 3rd and get ready in the 4th.
export const DEFAULT_BARS = 4;

export function countIn({ bpm, beats, countBars }) {
  const beat = 60 / bpm, bar = beat * beats, clapBar = Math.max(0, countBars - 2);
  return { beat, bar, listenBars: clapBar, clapStart: clapBar * bar, readyBars: Math.max(0, countBars - 1 - clapBar), musicStart: countBars * bar };
}

/** What the player should be doing at song time t: { step, beat, barsLeft }, or null once the first bar has been played. */
export function cueAt(song, t) {
  const { beat, bar, clapStart, musicStart } = countIn(song), at = t + 0.001;
  if (!song.countBars || at >= musicStart + bar) return null;
  const step = at >= musicStart ? 'play' : at >= clapStart + bar ? 'ready' : at >= clapStart ? 'clap' : 'listen';
  return { step, beat: Math.floor(at / beat) % song.beats + 1 };
}
