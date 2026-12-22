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

/**
 * What to tell the player at song time t, or null from the second beat of the music on:
 * { step, word, sub, up }. up: 0 while the words have the screen to themselves, 1 when they have made room for the first chord.
 * recording: with claps. Without, the count-in only leads to the music.
 */
export function countdown(song, t, recording) {
  const { beat, bar, clapStart, musicStart } = countIn(song), at = t + 0.001;
  if (!song.countBars || at >= musicStart + beat * 1.2) return null;
  const until = x => Math.ceil((x - at) / beat - 1e-6), ready = Math.min(clapStart + bar, musicStart - beat), start = 'Play in ';
  if (at >= musicStart) return { step: 'play', word: 'Play', sub: '', up: 1 };
  if (!recording) return { step: 'ready', word: start + until(musicStart), sub: '', up: 1 };
  if (at < clapStart) return { step: 'listen', word: 'Listen', sub: `Clap in ${until(clapStart)}`, up: 0 };
  if (at < ready) return { step: 'clap', word: 'Clap', sub: String(Math.floor((at - clapStart) / beat) + 1), up: 0 };
  const k = Math.min(1, Math.max(0, (at - ready) / beat - 0.05)); // it moves during the first beat
  return { step: 'ready', word: start + until(musicStart), sub: '', up: k * k * (3 - 2 * k) };
}
