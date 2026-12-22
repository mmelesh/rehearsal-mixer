import { h, dialog, busy, sizeCanvas, drawWave, cssColor, clock } from './ui.js';
import { findClaps } from './audiofile.js';
import { countIn, placeByClaps } from './countin.js';

export function clapsFound(claps, bpm) {
  const off = Math.abs(claps.bpm / bpm - 1) > 0.005 ? ` You clapped a little ${claps.bpm > bpm ? 'faster' : 'slower'} than the click (about ${Math.round(claps.bpm)} instead of ${bpm} BPM), so your first clap counts.` : '';
  return `Found your claps ${claps.hits[0].toFixed(1)} seconds into the recording and put them in the marked bar.${off} Press Play to check.`;
}

/**
 * Window for sliding one track against the click and another track. Changes are heard at once and kept only after Save.
 * bpm: the tempo the track was played at. Here everything is in the time of the song; onsave gets the place in the time of the track.
 */
export function openAlign({ engine, ctx, song, bpm, key, color, name, others, message, onsave }) {
  const ch = engine.channels.get(key), { speed } = ch, before = { offset: ch.offset, cut: ch.cut }, { beat, clapStart, bar, musicStart } = countIn(song);
  const MAX = 30, MIN = 0.25; // seconds visible at the two ends of the zoom slider
  let { offset, cut } = ch, left = clapStart - beat, span = Math.max(6, beat * song.beats * 2.5), saved = false, ref = others[0]?.key || '', raf, timer;
  engine.stop();
  engine.setLoop(null);
  // Here only the track and the one it is compared with are heard, at normal speed. The mixer gets its settings back on close.
  const mixer = [...engine.channels].map(([id, c]) => [id, { mute: c.mute, solo: c.solo }]), rate = engine.rate;
  const listen = () => { for (const [id] of mixer) engine.setMix(id, { mute: id !== key && id !== ref, solo: false }); };
  engine.setRate(1);
  listen();

  const refCanvas = h('canvas.ref'), canvas = h('canvas.move', { tabIndex: 0, role: 'application', 'aria-label': 'Your track. Arrow keys move it by 1 millisecond, with Shift by 10.' });
  const info = h('span.num', ''), play = h('button.primary', { onclick: toggle });
  const status = h('p', { role: 'status' }, message || (song.countBars ? 'Drag your track (the lower one) until your claps stand in the marked bar, on the lines 1, 2, 3…' : 'Drag your track (the lower one) until it sits right with the click lines and the other track.'));
  const search = () => { const b = ch.buffer; return findClaps(b.sampleRate === 44100 ? b.getChannelData(0) : resample(b.getChannelData(0), b.sampleRate), bpm, song.beats); };
  const clapped = song.countBars ? search() : null; // the claps in the recording, to show them on the track
  const zoom = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: Math.log(span / MAX) / Math.log(MIN / MAX), 'aria-label': 'Zoom', oninput: () => {
    const mid = left + span / 2;
    span = MAX * (MIN / MAX) ** +zoom.value;
    left = mid - span / 2;
  } });
  const refSelect = h('select', { value: ref, onchange: () => { ref = refSelect.value; listen(); } }, others.map(o => h('option', { value: o.key }, o.label)), h('option', { value: '' }, 'Click only'));
  const cutInput = h('input', { type: 'number', min: 0, step: 'any', value: +cut.toFixed(2), inputMode: 'decimal', onchange: () => { cut = Math.max(0, +cutInput.value || 0); apply(); } });
  const saveBtn = h('button.primary', { onclick: async () => {
    if (await busy(saveBtn, 'Saving…', async () => { await onsave({ offset: offset * speed, cut: cut * speed }); return true; })) { saved = true; d.close(); }
  } }, 'Save position');
  const nudge = ms => h('button', { onclick: () => move(ms / 1000), 'aria-label': `Move ${Math.abs(ms)} milliseconds ${ms > 0 ? 'later' : 'earlier'}` }, `${ms > 0 ? '+' : '−'}${Math.abs(ms)}`);
  const claps = h('button', { onclick: () => {
    left = clapStart - beat;
    if (!clapped) { status.textContent = 'No claps found. Drag the track by hand until your claps stand in the marked bar.'; return; }
    const place = placeByClaps({ ...song, bpm }, clapped.start - ch.delay);
    offset = place.offset / speed;
    if (!cut) { cut = place.cut / speed; cutInput.value = +cut.toFixed(2); } // the claps themselves stay silent in the mix
    status.textContent = clapsFound({ ...clapped, hits: clapped.hits.map(t => t - ch.delay) }, bpm);
    apply();
  } }, 'Put my claps in place');

  const d = dialog(h('div.body', h('h2', `Line up: ${name}`), status,
    h('div.align', refCanvas, canvas),
    h('div.row', play, h('div.nudge', nudge(-100), nudge(-10), nudge(-1), info, nudge(1), nudge(10), nudge(100)), h('label.row.grow.zoom', h('span.dim', 'Zoom'), zoom)),
    h('p.dim.small', 'Minus moves the track earlier, plus moves it later, in milliseconds. Drag the upper picture to look at another place.'),
    h('div.three', h('label.field', 'Compare with', refSelect), h('label.field', 'Silent before, seconds', cutInput), h('div', { style: 'align-self:end' }, claps)),
    h('div.end', h('button', { onclick: () => d.close() }, 'Cancel'), saveBtn)), { wide: true, onclose: () => {
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    engine.stop();
    engine.position = engine.home;
    engine.setRate(rate);
    for (const [id, m] of mixer) engine.setMix(id, m);
    if (!saved && engine.channels.get(key) === ch) engine.setChannel(key, { buffer: ch.buffer, delay: ch.delay, shift: ch.shift, fixed: ch.fixed, speed, ...before });
  } });

  function apply() {
    clearTimeout(timer);
    timer = setTimeout(() => engine.setChannel(key, { buffer: ch.buffer, delay: ch.delay, shift: ch.shift, fixed: ch.fixed, speed, offset, cut }), 60);
  }
  function move(s) { offset += s; apply(); }
  function toggle() {
    ctx.resume();
    if (engine.playing) return engine.stop();
    engine.position = Math.max(0, left);
    engine.play();
  }
  canvas.addEventListener('keydown', e => {
    const s = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (s) { e.preventDefault(); move(s * (e.shiftKey ? 10 : 1) / 1000); }
  });
  for (const [el, fn] of [[canvas, dt => move(dt)], [refCanvas, dt => { left = Math.max(-5, left - dt); }]]) {
    let x = null;
    el.addEventListener('pointerdown', e => { x = e.clientX; el.setPointerCapture(e.pointerId); if (el === refCanvas && engine.playing) engine.stop(); });
    el.addEventListener('pointermove', e => { if (x !== null) { fn((e.clientX - x) / el.clientWidth * span); x = e.clientX; } });
    for (const end of ['pointerup', 'pointercancel']) el.addEventListener(end, () => { x = null; });
  }

  /** The bar in which the claps belong, a number on every beat of it, and the start of the music. */
  function marks({ c, w, h: height, dpr }, labels) {
    const x = t => (t - left) / span * w;
    c.fillStyle = 'rgba(245, 214, 61, .16)';
    c.fillRect(x(clapStart), 0, x(clapStart + bar) - x(clapStart), height);
    c.fillStyle = '#f5d63d';
    for (let k = 0; k < song.beats; k++) c.fillRect(Math.round(x(clapStart + k * beat)) - dpr / 2, 0, 2 * dpr, height);
    c.fillStyle = '#4cc38a';
    c.fillRect(Math.round(x(musicStart)) - dpr / 2, 0, 2 * dpr, height);
    if (!labels) return;
    c.textBaseline = 'top';
    c.font = `700 ${15 * dpr}px "Sofia Sans Condensed", sans-serif`;
    c.textAlign = 'end'; // to the left of its line, where the picture has room also on a phone
    c.fillText('Music starts', x(musicStart) - 6 * dpr, 5 * dpr);
    c.textAlign = 'start';
    c.fillStyle = '#f5d63d';
    if (beat / span * w > 14 * dpr) for (let k = 0; k < song.beats; k++) c.fillText(k + 1, x(clapStart + k * beat) + 6 * dpr, 24 * dpr);
    c.fillText('Claps belong here', x(clapStart) + 6 * dpr, 5 * dpr);
  }
  /** Numbers on the claps that were found in the track. They move with it, onto the numbers above. */
  function ownClaps({ c, w, h: height, dpr }) {
    c.font = `700 ${15 * dpr}px "Sofia Sans Condensed", sans-serif`;
    c.textBaseline = 'middle';
    c.textAlign = 'center';
    clapped.hits.forEach((t, k) => {
      const x = (engine.map.toSong(offset + (t - ch.delay) / speed) - left) / span * w, y = height - 11 * dpr;
      c.fillStyle = '#eceff1';
      c.beginPath(); c.arc(x, y, 9 * dpr, 0, 7); c.fill();
      c.fillStyle = '#0d0f10';
      c.fillText(k + 1, x, y + dpr);
    });
    c.textAlign = 'start';
  }
  function lane(el, c, colorName, off, until) {
    const box = sizeCanvas(el);
    if (beat / span * box.w > 4) {
      for (let k = Math.max(0, Math.ceil(left / beat)); k * beat < left + span; k++) {
        box.c.fillStyle = (engine.click.accent ? engine.click.accent(k) : k % song.beats === 0) ? '#8b969e' : '#3a4147';
        box.c.fillRect(Math.round((k * beat - left) / span * box.w), 0, box.dpr, box.h);
      }
    }
    if (c) { const at = t => (engine.map.toReal(t) - off) * c.speed + c.delay; drawWave(box, c.buffer, left, left + span, cssColor(colorName), (until - off) * c.speed + c.delay, at); }
    if (song.countBars) marks(box, el === refCanvas);
    if (clapped && el === canvas) ownClaps(box);
    if (engine.playing) { box.c.fillStyle = '#eceff1'; box.c.fillRect((engine.heard() - left) / span * box.w, 0, 2 * box.dpr, box.h); }
  }
  (function paint() {
    const t = engine.heard();
    if (engine.playing && (t > left + span * 0.9 || t < left)) left = t - span * 0.1;
    const r = engine.channels.get(ref);
    lane(refCanvas, r, others.find(x => x.key === ref)?.color, r?.offset || 0, r?.cut || 0);
    lane(canvas, ch, color, offset, cut);
    info.textContent = `${offset >= 0 ? '+' : '−'}${Math.abs(offset).toFixed(3)} s`;
    const label = engine.playing ? 'Stop' : `Play from ${clock(left)}`;
    if (play.textContent !== label) play.textContent = label;
    raf = requestAnimationFrame(paint);
  })();
}

function resample(d, rate) {
  const out = new Float32Array(Math.floor(d.length * 44100 / rate));
  for (let i = 0; i < out.length; i++) { const p = i * rate / 44100, k = Math.floor(p), f = p - k; out[i] = d[k] * (1 - f) + (d[k + 1] || 0) * f; }
  return out;
}
