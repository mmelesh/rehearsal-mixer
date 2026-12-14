import * as api from './api.js';

export const S = { db: null, me: localStorage.getItem('mixer.me') };

export const APP = 'Rehearsal Mixer';
export const bandName = () => S.db?.band || APP;

export const member = id => S.db.members.find(m => m.id === id) || { id, name: 'Former member', instrument: '', color: 'white' };

/** Sends a change to the server and takes over the database it returns. */
export async function save(action, args) {
  const r = await api.call(action, args);
  S.db = r.db || r;
  return r;
}
