// From Jazzbook, https://github.com/ytkimirti/jazzbook (src/lib/chords.ts, types removed). MIT license, see LICENSE.
// Chord symbol parsing, transposition and voicing.

/**
 * Transposing instruments: charts show the written part (concert pitch plus `shift`
 * semitones, the real interval up, so octaves come out right), the band keeps playing
 * in concert pitch. A B♭ trumpet reads D for a concert C, an alto sax reads A a sixth up.
 */
export const TRANSPOSING = {
  C: { shift: 0, name: 'C', examples: 'Piano, Guitar, Voice' },
  Bb: { shift: 2, name: 'B♭', examples: 'Trumpet, Tenor Sax' },
  Eb: { shift: 9, name: 'E♭', examples: 'Alto Sax, Bari Sax' },
  F: { shift: 7, name: 'F', examples: 'French Horn' },
  G: { shift: 5, name: 'G', examples: 'Alto Flute' },
}

export const instrumentShift = (i                        )         => TRANSPOSING[i ?? 'C']?.shift ?? 0

export const CHORD_RE = /^([A-GW][b#]?)((?:sus|alt|add|[+\-^\dhob#])*)(\*[^*]*\*)?(\/[A-G][#b]?)?/

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
const PC                         = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, 'E#': 5, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11, 'B#': 0,
}

export function pitchClass(note        )         {
  return PC[note] ?? 0
}

// Keys whose signature uses sharps (major keys; minor keys map via relative major).
const SHARP_MAJOR = new Set([7, 2, 9, 4, 11]) // G D A E B (F#/Gb follows the spelling)

export const MAJOR_KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
export const MINOR_KEYS = ['C-', 'C#-', 'D-', 'Eb-', 'E-', 'F-', 'F#-', 'G-', 'G#-', 'A-', 'Bb-', 'B-']

export function keyRoot(key        )                                 {
  const minor = key.endsWith('-')
  return { pc: pitchClass(minor ? key.slice(0, -1) : key), minor }
}

export function useSharps(key        )          {
  const name = key.replace(/-$/, '')
  if (name.includes('#')) return true
  if (name.includes('b')) return false
  const { pc, minor } = keyRoot(key)
  const major = minor ? (pc + 3) % 12 : pc
  return SHARP_MAJOR.has(major)
}

export function noteName(pc        , sharps         )         {
  return (sharps ? SHARPS : FLATS)[((pc % 12) + 12) % 12]
}

export function transposeKey(key        , semis        )         {
  if (!semis) return key
  const { pc, minor } = keyRoot(key)
  const npc = (((pc + semis) % 12) + 12) % 12
  return minor ? MINOR_KEYS[npc] : MAJOR_KEYS[npc]
}

export function transposeNote(note        , semis        , sharps         )         {
  if (!semis || note === 'W') return note
  return noteName(pitchClass(note) + semis, sharps)
}

export function transposeChord(c       , semis        , sharps         )        {
  if (!semis) return c
  return {
    root: transposeNote(c.root, semis, sharps),
    quality: c.quality,
    bass: c.bass ? transposeNote(c.bass, semis, sharps) : undefined,
  }
}

export function spellingUsesSharps(key        , spelling          )          {
  return spelling === 'auto' ? useSharps(key) : spelling === 'sharps'
}

export function displayChord(chord       , semis        , key        , spelling          )        {
  const sharps = spellingUsesSharps(key, spelling)
  if (spelling === 'auto') return transposeChord(chord, semis, sharps)
  const spell = (note        ) => note === 'W' ? note : noteName(pitchClass(note) + semis, sharps)
  return { ...chord, root: spell(chord.root), bass: chord.bass ? spell(chord.bass) : undefined }
}

// ---- display ----

                    

export function prettyQuality(q        )         {
  return q
    .replace(/\*([^*]*)\*/g, '$1')
    .replace(/\^/g, 'Δ')
    .replace(/^-/, '−')
    .replace(/h/g, 'ø')
    .replace(/o/g, '°')
    .replace(/b/g, '♭')
    .replace(/#/g, '♯')
}

export function prettyNote(n        )         {
  return n.replace('b', '♭').replace('#', '♯')
}

/** a key as text: "Bb-" as "B♭m" */
export function prettyKey(k        )         {
  return prettyNote(k.replace('-', 'm'))
}

export function chordParts(c       )             {
  return {
    root: c.root === 'W' ? '' : c.root[0],
    acc: c.root === 'W' ? '' : prettyNote(c.root.slice(1)),
    qual: prettyQuality(c.quality),
    bass: c.bass ? prettyNote(c.bass) : undefined,
  }
}

// ---- number notation: chords as scale degrees of the song's key ----

/** letters (C, F7), numbers (1, 4⁷, like iReal's Number Notation) or roman numerals (I, IV7) */

/** degree by semitones above the tonic: notes outside the scale are flat degrees, the tritone ♭5 */
const DEGREE_BY_PC                       = [['', 1], ['b', 2], ['', 2], ['b', 3], ['', 3], ['', 4], ['b', 5], ['', 5], ['b', 6], ['', 6], ['b', 7], ['', 7]]
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII']

/**
 * A note as a degree of the key's major scale: in C, Eb is ♭3 and Db is ♭2.
 * The degree depends only on the pitch, so a chart that writes B7 in D♭ still reads ♭7,
 * the same as Cb7 would. The one exception is the tritone: F# in C is ♯4 (as in ♯4ø7), Gb is ♭5.
 * Minor keys count from their own tonic, so in C minor Eb is ♭3 too.
 */
export function noteDegree(note        , key        )                                     {
  const tonic = key.replace(/-$/, '')
  const rel = (((pitchClass(note) - pitchClass(tonic)) % 12) + 12) % 12
  // the tritone written on the fourth letter up (F# in C) is ♯4
  const letters = ('CDEFGAB'.indexOf(note[0]) - 'CDEFGAB'.indexOf(tonic[0]) + 7) % 7
  if (rel === 6 && letters === 3) return { acc: '#', n: 4 }
  const [acc, n] = DEGREE_BY_PC[rel]
  return { acc, n }
}

/** minor, half-diminished and diminished chords get lower case roman numerals (ii−7, viiø7) */
function lowerRoman(quality        )          {
  // custom text qualities count too: *-^* and *m7* are minor, *maj7* is not
  return /^(?:[-hoø°]|m(?!a)|dim)/.test(quality.replace(/\*/g, ''))
}

/**
 * Chord parts with the root and bass written as degrees of `key`.
 * The accidental comes before the number (♭7, ♯4), so it is kept apart from the root.
 */
export function degreeParts(c       , key        , names                     )                                                {
  const num = (note        , lower         ) => {
    const { acc, n } = noteDegree(note, key)
    const text = names === 'roman' ? (lower ? ROMAN[n - 1].toLowerCase() : ROMAN[n - 1]) : String(n)
    return { acc: prettyNote(acc), text }
  }
  const root = c.root === 'W' ? null : num(c.root, lowerRoman(c.quality))
  // a slash bass is a note, not a chord: plain numbers in both modes (IΔ7/3)
  const bass = c.bass ? noteDegree(c.bass, key) : null
  return {
    pre: root?.acc ?? '',
    root: root?.text ?? '',
    acc: '',
    qual: prettyQuality(c.quality),
    bass: bass ? String(bass.n) : undefined,
    bassPre: prettyNote(bass?.acc ?? ''),
  }
}

/** a chord as text in number notation: "♭7Δ7", "2−7/1" */
export function degreeLabel(c       , key        , names                     )         {
  const p = degreeParts(c, key, names)
  return p.pre + p.root + p.qual + (p.bass ? '/' + p.bassPre + p.bass : '')
}

export function chordLabel(c       )         {
  const p = chordParts(c)
  return p.root + p.acc + p.qual + (p.bass ? '/' + p.bass : '')
}

// ---- harmony: chord tones as intervals above the root ----

export function chordTones(quality        )             {
  let q = quality.replace(/\*[^*]*\*/g, '')
  const t             = { third: 4, fifth: 7, seventh: null, tensions: [], sus: null }
  const minor = q.startsWith('-')
  if (minor) {
    t.third = 3
    q = q.slice(1)
  }
  if (q.startsWith('h')) {
    t.third = 3
    t.fifth = 6
    t.seventh = 10
    q = q.slice(1).replace(/^7/, '')
  } else if (q.startsWith('o')) {
    t.third = 3
    t.fifth = 6
    t.seventh = q.startsWith('o7') ? 9 : null
    q = q.slice(1).replace(/^7/, '')
  } else if (q.startsWith('+')) {
    t.fifth = 8
    q = q.slice(1)
  }
  if (q.includes('sus')) {
    t.sus = q.includes('sus2') ? 2 : 5
    t.third = null
    t.tensions.push(t.sus)
    if (q.includes('add3')) t.third = 4
  }
  if (q.startsWith('5')) {
    t.third = null
    return t
  }
  if (q.includes('alt')) {
    t.seventh = 10
    t.fifth = 8
    t.tensions.push(1, 3) // b9, #9
    return t
  }
  // maj7 family
  if (q.startsWith('^')) {
    t.seventh = 11
    const ext = q.slice(1)
    if (/^9/.test(ext)) t.tensions.push(2)
    if (/^13/.test(ext)) t.tensions.push(2, 9)
  } else {
    const m = /^(\d+)/.exec(q)
    const num = m ? m[1] : ''
    if (num === '6' || num === '69') {
      t.tensions.push(9)
      if (num === '69') t.tensions.push(2)
    } else if (num === '2') {
      t.tensions.push(2)
    } else if (num === '7' || num === '9' || num === '11' || num === '13') {
      if (t.seventh === null) t.seventh = minor && q.startsWith('^') ? 11 : 10
      if (num === '9') t.tensions.push(2)
      if (num === '11') t.tensions.push(2, 5)
      if (num === '13') t.tensions.push(2, 9)
    }
    if (minor && /^\^/.test(q)) t.seventh = 11
  }
  if (minor && q.startsWith('^')) t.seventh = 11
  // alterations
  if (/b5/.test(q)) t.fifth = 6
  if (/#5/.test(q)) t.fifth = 8
  if (/b9/.test(q)) t.tensions.push(1)
  if (/#9/.test(q)) t.tensions.push(3)
  if (/#11/.test(q)) t.tensions.push(6)
  if (/b13/.test(q)) t.tensions.push(8)
  if (/add9/.test(q)) t.tensions.push(2)
  if (/b6/.test(q)) t.tensions.push(8)
  if (minor && /^-?b6/.test(quality)) t.tensions.push(8)
  if ((/b9|#9/.test(q)) && t.tensions.includes(2)) t.tensions = t.tensions.filter((x) => x !== 2)
  t.tensions = [...new Set(t.tensions)]
  return t
}

/** Pitch classes (relative to root, 0..11) of the chord for diagrams. */
export function chordIntervals(quality        )           {
  const t = chordTones(quality)
  const out = [0]
  if (t.third !== null) out.push(t.third)
  if (!(t.fifth === 7 && t.tensions.includes(8) && t.seventh !== null)) out.push(t.fifth)
  if (t.seventh !== null) out.push(t.seventh)
  for (const x of t.tensions) out.push(x)
  return [...new Set(out.map((x) => x % 12))]
}

/**
 * Rootless-ish jazz voicing (3-5 notes) in the middle register, with voice leading
 * towards `prev` if given. Returns MIDI note numbers.
 */
export function voiceChord(c       , prev                 , rich = false)           {
  if (c.root === 'W') return prev ?? []
  const root = pitchClass(c.root)
  const t = chordTones(c.quality)
  if (t.third === null && !t.sus) {
    // power chord: root, fifth, octave
    const base = 48 + ((root - 48) % 12 + 12) % 12
    const r = base < 52 ? base + 12 : base
    return [r, r + 7, r + 12]
  }
  const pcs           = []
  const third = t.third ?? t.sus ?? 5
  pcs.push(third)
  if (t.seventh !== null) pcs.push(t.seventh)
  else if (t.tensions.includes(9)) pcs.push(9)
  else pcs.push(t.fifth)
  // colour tones
  const tens = t.tensions
  if (tens.length) pcs.push(...tens.slice(0, rich ? 3 : 2))
  else if (t.seventh !== null) {
    // add natural extension for richness
    if (t.seventh === 10 && t.third === 4) pcs.push(2) // dom9
    else if (t.seventh === 11) pcs.push(2) // maj9
    else if (t.third === 3 && t.fifth === 7) pcs.push(2) // min9
    else pcs.push(t.fifth)
  } else pcs.push(0)
  if (t.fifth !== 7 && !pcs.includes(t.fifth)) pcs.push(t.fifth)
  if (t.seventh === null && !pcs.includes(0)) pcs.push(0)
  const set = [...new Set(pcs.map((x) => (x + root) % 12))]
  // place notes within the window around 52..74 (E3..D5), choosing a closest inversion
  const center = prev && prev.length ? prev.reduce((a, b) => a + b, 0) / prev.length : 62
  let best           = []
  let bestScore = Infinity
  for (let base = 48; base <= 60; base++) {
    const notes = set.map((pc) => {
      let n = base + ((pc - base) % 12 + 12) % 12
      return n
    }).sort((a, b) => a - b)
    const avg = notes.reduce((a, b) => a + b, 0) / notes.length
    let score = Math.abs(avg - center) * 1.5 + Math.abs(avg - 62) * 0.5
    if (notes[0] < 50) score += (50 - notes[0]) * 3
    if (notes[notes.length - 1] > 76) score += (notes[notes.length - 1] - 76) * 3
    // avoid minor 2nd at the bottom
    if (notes.length > 1 && notes[1] - notes[0] === 1) score += 4
    if (score < bestScore) {
      bestScore = score
      best = notes
    }
  }
  return best
}

export function bassNote(c       )         {
  const pc = pitchClass(c.bass ?? (c.root === 'W' ? 'C' : c.root))
  // E1(28)..D#2(39)
  return 28 + ((pc - 4 + 12) % 12)
}
