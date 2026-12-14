// Playback engine.
// Song time 0 is the first click of the count-in. Every track has an `offset`: the song time of its first sample.
// All tracks run through one shared time-stretcher, so changing speed can never push them out of sync.
import SignalsmithStretch from '../vendor/SignalsmithStretch.mjs';

const LEAD = 0.12;        // seconds between pressing play and the first sound
const QUEUE_AHEAD = 3;    // loop passes are scheduled this far ahead; browsers slow timers down in hidden tabs

export class Engine {
  constructor(ctx) {
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    this.bus = ctx.createGain();
    // A constant silent input: without it the stretcher switches to another mode whenever no track is sounding.
    const silence = ctx.createConstantSource();
    silence.offset.value = 0;
    silence.connect(this.bus);
    silence.start();
    this.clickGain = ctx.createGain();
    this.clickGain.connect(this.master);
    this.channels = new Map();
    this.click = { mode: 'all', bpm: 100, beats: 4, countBars: 2 };
    this.rate = 1;
    this.loop = null;
    this.position = 0;
    this.playing = false;
    this.passes = [];
    this.run = 0;
    this.onended = null;
  }

  // ---- mixer ----
  setChannel(id, { buffer, offset = 0, cut = 0, delay = 0 }) {
    let ch = this.channels.get(id);
    if (!ch) {
      ch = { gain: this.ctx.createGain(), pan: this.ctx.createStereoPanner(), volume: 1, mute: false, solo: false };
      ch.gain.connect(ch.pan).connect(this.bus);
      this.channels.set(id, ch);
    }
    Object.assign(ch, { buffer, offset, cut, delay });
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
  setRate(r) { if (r === this.rate) return; const p = this.now(); this.rate = r; this.position = p; return this.playing ? this.play(p) : undefined; }
  setLoop(loop) { const p = this.now(); this.loop = loop && loop.b - loop.a > 0.25 ? loop : null; this.position = p; return this.playing ? this.play(p) : undefined; }
  refresh() { return this.playing ? this.play(this.now()) : undefined; }
  seek(t) { this.position = Math.max(0, t); return this.playing ? this.play(this.position) : undefined; }

  get length() {
    let end = 0;
    for (const c of this.channels.values()) end = Math.max(end, c.offset + c.buffer.duration - c.delay);
    return end;
  }
  now() {
    if (!this.playing) return this.position;
    const t = this.ctx.currentTime - this.latency;
    let pass = this.passes[0];
    for (const p of this.passes) if (p.t0 <= t) pass = p;
    return pass ? Math.min(pass.to, Math.max(pass.from, pass.from + (t - pass.t0) * this.rate)) : this.position;
  }

  async prepareStretch() {
    if (!this.stretch) {
      this.stretch = (async () => {
        const node = await SignalsmithStretch(this.ctx, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
        return { node, latency: await node.latency() };
      })();
      this.stretch.catch(() => { this.stretch = null; });
    }
    return this.stretch;
  }

  async play(from = this.position) {
    const run = ++this.run;
    const stretch = this.rate === 1 ? null : await this.prepareStretch();
    if (this.ctx.state === 'suspended') await this.ctx.resume?.();
    if (run !== this.run) return; // a newer play/stop arrived while we were waiting
    this.stopNodes();
    this.bus.disconnect();
    this.stretched?.disconnect();
    this.latency = 0;
    if (stretch) {
      // Tracks are played slower or faster (which moves the pitch), then the pitch is moved back by the same amount.
      this.stretched = stretch.node;
      this.latency = stretch.latency;
      stretch.node.schedule({ active: true, semitones: -12 * Math.log2(this.rate), tonalityHz: this.ctx.sampleRate / 2 });
      this.bus.connect(stretch.node).connect(this.master);
    } else {
      this.bus.connect(this.master);
    }
    const L = this.loop;
    if (L && (from < L.a - 0.02 || from >= L.b - 0.02)) from = L.a;
    const end = L ? L.b : Math.max(this.length, this.clickOnlyLength());
    if (from >= end) from = 0;
    this.playing = true;
    this.passes = [];
    this.schedulePass(this.ctx.currentTime + LEAD, from, end);
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 200);
    this.tick();
  }
  clickOnlyLength() { return this.length > 0 || this.click.mode === 'off' ? 0 : 600; }

  tick() {
    const t = this.ctx.currentTime - this.latency;
    while (this.passes.length > 1 && this.passes[1].t0 <= t) this.passes.shift();
    const last = this.passes.at(-1), lastEnd = last.t0 + (last.to - last.from) / this.rate;
    if (this.loop) {
      let next = lastEnd;
      while (next < this.ctx.currentTime + QUEUE_AHEAD) {
        this.schedulePass(next, this.loop.a, this.loop.b);
        next += (this.loop.b - this.loop.a) / this.rate;
      }
    } else if (t >= lastEnd) {
      this.stop();
      this.position = 0;
      this.onended?.();
    }
  }

  schedulePass(t0, from, to) {
    const { ctx, rate } = this, nodes = [], tEnd = t0 + (to - from) / rate;
    for (const ch of this.channels.values()) {
      const start = Math.max(from, ch.offset, ch.cut); // song time at which this track becomes audible
      const into = start - ch.offset + ch.delay;
      if (start >= to || into >= ch.buffer.duration) continue;
      const node = ctx.createBufferSource();
      node.buffer = ch.buffer;
      node.playbackRate.value = rate;
      node.connect(ch.gain);
      node.start(t0 + (start - from) / rate, into);
      node.stop(tEnd);
      nodes.push({ node, channel: ch });
    }
    const { mode, bpm, beats, countBars } = this.click;
    if (mode !== 'off') {
      const beat = 60 / bpm, last = mode === 'count' ? countBars * beats : Infinity;
      const stopAt = Math.min(to, mode === 'count' ? Infinity : Math.max(this.length, this.clickOnlyLength()));
      for (let k = Math.max(0, Math.ceil(from / beat - 1e-6)); k < last && k * beat < stopAt - 1e-6; k++) {
        const node = ctx.createBufferSource();
        node.buffer = this.clickSound(k % beats === 0);
        node.connect(this.clickGain);
        node.start(t0 + this.latency + (k * beat - from) / rate); // the click skips the stretcher, so add its delay here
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
