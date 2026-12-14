// From Jazzbook, https://github.com/ytkimirti/jazzbook (src/lib/ireal.ts, types removed). MIT license, see LICENSE.
// Reader/writer for the irealb:// chord chart link format (the open format
// used by community-shared chord charts).

const MUSIC_PREFIX = '1r34LbKcu7'

function obfusc50(s        )         {
  const out = s.split('')
  for (let i = 0; i < 5; i++) {
    out[49 - i] = s[i]
    out[i] = s[49 - i]
  }
  for (let i = 10; i < 24; i++) {
    out[49 - i] = s[i]
    out[i] = s[49 - i]
  }
  return out.join('')
}

function shuffle(s        )         {
  let r = ''
  while (s.length > 51) {
    r += obfusc50(s.substring(0, 50))
    s = s.substring(50)
  }
  return r + s
}

export function unscramble(s        )         {
  return shuffle(s).replace(/Kcl/g, '| x').replace(/LZ/g, ' |').replace(/XyQ/g, '   ')
}

export function scramble(s        )         {
  return shuffle(s.replace(/ {3}/g, 'XyQ').replace(/ \|/g, 'LZ').replace(/\| x/g, 'Kcl'))
}

/** "Hancock Herbie" -> "Herbie Hancock" */
export function displayComposer(c        )         {
  const parts = c.trim().split(/\s+/)
  if (parts.length === 2) return `${parts[1]} ${parts[0]}`
  return c.trim()
}

/** "Girl From Ipanema, The" -> "The Girl From Ipanema" */
export function displayTitle(t        )         {
  const m = /^(.*), (The|A|An)$/i.exec(t.trim())
  return m ? `${m[2]} ${m[1]}` : t.trim()
}

let idCounter = 0
export function newId()         {
  return `u${Date.now().toString(36)}${(idCounter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function decodeSong(data        , oldFormat         )                          {
  const p = data.split('=')
  if (oldFormat) {
    // irealbook://Title=Composer=Style=Key=n=Music
    if (p.length < 6) return null
    return {
      title: displayTitle(p[0]),
      composer: displayComposer(p[1]),
      style: p[2],
      key: p[3],
      transpose: 0,
      music: p[5],
      groove: '',
      bpm: 0,
      repeats: 0,
    }
  }
  if (p.length < 7) return null
  const raw = p[6]
  const music = raw.startsWith(MUSIC_PREFIX) ? unscramble(raw.slice(MUSIC_PREFIX.length)) : raw
  return {
    title: displayTitle(p[0]),
    composer: displayComposer(p[1]),
    style: p[3],
    key: p[4],
    transpose: Number(p[5]) || 0,
    music,
    groove: p[7] || '',
    bpm: Number(p[8]) || 0,
    repeats: Number(p[9]) || 0,
  }
}

/** decodeURIComponent for links that may be cut off: a half escape at the end ("%2", "%E2%80") is dropped,
 *  a stray "%" elsewhere is kept as is. null when it still can't be read. */
function decodeLenient(s        )                {
  s = s.replace(/%[0-9a-f]?$/i, '')
  for (const t of [s, s.replace(/%(?![0-9a-f]{2})/gi, '%25')])
    for (const u of [t, t.replace(/(%[89a-f][0-9a-f])+$/i, '')]) {
      try {
        return decodeURIComponent(u)
      } catch {
        /* try the next repair */
      }
    }
  return null
}

const SCHEME = /^irealb(?:ook)?:\/\//i

/**
 * Every irealb:// or irealbook:// link in pasted text: bare, HTML-escaped (an exported .html file), or
 * inside another URL (a Jazzbook share link, https://jazzbook.app/#import=irealb%3A%2F%2F…).
 */
export function findLinks(text        )           {
  const out           = []
  const src = text.replace(/&amp;/g, '&')
  for (const m of src.matchAll(/irealb(?:ook)?(?::\/\/|%3A%2F%2F)[^\s"'<>]+/gi)) {
    const l = m[0]
    if (SCHEME.test(l)) {
      // a URL parameter's value (?u=irealb://…&utm_source=x): the link ends where the next parameter starts
      out.push(src[m.index - 1] === '=' ? l.replace(/&[a-z_][\w.-]*=.*$/is, '') : l)
      continue
    }
    // encoded: the link ends where the outer URL's next parameter starts
    const d = decodeLenient(l.split(/[&#]/)[0])
    if (d && SCHEME.test(d)) out.push(d)
  }
  return out
}

/** Parse an irealb:// or irealbook:// link (song or playlist). */
export function parseLink(link        )             {
  const m = /^(irealb(?:ook)?):\/\/(.*)$/is.exec(link.trim())
  if (!m) throw new Error('Not an iReal link')
  const oldFormat = m[1].toLowerCase() === 'irealbook'
  const s = decodeLenient(m[2])
  if (s === null) throw new Error('Not an iReal link')
  // Three consecutive separators also occur inside a song (an empty composer
  // and the reserved field). Consume all fields before looking for a boundary.
  const record = oldFormat ? /(?:[^=]*=){5}[^=]*/y : /(?:[^=]*=){9}[^=]*/y
  const songs                      = []
  let start = 0
  for (;;) {
    record.lastIndex = start
    const row = record.exec(s)
    if (!row) {
      const tail = s.slice(start)
      if (!songs.length || tail.includes('=')) return { name: '', songs, truncated: true }
      return { name: tail.replace(/%3D/g, '=').replace(/%25/g, '%'), songs }
    }
    const song = decodeSong(row[0], oldFormat)
    if (song) songs.push(song)
    if (record.lastIndex === s.length) return { name: '', songs }
    if (!s.startsWith('===', record.lastIndex)) return { name: '', songs, truncated: true }
    start = record.lastIndex + 3
  }
}

/** Each link that reads, with its songs and playlist name; broken links are skipped. */
export function parseLinks(links          )               {
  return links.flatMap((l) => {
    try {
      return [parseLink(l)]
    } catch {
      return []
    }
  })
}

/** "Herbie Hancock" -> "Hancock Herbie" (link format stores last name first) */
function linkComposer(c        )         {
  const parts = c.trim().split(/\s+/)
  if (parts.length === 2) return `${parts[1]} ${parts[0]}`
  return c.trim()
}

function linkTitle(t        )         {
  const m = /^(The|A|An) (.*)$/.exec(t.trim())
  return m ? `${m[2]}, ${m[1]}` : t.trim()
}

export function encodeSong(s      )         {
  // '=' separates fields in the link format
  const f = (x        ) => x.replace(/=/g, '-')
  return [
    f(linkTitle(s.title)),
    f(linkComposer(s.composer)),
    '',
    f(s.style),
    s.key,
    s.transpose ? String(s.transpose) : '',
    MUSIC_PREFIX + scramble(f(s.music)),
    f(s.groove),
    s.bpm ? String(s.bpm) : '0',
    s.repeats ? String(s.repeats) : '0',
  ].join('=')
}

export function encodeLink(songs        , name         )         {
  let body = songs.map(encodeSong).join('===')
  if (name || songs.length > 1) body += '===' + (name || 'Playlist').replace(/%/g, '%25').replace(/=/g, '%3D')
  return 'irealb://' + encodeURIComponent(body).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
}
