// Playback engine.
// Song time 0 is the first click of the count-in, in seconds at the tempo of the song. Every track has an `offset`: the song time
// of its first sample, and a `speed`: how much faster than recorded it plays to keep the tempo of the song.
// With a tempo map the song gets faster or slower in places. Outside, the engine speaks song time (bars stay bars);
// inside, everything is scheduled in real time, in which tracks, click and listener all run evenly.
// Tracks that need the same change of pitch share one time-stretcher. Every stretcher has the same delay, and tracks that
// need no change are held back by exactly that delay, so speed and key can never push the tracks out of sync.
import SignalsmithStretch from '../vendor/SignalsmithStretch.mjs';

const LEAD = 0.12;        // seconds between pressing play and the first sound
const QUEUE_AHEAD = 3;    // loop passes are scheduled this far ahead; browsers slow timers down in hidden tabs

export class Engine {
  constructor(ctx) {
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    // A constant silent input: without it a stretcher switches to another mode whenever no track is sounding.
    this.silence = ctx.createConstantSource();
    this.silence.offset.value = 0;
    this.silence.start();
    this.clickGain = ctx.createGain();
    this.clickGain.connect(this.master);
    this.channels = new Map();
    this.click = { mode: 'all', bpm: 100, beats: 4, countBars: 2 };
    this.rate = 1;
    this.map = { toReal: t => t, toSong: r => r }; // song time to real time and back
    this.transpose = 0;  // semitones the listener wants above or below the key of the song
    this.stretchers = []; // Promise<{ node, latency }>, kept for reuse
    this.groups = [];
    this.loop = null;
    this.position = 0;
    this.planned = 0; // length of the arrangement in seconds
    this.home = 0; // where the song waits after it has ended
    this.playing = false;
    this.passes = [];
    this.run = 0;
    this.onended = null;
  }

  // ---- mixer ----
  setChannel(id, { buffer, offset = 0, cut = 0, delay = 0, shift = 0, fixed = false, speed = 1 }) {
    let ch = this.channels.get(id);
    if (!ch) {
      ch = { gain: this.ctx.createGain(), pan: this.ctx.createStereoPanner(), volume: 1, mute: false, solo: false };
      ch.gain.connect(ch.pan); // play() decides where the pan goes next
      this.channels.set(id, ch);
    }
    Object.assign(ch, { buffer, offset, cut, delay, shift, fixed, speed }); // shift: semitones between the key it was played in and the song key
    this.applyGains();
    return this.refresh();
  }
  removeChannel(id) {
    const ch = this.channels.get(id);
    if (!ch) return;
    this.channels.delete(id);
    ch.pan.disconnect();
    for (const p of this.passes) for (const n of p.nodes) if (n.channel === ch) stopNode(n.node);
    this.applyGains();
  }
  clear() { for (const id of [...this.channels.keys()]) this.removeChannel(id); }
  setMix(id, mix) {
    const ch = this.channels.get(id);
    if (!ch) return;
    Object.assign(ch, mix);
    this.applyGains();
  }
  applyGains() {
    const t = this.ctx.currentTime, solo = [...this.channels.values()].some(c => c.solo);
    for (const c of this.channels.values()) {
      c.gain.gain.setTargetAtTime(c.mute || (solo && !c.solo) ? 0 : c.volume, t, 0.012);
      c.pan.pan.setTargetAtTime(c.panValue ?? 0, t, 0.012);
    }
  }
  setMaster(v) { this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.012); }
  setClickVolume(v) { this.clickGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.012); }

  // ---- settings that need the schedule to be rebuilt ----
  setClick(c) { Object.assign(this.click, c); return this.refresh(); }
  setMap(m) { if (m === this.map) return; const p = this.now(); this.map = m; this.position = p; return this.playing ? this.play(p) : undefined; }
  setRate(r) { if (r === this.rate) return; const p = this.now(); this.rate = r; this.position = p; return this.playing ? this.play(p) : undefined; }
  setTranspose(n) { if (n === this.transpose) return; this.transpose = n; return this.refresh(); }
  /** Semitones the stretcher has to add: the change of key, and what playing slower or faster did to the pitch. */
  pitchOf(ch) { return Math.round(((ch.fixed ? 0 : this.transpose - ch.shift) - 12 * Math.log2(this.rate * ch.speed)) * 1e4) / 1e4; }
  setLoop(loop) { const p = this.now(); this.loop = loop && loop.b - loop.a > 0.25 ? loop : null; this.position = p; return this.playing ? this.play(p) : undefined; }
  refresh() { return this.playing ? this.play(this.now()) : undefined; }
  seek(t) { this.position = Math.max(0, t); return this.playing ? this.play(this.position) : undefined; }

  /** Where the last track ends, in song time. */
  get length() { return this.map.toSong(this.realLength); }
  get realLength() {
    let end = 0;
    for (const c of this.channels.values()) end = Math.max(end, c.offset + (c.buffer.duration - c.delay) / c.speed);
    return end;
  }
  /** The place in the song that is being sent to the sound card. Everything that is scheduled goes by it. */
  now() { return this.playing ? this.placeAt(this.ctx.currentTime - this.latency) : this.position; }
  /**
   * The place in the song that can be heard right now. Sound needs time to get out: some 50 ms on a computer, 200 and
   * more on Bluetooth headphones. Everything on the screen goes by this, or it would run ahead of the music.
   */
  heard() { return this.playing ? this.placeAt(this.ctx.currentTime - this.outputDelay() - this.latency) : this.position; }
  placeAt(t) {
    let pass = this.passes[0];
    for (const p of this.passes) if (p.t0 <= t) pass = p;
    return pass ? this.map.toSong(Math.min(pass.to, Math.max(pass.from, pass.from + (t - pass.t0) * this.rate))) : this.position;
  }
  /** Seconds from the context to the ear, as far as the browser knows. */
  outputDelay() {
    const { ctx } = this, s = ctx.getOutputTimestamp?.();
    let d = s?.performanceTime > 0 ? ctx.currentTime - s.contextTime - (performance.now() - s.performanceTime) / 1000 : NaN;
    if (!(d >= 0 && d < 1)) d = ctx.outputLatency || ctx.baseLatency || 0; // not every browser tells
    return Math.min(d, 1);
  }

  stretcher(i) {
    if (!this.stretchers[i]) {
      const job = (async () => {
        const node = await SignalsmithStretch(this.ctx, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
        return { node, latency: await node.latency() };
      })();
      this.stretchers[i] = job;
      job.catch(() => { if (this.stretchers[i] === job) this.stretchers[i] = null; });
    }
    return this.stretchers[i];
  }

  async play(from = this.position) {
    const run = ++this.run;
    // Tracks that need the same correction of pitch share a stretcher.
    const changes = () => [...new Set([...this.channels.values()].map(c => this.pitchOf(c)))].filter(p => p !== 0);
    const ready = await Promise.all(changes().map((_, i) => this.stretcher(i)));
    if (this.ctx.state === 'suspended') await this.ctx.resume?.();
    if (run !== this.run) return; // a newer play/stop arrived while we were waiting
    const channels = [...this.channels.values()], pitches = [...new Set(channels.map(c => this.pitchOf(c)))], changed = changes(), process = changed.length > 0;
    if (changed.length > ready.length) return this.play(from); // a track in another key was loaded while we were waiting
    this.stopNodes();
    this.unroute();
    this.latency = process ? ready[0].latency : 0;
    const t0 = this.ctx.currentTime + LEAD;
    for (const pitch of pitches) {
      const input = this.ctx.createGain(), out = this.ctx.createGain(), i = changed.indexOf(pitch);
      let middle = null;
      if (i >= 0) {
        middle = ready[i].node;
        middle.schedule({ active: true, semitones: pitch, tonalityHz: this.ctx.sampleRate / 2 });
      } else if (process) {
        middle = this.ctx.createDelay(1);
        middle.delayTime.value = this.latency;
      }
      if (middle) input.connect(middle).connect(out); else input.connect(out);
      out.gain.setValueAtTime(0, this.ctx.currentTime); // a reused stretcher still holds a little of the old sound
      out.gain.setValueAtTime(1, t0 + Math.max(0, this.latency - 0.01));
      out.connect(this.master);
      this.silence.connect(input);
      this.groups.push({ input, middle, out });
      for (const c of channels) if (this.pitchOf(c) === pitch) c.pan.connect(input);
    }
    const L = this.loop;
    if (L && (from < L.a - 0.02 || from >= L.b - 0.02)) from = L.a;
    if (from >= (L ? L.b : this.map.toSong(this.songEnd))) from = 0;
    this.playing = true;
    this.passes = [];
    this.schedulePass(t0, this.map.toReal(from), L ? this.map.toReal(L.b) : this.songEnd);
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 200);
    this.tick();
  }
  unroute() {
    this.silence.disconnect();
    for (const c of this.channels.values()) c.pan.disconnect();
    for (const { input, middle, out } of this.groups) { input.disconnect(); middle?.disconnect(); out.disconnect(); }
    this.groups = [];
  }
  /** A song lasts as long as its tracks or its arrangement, whichever is longer. In real time. */
  get songEnd() { return Math.max(this.realLength, this.map.toReal(this.planned), this.clickOnlyLength()); }
  clickOnlyLength() { return this.realLength > 0 || this.planned > 0 || this.click.mode === 'off' ? 0 : 600; }

  tick() {
    const t = this.ctx.currentTime - this.latency;
    while (this.passes.length > 1 && this.passes[1].t0 <= t - this.outputDelay()) this.passes.shift(); // still needed while it can be heard
    const last = this.passes.at(-1), lastEnd = last.t0 + (last.to - last.from) / this.rate;
    if (this.loop) {
      const a = this.map.toReal(this.loop.a), b = this.map.toReal(this.loop.b);
      let next = lastEnd;
      while (next < this.ctx.currentTime + QUEUE_AHEAD) {
        this.schedulePass(next, a, b);
        next += (b - a) / this.rate;
      }
    } else if (t >= lastEnd) {
      this.stop();
      this.position = this.home;
      this.onended?.();
    }
  }

  /** from and to are real time. */
  schedulePass(t0, from, to) {
    const { ctx, rate } = this, nodes = [], tEnd = t0 + (to - from) / rate;
    for (const ch of this.channels.values()) {
      const start = Math.max(from, ch.offset, ch.cut); // song time at which this track becomes audible
      const into = (start - ch.offset) * ch.speed + ch.delay; // in seconds of the recording
      if (start >= to || into >= ch.buffer.duration) continue;
      const node = ctx.createBufferSource();
      node.buffer = ch.buffer;
      node.playbackRate.value = rate * ch.speed;
      node.connect(ch.gain);
      node.start(t0 + (start - from) / rate, into);
      node.stop(tEnd);
      nodes.push({ node, channel: ch });
    }
    const { mode, bpm, beats, countBars } = this.click;
    if (mode !== 'off') {
      const beat = 60 / bpm, last = mode === 'count' ? countBars * beats : Infinity;
      const stopAt = Math.min(to, mode === 'count' ? Infinity : this.songEnd);
      const at = k => this.map.toReal(k * beat);
      for (let k = Math.max(0, Math.ceil(this.map.toSong(from) / beat - 1e-6)); k < last && at(k) < stopAt - 1e-6; k++) {
        const node = ctx.createBufferSource();
        node.buffer = this.clickSound(this.click.accent ? this.click.accent(k) : k % beats === 0); // bars can change their number of beats
        node.connect(this.clickGain);
        node.start(t0 + this.latency + (at(k) - from) / rate); // the click skips the stretcher, so add its delay here
        nodes.push({ node });
      }
    }
    this.passes.push({ t0, from, to, nodes });
  }
  clickSound(accent) {
    const key = accent ? 'hi' : 'lo';
    this.clickBuffers ??= {};
    if (!this.clickBuffers[key]) {
      const sr = this.ctx.sampleRate, b = this.ctx.createBuffer(1, Math.round(sr * 0.05), sr), d = b.getChannelData(0);
      const f = accent ? 1760 : 1175;
      for (let i = 0; i < d.length; i++) d[i] = 0.7 * Math.cos(2 * Math.PI * f * i / sr) * Math.exp(-i / sr * 90);
      this.clickBuffers[key] = b;
    }
    return this.clickBuffers[key];
  }

  stopNodes() {
    for (const p of this.passes) for (const { node } of p.nodes) stopNode(node);
    this.passes = [];
  }
  stop() {
    this.position = this.now();
    this.run++;
    this.playing = false;
    clearInterval(this.timer);
    this.stopNodes();
  }
}
function stopNode(node) { try { node.stop(); } catch {} node.disconnect(); }
