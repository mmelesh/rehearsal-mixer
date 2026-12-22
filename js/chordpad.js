// Under the field where the chords of a bar are typed: the chords that can be built on the letter just typed.
// They follow the word at the cursor, so in "D-7 G7" each chord can be changed on its own.
import { h } from './ui.js';
import { parseBar, typedText } from './harmony.js';
import { notesText } from './notes.js';

/** Qualities as the chart format writes them, with the names shown when the mouse rests on them. */
const GROUPS = [
  ['Major', [['', 'major'], ['6', 'six'], ['^7', 'major seven'], ['^9', 'major nine'], ['69', 'six nine'], ['add9', 'add nine'], ['^7#11', 'major seven sharp eleven']]],
  ['Dominant', [['7', 'seven'], ['9', 'nine'], ['13', 'thirteen'], ['7b9', 'seven flat nine'], ['7#9', 'seven sharp nine'], ['7#11', 'seven sharp eleven'], ['7b13', 'seven flat thirteen'], ['7alt', 'altered']]],
  ['Minor', [['-', 'minor'], ['-6', 'minor six'], ['-7', 'minor seven'], ['-9', 'minor nine'], ['-11', 'minor eleven'], ['-^7', 'minor, major seven']]],
  ['Diminished', [['h7', 'half-diminished'], ['o', 'diminished'], ['o7', 'diminished seven']]],
  ['Sus, augmented', [['sus', 'sus four'], ['sus2', 'sus two'], ['7sus', 'seven sus four'], ['9sus', 'nine sus four'], ['+', 'augmented'], ['7#5', 'seven sharp five']]]
];
/** Other ways to begin to type them: "Dma", "Dmin", "Ddim". */
const SPELLINGS = [[/^\^/, ['maj', 'M', 'Δ', '^']], [/^-/, ['min', 'mi', 'm', '-', '−']], [/^h7/, ['ø7', 'm7b5', '-7b5', 'half']], [/^o/, ['dim', '°', 'o']], [/^\+/, ['aug', '+']]];
const spelled = q => { const s = SPELLINGS.find(([re]) => re.test(q)); return s ? s[1].map(x => q.replace(s[0], x)) : [q]; };
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'], FLATS = 'DEGAB', SHARPS = 'CDFGA';
const BETWEEN = /[\s|,]/;

/** The word around the cursor: { start, end, word }. */
export function wordAt(text, caret) {
  let start = caret, end = caret;
  while (start > 0 && !BETWEEN.test(text[start - 1])) start--;
  while (end < text.length && !BETWEEN.test(text[end])) end++;
  return { start, end, word: text.slice(start, end) };
}

/**
 * What can be made of a word: { roots, groups }. roots: [{ label, text, current }], groups: [[name, [{ quality, name, text, current, fits }]]].
 * fits: while typing, whether the word can still become this chord: "Dm" leaves the minor ones. All are listed, so nothing moves.
 */
export function suggest(word, typing = false) {
  const m = /^([A-Ga-g])([b#♭♯]?)([^/]*)(\/.*)?$/.exec(word);
  if (!m) return { roots: LETTERS.map(label => ({ label, text: label, current: false })), groups: [] };
  const letter = m[1].toUpperCase(), acc = m[2].replace('♭', 'b').replace('♯', '#'), root = letter + acc, [, , , rest, bass = ''] = m;
  const read = parseBar(root + rest).slots[0]?.chord, quality = read && (read.quality === '-7b5' ? 'h7' : read.quality);
  const becomes = q => read ? q.startsWith(quality) || (q === 'h7' && '-7b5'.startsWith(quality)) : spelled(q).some(s => s.startsWith(rest));
  const all = GROUPS.map(([label, list]) => [label, list.map(([q, name]) => ({ quality: q, name: `${root} ${name}`, text: typedText(root + q) + bass, current: q === quality, fits: !typing || !rest || becomes(q) }))]);
  if (!all.some(([, items]) => items.some(x => x.fits))) for (const [, items] of all) for (const x of items) x.fits = true; // nothing does: leave the choice open
  const roots = [...(FLATS.includes(letter) ? ['b'] : []), '', ...(SHARPS.includes(letter) ? ['#'] : [])].map(a => ({ label: letter + a, text: letter + a + rest + bass, current: a === acc }));
  return { roots, groups: all };
}

/** symbol(text): the chord as it is shown everywhere. Returns the element that goes under the field. */
export function chordPad(input, symbol) {
  const el = h('div.chordpad');
  let at = -1, picked = false; // picked: the change came from a button, not from the keyboard
  const caret = () => input.selectionStart ?? input.value.length;
  const put = (text, { start, end }) => {
    input.value = input.value.slice(0, start) + text + input.value.slice(end);
    input.setSelectionRange(start + text.length, start + text.length);
    picked = true;
    input.dispatchEvent(new Event('input'));
  };
  // The field keeps the cursor, and a phone its keyboard, while the buttons are pressed.
  const key = (x, word, props = {}) => h('button' + (x.fits === false ? '.off' : '') + (x.quality?.[0] === 'o' ? '.circle' : ''), { type: 'button', 'aria-pressed': !!x.current, onmousedown: e => e.preventDefault(), onclick: () => put(x.text, word), ...props }, symbol(x.label ?? x.text.replace(/\/.*$/, '')));
  const draw = (typing, place = caret()) => {
    const word = wordAt(input.value, place), { roots, groups } = suggest(word.word, typing);
    at = word.start;
    el.style.minHeight = `${el.offsetHeight}px`; // with the letters alone the window stays as high as it was
    el.replaceChildren(
      h('div.keys.roots', roots.map(x => key(x, word)), groups.length > 0 && h('button.quiet', { type: 'button', onmousedown: e => e.preventDefault(), onclick: () => put(' ', { start: word.end, end: word.end }) }, 'One more chord')),
      ...groups.map(([label, items]) => h('div.group', h('span.dim.small', label), h('div.keys', items.map(x => key(x, word, { title: `${x.name}: ${notesText(parseBar(x.text).slots[0].chord)}`, 'aria-label': x.name }))))));
  };
  input.addEventListener('input', () => { draw(!picked); picked = false; });
  for (const e of ['click', 'keyup', 'focus', 'select']) input.addEventListener(e, () => { if (wordAt(input.value, caret()).start !== at) draw(false); });
  draw(false, 0); // the whole text is selected when the window opens: begin with the first chord
  return el;
}
