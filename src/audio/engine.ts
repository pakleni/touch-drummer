import type { Dynamic, Instrument } from '../core/music.ts';

/** A tiny synthesised drum kit and metronome, so no samples need to be downloaded. */
export class AudioEngine {
  private context: AudioContext | null = null;
  private clickBus!: GainNode;
  private drumBus!: GainNode;
  private noise!: AudioBuffer;
  private openHats = new Set<GainNode>();
  private volumes = { click: 0.8, drums: 0.7 };

  get ctx(): AudioContext {
    if (!this.context) {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      const master = ctx.createDynamicsCompressor();
      master.connect(ctx.destination);
      this.clickBus = ctx.createGain();
      this.drumBus = ctx.createGain();
      this.clickBus.connect(master);
      this.drumBus.connect(master);
      this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.context = ctx;
      this.setVolumes(this.volumes.click, this.volumes.drums);
    }
    return this.context;
  }

  /** Browsers only allow audio after a user gesture, so call this from one when possible. */
  async resume(): Promise<boolean> {
    const ctx = this.ctx;
    if (ctx.state !== 'running') {
      // resume() never settles while the page is blocked from playing, so don't wait for ever.
      await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 600))]);
    }
    return ctx.state === 'running';
  }

  setVolumes(click: number, drums: number) {
    this.volumes = { click, drums };
    if (this.context) {
      this.clickBus.gain.value = click;
      this.drumBus.gain.value = drums;
    }
  }

  /** The performance.now() moment at which audio scheduled for `time` reaches the output. */
  perfTimeOf(time: number): number {
    const ctx = this.ctx;
    const latency = ctx.outputLatency || ctx.baseLatency || 0;
    const estimate = performance.now() + (time - ctx.currentTime + latency) * 1000;
    const stamp = ctx.getOutputTimestamp?.();
    if (stamp?.performanceTime && stamp.contextTime) {
      const exact = stamp.performanceTime + (time - stamp.contextTime) * 1000;
      // Some platforms report nonsense here; fall back if it is far from the estimate.
      if (Math.abs(exact - estimate) < 250) return exact;
    }
    return estimate;
  }

  private envelope(bus: AudioNode, time: number, peak: number, decay: number): GainNode {
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + decay);
    gain.connect(bus);
    return gain;
  }

  private tone(out: AudioNode, time: number, from: number, to: number, decay: number, type: OscillatorType = 'sine') {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, time);
    if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, time + decay);
    osc.connect(out);
    osc.start(time);
    osc.stop(time + decay + 0.02);
  }

  private hiss(out: AudioNode, time: number, decay: number, type: BiquadFilterType, freq: number) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    src.connect(filter).connect(out);
    src.start(time, Math.random() * 0.4);
    src.stop(time + decay + 0.02);
  }

  /** Returns a function that silences the click if it has not sounded yet. */
  click(time: number, level: 'bar' | 'beat' | 'sub'): () => void {
    const freq = level === 'bar' ? 1760 : level === 'beat' ? 1175 : 880;
    const peak = level === 'sub' ? 0.25 : level === 'beat' ? 0.6 : 0.85;
    const gain = this.envelope(this.clickBus, time, peak, 0.045);
    this.tone(gain, time, freq, freq, 0.045, 'triangle');
    return () => gain.disconnect();
  }

  drum(inst: Instrument, time: number = this.ctx.currentTime, level: Dynamic | number = 'normal'): () => void {
    const v = typeof level === 'number' ? Math.max(0.05, level / 127) : { ghost: 0.22, normal: 0.65, accent: 1 }[level];
    const nodes: GainNode[] = [];
    const env = (peak: number, decay: number) => {
      const g = this.envelope(this.drumBus, time, peak * v, decay);
      nodes.push(g);
      return g;
    };
    const choke = () => {
      for (const g of this.openHats) {
        g.gain.cancelScheduledValues(time);
        g.gain.setTargetAtTime(0.0001, time, 0.01);
      }
      this.openHats.clear();
    };
    switch (inst) {
      case 'kick':
        this.tone(env(1.1, 0.35), time, 150, 42, 0.35);
        break;
      case 'snare':
        this.hiss(env(0.7, 0.18), time, 0.18, 'highpass', 1400);
        this.tone(env(0.5, 0.11), time, 220, 160, 0.11, 'triangle');
        break;
      case 'hihat':
        choke();
        this.hiss(env(0.4, 0.05), time, 0.05, 'highpass', 8000);
        break;
      case 'pedal':
        choke();
        this.hiss(env(0.25, 0.04), time, 0.04, 'highpass', 6000);
        break;
      case 'openhat': {
        const g = env(0.35, 0.4);
        this.openHats.add(g);
        this.hiss(g, time, 0.4, 'highpass', 7000);
        break;
      }
      case 'tom1':
        this.tone(env(0.8, 0.28), time, 240, 160, 0.28);
        break;
      case 'tom2':
        this.tone(env(0.85, 0.32), time, 180, 118, 0.32);
        break;
      case 'floor':
        this.tone(env(0.9, 0.42), time, 120, 75, 0.42);
        break;
      case 'crash':
        this.hiss(env(0.55, 1.2), time, 1.2, 'highpass', 4000);
        break;
      case 'ride':
        this.hiss(env(0.18, 0.5), time, 0.5, 'bandpass', 9000);
        this.tone(env(0.12, 0.35), time, 3150, 3150, 0.35, 'square');
        break;
    }
    return () => nodes.forEach((n) => n.disconnect());
  }
}

export const audio = new AudioEngine();
