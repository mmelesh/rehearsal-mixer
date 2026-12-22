// A page to try out recording in the browser and to compare it with the camera of the same phone. Nothing leaves the phone.
import { h, $, toast, busy, field, clock, copy, sizeCanvas, drawWave, cssColor } from './ui.js';
import { importRecording, findClaps, RATE } from './audiofile.js';
import { Recorder, loudness, matchGains } from './recorder.js';

const takes = [];
let rec = null, ctx, playing = null, facts = null;

const time = h('div.time', '0:00'), bar = h('i'), note = h('p.dim', { role: 'status' }, 'Make a short try first: play your loudest notes and watch the bar. It should move, but not turn red.');
const button = h('button.recbtn', { onclick: () => rec ? stop() : start() }, 'Record');
const tempo = h('input', { type: 'number', min: 15, max: 450, step: 'any', value: 90, inputMode: 'decimal', onchange: () => { for (const t of takes) t.claps = clapsIn(t.pcm); draw(); } });
const file = h('input', { type: 'file', accept: 'audio/*,video/*,.m4a,.mp3,.wav,.mp4,.mov', onchange: async () => { const f = file.files[0]; if (f) await add(f, 'Camera or file', 'yellow'); file.value = ''; } });
const list = h('section'), about = h('section');
const clapsIn = pcm => +tempo.value >= 15 ? findClaps(pcm, +tempo.value, 4) : null;

$('#app').replaceChildren(h('main.rec', h('h1', 'Recording test'),
  h('p', 'Record the same piece twice, with the camera of this phone and here. Then listen to both. Nothing is uploaded, everything stays on this phone and is gone when you close the page.'),
  h('section.panel', h('h2', '1. Film it with the camera'), h('p.dim', 'Clap four times to the click, then play, as you always do. Put the phone in a place where it can stay. Then choose the video here.'), field('Audio or video file', file)),
  h('section.panel', h('h2', '2. Record the same piece here'), time, h('div.level', bar), button, note),
  h('section.panel', h('h2', '3. Compare'), h('div', { style: 'max-width:220px' }, field('Tempo of the claps, BPM', tempo)), list),
  about));
draw();

async function start() {
  halt();
  await busy(button, 'Opening the microphone…', async () => { rec = await Recorder.start({ onlost: (text, over) => { note.textContent = text; note.className = 'bad'; if (over) stop(true); } }); });
  if (!rec) return;
  facts = rec.facts;
  note.className = 'dim';
  note.textContent = 'Recording. Keep the screen on and stay on this page.';
  button.textContent = 'Stop';
  button.classList.add('on');
  drawFacts();
  (function frame() {
    if (!rec) return;
    const p = rec.level(), db = Math.max(0, 1 + 20 * Math.log10(p + 1e-6) / 54);
    bar.style.transform = `scaleX(${Math.min(1, db)})`;
    bar.className = p > 0.98 ? 'hot' : '';
    time.textContent = clock(rec.seconds);
    requestAnimationFrame(frame);
  })();
}
async function stop(lost = false) {
  const r = rec;
  if (!r) return;
  rec = null;
  bar.style.transform = '';
  button.classList.remove('on');
  const f = await busy(button, 'Reading the recording…', () => r.stop());
  button.textContent = 'Record';
  if (f) await add(f, 'Recorded here', 'cyan', r.peak);
  if (!lost) note.textContent = 'Done. Record again as often as you like.';
}
async function add(f, name, color, live = 0) {
  try {
    const { channels: [pcm], duration } = await importRecording(f);
    let peak = 0, clipped = 0;
    for (const v of pcm) { const a = Math.abs(v); if (a > peak) peak = a; if (a > 0.995) clipped++; }
    const n = takes.filter(t => t.name.startsWith(name)).length + 1;
    takes.push({ name: `${name}, take ${n}`, color, file: f, pcm, duration, peak, clipped: clipped > 50 || live > 0.995, claps: clapsIn(pcm) });
    draw();
  } catch (e) { console.error(e); toast(e.message, true); }
}

// ---- comparing ----
function audio() { ctx ??= new AudioContext(); ctx.resume(); return ctx; }
function halt() { if (!playing) return; playing.node.onended = null; playing.node.stop(); playing = null; }
const where = () => playing ? playing.from + ctx.currentTime - playing.at : 0;
/** Starts a take. Another one that sounds goes on in this one at the same place of the music, when both have claps. */
function play(t, from = null) {
  const c = audio(), other = playing && playing.take, pos = where();
  halt();
  if (other === t && from === null) return draw();
  if (from === null) from = other?.claps && t.claps ? pos - other.claps.start + t.claps.start : 0;
  from = from >= 0 && from < t.duration - 0.2 ? from : 0;
  t.buffer ??= (() => { const b = c.createBuffer(1, t.pcm.length, RATE); b.copyToChannel(t.pcm, 0); return b; })();
  const node = c.createBufferSource(), g = c.createGain();
  node.buffer = t.buffer;
  g.gain.value = matchGains(takes)[takes.indexOf(t)];
  node.connect(g).connect(c.destination);
  node.start(0, from);
  playing = { take: t, node, at: c.currentTime, from };
  node.onended = () => { playing = null; draw(); };
  draw();
}
function draw() {
  for (const t of takes) t.loudness = loudness(t.pcm, RATE, t.claps ? t.claps.hits.at(-1) + 0.5 : 0);
  if (!takes.length) return list.replaceChildren(h('p.dim', 'The recordings will be here, made equally loud, so that you compare the sound and not the volume.'));
  list.replaceChildren(...takes.map(t => {
    t.canvas = h('canvas', { onclick: e => play(t, e.offsetX / t.canvas.clientWidth * t.duration) });
    const on = playing?.take === t;
    return h('div.take', h('div.row', h('b.grow', { style: `color:${cssColor(t.color)}` }, t.name), h('span.dim.num', clock(t.duration))), t.canvas,
      h('p.small', t.claps ? h('span.good', `Claps found at ${t.claps.hits[0].toFixed(1)} s`) : h('span.dim', 'No claps found at this tempo'), t.clipped && h('span.bad', ' · Too loud: move the phone away from the instrument')),
      h('div.row', h('button' + (on ? '' : '.primary'), { onclick: () => play(t) }, on ? 'Stop' : playing ? 'Switch to this one' : 'Play'), h('button', { onclick: () => download(t) }, 'Save the file'), h('button.quiet', { 'aria-label': `Remove ${t.name}`, onclick: () => { if (on) halt(); takes.splice(takes.indexOf(t), 1); draw(); } }, '×')));
  }), h('p.dim', { hidden: takes.length < 2 }, takes.filter(t => t.claps).length > 1 ? 'Press Switch while one is playing: the other goes on from the same place.' : 'With claps in both, switching keeps the place in the music.'));
  paint();
}
function paint() {
  for (const t of takes) {
    const box = sizeCanvas(t.canvas);
    t.view ??= { duration: t.duration, sampleRate: RATE, length: t.pcm.length, numberOfChannels: 1, getChannelData: () => t.pcm };
    drawWave(box, t.view, 0, t.duration, cssColor(t.color));
    if (playing?.take === t) { box.c.fillStyle = '#eceff1'; box.c.fillRect(where() / t.duration * box.w, 0, 2 * box.dpr, box.h); }
  }
  if (playing) requestAnimationFrame(paint);
}
addEventListener('resize', paint);
function download(t) {
  const a = h('a', { href: URL.createObjectURL(t.file), download: `${t.name.replace(/[^\w]+/g, '-').toLowerCase()}.${t.file.name.split('.').pop()}` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// ---- what this phone did ----
function drawFacts() {
  const names = { noiseSuppression: 'Noise reduction', autoGainControl: 'Automatic volume', echoCancellation: 'Echo reduction' };
  const state = v => v === false ? h('span.good', 'off') : v === null ? h('span.bad', 'the phone does not say') : h('span.bad', 'ON, the phone refused to switch it off');
  const rows = [['Microphone', facts.microphone], ...Object.entries(names).map(([k, n]) => [n, state(facts.processing[k])]), ['Format', facts.format], ['Sample rate', facts.sampleRate ? `${facts.sampleRate} Hz` : 'unknown'], ['Browser', navigator.userAgent]];
  about.className = 'panel';
  about.replaceChildren(h('h2', 'What this phone does to the sound'), h('dl.facts', rows.flatMap(([k, v]) => [h('dt', k), h('dd', v)])),
    h('div', h('button', { onclick: () => copy(rows.map(([k, v]) => `${k}: ${v.textContent ?? v}`).join('\n')) }, 'Copy these details')));
}
