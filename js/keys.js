// Musical keys. Everywhere else a key is a whole number of semitones above (+) or below (−) the key of the song.
const MAJOR = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const MINOR = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];
const LETTERS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export const MAX_SHIFT = 6;

const format = ({ pc, minor }) => `${(minor ? MINOR : MAJOR)[pc]} ${minor ? 'minor' : 'major'}`;
export const MAJOR_KEYS = MAJOR.map((_, pc) => format({ pc, minor: false })), MINOR_KEYS = MINOR.map((_, pc) => format({ pc, minor: true }));

/** Understands "A minor", "Am", "Bb", "F# min", "E♭ major". Returns null for anything else. */
export function parseKey(text) {
  const m = String(text || '').trim().match(/^([A-Ga-g])\s?([#♯b♭]?)\s*(m|min|minor|-|maj|major|M)?\.?$/);
  if (!m) return null;
  const accidental = { '#': 1, '♯': 1, b: -1, '♭': -1 }[m[2]] || 0;
  return { pc: (LETTERS[m[1].toUpperCase()] + accidental + 12) % 12, minor: ['m', 'min', 'minor', '-'].includes(m[3]) };
}
/** The standard spelling, or the text itself when it is not a key we know. */
export const tidyKey = text => { const k = parseKey(text); return k ? format(k) : String(text || ''); };

export const signed = n => n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0';
/** Name of the key that is n semitones away from the song key; just the number when the song has no key. */
export function keyAt(songKey, n) {
  const k = parseKey(songKey);
  return k ? format({ pc: ((k.pc + n) % 12 + 12) % 12, minor: k.minor }) : n ? `${signed(n)} semitones` : 'Original key';
}
/**
 * Choices for a key list as [semitones, label], from C up to B. Transposing cannot turn minor into major, so they all have
 * the mode of the song. `current` is always in the list. Without a song key the choices are plain semitones.
 */
export function keyChoices(songKey, current = 0) {
  const k = parseKey(songKey);
  if (!k) return Array.from({ length: 2 * MAX_SHIFT + 1 }, (_, i) => MAX_SHIFT - i).map(n => [n, keyAt(songKey, n)]);
  const list = Array.from({ length: 12 }, (_, i) => i - 5).map(n => n === 6 && current === -6 ? -6 : n);
  const pitch = n => ((k.pc + n) % 12 + 12) % 12;
  return list.sort((a, b) => pitch(a) - pitch(b)).map(n => [n, `${keyAt(songKey, n)}${n ? ` (${signed(n)})` : ''}`]);
}
/** The shortest way from one key to another: −5…+6 semitones, or null when one of them is unknown. */
export function keyDistance(from, to) {
  const a = parseKey(from), b = parseKey(to);
  if (!a || !b) return null;
  const d = ((b.pc - a.pc) % 12 + 12) % 12;
  return d > 6 ? d - 12 : d;
}
