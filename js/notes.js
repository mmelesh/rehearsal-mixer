// The notes a chord is made of, spelled the way they are written: a third is a third, so Eb7 has a D flat and not a C sharp.
import { chordTones, pitchClass } from '../vendor/jazzbook/chords.js';

const LETTERS = 'CDEFGAB', NATURAL = [0, 2, 4, 5, 7, 9, 11];
const pretty = n => n.replace('b', '♭').replace('#', '♯');

/** The note `semis` above the root, `steps` letters up. Double sharps and flats get their plain name: the A in C dim 7. */
function noteAbove(root, steps, semis) {
  const letter = (LETTERS.indexOf(root[0]) + steps) % 7, pc = (pitchClass(root) + semis) % 12, off = ((pc - NATURAL[letter] + 18) % 12) - 6;
  if (Math.abs(off) <= 1) return LETTERS[letter] + ['b', '', '#'][off + 1];
  const plain = NATURAL.indexOf(pc);
  return plain >= 0 ? LETTERS[plain] : off < 0 ? LETTERS[NATURAL.indexOf(pc + 1)] + 'b' : LETTERS[NATURAL.indexOf(pc - 1)] + '#';
}

/** chord: { root, quality, bass }. Returns names from the root up, ninths and thirteenths last: G7 is G, B, D, F. */
export function notesOf(chord) {
  if (!chord || !/^[A-G]/.test(chord.root)) return [];
  const t = chordTones(chord.quality), alt = chord.quality.includes('alt'), list = [[0, 0]], tensions = t.tensions.filter(x => x !== t.sus);
  const sixth = t.seventh === null && tensions.includes(9);
  if (t.sus) list.push([t.sus === 2 ? 1 : 3, t.sus]);
  if (t.third !== null) list.push([2, t.third]);
  if (!alt) list.push([4, t.fifth]);
  if (sixth) list.push([5, 9]);
  if (t.seventh !== null) list.push([6, t.seventh]);
  for (const x of [1, 2, 3]) if (tensions.includes(x)) list.push([1, x]); // ninths
  for (const x of [5, 6]) if (tensions.includes(x)) list.push([3, x]); // elevenths
  if (tensions.includes(8) || alt) list.push([5, 8]); // flat thirteen
  if (tensions.includes(9) && !sixth) list.push([5, 9]);
  return list.map(([steps, semis]) => pretty(noteAbove(chord.root, steps, semis)));
}
/** As a line of text: "G, B, D, F", with the bass when it is not the root. */
export function notesText(chord) {
  const notes = notesOf(chord);
  return notes.length ? notes.join(', ') + (chord.bass && chord.bass !== chord.root ? `, bass ${pretty(chord.bass)}` : '') : '';
}
