// From Jazzbook, https://github.com/ytkimirti/jazzbook (src/lib/textchart.ts, types removed). MIT license, see LICENSE.
// Easy text format for transcribing charts, converted to/from cells.
//
//   [A] 4/4 Cm7 | Abmaj7#11 | Cm7 | Am7 D7 |
//       { Gmaj7 | % | 1. Fm7 Bb7 } 2. Ebmaj7 / / Ab7 ||
//   Q "D.C. al Coda"  N.C.  /  (alt chord)  ~small  S segno  fermata  END
import {            CELLS_PER_ROW, parseMusic } from './chart.js'

import {            } from './chords.js'

const MAJ = '(?:Maj|maj|Ma|ma|M|Δ|∆|△|\\^)'
const MIN = '(?:min|mi|m|−|-)'
const QUALITY_ALIASES                     = [
  [/^(maj|M)$/, ''], // plain major triad
  [new RegExp(`^${MIN}(?=add)`), '-'],
  [new RegExp(`^${MIN}${MAJ}7`), '-^7'],
  [new RegExp(`^${MIN}${MAJ}`), '-^'],
  [new RegExp(`^${MAJ}7`), '^7'],
  [new RegExp(`^${MAJ}`), '^'],
  [/^ø7/, 'h7'],
  [/^ø/, 'h'],
  [/^(dim7|°7|o7)/, 'o7'],
  [/^(dim|°|o)/, 'o'],
  [/^(aug|\+)/, '+'],
  [new RegExp(`^${MIN}`), '-'],
]

export function normalizeChord(raw        )               {
  let s = raw.trim().replace(/♭/g, 'b').replace(/♯/g, '#').replace(/[()]/g, '').replace(/6\/9/g, '69')
  if (!s) return null
  let custom = ''
  const cm = /\*[^*]*\*/.exec(s)
  if (cm) {
    custom = cm[0]
    s = s.replace(cm[0], '')
  }
  const m = /^([A-Ga-gW])([b#]?)(.*)$/.exec(s)
  if (!m) return null
  const root = m[1].toUpperCase() + m[2]
  s = m[3]
  let bass
  const slash = /\/([A-Ga-g][b#]?)$/.exec(s)
  if (slash) {
    bass = slash[1][0].toUpperCase() + slash[1].slice(1)
    s = s.slice(0, -slash[0].length)
  }
  for (const [re, rep] of QUALITY_ALIASES) {
    if (re.test(s)) {
      s = s.replace(re, rep)
      break
    }
  }
  s = s
    .replace(/sus4/g, 'sus')
    .replace(/maj/g, '^')
    .replace(/[Δ∆]/g, '^')
    .replace(/(\d)-(5|9|13)/g, '$1b$2')
    .replace(/(\d)\+(5|9|11)/g, '$1#$2')
    .replace(/ø/g, 'h')
    .replace(/°/g, 'o')
    .replace(/−/g, '-')
    .replace(/[,\s]/g, '')
  if (!/^(?:sus|alt|add|[+\-^\dhob#])*$/.test(s)) return null
  return { root, quality: s + custom, bass }
}

export function chordToText(c       )         {
  const q = c.quality
    .replace(/^-\^/, 'mMaj')
    .replace(/^-/, 'm')
    .replace(/^\^$/, 'Δ')
    .replace(/^\^/, 'maj')
    .replace(/^h7/, 'ø7')
    .replace(/^h/, 'ø')
    .replace(/^o7/, 'dim7')
    .replace(/^o/, 'dim')
  return c.root + q + (c.bass ? '/' + c.bass : '')
}

/** Text -> cells. Returns cells plus any token errors. */
export function textToCells(text        )                                      {
  const errors           = []
  const lines = text.replace(/\r/g, '').split('\n')
  const rows               = []
  let pendingSpacer = 0
  for (const line of lines) {
    if (!line.trim()) {
      if (rows.length) pendingSpacer++
      continue
    }
    const tokens = line.match(/"[^"]*"|\|\]|\|\||\[[^\]\s]+\]|[{}|]|~?[A-GW][^\s|{}*]*\*[^*]*\*[^\s|{}]*|[^\s|{}]+/g) ?? []
    const measures             = []
    let cur           = { slots: [] }
    let pendOpen
    const flush = (close         ) => {
      const hasContent = cur.slots.length || cur.sym || cur.text || cur.section || cur.ending || cur.time || cur.coda || cur.segno || cur.fermata || cur.end
      if (hasContent) {
        if (close) cur.close = close
        measures.push(cur)
      } else if (close && measures.length) measures[measures.length - 1].close = close
      cur = { slots: [] }
      if (pendOpen) {
        cur.open = pendOpen
        pendOpen = undefined
      }
    }
    for (const tok of tokens) {
      if (tok === '|') flush()
      else if (tok === '||') {
        flush(']')
        cur.open = '['
      } else if (tok === '|]') flush('Z')
      else if (tok === '{') {
        if (cur.slots.length) flush()
        cur.open = '{'
      } else if (tok === '}') flush('}')
      else if (/^\[(\w+)\]$/.test(tok) || /^\*[A-Za-z]$/.test(tok)) {
        const name = tok.replace(/[[\]*]/g, '')
        const map                         = { intro: 'i', Intro: 'i', i: 'i', verse: 'v', Verse: 'v', v: 'v' }
        cur.section = map[name] ?? name[0].toUpperCase()
        if (!cur.open) cur.open = '['
        if (measures.length && !measures[measures.length - 1].close) measures[measures.length - 1].close = ']'
      } else if (/^\d+\/\d+$/.test(tok)) {
        const [a, b] = tok.split('/')
        // The link format only represents two digits, with 12 reserved for 12/8.
        if (tok === '12/8') cur.time = '12'
        else if (/^[1-9]\/[248]$/.test(tok) && tok !== '1/2') cur.time = a + b
        else errors.push(tok)
      } else if (/^[0-3]\.$/.test(tok) || /^N[0-3]$/.test(tok)) cur.ending = tok.replace(/\D/g, '')
      else if (tok === '%' || tok === 'x') cur.sym = 'x'
      else if (tok === '%%' || tok === 'r') cur.sym = 'r'
      else if (/^(N\.?C\.?|NC)$/i.test(tok)) cur.slots.push({ sym: 'n' })
      else if (tok === '/') {
        cur.slots.push({ sym: 'p' })
      }
      else if (tok === '.' || tok === '_' || tok === '-') {
        cur.slots.push({})
      }
      else if (tok === 'Q' || tok === 'coda' || tok === 'Coda') cur.coda = true
      else if (tok === 'S' || tok === 'segno' || tok === 'Segno') cur.segno = true
      else if (tok === 'fermata') cur.fermata = true
      else if (tok === 'END') cur.end = true
      else if (/^\d+x$/.test(tok) && !cur.slots.length && !cur.sym && measures.length && measures[measures.length - 1].close === '}') {
        const prev = measures[measures.length - 1]
        prev.text = (prev.text ? prev.text + ' ' : '') + tok
      } else if (/^\d+x$/.test(tok)) cur.text = (cur.text ? cur.text + ' ' : '') + tok
      else if (tok.startsWith('"')) cur.text = (cur.text ? cur.text + ' ' : '') + tok.slice(1, -1)
      else {
        let t = tok
        const small = t.startsWith('~')
        if (small) t = t.slice(1)
        let alt               = null
        const am = /^(.*?)\(([A-GW][^)]*)\)$/.exec(t)
        if (am) {
          t = am[1]
          alt = normalizeChord(am[2])
          if (!alt) errors.push(tok)
        }
        const c = t ? normalizeChord(t) : null
        if (!t && alt) cur.slots.push({ alt })
        else if (!c) errors.push(tok)
        else cur.slots.push({ chord: c, ...(alt ? { alt } : {}), ...(small ? { small: true } : {}) })
      }
    }
    flush()
    if (measures.length) {
      if (pendingSpacer) measures[0].spacer = pendingSpacer
      pendingSpacer = 0
      rows.push(measures)
    }
  }
  return { cells: layout(rows), errors }
}

function cellsFor(m          )         {
  return Math.max(4, m.slots.length)
}

function layout(rows              )         {
  const cells         = []
  // pack each text line into one or more 16-cell rows
  for (const line of rows) {
    let i = 0
    while (i < line.length) {
      const row             = []
      let used = 0
      while (i < line.length && used + cellsFor(line[i]) <= CELLS_PER_ROW) {
        used += cellsFor(line[i])
        row.push(line[i])
        i++
      }
      if (!row.length) {
        row.push(line[i])
        i++
        used = cellsFor(row[0])
      }
      // widen measures so the row is 16 cells (layout only: timing follows the slot count)
      const widths = row.map(cellsFor)
      let spare = CELLS_PER_ROW - used
      const order = row.map((_, j) => j)
      let k = order.length - 1
      while (spare > 0 && widths.length) {
        widths[order[k]]++
        spare--
        k = k === 0 ? order.length - 1 : k - 1
      }
      row.forEach((m, mi) => {
        const w = Math.max(widths[mi], 1)
        const out         = Array.from({ length: w }, () => ({}))
        const n = m.slots.length
        if (n) {
          const pos = n === 2 ? [0, Math.floor(w / 2)] : m.slots.map((_, j) => j)
          m.slots.forEach((s, j) => Object.assign(out[pos[j]], s))
        }
        if (m.sym) {
          let at = Math.min(1, w - 1)
          while (at < w - 1 && (out[at].chord || out[at].alt || out[at].sym)) at++
          out[at].sym = m.sym
        }
        const first = out[0]
        const prevCell = cells[cells.length - 1]
        if (m.open) first.left = m.open
        else first.left = '|'
        if (m.section) first.section = m.section
        if (m.time) first.time = m.time
        if (m.ending) first.ending = m.ending
        if (m.segno) first.segno = true
        if (m.coda) first.coda = true
        if (m.fermata) first.fermata = true
        if (m.end) first.end = true
        if (m.text) out[w - 1].text = m.text
        if (m.spacer && mi === 0) first.spacer = m.spacer
        if (m.close) out[w - 1].right = m.close
        // a plain bar after a closing bar is redundant
        if (prevCell?.right && first.left === '|') delete first.left
        cells.push(...out)
      })
    }
  }
  // the very first measure opens with a double bar, the last one closes with a final bar
  if (cells.length) {
    if (!cells[0].left || cells[0].left === '|') cells[0].left = '['
    const last = cells[cells.length - 1]
    if (!last.right) last.right = 'Z'
  }
  return cells
}

/** Cells -> text (one line per chart row). */
export function cellsToText(input        )         {
  const cells = input.map((c) => ({ ...c }))
  const lines           = []
  let carry       = {} // marks sitting on padding cells between measures
  for (let r = 0; r < cells.length; r += CELLS_PER_ROW) {
    const row = cells.slice(r, r + CELLS_PER_ROW)
    let line = ''
    const spacer = row.find((c) => c.spacer)?.spacer ?? 0
    if (spacer && lines.length) for (let k = 0; k < spacer; k++) lines.push('')
    // split row into measures
    const measures           = []
    let cur         = []
    const prevRight = r > 0 ? cells[r - 1].right : undefined
    let afterClose = r === 0 || (!!prevRight && prevRight !== '|')
    row.forEach((c) => {
      const content = c.chord || c.sym || c.alt || c.section || c.ending
      if (c.left && cur.length) {
        measures.push(cur)
        cur = []
      }
      if (!cur.length && !c.left && !content && afterClose) {
        if (c.coda) carry.coda = true
        if (c.segno) carry.segno = true
        if (c.end) carry.end = true
        if (c.text) carry.text = (carry.text ? carry.text + ' ' : '') + c.text
        return
      }
      if (!cur.length && Object.keys(carry).length) {
        // hand padding marks to the measure that follows
        if (carry.coda) c.coda = true
        if (carry.segno) c.segno = true
        if (carry.end) c.end = true
        if (carry.text) c.text = carry.text + (c.text ? ' ' + c.text : '')
        carry = {}
      }
      cur.push(c)
      afterClose = false
      if (c.right) {
        measures.push(cur)
        cur = []
        afterClose = c.right !== '|'
      }
    })
    if (cur.length) measures.push(cur)
    for (const m of measures) {
      const f = m[0]
      const parts           = []
      if (f.left === '{') parts.push('{')
      if (f.section) parts.push(f.section === 'i' ? '[Intro]' : f.section === 'v' ? '[Verse]' : `[${f.section}]`)
      if (f.time) parts.push(f.time === '12' ? '12/8' : `${f.time[0]}/${f.time[1]}`)
      if (f.ending) parts.push(`${f.ending}.`)
      if (m.some((c) => c.segno)) parts.push('S')
      if (m.some((c) => c.coda)) parts.push('Q')
      if (m.some((c) => c.fermata)) parts.push('fermata')
      const slots = m.filter((c) => c.chord || c.sym === 'n' || c.sym === 'p' || (c.alt && !c.chord))
      const sym = m.find((c) => c.sym === 'x' || c.sym === 'r')?.sym
      if (sym) parts.push(sym === 'x' ? '%' : '%%')
      if (slots.length) {
        // keep positions if chords aren't evenly placed
        const list = slots
        for (const c of list) {
          if (c.chord) parts.push((c.small ? '~' : '') + chordToText(c.chord) + (c.alt ? `(${chordToText(c.alt)})` : ''))
          else if (c.sym === 'n') parts.push('N.C.')
          else if (c.sym === 'p') parts.push('/')
          else if (c.alt) parts.push(`(${chordToText(c.alt)})`)
          else parts.push('.')
        }
      }
      if (!slots.length && !sym) parts.push('.')
      if (m.some((c) => c.end)) parts.push('END')
      for (const c of m) if (c.text) parts.push(/^\d+x$/.test(c.text.trim()) ? c.text.trim() : `"${c.text.trim().replace(/"/g, "'")}"`)
      const close = m[m.length - 1].right
      line += (line ? ' ' : '') + parts.join(' ')
      if (close === '}') line += ' }'
      else if (close === 'Z') line += ' |]'
      else if (close === ']') line += ' ||'
      else line += ' |'
    }
    lines.push(line.replace(/\s+\|\s*$/, ' |').trim())
  }
  // marks after the final bar belong to the last measure: put them before its closing bar
  const extra = [carry.coda && 'Q', carry.segno && 'S', carry.end && 'END', carry.text && `"${carry.text.trim()}"`].filter(Boolean)
  if (extra.length && lines.length) {
    const i = lines.length - 1
    lines[i] = lines[i].replace(/\s*(\|\]|\|\||\||\})?$/, (m) => ' ' + extra.join(' ') + (m.trim() ? ' ' + m.trim() : ''))
  }
  return lines.join('\n')
}

export function musicToText(music        )         {
  return cellsToText(parseMusic(music))
}
