// Words of the song. The band keeps the plain text, and every part of the arrangement keeps its own words, laid over its bars:
// "Walking down | the quiet | street\ntonight": | goes to the next bar, a new line is a new line of the lyrics.
// A part that starts with ~ goes on with the last line of the part before it (a pickup before the bar line).
//
// While they are worked on, the words of all parts are one chain: [{ text, line, cell }]. Cells are the bars of all parts
// counted through; counts[i] is the number of cells in part i. The order of the words never changes.

const HEADING = /^(verse|chorus|refrain|bridge|intro|outro|pre-?chorus|hook|coda|ending|tag|куплет|припев|бридж|мост|кода)\s*[\d.ivx]*\s*:?$/i;
const REPEATED = /chorus|refrain|hook|припев/;
const SILENT = /\b(intro|solos?|interlude|instrumental|ending|outro|coda|trading|fours|break|comping)\b/i;

/** The text cut into verses: [{ title, lines }]. An empty line or a heading like [Chorus] starts a new one. */
export function versesOf(text) {
  const verses = [];
  let open = null;
  for (const raw of String(text || '').split(/\r\n|\r|\n/)) {
    const line = raw.replace(/\[\d+:\d+(?:[.:]\d+)?\]/g, '').replace(/[|~\s​﻿]+/g, ' ').trim(); // also takes the times out of .lrc files
    const heading = /^\[(.+)\]:?$/.exec(line)?.[1] ?? (HEADING.test(line) ? line.replace(/:$/, '') : null);
    if (!line) open = null;
    else if (heading !== null) verses.push(open = { title: heading.trim(), lines: [] });
    else {
      if (!open) verses.push(open = { title: '', lines: [] });
      open.lines.push(line);
    }
  }
  // "[Verse 1]", an empty line and then the words still belong together.
  return verses.reduce((list, v) => { const before = list.at(-1); if (before && !before.lines.length && !v.title) list[list.length - 1] = { title: before.title, lines: v.lines }; else list.push(v); return list; }, []).filter(v => v.lines.length);
}

// ---- words over bars ----
const startsOf = counts => { let at = 0; return counts.map(n => (at += n) - n); };
const blockOf = (starts, cell) => { let b = starts.length - 1; while (b > 0 && starts[b] > cell) b--; return b; };
const chain = lines => lines.flatMap((words, line) => words.map(w => ({ text: w.text, line, cell: w.cell })));
export function linesOf(words) {
  const lines = [];
  words.forEach((w, i) => { if (!i || w.line !== words[i - 1].line) lines.push([]); lines.at(-1).push(w); });
  return lines;
}
const textOf = line => line.map(w => w.text).join(' ');
/** Keeps the words in order after some of them have moved. */
const inOrder = words => { let least = 0; return words.map(w => ({ ...w, cell: least = Math.max(least, w.cell) })); };

export function readWords(texts, counts) {
  const words = [], starts = startsOf(counts);
  let line = -1;
  texts.forEach((text, b) => {
    const before = words.length;
    let bar = 0, fresh = true;
    for (const [token] of String(text || '').matchAll(/\||\n|[^\s|]+/g)) {
      if (token === '|') bar++;
      else if (token === '\n') fresh = true;
      else if (token === '~' && words.length === before) fresh = line < 0;
      else {
        if (fresh) line++;
        fresh = false;
        words.push({ text: token, line, cell: starts[b] + Math.min(bar, counts[b] - 1) });
      }
    }
  });
  return words;
}
export function writeWords(words, counts) {
  const starts = startsOf(counts);
  return counts.map((n, b) => {
    let out = '', bar = 0, line = null;
    words.forEach((w, i) => {
      if (w.cell < starts[b] || w.cell >= starts[b] + n) return;
      if (line === null) { if (i && words[i - 1].line === w.line) out = '~'; } else if (line !== w.line) out += '\n';
      for (; bar < w.cell - starts[b]; bar++) out += ' |';
      out += (out && !out.endsWith('\n') ? ' ' : '') + w.text;
      line = w.line;
    });
    return out.trim();
  });
}

/** Moves one word to another bar; its neighbours make way, because the order stays. */
export const moveWord = (words, i, cell) => words.map((w, k) => ({ ...w, cell: k < i ? Math.min(w.cell, cell) : k > i ? Math.max(w.cell, cell) : cell }));
/** Moves a word and everything after it in the same part by whole bars. */
export function shiftFrom(words, i, by, counts) {
  const starts = startsOf(counts), b = blockOf(starts, words[i].cell), from = starts[b], to = from + counts[b] - 1;
  const moved = words.map((w, k) => k >= i && w.cell >= from && w.cell <= to ? { ...w, cell: Math.max(from, Math.min(to, w.cell + by)) } : w);
  return moved.map((w, k) => k < i ? { ...w, cell: Math.min(w.cell, moved[i].cell) } : w);
}

// ---- verses over parts ----
/** Lays lines of text evenly over the bars from..to; longer words take more room. */
function spreadLines(lines, from, to) {
  const size = to - from;
  return lines.map((text, i) => {
    const a = from + Math.floor(i * size / lines.length), span = Math.max(1, from + Math.floor((i + 1) * size / lines.length) - a), list = text.split(' '), total = list.reduce((n, w) => n + w.length + 1, 0);
    let before = 0;
    return list.map(w => { const cell = a + Math.floor(before / total * span); before += w.length + 1; return { text: w, cell }; });
  });
}
/** sections: the bars of the part where its sections (A, A, B, A) start. Every verse takes a section when there are enough of them. */
function spreadVerses(verses, start, count, sections) {
  const fit = sections.length > 1 && verses.length <= sections.length, edge = k => k >= (fit ? sections.length : verses.length) ? count : fit ? sections[k] : Math.floor(k * count / verses.length);
  return verses.flatMap((v, k) => spreadLines(v.lines, start + edge(k), start + Math.max(edge(k) + 1, edge(k + 1))));
}
/** The part a line belongs to: the one with most of its words, so a pickup does not count. */
function homeOf(line, starts) {
  const votes = new Map();
  for (const w of line) { const b = blockOf(starts, w.cell); votes.set(b, (votes.get(b) || 0) + 1); }
  return [...votes].reduce((best, x) => x[1] >= best[1] ? x : best)[0];
}
const homeLines = (words, b, starts) => linesOf(words).filter(line => homeOf(line, starts) === b);
/**
 * What every part sings: [[{ verse, lines }]], where verse is an index, or null for a line that is not in a whole verse.
 * The text may have the same verse several times; then the copies are told apart by their order.
 */
function sung(words, counts, verses) {
  const starts = startsOf(counts), used = new Set();
  let last = -1;
  return counts.map((_, b) => {
    const lines = homeLines(words, b, starts), have = lines.map(textOf), list = [];
    for (let at = 0; at < lines.length;) {
      const fits = [...verses.keys()].filter(i => verses[i].lines.every((line, k) => have[at + k] === line)), rank = i => (used.has(i) ? 2 : 0) + (i > last ? 0 : 1);
      const verse = fits.length ? fits.reduce((x, i) => (verses[i].lines.length - verses[x].lines.length || rank(x) - rank(i)) > 0 ? i : x) : null, n = verse === null ? 1 : verses[verse].lines.length;
      if (verse !== null) { used.add(verse); last = verse; }
      list.push({ verse, lines: lines.slice(at, at + n) });
      at += n;
    }
    return list;
  });
}
/** The words of the text one after another: [{ text, line, verse }]. */
export const textWords = verses => { let line = -1; return verses.flatMap((v, verse) => v.lines.flatMap(l => { line++; return l.split(' ').map(text => ({ text, line, verse })); })); };
const holds = (list, piece, at) => piece.every((t, k) => list[at + k] === t);
/** Which words of the text are in the bars, as a set of indexes into textWords. Repeated words are told apart by their order. */
export function usedIn(words, verses) {
  const text = textWords(verses), used = new Set(), list = text.map(w => w.text);
  let last = -1;
  for (const line of linesOf(words)) {
    const piece = line.map(w => w.text), end = piece.length - 1;
    const fits = text.flatMap((w, at) => text[at + end]?.line === w.line && holds(list, piece, at) ? [at] : []), rank = at => (used.has(at) ? 2 : 0) + (at > last ? 0 : 1);
    if (!fits.length) continue;
    const at = fits.reduce((x, y) => rank(y) < rank(x) ? y : x);
    piece.forEach((_, k) => used.add(at + k));
    last = at + end;
  }
  return used;
}
function replaceLines(words, b, counts, lines) {
  const starts = startsOf(counts), all = linesOf(words);
  return inOrder(chain([...all.filter(l => homeOf(l, starts) < b), ...lines, ...all.filter(l => homeOf(l, starts) > b)]));
}
/** Gives a part other verses and lays them out afresh. */
export const setVerses = (words, b, counts, verses, sections = [0]) => replaceLines(words, b, counts, spreadVerses(verses, startsOf(counts)[b], counts[b], sections));
/** Takes a word off the bars with everything after it in the same part, or only in the same bar. */
export function takeOut(words, i, counts, onlyBar = false) {
  if (onlyBar) return words.filter((w, k) => k < i || w.cell !== words[i].cell);
  const starts = startsOf(counts), b = blockOf(starts, words[i].cell);
  return words.filter((w, k) => k < i || blockOf(starts, w.cell) !== b);
}
/**
 * Puts lines of text into the bars from `cell` on, spread evenly up to `end`, the next bar that has words or the end of the part,
 * whichever comes first. The words that are there stay in their bars. Returns the new chain and the last bar that was free.
 */
export function place(words, lines, cell, counts, end = Infinity) {
  const starts = startsOf(counts), b = blockOf(starts, cell), stop = starts[b] + counts[b], next = words.findIndex(w => w.cell > cell);
  let at = next < 0 ? words.length : next, to = Math.max(cell + 1, Math.min(stop, end + 1, words[at]?.cell ?? stop));
  // A pickup to the next part stays with its line: the new words go before it and share its bar.
  if (words[at]?.cell >= stop) while (at > 0 && words[at - 1].line === words[next].line && words[at - 1].cell === cell) { at--; to = cell + 1; }
  return { words: chain([...linesOf(words.slice(0, at)), ...spreadLines(lines, cell, to), ...linesOf(words.slice(at))]), last: to - 1 };
}

/**
 * Finds a part for every verse: first by name (Chorus for every chorus), then in order over the parts that are sung.
 * parts: [{ note, sections }]. Returns the indexes of the verses for every part.
 */
export function assign(verses, parts) {
  const plain = t => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), kind = t => plain(t).replace(/\d+$/, '');
  const result = parts.map(() => []), free = new Set(verses.keys());
  for (const name of new Set(verses.map(v => kind(v.title)).filter(Boolean))) {
    const mine = [...verses.keys()].filter(i => kind(verses[i].title) === name), places = [...parts.keys()].filter(b => kind(parts[b].note || '') === name);
    places.forEach((b, k) => {
      const i = mine.find(i => /\d$/.test(plain(verses[i].title)) && plain(verses[i].title) === plain(parts[b].note)) ?? mine[k] ?? (REPEATED.test(name) ? mine.at(-1) : undefined);
      if (i !== undefined) { result[b].push(i); free.delete(i); }
    });
  }
  const rest = [...free];
  parts.forEach((p, b) => { if (!result[b].length && !SILENT.test(p.note || '')) result[b] = rest.splice(0, Math.max(1, p.sections.length)); });
  return result;
}
/** Lays the whole text over the arrangement. */
export function layOut(verses, parts, counts) {
  return assign(verses, parts).reduce((words, list, b) => list.length ? setVerses(words, b, counts, list.map(i => verses[i]), parts[b].sections) : words, []);
}

// ---- correcting the text ----
/** Pairs of indexes of the longest common run of words. */
function common(a, b) {
  const n = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1)), pairs = [];
  for (let i = a.length - 1; i >= 0; i--) for (let k = b.length - 1; k >= 0; k--) n[i][k] = a[i] === b[k] ? n[i + 1][k + 1] + 1 : Math.max(n[i + 1][k], n[i][k + 1]);
  for (let i = 0, k = 0; i < a.length && k < b.length;) if (a[i] === b[k]) pairs.push([i++, k++]); else if (n[i + 1][k] >= n[i][k + 1]) i++; else k++;
  return pairs;
}
/** Finds the old lines in the new text, in order: for every old line the index of the new one, or -1. Of equal lines the first stays. */
function matchLines(before, after) {
  const a = before.map(l => l.split(' ')), b = after.map(l => l.split(' ')), alike = a.map(x => b.map(y => { const s = 2 * common(x, y).length / (x.length + y.length); return s >= 0.5 ? s : 0; }));
  const best = Array.from({ length: a.length + 1 }, () => new Float64Array(b.length + 1)), result = a.map(() => -1);
  for (let i = a.length - 1; i >= 0; i--) for (let k = b.length - 1; k >= 0; k--) best[i][k] = Math.max(best[i + 1][k], best[i][k + 1], alike[i][k] && alike[i][k] + best[i + 1][k + 1]);
  for (let i = 0, k = 0; i < a.length && k < b.length;) {
    if (alike[i][k] && alike[i][k] + best[i + 1][k + 1] >= best[i][k] - 1e-9) result[i++] = k++;
    else if (best[i][k + 1] >= best[i + 1][k] - 1e-9) k++; else i++;
  }
  return result;
}
/** The text was corrected: words that stayed keep their bars, new ones join their neighbours, deleted lines go. */
export function retext(words, counts, before, after) {
  const flat = verses => verses.flatMap((v, verse) => v.lines.map(text => ({ text, verse }))), old = flat(before), next = flat(after), now = matchLines(old.map(l => l.text), next.map(l => l.text)), taken = new Set(now);
  // A line, or a piece of one, that does not belong to a whole verse: the same stretch of the corrected line.
  const stretch = piece => {
    const texts = piece.map(w => w.text), where = old.flatMap((l, i) => { const list = l.text.split(' '), from = list.findIndex((_, at) => holds(list, texts, at)); return from < 0 ? [] : [{ i, from }]; }), found = where.find(x => now[x.i] >= 0);
    if (!where.length) return [piece]; // nothing in the text to compare it with
    if (!found) return [];
    const list = next[now[found.i]].text.split(' '), pairs = common(old[found.i].text.split(' '), list), to = found.from + texts.length, inside = pairs.filter(([i]) => i >= found.from && i < to).map(x => x[1]);
    const left = pairs.filter(([i]) => i < found.from).at(-1), right = pairs.find(([i]) => i >= to);
    const a = left ? left[1] + 1 : found.from ? inside[0] : 0, z = right ? right[1] : to < old[found.i].text.split(' ').length ? inside.at(-1) + 1 : list.length;
    return a < z ? [list.slice(a, z).map(text => ({ text, cell: -1 }))] : [];
  };
  const firstOf = verse => old.findIndex(l => l.verse === verse);
  return sung(words, counts, before).reduce((all, list, b) => list.length ? replaceLines(all, b, counts, list.flatMap(({ verse, lines }) => {
    const at = verse === null ? -1 : firstOf(verse), kept = verse === null ? [] : lines.map((_, k) => now[at + k]).filter(k => k >= 0), verses = new Set(kept.map(k => next[k].verse));
    if (!kept.length && verse !== null && before.length === after.length) verses.add(verse); // written anew from the first word to the last
    const want = [...next.keys()].filter(k => kept.includes(k) || (verses.has(next[k].verse) && !taken.has(k)));
    const from = lines.flat(), to = verse === null ? stretch(lines[0]) : want.map(k => next[k].text.split(' ').map(text => ({ text, cell: -1 }))), chained = to.flat();
    for (const [i, k] of common(from.map(w => w.text), chained.map(w => w.text))) chained[k].cell = from[i].cell;
    let last = chained.find(w => w.cell >= 0)?.cell ?? from[0].cell;
    for (const w of chained) if (w.cell < 0) w.cell = last; else last = w.cell;
    return to;
  })) : all, words);
}

// ---- singing along ----
/** Lines with the bars of the song where their words are sung. blocks: the parts with at, length and lyrics. */
export function singing(blocks) {
  const counts = blocks.map(b => Math.ceil(b.length)), starts = startsOf(counts);
  return linesOf(readWords(blocks.map(b => b.lyrics), counts)).map(line => {
    const words = line.map(w => { const b = blockOf(starts, w.cell); return { text: w.text, at: blocks[b].at + w.cell - starts[b] }; });
    return { words, start: words[0].at, end: words.at(-1).at };
  });
}
/** The line that is sung in this bar, or else the next one to sing, the line after it, and how many bars are left before it starts. */
export function lineAt(lines, bar) {
  const i = lines.findIndex(l => l.end > bar - 1e-6);
  return i < 0 ? null : { line: lines[i], next: lines[i + 1] || null, wait: Math.max(0, Math.ceil(lines[i].start - bar - 1e-6)) };
}
