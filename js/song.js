import { h, toast, busy, dialog, ask, field, clock, shortDate, decibels, sizeCanvas, drawWave, cssColor } from './ui.js';
import * as api from './api.js';
import { S, save, member, bandName, instrumentsOf, arrangementOf, chooseArrangement } from './store.js';
import { Engine } from './engine.js';
import { importRecording, normalize, encodeMp3, mp3Delay, findClaps } from './audiofile.js';
import { openAlign, clapsFound } from './align.js';
import { Timeline } from './timeline.js';
import { ChordsPanel } from './arrangement.js';
import { countIn, placeByClaps, placeInSong } from './countin.js';
import { exactMix, openMix, newChannel } from './mix.js';
import { Metronome } from './metronome.js';
import { MAX_SHIFT, keyAt, keyChoices, tidyKey } from './keys.js';
import { fits } from './fit.js';
import { Recorder } from './recorder.js';

let ctx, engine, page = null, go, editSong;
const decoded = new Map(); // fileId -> Promise<AudioBuffer>, only for the open song
const DRUMS = /drum|perc|cajon|shaker|tambourine|beatbox/i;
const DEFAULT_MIX = { master: 0.8, clickVolume: 0.6 };

export function onSongEvents(h) { ({ go, editSong } = h); }

function audio() {
  if (ctx) return;
  try { navigator.audioSession.type = 'playback'; } catch { /* iPhone only: play even when the ring switch is off */ }
  ctx = new AudioContext({ latencyHint: 'playback' });
  engine = new Engine(ctx);
}

/** A click for trying out a tempo. It uses the same sound as the click of the song and stops the song itself. */
export function tempoClick(tempo) {
  audio();
  const m = new Metronome(ctx, accent => engine.clickSound(accent), tempo), start = m.start.bind(m);
  m.start = () => { if (engine.playing) engine.stop(); start(); };
  return m;
}

/**
 * A tempo field with a click: it sounds while the cursor is in the field and follows the number and the beats in a bar
 * as they are typed. The button next to it stops and starts it. Call close() when the window closes.
 */
export function tempoField(bpm, beats, start, { label = 'Tempo, BPM', min = 30, max = 300, maxBeats = 12 } = {}) {
  const now = { bpm: start.bpm, beats: start.beats };
  const read = () => {
    if (+bpm.value >= min && +bpm.value <= max) now.bpm = +bpm.value; // "1" and "12" on the way to "120" are not tempos yet
    if (+beats.value >= 1 && +beats.value <= maxBeats) now.beats = Math.round(+beats.value);
  };
  let click = null;
  const button = h('button.listen', { type: 'button' }), el = h('div.tempo', bpm, button);
  const show = () => {
    const on = !!click?.running;
    button.textContent = on ? '■' : '▶\uFE0E';
    button.setAttribute('aria-label', on ? 'Stop the click' : 'Hear the click');
    button.classList.toggle('on', on);
  };
  const play = () => { read(); click ??= tempoClick(() => now); click.start(); show(); };
  const stop = () => { click?.stop(); show(); };
  bpm.addEventListener('focus', play);
  for (const i of [bpm, beats]) {
    i.addEventListener('input', read);
    i.addEventListener('blur', e => { if (![bpm, beats, button].includes(e.relatedTarget)) stop(); });
  }
  button.addEventListener('mousedown', e => e.preventDefault()); // keep the cursor where it is, or leaving the field would stop the click first
  button.addEventListener('click', () => click?.running ? stop() : play());
  document.addEventListener('visibilitychange', stop);
  show();
  return { el: h('label.field', label, el), close: () => { document.removeEventListener('visibilitychange', stop); click?.close(); } };
}

/** Tracks grouped into mixer channels: one per person and part, newest version first. */
function channelsOf(song) {
  const groups = new Map(), order = S.db.members.map(m => m.id);
  for (const t of song.tracks) {
    const key = `${t.memberId}|${t.part}`;
    if (!groups.has(key)) groups.set(key, { key, member: member(t.memberId), part: t.part, versions: [] });
    groups.get(key).versions.push(t);
  }
  for (const g of groups.values()) {
    g.versions.sort((a, b) => b.version - a.version);
    const plays = instrumentsOf(g.member);
    g.name = plays.length === 1 && g.part === plays[0] ? g.member.name : `${g.member.name}, ${g.part}`;
  }
  return [...groups.values()].sort((a, b) => order.indexOf(a.member.id) - order.indexOf(b.member.id) || a.part.localeCompare(b.part));
}

/**
 * The song as one arrangement of it: its parts, its mixes and the tracks that fit its bars, also those recorded to another
 * arrangement with the same bars as far as they play. allTracks are those of every arrangement.
 */
function viewOf(raw) {
  const arrangement = arrangementOf(raw);
  return { ...raw, arrangement, plan: arrangement.plan, tracks: raw.tracks.filter(t => fits(raw, t, arrangement.plan)), mixes: raw.mixes.filter(x => x.arrangementId === arrangement.id), allTracks: raw.tracks };
}

export function openSong(root, song, set) { audio(); page = new Page(root, viewOf(song), set); page.build(); }
export function closeSong() {
  if (!page) return;
  page.close();
  page = null;
  engine.stop();
  engine.clear();
  decoded.clear();
}
/** The database changed: rebuild the screen but keep playing. Returns false when no song is open. */
export function songUpdated() {
  if (!page) return false;
  const song = S.db.songs.find(s => s.id === page.song.id);
  if (!song) { toast('This song was deleted.', true); go({}); return true; }
  const view = viewOf(song);
  if (view.arrangement.id !== page.song.arrangement.id) { // another arrangement: other tracks, so the page starts again
    const { root, set } = page;
    closeSong();
    openSong(root, song, set && S.db.setlists.find(l => l.id === set.id));
    return true;
  }
  page.song = view;
  if (!page.keyUnsaved) page.transpose = song.keys?.[S.me] || 0; // may have been changed on another device
  if (!page.tempoUnsaved) page.tempo = song.tempos?.[S.me] || null;
  page.set = page.set && S.db.setlists.find(l => l.id === page.set.id);
  page.build();
  return true;
}

class Page {
  constructor(root, song, set) {
    // The volumes on this device are kept for every arrangement; the first one has the key from before arrangements.
    const first = song.arrangements[0].id === song.arrangement.id;
    Object.assign(this, { root, song, set, views: new Map(), mixKey: `mixer.mix.${song.id}${first ? '' : `.${song.arrangement.id}`}` });
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(this.mixKey)) || {}; } catch { /* broken settings: start fresh */ }
    this.mix = { ...DEFAULT_MIX, click: song.click, channels: {}, ...saved };
    delete this.mix.rate; // from before everybody had a tempo
    this.transpose = song.keys?.[S.me] || 0;
    this.tempo = song.tempos?.[S.me] || null; // null: the tempo of the song
    this.setHome();
    engine.position = engine.home;
    engine.loop = null;
    this.timeline = new Timeline(this);
    this.resize = new ResizeObserver(() => this.paintWaves());
    this.onkey = e => {
      if (e.code !== 'Space' || e.target.closest('input:not([type=range]), textarea, select, button, summary, dialog')) return;
      e.preventDefault();
      this.toggle();
    };
    addEventListener('keydown', this.onkey);
    this.unsaved = e => { if (this.chords.lyrics.changed) e.preventDefault(); }; // closing the window while the lyrics are being laid out
    addEventListener('beforeunload', this.unsaved);
    let last = performance.now();
    const frame = now => { const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now; this.paintHead(); this.timeline.tick(engine.heard(), engine.playing, dt); this.raf = requestAnimationFrame(frame); };
    this.raf = requestAnimationFrame(frame);
  }
  close() {
    this.chords.lyrics.leave();
    removeEventListener('beforeunload', this.unsaved);
    cancelAnimationFrame(this.raf);
    clearTimeout(this.rateTimer);
    clearTimeout(this.keyTimer);
    this.flushKey();
    clearTimeout(this.tempoTimer);
    this.flushTempo();
    this.root.classList.remove('picking');
    this.resize.disconnect();
    removeEventListener('keydown', this.onkey);
    this.lock?.release();
  }
  get time() { return engine.heard(); }
  get trackEnd() { return engine.length; }
  get loop() { return engine.loop; }
  updated() { songUpdated(); }
  get beat() { return 60 / this.song.bpm; }
  get bar() { return this.beat * this.song.beats; }
  get musicStart() { return countIn(this.song).musicStart; }
  /** For listening one bar of count-in is enough. The whole of it is played for recording, or while there is nothing else. */
  /** Song time of a bar of the music, which may have a fraction: bars can have other numbers of beats. */
  timeOf(pos) { return this.chords.grid.timeOf(pos); }
  /** The whole bars around two song times, for loops. */
  wholeBars(a, b) { return this.chords.grid.around(a, b); }
  setHome() { engine.planned = this.chords?.planBars ? this.timeOf(this.chords.planBars) : 0; engine.home = this.song.tracks.length ? Math.max(0, this.musicStart - this.bar) : 0; }
  get span() { return Math.max(engine.length, this.chords ? this.timeOf(Math.max(8, this.chords.planBars)) : this.musicStart + 8 * this.bar); }
  ch(key) { return this.mix.channels[key] ??= newChannel(true); }
  chosen(g) { const v = this.ch(g.key).version; return g.versions.find(t => t.id === v) || g.versions[0]; }
  remember() { localStorage.setItem(this.mixKey, JSON.stringify(this.mix)); }

  // ---- screen ----
  build() {
    const { song, set } = this, ids = set?.songIds || [], at = ids.indexOf(song.id);
    const near = by => ids[at + by] && h('button.quiet', { onclick: () => go({ song: ids[at + by], set: set.id }, true) }, by < 0 ? '← Previous' : 'Next →');
    document.title = `${song.title} – ${bandName()}`;
    this.groups = channelsOf(song);
    this.views.clear();
    this.resize.disconnect();
    this.playBtn = h('button.playbtn', { onclick: () => this.toggle() });
    this.clockText = h('span', '0:00');
    this.barText = h('small', ' ');
    this.tempoText = h('b', '');
    this.tempoBack = h('button.back', { onclick: () => this.setTempo(null) });
    this.tempoDown = h('button', { 'aria-label': 'One beat per minute slower', onclick: () => this.setTempo(this.heardTempo - 1) }, '−');
    this.tempoUp = h('button', { 'aria-label': 'One beat per minute faster', onclick: () => this.setTempo(this.heardTempo + 1) }, '+');
    this.rateInput = h('input', { type: 'range', min: Math.ceil(song.bpm / 2), max: Math.floor(song.bpm * 1.5), step: 1, 'aria-label': 'Tempo, BPM', title: 'Double-click for the tempo of the song', oninput: () => this.setTempo(+this.rateInput.value), ondblclick: () => this.setTempo(null) });
    this.keyList = h('select.keyname', { 'aria-label': 'Key you hear', onchange: () => this.setTranspose(+this.keyList.value) });
    this.keyDown = h('button', { 'aria-label': 'Half a tone lower', onclick: () => this.setTranspose(this.transpose - 1) }, '−');
    this.keyUp = h('button', { 'aria-label': 'Half a tone higher', onclick: () => this.setTranspose(this.transpose + 1) }, '+');
    this.loopPick = h('button', { onclick: () => this.pickLoop(), title: 'Choose bars to repeat' }, 'Loop bars');
    this.loopBtns = h('div.seg', this.loopPick, h('button', { onclick: () => this.mark('a'), title: 'Loop starts here' }, 'A'), h('button', { onclick: () => this.mark('b'), title: 'Loop ends here' }, 'B'), h('button', { onclick: () => this.setLoop(null), title: 'Play the whole song again' }, 'Clear'));
    const ruler = this.ruler();
    this.chords = new ChordsPanel(this);
    this.timeline.attach(this.chords.stripWave, { tap: false });
    engine.setMap(this.chords.tempo);
    this.root.replaceChildren(
      h('header.top', h('button.quiet', { onclick: () => go(set ? { set: set.id } : {}) }, set ? `← ${set.name}` : '← Songs'), h('span.grow', ''), near(-1) || '', near(1) || ''),
      h('div.songhead', h('h1', song.title), h('span.dim.grow.num', [tidyKey(song.key), `${song.bpm} BPM`].filter(Boolean).join(' · ')), this.arrangementPick(), h('button', { onclick: () => editSong(song) }, 'Details'), h('button.recopen', { onclick: () => this.record(), title: 'Record your part with the microphone of this phone' }, h('i'), 'Record'), h('button.primary', { onclick: () => this.upload() }, 'Add track')),
      h('div.transport', this.playBtn, h('button', { onclick: () => this.seek(engine.home), title: 'Back to the beginning' }, 'Start'), h('div.clock', this.clockText, this.barText),
        h('div.speed', { onpointerdown: () => this.tempoHint() }, h('span.dim', 'Tempo'), this.rateInput, h('div.seg', this.tempoDown, this.tempoUp), h('div.tempo-now', this.tempoText, this.tempoBack)), h('div.key', h('span.dim', 'Key'), h('div.seg', this.keyDown, this.keyList, this.keyUp)), this.loopBtns),
      this.chords.line, this.chords.lyrics.line,
      h('div.desk', ruler, this.chords.strip, this.clickRow(), this.groups.map(g => this.channelRow(g)), !this.groups.length && h('div.empty', h('p', this.noTracks())), this.masterRow()),
      this.chords.section,
      h('div.cols', this.howTo(), h('section', h('h2', 'Saved mixes'), this.mixList()), song.notes && h('section', h('h2', 'Notes'), h('p.notes', song.notes))), this.chords.big);
    this.resize.observe(ruler);
    this.applyMix();
    this.load();
    this.paintTransport();
    this.paintWaves();
  }
  /** With several arrangements: which one this person plays. Every arrangement has its own tracks and mixes. */
  arrangementPick() {
    const { song } = this;
    if (song.arrangements.length < 2) return '';
    const count = a => song.allTracks.filter(t => fits(song, t, a.plan)).length;
    const pick = h('select', { 'aria-label': 'Arrangement', value: song.arrangement.id, onchange: () => { chooseArrangement(song, pick.value); songUpdated(); } },
      song.arrangements.map(a => h('option', { value: a.id }, [a.name, a.id === song.main && 'main', `${count(a) || 'no'} ${count(a) === 1 ? 'track' : 'tracks'}`].filter(Boolean).join(' · '))));
    return h('label.arrpick', h('span.dim', 'Arrangement'), pick);
  }
  noTracks() {
    const { song } = this, other = song.allTracks.length;
    if (!other) return 'No tracks yet. Record your part to the click, then press Add track.';
    return `No tracks for “${song.arrangement.name}” yet: the tracks of the other arrangements do not fit its bars or its tempo. Record your part to the click, then press Add track.`;
  }
  ruler() {
    const { timeline } = this;
    timeline.reset();
    this.rulerCanvas = timeline.addLayer(h('canvas.layer'));
    this.rulerHead = h('div.head');
    const wave = timeline.attach(h('div.wave', this.rulerCanvas, this.rulerHead), { main: true });
    return h('div.ch.ruler', h('span.dim.small', 'Drag to move'), h('div', wave, this.miniSlot = h('div')), h('span', ''));
  }
  clickRow() {
    const modes = this.song.countBars ? [['all', 'Whole song'], ['count', 'Count-in'], ['off', 'Off']] : [['all', 'Whole song'], ['off', 'Off']];
    this.clickSeg = h('div.seg', modes.map(([value, label]) => h('button', { value, onclick: () => { this.mix.click = value; this.applyMix(); this.remember(); } }, label)));
    return h('div.ch', h('div.strip', h('span.part', 'Click')), h('div.mid', this.clickTempo = h('b.clicktempo.num', ''), this.clickSeg),
      h('div.faders.one', this.fader('Volume', () => this.mix.clickVolume, v => { this.mix.clickVolume = v; engine.setClickVolume(v); })));
  }
  masterRow() {
    return h('div.ch', h('div.strip', h('span.part', 'Master')), h('span', ''), h('div.faders.one', this.fader('Volume', () => this.mix.master, v => { this.mix.master = v; engine.setMaster(v); })));
  }
  /** Volume slider: the middle is 0 dB, the right end is +12 dB. */
  fader(label, get, set) {
    const out = h('output', ''), show = () => { out.textContent = decibels(get()) + ' dB'; };
    const input = h('input', { type: 'range', min: 0, max: 2, step: 0.01, value: Math.sqrt(get()), 'aria-label': label, title: 'Double-click for 0 dB',
      oninput: () => { set(input.value ** 2); show(); this.remember(); }, ondblclick: () => { input.value = 1; input.dispatchEvent(new Event('input')); } });
    show();
    return h('div.knob', h('span', label, out), input);
  }
  pushMix(key) { const m = this.ch(key); engine.setMix(key, { volume: m.volume, mute: m.mute, solo: m.solo, panValue: m.pan }); }
  channelRow(g) {
    const m = this.ch(g.key), t = this.chosen(g), v = { color: g.member.color };
    const mixed = () => { this.pushMix(g.key); this.remember(); };
    const panText = () => Math.abs(m.pan) < 0.02 ? 'C' : `${m.pan < 0 ? 'L' : 'R'}${Math.round(Math.abs(m.pan) * 100)}`, panOut = h('output', panText());
    const pan = h('input', { type: 'range', min: -1, max: 1, step: 0.02, value: m.pan, 'aria-label': 'Pan', title: 'Double-click for center',
      oninput: () => { m.pan = +pan.value; panOut.textContent = panText(); mixed(); }, ondblclick: () => { pan.value = 0; pan.dispatchEvent(new Event('input')); } });
    const light = (cls, prop, label) => {
      const b = h('button.' + cls, { 'aria-pressed': m[prop], 'aria-label': label, title: label, onclick: () => { m[prop] = !m[prop]; b.setAttribute('aria-pressed', m[prop]); mixed(); } }, cls.toUpperCase());
      return b;
    };
    const version = h('select', { 'aria-label': `${g.name}: version`, value: m.on ? t.id : '', onchange: () => {
      m.on = !!version.value;
      if (m.on) m.version = version.value === g.versions[0].id ? null : version.value; // null follows the newest version
      this.remember();
      this.build();
    } }, g.versions.map(x => h('option', { value: x.id }, [`v${x.version}`, shortDate(x.createdAt), x.shift && !x.fixed && `in ${keyAt(this.song.key, x.shift)}`, x.bpm && x.bpm !== this.song.bpm && `${x.bpm} BPM`].filter(Boolean).join(', '))), h('option', { value: '' }, 'Off'));
    v.canvas = this.timeline.addLayer(h('canvas.layer'));
    v.msg = h('div.msg', m.on ? 'Loading…' : 'Off');
    v.head = h('div.head');
    v.wave = this.timeline.attach(h('div.wave', v.canvas, v.msg, v.head));
    this.views.set(g.key, v);
    return h('div.ch' + (m.on ? '' : '.off'),
      h('div.strip', { color: g.member.color, title: t.notes || '' }, h('span.part', g.name), h('button', { 'aria-label': `${g.name}: track options`, onclick: () => this.trackDialog(g, t) }, '⋯'), version), v.wave,
      h('div.faders', light('m', 'mute', 'Mute'), light('s', 'solo', 'Solo'), this.fader('Volume', () => m.volume, x => { m.volume = x; mixed(); }), h('div.knob', h('span', 'Pan', panOut), pan)));
  }
  mixList() {
    const use = x => {
      const { mix, added, gone } = openMix(x.settings, this.groups);
      this.mix = { ...DEFAULT_MIX, click: this.song.click, ...mix };
      this.remember();
      this.build();
      toast([`Mix “${x.name}” loaded.`, added.length && `Newer than the mix, so switched off: ${added.join('; ')}.`, gone.length && `Its version was deleted, the newest one plays instead: ${gone.join('; ')}.`].filter(Boolean).join(' '));
    };
    const remove = async (x, b) => {
      if (await ask(`Delete mix “${x.name}”?`, 'The tracks stay.', 'Delete mix') && await busy(b, '…', () => save('deleteMix', { songId: this.song.id, id: x.id }))) songUpdated();
    };
    return [h('p.dim', 'Volume, pan and versions are remembered on this device. Save a mix to share it with the band. It keeps exactly these versions of the tracks, also when newer ones are added.'),
      this.song.mixes.length > 0 && h('div.mixes', this.song.mixes.map(x => h('span', h('button', { onclick: () => use(x) }, x.name, h('small.dim', member(x.memberId).name)), h('button', { 'aria-label': `Delete mix ${x.name}`, onclick: e => remove(x, e.currentTarget) }, '×')))),
      h('div', h('button', { onclick: () => this.saveMix() }, 'Save this mix'))];
  }
  saveMix() {
    const name = h('input', { required: true, maxLength: 60, placeholder: `Without ${instrumentsOf(member(S.me))[0]?.toLowerCase() || 'me'}` }), btn = h('button.primary', 'Save mix');
    const d = dialog(h('form', { onsubmit: async e => {
      e.preventDefault();
      if (await busy(btn, 'Saving…', () => save('saveMix', { songId: this.song.id, arrangementId: this.song.arrangement.id, memberId: S.me, name: name.value, settings: exactMix(this.mix, this.groups, g => this.chosen(g)) }))) { d.close(); songUpdated(); }
    } }, h('h2', 'Save this mix'), field('Name', name), h('div.end', h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), btn)));
  }
  howTo() {
    const { listenBars, readyBars } = countIn(this.song), bars = n => n === 1 ? 'one bar' : `${n} bars`;
    const steps = this.song.countBars ? [
      listenBars > 0 && `Listen to ${bars(listenBars)} of click.`,
      `Clap on all ${this.song.beats} clicks of the ${listenBars ? 'next' : 'first'} bar. The claps line your track up with the others.`,
      readyBars > 0 ? `Let ${bars(readyBars)} go by, then play your part.` : 'Play your part from the next bar.'
    ] : ['This song has no count-in. Add one in Details, so that you can clap along and the app can line your track up.'];
    return h('section', h('h2', 'How to record your part'), h('ol.how', h('li', 'Put on headphones, so the other tracks do not get into your recording.'), h('li', 'On your phone, open this song and press Record. Or film with the camera.'), h('li', 'Here, on the computer or tablet you listen to, press Play for recording. The screen shows what to do next.'), steps.filter(Boolean).map(s => h('li', s)), h('li', 'On the phone press Stop, listen and save. A video from the camera goes in with Add track.')),
      h('div', this.recordBtn = h('button', { onclick: () => {
        engine.stop();
        engine.setLoop(null);
        this.flushKey(); // the phone with the recording has to know the key and the tempo
        this.flushTempo();
        if (this.mix.click === 'off' && this.song.countBars) { this.mix.click = 'count'; this.applyMix(); this.remember(); }
        engine.position = 0;
        scrollTo({ top: 0 });
        this.toggle();
        this.recording = true;
        this.chords.view.show(true);
      } }, 'Play for recording')));
  }

  // ---- sound ----
  applyMix() {
    this.setHome();
    if (!this.song.countBars && this.mix.click === 'count') this.mix.click = 'off';
    engine.setMaster(this.mix.master);
    engine.setClickVolume(this.mix.clickVolume);
    const next = { mode: this.mix.click, bpm: this.song.bpm, beats: this.song.beats, countBars: this.song.countBars, accent: this.chords.grid.downbeat };
    if (Object.keys(next).some(k => engine.click[k] !== next[k])) engine.setClick(next);
    this.setTempo(this.tempo, false);
    this.setTranspose(this.transpose, false);
    for (const b of this.clickSeg.children) b.setAttribute('aria-pressed', b.value === this.mix.click);
  }
  /** Beats per minute that are heard: everybody has an own tempo, or the one of the song. */
  get heardTempo() { return this.tempo || this.song.bpm; }
  /** Key and tempo for somebody who is about to record. */
  get playedIn() { return [`${this.heardTempo} BPM`, this.song.key && keyAt(this.song.key, this.transpose)].filter(Boolean).join(', '); }
  /** bpm: null for the tempo of the song. Kept in the band's database like the key. The recordings and the click follow it. */
  setTempo(bpm, store = true) {
    const { song } = this, heard = bpm ? Math.min(song.bpm * 1.5, Math.max(song.bpm / 2, bpm)) : song.bpm, own = heard !== song.bpm;
    this.tempo = own ? heard : null;
    this.rateInput.value = heard;
    this.tempoText.textContent = `${heard} BPM`;
    this.clickTempo.textContent = `${heard} BPM`;
    this.tempoText.classList.toggle('moved', own);
    this.tempoBack.textContent = `Back to ${song.bpm}`;
    this.tempoBack.style.visibility = own ? '' : 'hidden';
    this.recordBtn.textContent = `Play for recording, ${this.playedIn}`;
    this.paintTransport();
    clearTimeout(this.rateTimer);
    const rate = heard / song.bpm;
    if (engine.playing) this.rateTimer = setTimeout(() => engine.setRate(rate), 120); else engine.setRate(rate); // every change restarts the sound
    if (!store) return;
    this.tempoUnsaved = true;
    clearTimeout(this.tempoTimer);
    this.tempoTimer = setTimeout(() => this.flushTempo(), 1200);
  }
  async flushTempo() {
    if (!this.tempoUnsaved) return;
    const bpm = this.tempo;
    try { await save('saveTempo', { songId: this.song.id, memberId: S.me, bpm }); if (this.tempo === bpm) this.tempoUnsaved = false; } catch (e) { toast(`Your tempo was not saved. ${e.message}`, true); }
  }
  /** Field for the tempo a track was played at. read() gives null when it makes no sense. */
  tempoInput(value) {
    const { song } = this, input = h('input', { type: 'number', min: 15, max: 450, step: 'any', value, required: true, inputMode: 'decimal', oninput: () => show() }), hint = h('p.warn', { role: 'status' });
    const read = () => +input.value >= 15 && +input.value <= 450 ? +input.value : null;
    const show = () => { const bpm = read(), far = bpm && Math.abs(song.bpm / bpm - 1) > 0.15; hint.hidden = !far; hint.textContent = far ? `The song is at ${song.bpm} BPM, so this recording will be stretched a lot. That can be heard, most of all on voice, saxophone and drums.` : ''; };
    show();
    return { input, hint, read, set: v => { input.value = v; show(); } };
  }
  /** The key this person hears. It is kept in the band's database, so a phone knows what was chosen on the computer. */
  setTranspose(n, store = true) {
    n = this.transpose = Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, n));
    this.keyList.replaceChildren(...keyChoices(this.song.key, n).map(([value, label]) => h('option', { value: String(value) }, label)));
    this.keyList.value = String(n);
    this.keyList.classList.toggle('moved', n !== 0);
    if (this.chords.keyShown !== n) { this.chords.keyShown = n; this.chords.paintKey(); }
    this.recordBtn.textContent = `Play for recording, ${this.playedIn}`;
    this.keyDown.disabled = n <= -MAX_SHIFT;
    this.keyUp.disabled = n >= MAX_SHIFT;
    clearTimeout(this.pitchTimer);
    if (engine.playing) this.pitchTimer = setTimeout(() => engine.setTranspose(n), 200); else engine.setTranspose(n);
    if (!store) return;
    this.keyUnsaved = true;
    clearTimeout(this.keyTimer);
    this.keyTimer = setTimeout(() => this.flushKey(), 1200);
  }
  async flushKey() {
    if (!this.keyUnsaved) return;
    const shift = this.transpose;
    try { await save('saveKey', { songId: this.song.id, memberId: S.me, shift }); if (this.transpose === shift) this.keyUnsaved = false; } catch (e) { toast(`Your key was not saved. ${e.message}`, true); }
  }
  keySelect(value) {
    return h('select', { value: String(value) }, keyChoices(this.song.key, value).map(([n, label]) => h('option', { value: String(n) }, label)));
  }
  load() {
    const on = this.groups.filter(g => this.ch(g.key).on), keys = new Set(on.map(g => g.key)), files = new Set(on.map(g => this.chosen(g).fileId));
    for (const key of [...engine.channels.keys()]) if (!keys.has(key)) engine.removeChannel(key);
    for (const id of [...decoded.keys()]) if (!files.has(id)) decoded.delete(id); // phones have little memory
    for (const g of on) this.loadChannel(g);
  }
  async loadChannel(g) {
    const t = this.chosen(g), current = () => page === this && this.groups.includes(g) && this.ch(g.key).on, view = this.views.get(g.key);
    try {
      let job = decoded.get(t.fileId);
      if (!job) {
        job = api.getAudio(t.fileId).then(b => b.arrayBuffer()).then(b => ctx.decodeAudioData(b));
        decoded.set(t.fileId, job);
        job.catch(() => decoded.delete(t.fileId));
      }
      const [buffer, delay] = await Promise.all([job, mp3Delay()]);
      if (!current()) return;
      const old = engine.channels.get(g.key);
      const next = { buffer, delay, shift: t.shift || 0, fixed: !!t.fixed, ...placeInSong(this.song, t) };
      if (!old || Object.keys(next).some(k => old[k] !== next[k])) engine.setChannel(g.key, next);
      this.pushMix(g.key);
      view.msg.textContent = '';
      this.paintWaves();
    } catch (e) {
      console.error(e);
      if (current()) view.msg.replaceChildren(h('button', { onclick: ev => { ev.stopPropagation(); view.msg.textContent = 'Loading…'; this.loadChannel(g); } }, 'Not loaded, try again'));
    }
  }
  toggle() {
    ctx.resume(); // must happen inside the tap itself, or phones keep the sound off
    if (this.recording) this.chords.view.show(false); // stopped during the count-in: back to the page
    this.recording = false;
    if (engine.playing) { engine.stop(); this.lock?.release(); this.lock = null; } else {
      engine.play().then(() => page === this && this.paintTransport());
      navigator.wakeLock?.request('screen').then(l => { this.lock?.release(); this.lock = l; }).catch(() => {});
    }
    this.paintTransport();
  }
  tempoHint() { if (engine.playing) toast('Press Stop to change the tempo.'); }
  seek(t) { engine.seek(t); this.timeline.reveal(t); this.paintHead(); }
  setLoop(l) { this.pending = null; engine.setLoop(l); this.paintTransport(); this.timeline.repaint(); }
  pickLoop() {
    this.timeline.selecting = !this.timeline.selecting;
    this.root.classList.toggle('picking', this.timeline.selecting);
    if (this.timeline.selecting) toast('Drag across the bars you want to repeat.');
    this.paintTransport();
  }
  select(range) { this.root.classList.remove('picking'); if (range) this.setLoop(range); else this.paintTransport(); }
  drafted(range) { if (range?.a === this.draft?.a && range?.b === this.draft?.b) return; this.draft = range; this.timeline.repaint(); }
  mark(side) {
    const n = { ...(engine.loop || this.pending), [side]: engine.heard() };
    if (n.b - n.a > 0.25) return this.setLoop({ a: n.a, b: n.b });
    this.setLoop(null);
    this.pending = { [side]: n[side] };
    toast(side === 'a' ? 'Loop start set. Press B where it ends.' : 'Loop end set. Press A where it starts.');
    this.paintTransport();
  }

  // ---- drawing ----
  paintTransport() {
    const on = this.shown = engine.playing, [pick, a, b, clear] = this.loopBtns.children, l = engine.loop || this.pending || {};
    this.playBtn.classList.toggle('on', on);
    this.rateInput.disabled = this.tempoBack.disabled = on; // a new tempo would restart the sound in the middle of a phrase
    this.tempoDown.disabled = on || this.heardTempo <= +this.rateInput.min;
    this.tempoUp.disabled = on || this.heardTempo >= +this.rateInput.max;
    this.playBtn.textContent = on ? '■' : '▶︎';
    this.playBtn.setAttribute('aria-label', on ? 'Stop' : 'Play');
    pick.setAttribute('aria-pressed', !!this.timeline.selecting);
    a.setAttribute('aria-pressed', l.a !== undefined);
    b.setAttribute('aria-pressed', l.b !== undefined);
    clear.disabled = l.a === undefined && l.b === undefined;
  }
  paintHead() {
    if (this.shown !== engine.playing) this.paintTransport();
    this.placeHeads();
    if (this.recording && engine.playing && engine.heard() > this.musicStart + 2 * this.beat) this.recording = false; // the count-in is over, the screen stays
    this.chords.update(engine.heard(), engine.playing, this.recording);
    const t = engine.heard(), beatNo = Math.floor(t / this.beat + 1e-3), pos = this.chords.grid.posOf(t) + 1e-4, bar = t < this.musicStart - 1e-4 ? 0 : Math.floor(pos) + 1, beatInBar = Math.floor((pos - Math.floor(pos)) * this.chords.grid.beatsAt(pos) + 1e-3) + 1;
    const now = this.chords.tempo.empty ? '' : `, ${Math.round(this.chords.tempo.tempoAt(t) * this.heardTempo / this.song.bpm)} BPM`; // with tempo marks: what is played right now
    const a = clock(t), b = bar < 1 ? `Count-in${now}` : `Bar ${bar}, beat ${beatInBar}${now}`;
    if (this.clockText.textContent !== a) this.clockText.textContent = a;
    if (this.barText.textContent !== b) this.barText.textContent = b;
  }
  paintWaves() {
    if (page !== this) return;
    this.miniSlot.replaceChildren(this.timeline.overview((this.chords.harmony?.blocks || []).map(b => ({ at: this.timeOf(b.at), length: this.timeOf(b.at + b.length) - this.timeOf(b.at), color: this.chords.colorOf(b) }))));
    this.miniSlot.hidden = this.timeline.last === 0;
    this.chords.placeStrip(this.timeline.seconds);
    this.timeline.repaint();
  }
  /** The timeline moved: place everything that is not painted on its canvases. */
  moved(view, seconds, width) {
    this.windowMoved = { view, seconds, width };
    this.chords.moveStrip(view, seconds, width);
    this.placeHeads();
  }
  placeHeads() {
    if (!this.windowMoved) return;
    const { view, seconds, width } = this.windowMoved, at = (engine.heard() - view) / seconds, seen = at >= -0.001 && at <= 1, x = `translateX(${at * width}px)`;
    for (const head of [this.rulerHead, ...[...this.views.values()].map(v => v.head)]) { head.style.transform = x; head.style.opacity = seen ? 1 : 0; }
  }
  /** Paints the ruler and the waveforms from song time `from` on, across the whole width of their canvases. */
  draw(from, seconds) {
    if (page !== this) return;
    this.paintRuler(from, seconds);
    for (const [key, v] of this.views) {
      const c = engine.channels.get(key), box = sizeCanvas(v.canvas);
      if (!c || !this.ch(key).on) continue;
      const at = t => (engine.map.toReal(t) - c.offset) * c.speed + c.delay; // song time to the time in the recording
      drawWave(box, c.buffer, from, from + seconds, cssColor(v.color), (c.cut - c.offset) * c.speed + c.delay, at);
    }
  }
  paintRuler(from, seconds) {
    const { c, w, h: height, dpr } = sizeCanvas(this.rulerCanvas), x = t => (t - from) / seconds * w, size = t => t / seconds * w, l = this.draft || engine.loop;
    c.fillStyle = '#2c3135';
    c.fillRect(x(0), 0, size(this.musicStart), height);
    if (this.song.countBars) {
      const { clapStart, bar } = countIn(this.song), width = size(bar);
      c.fillStyle = '#4a5259';
      c.fillRect(x(clapStart), 0, width, height);
      c.font = `600 ${13 * dpr}px "Sofia Sans Condensed", sans-serif`;
      c.textBaseline = 'middle';
      c.fillStyle = '#eceff1';
      if (c.measureText('clap').width + 4 * dpr < width) c.fillText('clap', x(clapStart) + (width - c.measureText('clap').width) / 2, height / 2);
    }
    if (l) {
      c.fillStyle = '#f3d33c44';
      c.fillRect(x(l.a), 0, x(l.b) - x(l.a), height);
      c.fillStyle = '#f3d33c';
      c.fillRect(x(l.a), 0, 2 * dpr, height);
      c.fillRect(x(l.b) - 2 * dpr, 0, 2 * dpr, height);
    }
    let every = 1;
    while (size(this.bar * every) < 34 * dpr) every *= 2;
    c.font = `600 ${14 * dpr}px "Sofia Sans Condensed", sans-serif`;
    c.textBaseline = 'middle';
    // Count-in bars have the beats of the song; the bars of the music can have others.
    const barAt = k => k < this.song.countBars ? k * this.bar : this.timeOf(k - this.song.countBars), end = Math.min(this.span, from + seconds);
    for (let k = Math.max(0, Math.floor(from / this.bar) - 1); barAt(k) < end; k++) {
      if (barAt(k + 1) < from) continue;
      const no = k - this.song.countBars, main = no >= 0 && no % every === 0, at = Math.round(x(barAt(k)));
      c.fillStyle = main ? '#a3adb4' : '#59626a';
      if (main || size(this.bar) > 5 * dpr) c.fillRect(at, main ? 0 : height * 0.65, dpr, height);
      if (main) c.fillText(no + 1, at + 5 * dpr, height / 2);
    }
  }

  // ---- tracks ----
  align(trackId, message) {
    const g = this.groups.find(x => x.versions.some(t => t.id === trackId)), t = g?.versions.find(x => x.id === trackId);
    if (!g || !engine.channels.get(g.key) || this.chosen(g).id !== trackId) return toast('Wait until the track is loaded.', true);
    const others = this.groups.filter(x => x !== g && engine.channels.get(x.key)).map(x => ({ key: x.key, label: x.name, color: x.member.color }));
    openAlign({ engine, ctx, song: this.song, bpm: t.bpm || this.song.bpm, key: g.key, color: g.member.color, name: `${g.name} v${t.version}`, others, message,
      onsave: async ({ offset, cut }) => { await save('saveTrack', { songId: this.song.id, id: t.id, offset, cut }); songUpdated(); } });
    this.paintTransport();
  }
  fixedCheck(input) { return h('label.check', input, h('span', 'Do not transpose', h('span.dim.small', { style: 'display:block' }, 'For drums and percussion: they sound the same in every key.'))); }
  trackDialog(g, t) {
    const notes = h('textarea', { value: t.notes, maxLength: 500, placeholder: 'Second take, quieter solo…' }), title = `${g.name} v${t.version}`;
    const download = e => busy(e.currentTarget, 'Preparing…', async () => {
      const a = h('a', { href: URL.createObjectURL(await api.getAudio(t.fileId)), download: `${this.song.title} - ${g.part} - ${g.member.name} v${t.version}.mp3` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    });
    const remove = async b => {
      if (!await ask(`Delete ${title}?`, 'It will disappear for everybody. The file goes to the trash on Google Drive, where it stays for 30 days.', 'Delete track')) return;
      if (await busy(b, 'Deleting…', () => save('deleteTrack', { songId: this.song.id, id: t.id }))) { d.close(); songUpdated(); }
    };
    const key = this.keySelect(t.shift || 0), fixed = h('input', { type: 'checkbox', checked: !!t.fixed }), was = t.bpm || this.song.bpm, tempo = this.tempoInput(was);

    const btn = h('button.primary', { onclick: async () => {
      const bpm = tempo.read();
      if (!bpm) return;
      // At another tempo the count-in has another length, so the place of the recording moves with it.
      const a = placeByClaps({ ...this.song, bpm: was }, 0), b = placeByClaps({ ...this.song, bpm }, 0), place = bpm === was ? {} : { bpm, offset: t.offset + b.offset - a.offset, cut: t.cut ? Math.max(0, t.cut + b.cut - a.cut) : 0 };
      if (await busy(btn, 'Saving…', () => save('saveTrack', { songId: this.song.id, id: t.id, notes: notes.value, shift: +key.value, fixed: fixed.checked, ...place }))) { d.close(); songUpdated(); }
    } }, 'Save');
    const from = this.song.arrangements.length > 1 && t.arrangementId !== this.song.arrangement.id && this.song.arrangements.find(a => a.id === t.arrangementId);
    const d = dialog(h('div.body', h('h2', title), h('p.dim', `Added ${shortDate(t.createdAt)}, ${clock(t.duration)} long`, from ? `. Recorded to “${from.name}”, whose bars are the same as far as it plays.` : ''),
      h('div.row', h('button', { onclick: () => { d.close(); this.align(t.id); } }, 'Line up with the others'), h('button', { onclick: download }, 'Download MP3')), h('div.two', field('Recorded in', key), field('Recorded at, BPM', tempo.input)), tempo.hint, this.fixedCheck(fixed), field('Note', notes),
      h('div.end', h('button.quiet.danger.left', { onclick: e => remove(e.currentTarget) }, 'Delete track'), h('button', { onclick: () => d.close() }, 'Close'), btn)));
  }
  /** The microphone of this phone, while another device plays the song. What comes out goes on as a track, like a file. */
  record() {
    engine.stop();
    this.paintTransport();
    let rec = null;
    const info = h('p.recinfo'), time = h('div.rectime.num', '0:00'), bar = h('i'), note = h('p.dim', { role: 'status' }), err = h('p.error', { role: 'alert' });
    const describe = () => { const p = page || this; info.textContent = [instrumentsOf(member(S.me))[0], p.playedIn, p.song.arrangements.length > 1 && p.song.arrangement.name].filter(Boolean).join(' · '); };
    const say = (text, bad = false) => { note.textContent = text; note.className = bad ? 'warn' : 'dim'; };
    const ready = 'Listen on another device, with headphones. Start here first, then press Play for recording there, clap and play.';
    const btn = h('button.recbtn', { type: 'button', onclick: () => rec ? stop() : start() }, 'Record'), cancel = h('button', { type: 'button', onclick: () => d.close() }, 'Cancel');
    const start = async () => {
      err.textContent = '';
      await busy(btn, 'Opening the microphone…', async () => { try { rec = await Recorder.start({ onlost: (text, over) => { say(text, true); if (over) stop(text); } }); } catch (e) { err.textContent = e.message; } });
      if (!rec) return;
      if (!d.isConnected) { rec.stop(); return; }
      cancel.disabled = true;
      btn.textContent = 'Stop';
      btn.classList.add('on');
      const { noiseSuppression, autoGainControl } = rec.facts.processing;
      if (noiseSuppression || autoGainControl) say('This phone evens out the sound and would not switch that off. If long notes swell or fade, use the camera and Add track instead.', true);
      else say('Recording. Keep the screen on and stay on this page.');
      const frame = () => {
        if (!rec) return;
        const p = rec.level();
        bar.style.transform = `scaleX(${Math.min(1, Math.max(0, 1 + 20 * Math.log10(p + 1e-6) / 54))})`;
        bar.className = p > 0.98 ? 'hot' : '';
        time.textContent = clock(rec.seconds);
        requestAnimationFrame(frame);
      };
      frame();
    };
    const stop = async (lost = '') => {
      const r = rec;
      if (!r) return;
      rec = null;
      bar.style.transform = '';
      btn.classList.remove('on');
      await busy(btn, 'Reading the recording…', async () => {
        try {
          const file = await r.stop(), sound = await importRecording(file);
          d.close();
          (page || this).upload({ file, ...sound, loud: r.peak > 0.995 });
          if (lost) toast(lost, true);
        } catch (e) { console.error(e); err.textContent = e.message; }
      });
      btn.textContent = 'Record';
      cancel.disabled = false;
    };
    const d = dialog(h('div.body', h('h2', 'Record your part'), info, time, h('div.level', bar), btn, note, err, h('div.end', cancel)));
    d.addEventListener('cancel', e => { if (rec) e.preventDefault(); });
    say(ready);
    describe();
    // The tempo and the key may have been changed a moment ago on the device that plays.
    api.call('state').then(fresh => { if (rec || !d.isConnected || fresh.rev === S.db.rev) return; S.db = fresh; songUpdated(); describe(); }).catch(() => {});
  }
  /** take: { file, channels, duration, loud }, just recorded here. Without one a file is chosen. */
  upload(take = null) {
    const { song } = this;
    const file = h('input', { type: 'file', accept: 'audio/*,video/*,.m4a,.mp3,.wav,.aac,.flac,.ogg,.mp4,.mov,.webm', required: !take });
    const firstOf = id => instrumentsOf(member(id))[0] || '', choices = h('div.choices');
    const part = h('input', { value: firstOf(S.me), required: true, maxLength: 40, list: 'parts' });
    const tempoOf = id => id === S.me ? this.heardTempo : song.tempos?.[id] || song.bpm, tempo = this.tempoInput(tempoOf(S.me));
    const key = this.keySelect(this.transpose), fixed = h('input', { type: 'checkbox', checked: DRUMS.test(part.value) });
    part.addEventListener('change', () => { fixed.checked = DRUMS.test(part.value); });
    const who = h('select', { value: S.me, onchange: () => { part.value = firstOf(who.value); offer(); fixed.checked = DRUMS.test(part.value); key.value = String(who.value === S.me ? this.transpose : song.keys?.[who.value] || 0); tempo.set(tempoOf(who.value)); } }, S.db.members.map(m => h('option', { value: m.id }, m.name)));
    const parts = [...new Set([...S.db.members.flatMap(instrumentsOf), ...S.db.songs.flatMap(s => s.tracks.map(t => t.part))])].filter(Boolean);
    const stereo = h('input', { type: 'checkbox' }), notes = h('input', { maxLength: 500 });
    const stage = h('p.dim', { role: 'status' }), bar = h('progress', { max: 1, hidden: true }), err = h('p.error', { role: 'alert' });
    const btn = h('button.primary', take ? 'Save' : 'Add track'), cancel = h('button', { type: 'button', onclick: () => leave() }, take ? 'Discard' : 'Cancel');
    // Somebody who plays several instruments picks one with a press.
    const offer = () => {
      const plays = instrumentsOf(member(who.value));
      choices.replaceChildren(...(plays.length > 1 ? plays.map(i => h('button', { type: 'button', 'aria-pressed': part.value === i, onclick: () => { part.value = i; part.dispatchEvent(new Event('change')); } }, i)) : []));
    };
    part.addEventListener('change', offer);
    offer();
    let working = false, saved = false;
    // A take that was just recorded can be heard with the others before it is kept.
    const review = take && this.review(take, { tempo, key, fixed, who, part, again: () => { saved = true; d.close(); this.record(); } });
    const leave = async () => { if (!take || await ask('Discard this recording?', 'It is not saved anywhere yet.', 'Discard')) { saved = true; d.close(); } };
    const unload = e => { if (take && !saved) e.preventDefault(); };
    addEventListener('beforeunload', unload);

    const run = async () => {
      const bpm = tempo.read(), played = { ...song, bpm };
      if (!bpm) throw new Error('Write the tempo of the recording: a number between 15 and 450.');
      review?.stop();
      const rec = take ? { channels: take.channels.map(c => c.slice()), duration: take.duration } : await importRecording(file.files[0], { stereo: stereo.checked, onStage: s => { stage.textContent = s; } });
      const clap = song.countBars ? findClaps(rec.channels[0], bpm, song.beats) : null;
      const { offset, cut } = clap === null ? { offset: 0, cut: 0 } : placeByClaps(played, clap.start); // the claps themselves stay silent in the mix
      normalize(rec.channels, clap === null ? 0 : cut - offset);
      stage.textContent = 'Making a small MP3…';
      const mp3 = await encodeMp3(rec.channels, p => { bar.value = p; });
      bar.removeAttribute('value');
      stage.textContent = 'Saving to Google Drive…';
      const r = await save('addTrack', { songId: song.id, arrangementId: song.arrangement.id, memberId: who.value, part: part.value, notes: notes.value, stereo: stereo.checked, shift: +key.value, fixed: fixed.checked, duration: rec.duration, bpm, offset, cut, data: await api.blobToBase64(mp3) });
      await api.rememberAudio(r.fileId, mp3);
      saved = true;
      d.close();
      if (page !== this) return toast('Track added');
      const t = S.db.songs.find(s => s.id === song.id).tracks.find(x => x.id === r.trackId);
      Object.assign(this.ch(`${t.memberId}|${t.part}`), { on: true, version: null });
      this.remember();
      songUpdated();
      await this.loadChannel(this.groups.find(g => g.versions.includes(t)));
      this.align(t.id, clap !== null ? clapsFound(clap, bpm) : `No claps found at ${bpm} BPM. If you played at another tempo, close this window and correct it under ⋯. Otherwise drag your track (the lower one) until your claps stand in the marked bar.`);
    };
    const d = dialog(h('form', { onsubmit: async e => {
      e.preventDefault();
      if (working) return;
      working = btn.disabled = cancel.disabled = true;
      err.textContent = '';
      bar.hidden = false;
      bar.removeAttribute('value');
      try { await run(); } catch (ex) { console.error(ex); err.textContent = ex.message; stage.textContent = ''; bar.hidden = true; } finally { working = btn.disabled = cancel.disabled = false; }
    } }, h('h2', take ? 'Your recording' : 'Add track'), take ? review.el : field('Audio or video file', file), h('div.two', field('Who is playing', who), field('Part', part)), choices, h('datalist', { id: 'parts' }, parts.map(value => h('option', { value }))), h('div.two', field('Recorded in', key), field('Recorded at, BPM', tempo.input)), tempo.hint, this.fixedCheck(fixed), field('Note', notes),
    !take && h('label.check', stereo, h('span', 'Keep stereo', h('span.dim.small', { style: 'display:block' }, 'For a backing track or a full mix. One voice or instrument is better without it.'))), stage, bar, err, h('div.end', cancel, btn)), { onclose: () => { removeEventListener('beforeunload', unload); review?.close(); } });
    d.addEventListener('cancel', e => { if (working || take) e.preventDefault(); if (take && !working) leave(); });
  }
  /** Lets a new recording be heard with the other tracks, at the place its claps give it. */
  review(take, { tempo, key, fixed, who, part, again }) {
    const { song } = this, line = h('p', { role: 'status' }), listen = h('button.primary', { type: 'button' }), old = () => `${who.value}|${part.value}`;
    let muted = null, open = true;
    const find = () => {
      const bpm = tempo.read(), clap = bpm && song.countBars ? findClaps(take.channels[0], bpm, song.beats) : null;
      line.className = clap ? 'good' : 'warn';
      line.textContent = [clap ? `${clock(take.duration)} long, claps found.` : `${clock(take.duration)} long. No claps found${bpm ? ` at ${bpm} BPM` : ''}: you can still save it and line it up by hand.`, take.loud && 'It is too loud in places: move the phone away from the instrument.'].filter(Boolean).join(' ');
      return { bpm: bpm || song.bpm, clap };
    };
    const stop = () => { if (engine.playing) engine.stop(); };
    listen.addEventListener('click', () => {
      if (engine.playing) return engine.stop();
      ctx.resume();
      const { bpm, clap } = find(), at = clap ? placeByClaps({ ...song, bpm }, clap.start) : { offset: 0, cut: 0 }, pcm = [take.channels[0].slice()];
      normalize(pcm, clap ? at.cut - at.offset : 0);
      const buffer = ctx.createBuffer(1, pcm[0].length, 44100);
      buffer.copyToChannel(pcm[0], 0);
      if (muted) this.pushMix(muted);
      muted = engine.channels.has(old()) ? old() : null; // the version before would play the same part
      if (muted) engine.setMix(muted, { mute: true });
      engine.setChannel('take', { buffer, delay: 0, shift: +key.value, fixed: fixed.checked, ...placeInSong(song, { ...at, bpm }) });
      engine.setMix('take', { solo: [...engine.channels.values()].some(c => c.solo), volume: 1 });
      engine.setLoop(null);
      engine.position = clap ? Math.max(0, this.musicStart - this.bar) : 0;
      engine.play();
    });
    tempo.input.addEventListener('change', () => { stop(); find(); });
    const label = () => { if (!open) return; listen.textContent = engine.playing ? 'Stop' : 'Listen with the others'; requestAnimationFrame(label); };
    label();
    find();
    const keep = () => { const a = h('a', { href: URL.createObjectURL(take.file), download: `${song.title} - ${part.value}.${take.file.name.split('.').pop()}` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
    const el = h('div.review', line, h('div.row', listen, h('button', { type: 'button', onclick: async () => { stop(); if (await ask('Record again?', 'This recording will be gone.', 'Record again')) again(); } }, 'Record again'), h('button.quiet', { type: 'button', onclick: keep }, 'Save the file')));
    return { el, stop, close: () => { open = false; stop(); engine.removeChannel('take'); if (muted && page === this && engine.channels.has(muted)) this.pushMix(muted); engine.position = engine.home; } };
  }
}
