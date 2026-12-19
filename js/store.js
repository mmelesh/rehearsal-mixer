import * as api from './api.js';

export const S = { db: null, me: localStorage.getItem('mixer.me') };

export const APP = 'Rehearsal Mixer';
export const bandName = () => S.db?.band || APP;

export const member = id => S.db.members.find(m => m.id === id) || { id, name: 'Former member', instrument: '', color: 'white' };

/** One person can play several instruments: "Keys, Accordion". */
export const instrumentsOf = m => String(m.instrument || '').split(',').map(s => s.trim()).filter(Boolean);

/** Sends a change to the server and takes over the database it returns. */
export async function save(action, args) {
  const r = await api.call(action, { ...args, by: S.me }); // who did it, for the news on the Songs page
  S.db = r.db || r;
  return r;
}

/** The arrangement this person chose for a song, else the main one of the band. */
export function arrangementOf(song) {
  const chosen = localStorage.getItem(`mixer.arrangement.${song.id}`);
  return song.arrangements.find(a => a.id === chosen) || song.arrangements.find(a => a.id === song.main) || song.arrangements[0];
}
/** Choosing the main one again means following the band when it makes another one main. */
export function chooseArrangement(song, id) {
  if (id === song.main) localStorage.removeItem(`mixer.arrangement.${song.id}`); else localStorage.setItem(`mixer.arrangement.${song.id}`, id);
}
/** A free name for one more arrangement: Arrangement 2, Gig 2. */
export function nextArrangementName(song, from = arrangementOf(song).name) {
  const base = from.replace(/\s*\d+$/, '') || 'Arrangement', names = new Set(song.arrangements.map(a => a.name));
  for (let k = 2; ; k++) if (!names.has(`${base} ${k}`)) return `${base} ${k}`;
}
