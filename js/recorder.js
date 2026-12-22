// Records the microphone in the browser. A phone treats a microphone as a telephone: it takes out what it believes to be
// noise and evens out the loudness, which ruins music. So all of that is asked to be off, and facts tells what the phone did.
const WANTED = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
const FORMATS = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', ''];

export class Recorder {
  /** Asks for the microphone and starts. onlost(text): the recording was cut off or disturbed from outside. */
  static async start({ onlost = () => {} } = {}) {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('This browser cannot record. Open the page in Safari on an iPhone or in Chrome on Android, not inside a messenger.');
    session('play-and-record');
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: WANTED }); } catch (e) {
      session('playback');
      throw new Error({ NotAllowedError: 'The microphone is not allowed for this page. Allow it in the settings of the browser and try again.', NotFoundError: 'No microphone was found.', NotReadableError: 'Another app is using the microphone.' }[e.name] || `The microphone could not be opened: ${e.message}`);
    }
    return new Recorder(stream, onlost);
  }
  constructor(stream, onlost) {
    const [track] = stream.getAudioTracks(), type = FORMATS.find(f => !f || MediaRecorder.isTypeSupported?.(f)) || '';
    Object.assign(this, { stream, track, peak: 0, chunks: [], startedAt: performance.now() });
    this.recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 256000 });
    this.recorder.ondataavailable = e => { if (e.data.size) this.chunks.push(e.data); };
    this.done = new Promise(resolve => { this.recorder.onstop = resolve; });
    this.recorder.start(1000); // in pieces, so that a call or a crash loses a second and not the take
    const s = track.getSettings?.() || {};
    this.facts = { microphone: track.label || 'unknown', format: this.recorder.mimeType || type || 'unknown', sampleRate: s.sampleRate || null, channels: s.channelCount || null, processing: Object.fromEntries(Object.keys(WANTED).map(k => [k, k in s ? s[k] : null])) };
    // The level is measured beside the recording and never heard.
    this.ctx = new AudioContext();
    this.ctx.resume();
    this.meter = this.ctx.createAnalyser();
    this.meter.fftSize = 2048;
    this.ctx.createMediaStreamSource(stream).connect(this.meter);
    this.wave = new Float32Array(this.meter.fftSize);
    track.addEventListener('ended', () => { if (!this.stopped) onlost('The phone took the microphone away. What was recorded until then is kept.', true); });
    track.addEventListener('mute', () => { if (!this.stopped) onlost('The microphone went silent for a moment. A call?', false); });
    this.hidden = () => { if (document.hidden && !this.stopped) onlost('The page was left while it was recording. There may be a hole in the sound.', false); };
    document.addEventListener('visibilitychange', this.hidden);
    navigator.wakeLock?.request('screen').then(l => { if (this.stopped) l.release(); else this.lock = l; }).catch(() => {});
  }
  get seconds() { return (performance.now() - this.startedAt) / 1000; }
  /** The loudest moment since the last call, 0 to 1. */
  level() {
    this.meter.getFloatTimeDomainData(this.wave);
    let p = 0;
    for (const v of this.wave) p = Math.max(p, Math.abs(v));
    this.peak = Math.max(this.peak, p);
    return p;
  }
  /** Returns the recording as a file and lets the microphone go. */
  async stop() {
    this.stopped = true;
    if (this.recorder.state !== 'inactive') this.recorder.stop();
    await this.done;
    for (const t of this.stream.getTracks()) t.stop();
    document.removeEventListener('visibilitychange', this.hidden);
    this.lock?.release();
    this.ctx.close();
    session('playback'); // or an iPhone plays everything quietly, as in a call
    const type = this.recorder.mimeType || this.chunks[0]?.type || 'audio/webm';
    return new File(this.chunks, `recording.${type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'}`, { type });
  }
}
function session(type) { try { navigator.audioSession.type = type; } catch { /* only iPhones have it */ } }

/**
 * Loudness of the music in dB, without the pauses. from: seconds to skip, for the claps.
 * Two recordings can only be compared by ear when they are equally loud, because the louder one always seems better.
 */
export function loudness(pcm, rate, from = 0) {
  const size = Math.round(rate * 0.1), parts = [];
  for (let i = Math.floor(from * rate); i + size <= pcm.length; i += size) { let e = 0; for (let k = i; k < i + size; k++) e += pcm[k] * pcm[k]; parts.push(e / size); }
  if (!parts.length) return -100;
  const loud = Math.max(...parts), heard = parts.filter(p => p > loud * 0.001);
  return 10 * Math.log10(heard.reduce((a, b) => a + b, 0) / heard.length + 1e-10);
}
/** Gains that make all takes equally loud without letting any of them clip. takes: [{ loudness, peak }]. */
export function matchGains(takes) {
  const target = Math.min(...takes.map(t => t.loudness - 20 * Math.log10(Math.max(t.peak, 1e-4)) - 0.5));
  return takes.map(t => 10 ** ((target - t.loudness) / 20));
}
