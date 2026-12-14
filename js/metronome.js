// A plain click for choosing a tempo, before there is a song to play.
const AHEAD = 0.2; // seconds of clicks scheduled in advance

export class Metronome {
  /** sound(accent) returns an AudioBuffer; tempo() returns { bpm, beats }, read again for every click. */
  constructor(ctx, sound, tempo) {
    Object.assign(this, { ctx, sound, tempo, running: false });
    this.gain = ctx.createGain();
    this.gain.gain.value = 0.6;
    this.gain.connect(ctx.destination);
  }
  start() {
    if (this.running) return;
    this.running = true;
    this.ctx.resume();
    this.beat = 0;
    this.next = this.ctx.currentTime + 0.08;
    this.timer = setInterval(() => this.tick(), 40);
    this.tick();
  }
  tick() {
    const now = this.ctx.currentTime;
    if (this.next < now) this.next = now + 0.02; // the browser was busy: go on from here instead of catching up
    while (this.next < now + AHEAD) {
      const { bpm, beats } = this.tempo(), node = this.ctx.createBufferSource();
      node.buffer = this.sound(this.beat % beats === 0);
      node.connect(this.gain);
      node.start(this.next);
      this.beat++;
      this.next += 60 / bpm; // a new tempo takes over from the next click, without a jump
    }
  }
  stop() {
    if (!this.running) return;
    this.running = false;
    clearInterval(this.timer);
  }
  close() { this.stop(); setTimeout(() => this.gain.disconnect(), 400); }
}
