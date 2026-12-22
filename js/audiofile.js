// Turns any recording (audio or video) into a small MP3 and finds the count-in claps in it.
export const RATE = 44100;

export async function importRecording(file, { stereo = false, onStage = () => {} } = {}) {
  onStage('Reading the recording…');
  const buffer = await decodeFile(file);
  if (buffer.duration < 0.5) throw new Error('The recording is too short.');
  let channels = [...Array(Math.min(2, buffer.numberOfChannels))].map((_, i) => new Float32Array(buffer.getChannelData(i)));
  if (!stereo && channels.length === 2) {
    const [l, r] = channels, m = new Float32Array(l.length);
    for (let i = 0; i < m.length; i++) m[i] = (l[i] + r[i]) / 2;
    channels = [m];
  }
  return { channels, duration: buffer.duration };
}

/** Raises a quiet phone recording to a normal level. `from` (seconds) skips the claps, which are always the loudest. */
export function normalize(channels, from = 0) {
  let peak = 0;
  for (const c of channels) for (let i = Math.floor(from * RATE); i < c.length; i++) { const a = Math.abs(c[i]); if (a > peak) peak = a; }
  if (peak < 0.001) return;
  const g = 0.89 / peak;
  for (const c of channels) for (let i = 0; i < c.length; i++) c[i] = Math.max(-1, Math.min(1, c[i] * g));
}

export function encodeMp3(channels, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./mp3-worker.js', import.meta.url));
    w.onmessage = ({ data }) => {
      if (data.done) { w.terminate(); resolve(data.done); } else onProgress(data.progress);
    };
    w.onerror = e => { w.terminate(); reject(new Error('Could not make the MP3: ' + (e.message || 'unknown error'))); };
    w.postMessage({ channels, sampleRate: RATE, kbps: channels.length > 1 ? 256 : 160 });
  });
}

// MP3 adds a few hundredths of a second of silence, and browsers disagree about how much of it they remove.
// Measure it once here by encoding a single spike, then the engine skips exactly that much.
let delayPromise;
export function mp3Delay() {
  delayPromise ??= (async () => {
    const at = 0.25, pcm = new Float32Array(RATE / 2);
    for (let i = 0; i < 32; i++) pcm[Math.round(at * RATE) + i - 16] = 0.9 * Math.cos(Math.PI * (i - 16) / 32);
    const mp3 = await encodeMp3([pcm]);
    const buf = await decodeData(await mp3.arrayBuffer());
    const d = buf.getChannelData(0);
    let best = 0;
    for (let i = 1; i < d.length; i++) if (Math.abs(d[i]) > Math.abs(d[best])) best = i;
    return best / RATE - at;
  })();
  return delayPromise;
}

function decodeData(arrayBuffer) {
  return new OfflineAudioContext(1, 1, RATE).decodeAudioData(arrayBuffer);
}

async function decodeFile(file) {
  const head = new DataView(await file.slice(0, 12).arrayBuffer());
  const isMp4 = head.byteLength >= 12 && ['ftyp', 'moov', 'wide', 'mdat'].includes(fourcc(head, 4));
  if (isMp4) {
    // Phone videos can be gigabytes. Pull only the sound out of them instead of loading the whole file.
    try { return await decodeData(await extractAac(file)); } catch (e) { console.info('Direct audio extraction did not work, decoding the whole file:', e.message); }
  }
  if (file.size > 700e6) throw new Error('This file is too big to open here. Save it as audio first and upload that.');
  try { return await decodeData(await file.arrayBuffer()); } catch { throw new Error('This browser cannot read the sound in this file. Try MP3, M4A, WAV or MP4.'); }
}

const fourcc = (v, o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

function* boxes(v, start, end) {
  for (let o = start; o + 8 <= end;) {
    let size = v.getUint32(o), header = 8;
    if (size === 1) { size = Number(v.getBigUint64(o + 8)); header = 16; } else if (size === 0) size = end - o;
    if (size < header) return;
    yield { type: fourcc(v, o + 4), start: o + header, end: Math.min(end, o + size) };
    o += size;
  }
}
const child = (v, box, ...path) => path.reduce((b, type) => b && [...boxes(v, b.start, b.end)].find(x => x.type === type), box);

/** Reads the AAC sound track of an MP4/MOV file and returns it as a plain .aac stream. */
export async function extractAac(file) {
  let moov;
  for (let o = 0; o < file.size;) {
    const h = new DataView(await file.slice(o, o + 16).arrayBuffer());
    if (h.byteLength < 8) break;
    let size = h.getUint32(0);
    if (size === 1) size = Number(h.getBigUint64(8)); else if (size === 0) size = file.size - o;
    if (size < 8) break;
    if (fourcc(h, 4) === 'moov') { moov = new DataView(await file.slice(o, o + size).arrayBuffer()); break; }
    o += size;
  }
  if (!moov) throw new Error('no index');
  const root = [...boxes(moov, 0, moov.byteLength)][0];
  for (const trak of boxes(moov, root.start, root.end)) {
    if (trak.type !== 'trak') continue;
    const stbl = child(moov, trak, 'mdia', 'minf', 'stbl');
    const hdlr = child(moov, trak, 'mdia', 'hdlr');
    if (!stbl || !hdlr || fourcc(moov, hdlr.start + 8) !== 'soun') continue;
    const config = aacConfig(moov, child(moov, stbl, 'stsd'));
    if (config) return collect(file, moov, stbl, config);
  }
  throw new Error('no AAC track');
}

function aacConfig(v, stsd) {
  if (!stsd || fourcc(v, stsd.start + 12) !== 'mp4a') return null;
  let o = stsd.start;
  while (o + 4 <= stsd.end && fourcc(v, o) !== 'esds') o++;
  if (o + 4 > stsd.end) return null;
  o += 8; // name + version
  const tag = () => { const t = v.getUint8(o++); let len = 0, b; do { b = v.getUint8(o++); len = len << 7 | b & 127; } while (b & 128); return { t, len }; };
  if (tag().t !== 3) return null;
  o += 2; const flags = v.getUint8(o++);
  if (flags & 128) o += 2;
  if (flags & 64) o += 1 + v.getUint8(o);
  if (flags & 32) o += 2;
  if (tag().t !== 4) return null;
  o += 13;
  if (tag().t !== 5) return null;
  const bits = v.getUint16(o), type = bits >> 11, freq = bits >> 7 & 15, ch = bits >> 3 & 15;
  return type === 2 && freq < 13 && ch > 0 ? { type, freq, ch } : null;
}

async function collect(file, v, stbl, { type, freq, ch }) {
  const stsz = child(v, stbl, 'stsz').start, stsc = child(v, stbl, 'stsc').start;
  const co64 = child(v, stbl, 'co64'), stco = (co64 || child(v, stbl, 'stco')).start;
  const fixed = v.getUint32(stsz + 4), count = v.getUint32(stsz + 8);
  const sizeOf = i => fixed || v.getUint32(stsz + 12 + i * 4);
  const chunks = v.getUint32(stco + 4), runs = v.getUint32(stsc + 4);
  if (!count || !chunks) throw new Error('fragmented file');
  const plan = [];
  let sample = 0, run = 0, total = 0;
  for (let c = 1; c <= chunks && sample < count; c++) {
    while (run + 1 < runs && v.getUint32(stsc + 8 + (run + 1) * 12) <= c) run++;
    const n = Math.min(count - sample, v.getUint32(stsc + 8 + run * 12 + 4));
    let bytes = 0;
    for (let i = 0; i < n; i++) bytes += sizeOf(sample + i);
    const at = co64 ? Number(v.getBigUint64(stco + 8 + (c - 1) * 8)) : v.getUint32(stco + 8 + (c - 1) * 4);
    plan.push({ at, bytes, sample, n, out: total });
    sample += n; total += bytes + n * 7;
  }
  const out = new Uint8Array(total);
  const read = async p => {
    const src = new Uint8Array(await file.slice(p.at, p.at + p.bytes).arrayBuffer());
    let i = 0, o = p.out;
    for (let s = p.sample; s < p.sample + p.n; s++) {
      const size = sizeOf(s), len = size + 7;
      out.set([0xff, 0xf1, (type - 1) << 6 | freq << 2 | ch >> 2, (ch & 3) << 6 | len >> 11, len >> 3 & 255, (len & 7) << 5 | 31, 0xfc], o);
      out.set(src.subarray(i, i + size), o + 7);
      i += size; o += len;
    }
  };
  for (let i = 0; i < plan.length; i += 24) await Promise.all(plan.slice(i, i + 24).map(read));
  return out.buffer;
}

/** People rush or drag a little when they clap: claps up to this much faster or slower than the click still count. */
const DRIFT = [0, -0.02, 0.02, -0.04, 0.04, -0.06, 0.06, -0.08, 0.08];

/**
 * Looks for `claps` evenly spaced claps (one per beat) near the start of the recording. Returns null when nothing
 * convincing is found, otherwise { start, hits, bpm }: the time at which the first clap belongs on its beat, the times
 * of the claps as they were clapped, all in seconds, and how fast they were.
 */
export function findClaps(pcm, bpm, claps = 4, searchSeconds = 60) {
  const hop = Math.round(RATE * 0.004), beat = 60 / bpm;
  const frames = Math.floor(Math.min(pcm.length, (searchSeconds + claps * beat) * RATE) / hop) - 1;
  if (frames < 50) return null;
  // Energy of the sample-to-sample difference: favours the sharp, bright sound of a clap over voice and hum.
  const energy = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let i = f * hop + 1; i <= (f + 1) * hop; i++) { const d = pcm[i] - pcm[i - 1]; e += d * d; }
    energy[f] = Math.sqrt(e / hop);
  }
  const loud = Math.max(...energy);
  if (loud < 1e-5) return null;
  // Onset: how far a frame rises above the 60 ms before it.
  const onset = new Float32Array(frames), back = 15;
  for (let f = 0; f < frames; f++) {
    let prev = 0;
    for (let i = Math.max(0, f - back); i < f - 1; i++) prev = Math.max(prev, energy[i]);
    onset[f] = Math.max(0, energy[f] - 1.5 * prev) / loud;
  }
  const step = beat * RATE / hop, tol = Math.max(3, Math.round(Math.min(0.06, beat * 0.12) * RATE / hop));
  const peakNear = c => {
    let best = -1, at = -1;
    for (let f = Math.max(0, Math.round(c) - tol); f <= Math.min(frames - 1, Math.round(c) + tol); f++) if (onset[f] > best) { best = onset[f]; at = f; }
    return { best, at };
  };
  const candidates = [];
  for (let f = 0; f + step * (claps - 1) < frames; f++) {
    if (onset[f] < 0.04 || onset[f] < peakNear(f).best) continue;
    let hits = null, weakest = 0;
    for (const drift of DRIFT) {
      const list = [{ best: onset[f], at: f }];
      for (let k = 1; k < claps; k++) list.push(peakNear(f + k * step * (1 + drift)));
      const low = Math.min(...list.map(h => h.best));
      if (low > weakest * 1.05) { hits = list; weakest = low; } // the tempo of the click comes first, another one has to be clearly better
    }
    if (!hits || weakest < 0.04 || weakest < Math.max(...hits.map(h => h.best)) * 0.12) continue;
    // Claps stand alone: anything loud between them means this is music, not a count-in.
    let between = 0;
    for (let k = 0; k < claps - 1; k++) {
      for (let i = hits[k].at + Math.round(step * 0.35); i < hits[k + 1].at - Math.round(step * 0.12); i++) between = Math.max(between, onset[i]);
    }
    candidates.push({ score: weakest - 1.2 * between, hits });
  }
  const top = Math.max(0, ...candidates.map(c => c.score));
  if (top < 0.03) return null;
  const { hits } = candidates.find(c => c.score >= top * 0.5);
  return placeClaps(hits.map(h => attackTime(pcm, h.at * hop)), beat);
}

/**
 * Where the first clap belongs. Claps scatter around the beat, so the average of all is better than the first one alone.
 * But who claps steadily too fast or too slow starts on the beat and leaves it bit by bit: then the start of that line counts.
 */
export function placeClaps(times, beat) {
  const n = times.length, mean = times.reduce((a, b) => a + b) / n, mid = (n - 1) / 2;
  if (n < 3) return { start: mean - mid * beat, hits: times, bpm: 60 / beat };
  const slope = times.reduce((a, t, k) => a + (k - mid) * (t - mean), 0) / times.reduce((a, _, k) => a + (k - mid) ** 2, 0);
  const scatter = Math.max(...times.map((t, k) => Math.abs(t - mean - (k - mid) * slope))), away = Math.abs(slope - beat) * (n - 1);
  const steady = away > 0.04 && away > 3 * scatter;
  return { start: mean - mid * (steady ? slope : beat), hits: times, bpm: steady ? 60 / slope : 60 / beat };
}

function attackTime(pcm, around) {
  const a = Math.max(1, around - 500), b = Math.min(pcm.length, around + 700);
  let peak = 0;
  for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(pcm[i] - pcm[i - 1]));
  for (let i = a; i < b; i++) if (Math.abs(pcm[i] - pcm[i - 1]) >= peak * 0.3) return i / RATE;
  return around / RATE;
}
