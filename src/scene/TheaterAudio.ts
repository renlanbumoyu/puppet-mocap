export class TheaterAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private started = false;
  private muted = false;
  private readonly baseGain = 0.05;

  get isMuted(): boolean {
    return this.muted;
  }

  get isStarted(): boolean {
    return this.started;
  }

  start(): void {
    if (this.started) return;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.baseGain;
      master.connect(ctx.destination);

      const seconds = 3;
      const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let last = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.2;
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;
      const roomFilter = ctx.createBiquadFilter();
      roomFilter.type = 'lowpass';
      roomFilter.frequency.value = 240;
      const roomGain = ctx.createGain();
      roomGain.gain.value = 0.7;
      noise.connect(roomFilter).connect(roomGain).connect(master);
      noise.start();

      const hum = ctx.createOscillator();
      hum.type = 'sine';
      hum.frequency.value = 58;
      const humGain = ctx.createGain();
      humGain.gain.value = 0.12;
      hum.connect(humGain).connect(master);
      hum.start();

      this.ctx = ctx;
      this.master = master;
      this.started = true;
      if (ctx.state === 'suspended') void ctx.resume();
    } catch {
      this.started = false;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master && this.ctx) {
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(muted ? 0 : this.baseGain, t, 0.08);
    }
  }

  toggle(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  dispose(): void {
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
    this.master = null;
    this.started = false;
  }
}