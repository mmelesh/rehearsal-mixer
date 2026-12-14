// From Jazzbook, https://github.com/ytkimirti/jazzbook (src/lib/chart.ts, types removed). MIT license, see LICENSE.
// Chord chart token string <-> cell grid, and playback form expansion.
import { CHORD_RE,            } from './chords.js'

export const CELLS_PER_ROW = 16

function parseChordAt(s        , i        )                                       {
  const m = CHORD_RE.exec(s.slice(i))
  if (!m || !m[0]) return null
  return { chord: { root: m[1], quality: m[2] + (m[3] ?? ''), bass: m[4]?.slice(1) }, len: m[0].length }
}

export function parseMusic(music        )         {
  const cells         = []
  let pend       = {}
  let small = false
  const s = music
  const push = (c      ) => {
    const cell = { ...pend, ...c }
    if (small) cell.small = true
    cells.push(cell)
    pend = {}
  }
  const last = () => cells[cells.length - 1]
  let i = 0
  while (i < s.length) {
    const ch = s[i]
    if (ch === '[' || ch === '{') {
      pend.left = ch
      i++
    } else if (ch === '|') {
      if (pend.left === undefined) pend.left = '|'
      i++
    } else if (ch === ']' || ch === '}' || ch === 'Z') {
      const l = last()
      if (l) l.right = ch
      if (pend.left === '|') delete pend.left
      i++
    } else if (ch === '*' && i + 1 < s.length) {
      pend.section = s[i + 1]
      i += 2
    } else if (ch === 'T' && /^\d\d/.test(s.slice(i + 1, i + 3))) {
      pend.time = s.slice(i + 1, i + 3)
      i += 3
    } else if (ch === 'N' && /[0-9]/.test(s[i + 1] ?? '')) {
      pend.ending = s[i + 1]
      i += 2
    } else if (ch === '<') {
      const j = s.indexOf('>', i)
      let text = s.slice(i + 1, j < 0 ? s.length : j)
      let y
      const ym = /^\*(\d\d)/.exec(text)
      if (ym) {
        y = Number(ym[1])
        text = text.slice(3)
      }
      if (text.trim()) pend.text = text
      if (y !== undefined) pend.textY = y
      i = j < 0 ? s.length : j + 1
    } else if (ch === '(') {
      const j = s.indexOf(')', i)
      const inner = s.slice(i + 1, j < 0 ? s.length : j)
      const pc = parseChordAt(inner, 0)
      const l = last()
      if (pc && l) l.alt = pc.chord
      i = j < 0 ? s.length : j + 1
    } else if (ch === 'Y') {
      pend.spacer = (pend.spacer ?? 0) + 1
      i++
    } else if (ch === 'S') {
      pend.segno = true
      i++
    } else if (ch === 'Q') {
      pend.coda = true
      i++
    } else if (ch === 'f') {
      pend.fermata = true
      i++
    } else if (ch === 'U') {
      pend.end = true
      i++
    } else if (ch === 's') {
      small = true
      i++
    } else if (ch === 'l') {
      small = false
      i++
    } else if (ch === ',') {
      i++
    } else if (ch === ' ') {
      push({})
      i++
    } else if (ch === 'x' || ch === 'r' || ch === 'n' || ch === 'p') {
      push({ sym: ch })
      i++
    } else {
      const pc = parseChordAt(s, i)
      if (pc) {
        push({ chord: pc.chord })
        i += pc.len
      } else i++ // unknown char
    }
  }
  // leftover annotations go onto the last cell
  const l = last()
  if (l && Object.keys(pend).length) {
    if (pend.left === '|' && !l.right) l.right = '|'
    const { left: _left, ...rest } = pend
    void _left
    Object.assign(l, rest)
  }
  // trim trailing empty cells after final bar
  while (cells.length) {
    const c = cells[cells.length - 1]
    if (!c.chord && !c.sym && !c.left && !c.right && !c.text && !c.coda && !c.segno && !c.section && !c.alt) cells.pop()
    else break
  }
  return cells
}

function chordStr(c       )         {
  return c.root + c.quality + (c.bass ? '/' + c.bass : '')
}

/** Serialize cells back to the token string. */
export function serializeMusic(cells        )         {
  let out = ''
  let small = false
  let prevRight = ''
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i]
    if (prevRight) {
      out += prevRight
    }
    if (c.left) out += c.left
    prevRight = ''
    if (c.spacer) out += 'Y'.repeat(c.spacer)
    if (c.section) out += '*' + c.section
    if (c.time) out += 'T' + c.time
    if (c.ending) out += 'N' + c.ending
    if (c.segno) out += 'S'
    if (c.coda) out += 'Q'
    if (c.fermata) out += 'f'
    if (c.end) out += 'U'
    if (c.text) out += '<' + (c.textY !== undefined ? '*' + String(c.textY).padStart(2, '0') : '') + c.text + '>'
    if (!!c.small !== small) {
      small = !!c.small
      out += small ? 's' : 'l'
    }
    if (c.chord) out += chordStr(c.chord)
    else if (c.sym) out += c.sym
    else out += ' '
    if (c.alt) out += '(' + chordStr(c.alt) + ')'
    if (c.chord && !c.alt) {
      const next = cells[i + 1]
      // separate adjacent chords so they don't run together
      if (next && next.chord && !next.left && !c.right && !next.time && !next.section && !next.ending && !next.text && !next.coda && !next.segno && !next.fermata && !next.spacer && !!next.small === small) out += ','
    }
    if (c.right) prevRight = c.right
  }
  if (prevRight) out += prevRight
  return out
}

// ---------- measures & form ----------

/**
 * Chord durations follow the number of slots (chords, N.C., slashes) in the bar, as
 * chord-chart players do: 1 slot = whole bar; otherwise each gets the same share and
 * the leftover beats go to the first slots (4/4: 2+2, 2+1+1; 3/4: 2+1; 5/4: 3+2).
 * Slashes then merge into the chord before them.
 */
export function slotDurations(slots                , time        )                 {
  const eighths = time[1] === '8' || time === '12'
  const units = time === '12' ? 12 : eighths ? Number(time[0]) : Math.max(1, Math.round(timeBeats(time)))
  const unit = eighths ? 0.5 : timeBeats(time) / units
  const k = slots.length
  if (!k) return []
  const out                 = []
  let pos = 0
  const base = Math.floor(units / k)
  const extra = units - base * k
  slots.forEach((s, j) => {
    const len = k > units ? units / k : base + (j < extra ? 1 : 0)
    const beat = pos * unit
    const beats = len * unit
    pos += len
    const prev = out[out.length - 1]
    if (s.hold && prev) prev.beats += beats
    else if (!s.hold) out.push({ ...s, beat, beats })
  })
  return out
}

export function timeBeats(t        )         {
  if (t === '12') return 6 // 12/8
  const num = Number(t[0])
  const den = Number(t[1])
  if (!den) return 4
  return (num * 4) / den
}

export function buildMeasures(cells        )            {
  const measures            = []
  let time = '44'
  let cur                 = null
  let afterClose = true
  let carry                = {}
  const finish = (end        ) => {
    if (cur) {
      cur.cellEnd = end
      measures.push(cur)
      cur = null
    }
  }
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i]
    if (c.time) time = c.time
    const rowStart = i % CELLS_PER_ROW === 0
    const content = !!(c.chord || c.sym || c.alt)
    let start = false
    if (c.left) start = true
    else if (rowStart && cur && (cur           ).cellStart !== i) start = true
    else if (!cur && (content || !afterClose)) start = true
    if (start) {
      finish(i)
      cur = { index: measures.length, cellStart: i, cellEnd: i + 1, beats: timeBeats(time), time, chords: [], open: c.left }
      afterClose = false
      applyMarks(cur, carry)
      carry = {}
    }
    if (!cur) {
      // padding cell outside any measure: keep its marks for the next measure
      if (c.coda) carry.coda = true
      if (c.segno) carry.segno = true
      if (c.text) carry.text = (carry.text ? carry.text + ' ' : '') + c.text
      if (c.end) carry.end = true
      if (c.section) carry.section = c.section
      if (c.ending) carry.ending = c.ending
    }
    if (cur) {
      const m          = cur
      if (c.time) {
        m.time = c.time
        m.beats = timeBeats(c.time)
      }
      if (c.ending) m.ending = c.ending
      if (c.section) m.section = c.section
      if (c.segno) m.segno = true
      if (c.coda) m.codaMark = true
      if (c.text) m.text = (m.text ? m.text + ' ' : '') + c.text
      if (c.end) m.end = true
      if (c.fermata) m.fermata = true
      if (c.chord) m.chords.push({ chord: c.chord, beat: i - m.cellStart, beats: 0, cell: i })
      else if (c.sym === 'n') m.chords.push({ chord: null, beat: i - m.cellStart, beats: 0, cell: i })
      else if (c.sym === 'p') m.chords.push({ chord: null, hold: true, beat: i - m.cellStart, beats: 0, cell: i })
      else if (c.sym === 'x' || c.sym === 'r') m.repeatSym = c.sym
    }
    if (c.right) {
      if (cur) (cur           ).close = c.right
      finish(i + 1)
      afterClose = c.right !== '|'
    }
  }
  finish(cells.length)
  if (measures.length && Object.keys(carry).length) {
    // marks after the final bar belong to the last measure
    const { section: _s, ending: _e, ...rest } = carry
    void _s
    void _e
    applyMarks(measures[measures.length - 1], rest)
  }
  // Trim layout padding before collapsing slashes. The empty second bar
  // of a two-bar repeat and bars made entirely of slashes both take time.
  while (measures.length > 1) {
    const m = measures[measures.length - 1]
    if (measures[measures.length - 2].repeatSym === 'r') break
    if (m.chords.length || m.repeatSym || m.text || m.codaMark || m.segno || m.end) break
    measures.pop()
    const prev = measures[measures.length - 1]
    if (!prev.close && m.close) prev.close = m.close
  }
  for (const m of measures) m.chords = slotDurations(m.chords, m.time)
  return measures
}

function applyMarks(m         , c               ) {
  if (c.coda) m.codaMark = true
  if (c.segno) m.segno = true
  if (c.text) m.text = (m.text ? m.text + ' ' : '') + c.text
  if (c.end) m.end = true
  if (c.section && !m.section) m.section = c.section
  if (c.ending && !m.ending) m.ending = c.ending
}

const DC_RE = /\bD\.\s?C\./i
const DS_RE = /\bD\.\s?S\./i

function repeatCountFromText(t         )                {
  if (!t) return null
  const m = /(\d+)x/.exec(t)
  return m ? Number(m[1]) : null
}

/**
 * Expand one chorus of the form (repeats, endings, D.C./D.S., coda, fine).
 * `last` = whether this is the final chorus (codas are taken only then when looping).
 */
export function expandForm(measures           , opts                                   )           {
  const out           = []
  if (!measures.length) return out
  let i = 0
  let repeatStart = 0
  const passCount = new Map                () // repeat-start index -> times taken
  let pass = 1
  let inCoda = false
  let jumped = false // after D.C./D.S.
  let guard = 0
  const segnoIdx = measures.findIndex((m) => m.segno)
  const codaIdxs = measures.map((m, k) => (m.codaMark ? k : -1)).filter((k) => k >= 0)
  const codaJump = codaIdxs.length >= 2 ? codaIdxs[0] : -1
  const codaTarget = codaIdxs.length >= 2 ? codaIdxs[codaIdxs.length - 1] : -1
  const hasDaCapo = measures.some((m) => DC_RE.test(m.text ?? '') || DS_RE.test(m.text ?? ''))
  let pendingJump                                               = null
  let jumpEnding                = null
  while (i < measures.length && guard++ < 4000) {
    const m = measures[i]
    if (m.open === '{' && i !== repeatStart) {
      // entering a new repeat
      repeatStart = i
      pass = 1
    }
    // intro played only on the first chorus
    if (!opts.first && m.section === 'i' && !jumped) {
      let j = i
      while (j < measures.length && (measures[j].section === 'i' || (j > i && !measures[j].section))) j++
      if (j > i && j < measures.length) {
        i = j
        continue
      }
    }
    // A first ending after a completed repeat belongs to a new group,
    // even if its opening repeat sign was omitted.
    if (m.ending === '1' && pass === 1 && !jumped && passCount.has(repeatStart)) {
      for (let j = i; j > repeatStart; j--) {
        if (measures[j].section || measures[j - 1].close === '}') {
          repeatStart = j
          break
        }
      }
    }
    // endings: skip ones not matching the current pass
    if (m.ending && m.ending !== '0') {
      const want = String(pass)
      // An ending can span sections, and its successor can double as
      // the start of a new repeat. Only follow increasing ending numbers.
      const findEnding = (number        ) => {
        let previous = Number(m.ending)
        for (let j = i + 1; j < measures.length; j++) {
          const candidate = measures[j]
          if (candidate.ending && Number(candidate.ending) <= previous) break
          if (candidate.ending === number) return j
          if (candidate.open === '{') break
          if (candidate.ending) previous = Number(candidate.ending)
        }
        return -1
      }
      if (jumped && !inCoda) {
        // after D.C./D.S. take the named ending ("al 2nd ending"), else the last one of this group
        let target = jumpEnding
        if (target === null) {
          target = Number(m.ending)
          for (let j = i + 1; j < measures.length; j++) {
            if (measures[j].ending) target = Math.max(target, Number(measures[j].ending))
            else if (measures[j].open === '{' || measures[j].section) break
          }
        }
        if (Number(m.ending) !== target) {
          const j = jumpEnding === null ? findEnding(String(target))
            : measures.findIndex((x, k) => k > i && x.ending === String(target))
          if (j >= 0) {
            i = j
            continue
          }
        }
      } else if (m.ending !== want) {
        // find the ending that matches this pass
        const j = findEnding(want)
        if (j >= 0) {
          i = j
          continue
        }
      }
    }
    out.push(i)
    // coda jump (only after D.C./D.S., or on last chorus when there is no D.C./D.S.)
    if (i === codaJump && ((jumped && opts.last) || (!hasDaCapo && opts.last))) {
      inCoda = true
      pass = 1
      repeatStart = codaTarget
      i = codaTarget
      continue
    }
    if (i === codaJump && jumped && !opts.last) {
      return out
    }
    if (m.text && /fine/i.test(m.text) && !/al fine/i.test(m.text) && jumped) return out
    if (m.end && opts.last && (jumped || !hasDaCapo)) return out
    // repeats
    if (m.close === '}') {
      // passes are counted per repeat (so a 3rd ending gets a 3rd pass)
      let maxEnding = 2
      for (let j = repeatStart + 1; j < measures.length; j++) {
        const x = measures[j]
        if (j > i && (x.open === '{' || (x.section && !x.ending))) break
        if (x.ending) maxEnding = Math.max(maxEnding, Number(x.ending))
      }
      const times = repeatCountFromText(m.text) ?? maxEnding
      const taken = passCount.get(repeatStart) ?? 0
      if ((!jumped || inCoda) && taken + 1 < times && pass < times) {
        passCount.set(repeatStart, taken + 1)
        pass = taken + 2
        i = repeatStart
        continue
      }
      pass = 1
    }
    // D.C. / D.S.: the text often sits a bar or two before the closing barline,
    // so jump at the end of the phrase it is in
    if (!jumped && !pendingJump && m.text) {
      const t = m.text
      const en = /al\s+(\d)/i.exec(t)
      if (DC_RE.test(t)) pendingJump = { to: 0, ending: en ? Number(en[1]) : null }
      else if (DS_RE.test(t) && segnoIdx >= 0) pendingJump = { to: segnoIdx, ending: en ? Number(en[1]) : null }
    }
    if (pendingJump) {
      const next = measures[i + 1]
      const phraseEnd = !next || (m.close && m.close !== '|') || next.section || next.open === '[' || next.open === '{' || next.ending || next.codaMark
      if (phraseEnd) {
        jumped = true
        jumpEnding = pendingJump.ending
        i = pendingJump.to
        pendingJump = null
        continue
      }
    }
    // coda section reached without jumping: skip unless last chorus / no D.C.
    if (i + 1 === codaTarget && codaTarget >= 0 && !(opts.last && !hasDaCapo) && !jumped) {
      // end of main body; if there's a D.C./D.S. we wouldn't get here
      if (!opts.last) return out
    }
    i++
  }
  return out
}

/** Full playback order: list of measure indexes over all choruses. */
export function playOrder(measures           , repeats        )                                        {
  const out                                        = []
  for (let c = 0; c < repeats; c++) {
    for (const m of expandForm(measures, { first: c === 0, last: c === repeats - 1 })) out.push({ measure: m, chorus: c })
  }
  return out
}

/** Resolve chords for a measure, following x / r repeat symbols. */
export function resolvedChords(measures           , idx        )                 {
  let m = measures[idx]
  // Every step moves strictly backwards, including through long repeat chains.
  while (m && !m.chords.length) {
    if (m.repeatSym === 'x' && m.index > 0) m = measures[m.index - 1]
    else if (m.repeatSym === 'r' && m.index > 1) m = measures[m.index - 2]
    else if (!m.repeatSym && m.index > 1 && measures[m.index - 1]?.repeatSym === 'r') m = measures[m.index - 2]
    else break
  }
  return m ? m.chords : []
}

// space above a row beyond the usual 0.8 cell, in cells: spacer lines, and room for a section box
// (it rises 0.68 cell above the row) to clear the bar lines of the row before; the first row has none
export function extraGap(row                                         , r        ) {
  const spacer = row.reduce((m, c) => Math.max(m, c.spacer ?? 0), 0)
  return 0.45 * spacer + (r > 0 && row.some((c) => c.section) ? 0.2 : 0)
}
