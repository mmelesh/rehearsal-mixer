import { h, $, toast, busy, dialog, ask, field, copy, shortDate, COLORS } from './ui.js';
import * as api from './api.js';
import { S, APP, bandName, member, instrumentsOf, save, chooseArrangement } from './store.js';
import { MAJOR_KEYS, MINOR_KEYS, keyDistance, parseKey, tidyKey } from './keys.js';
import { watchForUpdates } from './update.js';
import { DEFAULT_BARS } from './countin.js';
import { openSong, closeSong, songUpdated, onSongEvents, tempoField } from './song.js';

const app = $('#app');
onSongEvents({ go, editSong: songDialog });

// ---- navigation: ?song= ?set= ?tab=  (the #key part of the address is always kept) ----
function go(params, replace = false) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  history[replace ? 'replaceState' : 'pushState'](null, '', location.pathname + (q ? '?' + q : '') + location.hash);
  render();
  scrollTo(0, 0);
}
addEventListener('popstate', render);
addEventListener('hashchange', () => location.reload());

function render() {
  closeSong();
  if (!api.getConnection()) return connectPage();
  if (!S.db) return;
  if (!S.db.members.some(m => m.id === S.me)) return whoPage();
  const q = new URLSearchParams(location.search);
  const set = S.db.setlists.find(l => l.id === q.get('set')), song = S.db.songs.find(s => s.id === q.get('song'));
  if (song) return openSong(app, song, set);
  if (set) return setPage(set);
  document.title = bandName();
  const tab = q.get('tab') || 'songs';
  app.replaceChildren(topBar(tab), tab === 'sets' ? setsTab() : tab === 'band' ? bandTab() : songsTab());
}

function topBar(tab) {
  const me = member(S.me);
  const item = (id, label) => h('button.quiet', { 'aria-current': tab === id ? 'page' : null, onclick: () => go({ tab: id === 'songs' ? '' : id }) }, label);
  return h('header.top', h('span.brand', bandName()), h('nav.tabs', item('songs', 'Songs'), item('sets', 'Set lists'), item('band', 'Band')),
    h('button.me', { color: me.color, title: 'Switch person', onclick: () => { S.me = null; render(); } }, me.name));
}

// ---- start pages ----
function connectPage() {
  document.title = APP;
  const input = h('input', { placeholder: 'https://…#…', autocomplete: 'off' });
  app.replaceChildren(h('div.narrow.stack', h('h1', APP), h('p', 'Open the link you got from the band, or paste it here.'),
    h('form.stack', { onsubmit: e => {
      e.preventDefault();
      const c = api.parseConnection(input.value);
      if (!c) return toast('This does not look like the band link.', true);
      location.hash = `${c.script}.${c.key}`;
    } }, field('Band link', input), h('div', h('button.primary', 'Open'))),
    h('details', h('summary', 'Set the app up for my band'), h('p', { style: 'margin-top:12px' }, 'Every band keeps its songs on its own Google Drive. ', h('a', { href: 'https://github.com/mmelesh/rehearsal-mixer#readme', target: '_blank', rel: 'noopener' }, 'How to set it up')), setupForm())));
}
function setupForm() {
  const url = h('input', { placeholder: 'https://script.google.com/macros/s/…/exec', autocomplete: 'off' }), key = h('input', { autocomplete: 'off' });
  return h('form.stack', { style: 'margin-top:16px', onsubmit: e => {
    e.preventDefault();
    const id = url.value.match(/\/s\/([\w-]+)/)?.[1], c = id && api.parseConnection(`#${id}.${key.value.trim()}`);
    if (!c) return toast('Check the web app address and the band key.', true);
    location.hash = `${c.script}.${c.key}`;
  } }, field('Web app address from Apps Script', url), field('Band key from the Apps Script log', key), h('div', h('button', 'Connect')));
}
function whoPage() {
  document.title = bandName();
  app.replaceChildren(h('div.narrow', h('p.dim', bandName()), h('h1', S.db.members.length ? 'Who are you?' : 'Add the people in your band'),
    h('div.pick', S.db.members.map(m => h('button', { color: m.color, onclick: () => { S.me = m.id; localStorage.setItem('mixer.me', m.id); render(); } }, m.name, h('small', m.instrument)))),
    h('button.quiet', { onclick: () => memberDialog() }, 'Add a person')));
}

// ---- songs ----
function songsTab() {
  const songs = [...S.db.songs].sort((a, b) => a.title.localeCompare(b.title)), since = newsSince();
  return h('main', h('div.row', h('h1.grow', 'Songs'), h('button.primary', { onclick: () => songDialog() }, 'New song')),
    songs.length ? h('div.list', songs.map(s => songRow(s, () => go({ song: s.id }), null, null, stickersOf(s, since)))) : h('div.empty', h('p', 'No songs yet. Add one and set its tempo. Then everybody can record a part for it.')));
}
function songRow(s, open, before, after, stickers = []) {
  const players = [...new Set(s.tracks.map(t => t.memberId))].map(member);
  const facts = [s.key, `${s.bpm} BPM`, s.beats !== 4 && `${s.beats} beats in a bar`, s.arrangements.length > 1 && `${s.arrangements.length} arrangements`, !s.tracks.length && 'no tracks yet'].filter(Boolean).join(' · ');
  return h('div.item', before, h('button.open', { onclick: open }, h('span.name', s.title), h('span.dim.small.num', facts),
    stickers.length > 0 && h('span.stickers', stickers.slice(0, 5).map(x => sticker(s, x)), stickers.length > 5 && h('span.dim.small', `+${stickers.length - 5}`))),
  h('span.who', players.map(m => h('span', { color: m.color }, m.name))), after);
}

// ---- stickers on the songs: what the others did lately. What came after this person's last visit is filled in. ----
const WEEK = 7 * 864e5;
let newsFrom = null, newsWho = null;
/** The moment of the last visit. It stays put while the page is open, so the stickers do not fade at the next redraw. */
function newsSince() {
  if (newsWho !== S.me || !newsFrom) {
    newsWho = S.me;
    newsFrom = localStorage.getItem(`mixer.seen.${S.me}`) || new Date(Date.now() - WEEK).toISOString();
  }
  localStorage.setItem(`mixer.seen.${S.me}`, new Date().toISOString());
  return newsFrom;
}
const LABELS = { song: () => 'New song', track: n => n > 1 ? `${n} new tracks` : 'New track', arrangement: n => n > 1 ? `${n} new arrangements` : 'New arrangement',
  changed: () => 'Arrangement changed', lyrics: () => 'Lyrics changed', mix: n => n > 1 ? `${n} new mixes` : 'New mix' };
/** What the others did with one song in the last week, or since the last visit if that was longer ago: one sticker per kind and person. */
function stickersOf(s, since) {
  const week = new Date(Date.now() - WEEK).toISOString(), from = since < week ? since : week, several = s.arrangements.length > 1, groups = new Map();
  const add = (kind, at, by, detail, arrangementId) => {
    if (!at || at <= from || (by && by === S.me)) return;
    const key = `${kind}|${by || ''}`, g = groups.get(key) || groups.set(key, { kind, by, at, n: 0, details: [] }).get(key);
    g.n++;
    g.details.push(detail);
    if (at >= g.at) { g.at = at; if (arrangementId) g.arrangementId = arrangementId; }
  };
  add('song', s.createdAt, s.createdBy, s.title);
  s.arrangements.forEach((a, i) => {
    const made = i ? a.createdAt : s.createdAt, maker = i ? a.createdBy : s.createdBy;
    if (i) add('arrangement', a.createdAt, a.createdBy, `“${a.name}”`, a.id);
    // Building an arrangement right after making it is part of making it.
    const building = made > from && a.changedBy === maker && new Date(a.changedAt) - new Date(made) < 864e5;
    if (a.changedAt && a.changedAt !== a.createdAt && !building) add('changed', a.changedAt, a.changedBy, several ? `“${a.name}”` : 'The arrangement', several && a.id);
  });
  add('lyrics', s.lyricsAt, s.lyricsBy, 'The lyrics');
  for (const m of s.mixes) add('mix', m.savedAt || m.createdAt, m.memberId, `“${m.name}”`, several && m.arrangementId);
  for (const t of s.tracks) add('track', t.createdAt, t.memberId, `${t.part}, v${t.version}`);
  return [...groups.values()].map(g => ({ ...g, fresh: g.at > since })).sort((a, b) => b.fresh - a.fresh || b.at.localeCompare(a.at));
}
/** A press on a sticker of an arrangement opens that arrangement; the press goes on to the row and opens the song. */
function sticker(s, x) {
  const who = x.by && member(x.by);
  return h('span.sticker' + (x.fresh ? '.fresh' : ''), { color: who?.color || 'white', title: `${x.details.join(', ')} · ${ago(x.at)}`,
    onclick: () => { if (x.arrangementId && s.arrangements.some(a => a.id === x.arrangementId)) chooseArrangement(s, x.arrangementId); } },
  LABELS[x.kind](x.n), who && ` · ${who.name}`);
}
function ago(iso) {
  const min = (Date.now() - new Date(iso)) / 60000;
  return min < 2 ? 'just now' : min < 60 ? `${Math.round(min)} min ago` : min < 24 * 60 ? `${Math.round(min / 60)} h ago` : min < 48 * 60 ? 'yesterday' : min < 7 * 24 * 60 ? `${Math.round(min / 60 / 24)} days ago` : shortDate(iso);
}
function songDialog(song) {
  const s = song || { title: '', key: '', notes: '', bpm: 100, beats: 4, countBars: DEFAULT_BARS, click: 'all' };
  const num = (value, min, max, step = 1) => h('input', { type: 'number', value, min, max, step, required: true, inputMode: 'decimal' });
  const f = {
    title: h('input', { value: s.title, required: true, maxLength: 100 }), key: keyOfSong(tidyKey(s.key)),
    bpm: num(s.bpm, 30, 300, 'any'), beats: num(s.beats, 1, 12), countBars: num(s.countBars, 0, 8), notes: h('textarea', { value: s.notes, placeholder: 'Form, chords, links…' })
  };
  const btn = h('button.primary', song ? 'Save' : 'Add song');
  const tempo = tempoField(f.bpm, f.beats, s);
  const d = dialog(h('form', { onsubmit: async e => {
    e.preventDefault();
    // The tracks follow another tempo and another count-in, but not another number of beats.
    const tracks = song ? (song.allTracks || song.tracks).length : 0;
    if (tracks && +f.beats.value !== s.beats && !await ask('Change the beats in a bar?', `The tracks were recorded with ${s.beats} beats in a bar. They will not fit the new bars and the new count-in.`, 'Change it')) return;
    let moveBy = 0;
    const distance = keyDistance(s.key, f.key.value);
    if (tracks && distance) {
      const answer = await askKeyChange(tidyKey(s.key), f.key.value);
      if (!answer) return;
      if (answer === 'move') moveBy = distance;
    }
    const values = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]));
    const r = await busy(btn, 'Saving…', () => save('saveSong', { id: song?.id, click: s.click, moveBy, ...values }));
    if (!r) return;
    d.close();
    if (song) songUpdated(); else go({ song: r.songs.at(-1).id });
  } }, h('h2', song ? 'Song details' : 'New song'), field('Title', f.title),
  h('div.two', field('Key', f.key), tempo.el, field('Beats in a bar', f.beats), field('Count-in, bars', f.countBars)), field('Notes', f.notes),
  h('div.end', song && h('button.quiet.danger.left', { type: 'button', onclick: async () => {
    if (!await ask(`Delete “${song.title}”?`, 'The song and all its tracks will disappear for everybody. The files go to the trash on Google Drive, where they stay for 30 days.', 'Delete song')) return;
    if (await busy(btn, 'Deleting…', () => save('deleteSong', { id: song.id }))) { d.close(); go({}); }
  } }, 'Delete song'), h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), btn)), { onclose: tempo.close });
}

function keyOfSong(value) {
  const group = (label, keys) => h('optgroup', { label }, keys.map(k => h('option', { value: k }, k)));
  return h('select', { value }, h('option', { value: '' }, 'Not set'), value && !parseKey(value) && h('option', { value }, value), group('Major', MAJOR_KEYS), group('Minor', MINOR_KEYS));
}

/** Tempo input that clicks at the typed tempo while the cursor is in it. */
function askKeyChange(from, to) {
  return new Promise(resolve => {
    let answer = null;
    const pick = (value, label, cls = 'button') => h(cls, { type: 'button', onclick: () => { answer = value; d.close(); } }, label);
    const d = dialog(h('div.body', h('h2', `From ${from} to ${to}`), h('p', `Does the band now play this song in ${to}? Then the recordings are moved to the new key for everybody.`),
      h('p', `Or was ${from} a mistake, and the recordings were in ${to} all along? Then they stay as they are.`),
      h('div.end', pick(null, 'Cancel'), pick('name', 'It was a mistake'), pick('move', `Move the song to ${to}`, 'button.primary'))), { onclose: () => resolve(answer) });
  });
}

// ---- set lists ----
function setsTab() {
  const lists = [...S.db.setlists].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const facts = l => [shortDate(l.date), `${l.songIds.length} ${l.songIds.length === 1 ? 'song' : 'songs'}`].filter(Boolean).join(' · ');
  return h('main', h('div.row', h('h1.grow', 'Set lists'), h('button.primary', { onclick: () => setDialog() }, 'New set list')),
    lists.length ? h('div.list', lists.map(l => h('div.item', h('button.open', { onclick: () => go({ set: l.id }) }, h('span.name', l.name), h('span.dim.small', facts(l))))))
      : h('div.empty', h('p', 'No set lists yet. Put songs in order for a gig or a rehearsal and play through them one after another.')));
}
function setDialog(list) {
  const name = h('input', { value: list?.name || '', required: true, maxLength: 100 }), date = h('input', { type: 'date', value: list?.date || '' }), btn = h('button.primary', 'Save');
  const d = dialog(h('form', { onsubmit: async e => {
    e.preventDefault();
    const r = await busy(btn, 'Saving…', () => save('saveSetlist', { id: list?.id, name: name.value, date: date.value, songIds: list?.songIds || [] }));
    if (r) { d.close(); go({ set: list?.id || r.setlists.at(-1).id }, !!list); }
  } }, h('h2', list ? 'Set list details' : 'New set list'), h('div.two', field('Name', name), field('Date', date)),
  h('div.end', list && h('button.quiet.danger.left', { type: 'button', onclick: async () => {
    if (!await ask(`Delete “${list.name}”?`, 'The songs themselves stay.', 'Delete set list')) return;
    if (await busy(btn, 'Deleting…', () => save('deleteSetlist', { id: list.id }))) { d.close(); go({ tab: 'sets' }, true); }
  } }, 'Delete set list'), h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), btn)));
}
function setPage(list) {
  document.title = `${list.name} – ${bandName()}`;
  const songs = list.songIds.map(id => S.db.songs.find(s => s.id === id)).filter(Boolean);
  const rest = S.db.songs.filter(s => !list.songIds.includes(s.id)).sort((a, b) => a.title.localeCompare(b.title));
  let saving = false;
  const change = async ids => {
    if (saving) return;
    saving = true;
    try { await save('saveSetlist', { ...list, songIds: ids }); render(); } catch (e) { toast(e.message, true); } finally { saving = false; }
  };
  const move = (i, by) => { const ids = [...list.songIds]; ids.splice(i + by, 0, ...ids.splice(i, 1)); change(ids); };
  const add = h('select', { onchange: () => add.value && change([...list.songIds, add.value]), 'aria-label': 'Add a song' }, h('option', { value: '' }, 'Add a song…'), rest.map(s => h('option', { value: s.id }, s.title)));
  const tools = (s, i) => h('span.tools',
    h('button.quiet', { 'aria-label': `Move ${s.title} up`, disabled: !i, onclick: () => move(i, -1) }, '↑'),
    h('button.quiet', { 'aria-label': `Move ${s.title} down`, disabled: i === songs.length - 1, onclick: () => move(i, 1) }, '↓'),
    h('button.quiet', { 'aria-label': `Remove ${s.title} from the set list`, onclick: () => change(list.songIds.filter(id => id !== s.id)) }, '×'));
  app.replaceChildren(topBar('sets'), h('main',
    h('div.row', h('h1.grow', list.name), h('button', { onclick: () => setDialog(list) }, 'Edit')), list.date && h('p.dim', shortDate(list.date)),
    songs.length ? h('div.list', songs.map((s, i) => songRow(s, () => go({ song: s.id, set: list.id }), h('span.pos.num', String(i + 1)), tools(s, i)))) : h('div.empty', h('p', 'This set list is empty.')),
    rest.length ? h('div', { style: 'max-width:340px' }, add) : !songs.length && h('p.dim', 'Add songs on the Songs page first.')));
}

// ---- band ----
function bandTab() {
  return h('main', h('div.row', h('h1.grow', bandName()), h('button', { onclick: renameBand }, 'Rename band'), h('button', { onclick: () => memberDialog() }, 'Add a person')),
    h('div.list', S.db.members.map(m => h('div.item', h('button.open', { onclick: () => memberDialog(m) }, h('span.name', m.name)), h('span.who', instrumentsOf(m).map(i => h('span', { color: m.color }, i))), h('button', { onclick: () => memberDialog(m) }, 'Edit')))),
    h('div.empty', h('h2', 'Invite link'), h('p', 'Send this link to the band. Anyone who has it can listen, add and delete tracks, so keep it between yourselves.'),
      h('button', { onclick: () => copy(api.inviteLink(api.getConnection())) }, 'Copy invite link')));
}
function renameBand() {
  const name = h('input', { value: S.db.band || '', required: true, maxLength: 60 }), btn = h('button.primary', 'Save');
  const d = dialog(h('form', { onsubmit: async e => {
    e.preventDefault();
    if (await busy(btn, 'Saving…', () => save('saveBand', { name: name.value }))) { d.close(); render(); }
  } }, h('h2', 'Rename band'), field('Band name', name), h('p.dim.small', 'The folder on Google Drive gets this name too.'), h('div.end', h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), btn)));
}
function memberDialog(m) {
  const name = h('input', { value: m?.name || '', required: true, maxLength: 40 }), instrument = h('input', { value: m?.instrument || '', maxLength: 120, placeholder: 'Keys, Accordion' }), btn = h('button.primary', 'Save');
  const used = S.db.members.map(x => x.color), color = m?.color || COLORS.find(c => !used.includes(c)) || 'white';
  const d = dialog(h('form', { onsubmit: async e => {
    e.preventDefault();
    const picked = new FormData(e.target).get('color');
    if (await busy(btn, 'Saving…', () => save('saveMember', { id: m?.id, name: name.value, instrument: instrument.value, color: picked }))) { d.close(); render(); }
  } }, h('h2', m ? m.name : 'Add a person'), field('Name', name), field('Instruments', instrument), h('p.dim.small', 'Put commas between several instruments. When a track is added, you choose which one it is.'), h('p.dim.small', 'Color'),
  h('div.swatches', { role: 'radiogroup', 'aria-label': 'Color' }, COLORS.map(c => h('label', { color: c }, h('input', { type: 'radio', name: 'color', value: c, checked: c === color, 'aria-label': c })))),
  h('div.end', h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), btn)));
}

// ---- start ----
async function start() {
  const c = api.getConnection();
  if (!c) return render();
  api.useConnection(c);
  try { S.db = await api.call('state'); } catch (e) {
    return app.replaceChildren(h('div.narrow.stack', h('h1', 'Could not open the band folder'), h('p', e.message), h('div.row',
      h('button.primary', { onclick: () => location.reload() }, 'Try again'),
      e.code === 'bad_key' && h('button', { onclick: () => { api.forgetConnection(); history.replaceState(null, '', location.pathname); render(); } }, 'Use another link'))));
  }
  render();
}

// Pick up what the others did when somebody comes back to the tab.
let seen = Date.now(), hiddenAt = 0;
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > 3600000) newsFrom = null; // away for an hour: a new visit, with its own news
  if (document.hidden || !S.db || Date.now() - seen < 60000 || $('dialog')) return;
  seen = Date.now();
  try {
    const fresh = await api.call('state');
    if (fresh.rev === S.db.rev || $('dialog')) return;
    S.db = fresh;
    if (!songUpdated()) render();
  } catch { /* offline: keep working with what is loaded */ }
});
start();
watchForUpdates();
