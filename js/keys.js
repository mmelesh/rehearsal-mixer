// Musical keys. Everywhere else a key is a whole number of semitones above (+) or below (−) the key of the song.
const MAJOR = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const MINOR = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];
const LETTERS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export const MAX_SHIFT = 6;

const format = ({ pc, minor }) => `${(minor ? MINOR : MAJOR)[pc]} ${minor ? 'minor' : 'major'}`;
export const ALL_KEYS = [false, true].flatMap(minor => MAJOR.map((_, pc) => format({ pc, minor })));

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
/** The shortest way from one key to another: −5…+6 semitones, or null when one of them is unknown. */
export function keyDistance(from, to) {
  const a = parseKey(from), b = parseKey(to);
  if (!a || !b) return null;
  const d = ((b.pc - a.pc) % 12 + 12) % 12;
  return d > 6 ? d - 12 : d;
}
