import type { GameSystem } from '../core/GameSystem';
import type { Input } from '../core/Input';
import { createRandom } from '../core/random';

export interface SoundState {
  /** 1 by day, 0 at night. */
  daylight: number;
  /** 0–1 */
  rain: number;
  /** Set while the player drives. */
  driving?: {
    /** m/s, absolute */
    speed: number;
    /** -1 … 1 */
    throttle: number;
    /** Sideways sliding speed (m/s), for tyre squeal. */
    slip: number;
  };
}

/** Upper speed (m/s) of each gear for the engine pitch. */
const GEARS = [9, 17, 25, 33, 45];

/**
 * All sound is synthesised with the Web Audio API, so there are no audio
 * files to download or license: a low city rumble, birds by day, rain, and
 * for the driven car an engine whose pitch follows a simple gearbox, plus
 * tyre squeal when sliding. N mutes.
 */
export class AudioSystem implements GameSystem {
  readonly name = 'audio';
  muted = false;
  /** Master volume 0–1 (the "volume" setting). */
  private volume = 0.8;

  private context: AudioContext | undefined;
  private master: GainNode | undefined;
  private ambience: GainNode | undefined;
  private rain: GainNode | undefined;
  private rainFilter: BiquadFilterNode | undefined;
  private engine:
    { gain: GainNode; low: OscillatorNode; high: OscillatorNode; filter: BiquadFilterNode } | undefined;
  private squeal: GainNode | undefined;
  private untilBird = 2;
  private readonly random = createRandom(3);

  constructor(
    private readonly input: Input,
    private readonly state: () => SoundState,
  ) {}

  /** Browsers only allow audio after a user gesture; call this from one (e.g. the first click). */
  start(): void {
    if (this.context) {
      void this.context.resume();
      return;
    }
    const AudioContextClass = window.AudioContext as typeof AudioContext | undefined;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    this.context = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    this.master.connect(ctx.destination);

    // City rumble: brown noise, low-passed.
    this.ambience = ctx.createGain();
    this.ambience.gain.value = 0;
    const rumble = this.loop(brownNoise(ctx, 4));
    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 420;
    rumble.connect(rumbleFilter).connect(this.ambience).connect(this.master);

    // Rain: white noise shaped into a hiss with some body.
    this.rain = ctx.createGain();
    this.rain.gain.value = 0;
    this.rainFilter = ctx.createBiquadFilter();
    this.rainFilter.type = 'lowpass';
    this.rainFilter.frequency.value = 6500;
    const rainHigh = ctx.createBiquadFilter();
    rainHigh.type = 'highpass';
    rainHigh.frequency.value = 700;
    this.loop(whiteNoise(ctx, 3))
      .connect(rainHigh)
      .connect(this.rainFilter)
      .connect(this.rain)
      .connect(this.master);

    // Engine: two detuned oscillators through a low-pass that opens with throttle.
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 2;
    const low = ctx.createOscillator();
    low.type = 'sawtooth';
    const high = ctx.createOscillator();
    high.type = 'square';
    const highGain = ctx.createGain();
    highGain.gain.value = 0.35;
    low.connect(filter);
    high.connect(highGain).connect(filter);
    filter.connect(gain).connect(this.master);
    low.start();
    high.start();
    this.engine = { gain, low, high, filter };

    // Tyre squeal: narrow band of noise.
    this.squeal = ctx.createGain();
    this.squeal.gain.value = 0;
    const squealBand = ctx.createBiquadFilter();
    squealBand.type = 'bandpass';
    squealBand.frequency.value = 1900;
    squealBand.Q.value = 7;
    this.loop(whiteNoise(ctx, 2)).connect(squealBand).connect(this.squeal).connect(this.master);
  }

  update(dt: number): void {
    if (this.input.wasPressed('KeyM')) {
      this.muted = !this.muted;
      if (this.master && this.context)
        this.master.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.context.currentTime, 0.05);
    }
    const ctx = this.context;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const state = this.state();
    const smooth = (param: AudioParam, value: number, time = 0.15) => {
      param.setTargetAtTime(value, now, time);
    };

    if (this.ambience) smooth(this.ambience.gain, 0.05 * (0.55 + 0.45 * state.daylight), 1);
    if (this.rain && this.rainFilter) {
      smooth(this.rain.gain, state.rain * 0.17, 1);
      // Inside a car the rain is muffled.
      smooth(this.rainFilter.frequency, state.driving ? 1800 : 6500, 0.3);
    }

    const engine = this.engine;
    if (engine) {
      const drive = state.driving;
      if (drive) {
        const rpm = engineRpm(drive.speed, drive.throttle);
        const firing = (rpm / 60) * 2; // four-cylinder, four-stroke
        smooth(engine.low.frequency, firing, 0.05);
        smooth(engine.high.frequency, firing * 0.5 * 1.01, 0.05);
        smooth(engine.filter.frequency, 250 + Math.abs(drive.throttle) * 1600 + rpm * 0.15, 0.08);
        smooth(engine.gain.gain, 0.03 + Math.abs(drive.throttle) * 0.05, 0.1);
      } else {
        smooth(engine.gain.gain, 0, 0.2);
      }
    }
    if (this.squeal) {
      const slip = state.driving ? Math.min(Math.max((state.driving.slip - 2.5) / 4, 0), 1) : 0;
      smooth(this.squeal.gain, slip * 0.07, 0.05);
    }

    // Birds by day, when it is dry and the player is outside.
    this.untilBird -= dt;
    if (this.untilBird <= 0) {
      this.untilBird = 1.5 + this.random() * 4;
      if (state.daylight > 0.6 && state.rain < 0.1 && !state.driving) this.chirp(ctx);
    }
  }

  setVolume(volume: number): void {
    this.volume = Math.min(Math.max(volume, 0), 1);
    this.applyVolume();
  }

  /** Pause or resume all sound (used by the pause menu). */
  setSuspended(suspended: boolean): void {
    if (!this.context) return;
    void (suspended ? this.context.suspend() : this.context.resume());
  }

  private applyVolume(): void {
    if (this.master && this.context) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.context.currentTime, 0.05);
    }
  }

  dispose(): void {
    void this.context?.close();
    this.context = undefined;
  }

  private loop(buffer: AudioBuffer): AudioBufferSourceNode {
    const ctx = this.context as AudioContext;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.start();
    return source;
  }

  /** A short bird call: a few quick rising whistles. */
  private chirp(ctx: AudioContext): void {
    if (!this.master) return;
    const notes = 2 + Math.floor(this.random() * 3);
    const base = 2600 + this.random() * 1400;
    const pan = ctx.createStereoPanner();
    pan.pan.value = this.random() * 1.6 - 0.8;
    pan.connect(this.master);
    for (let n = 0; n < notes; n++) {
      const start = ctx.currentTime + n * 0.13;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base, start);
      osc.frequency.exponentialRampToValueAtTime(base * 1.45, start + 0.07);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.012, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.09);
      osc.connect(gain).connect(pan);
      osc.start(start);
      osc.stop(start + 0.1);
    }
  }
}

/** Engine speed for a road speed, through a simple automatic gearbox. */
export function engineRpm(speed: number, throttle: number): number {
  const idle = 850;
  if (speed < 0.5) return idle + Math.max(throttle, 0) * 1200;
  let lower = 0;
  for (const upper of GEARS) {
    if (speed <= upper) return idle + ((speed - lower) / (upper - lower)) * 4800 + 400;
    lower = upper;
  }
  return 6000;
}

function whiteNoise(ctx: AudioContext, seconds: number): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

function brownNoise(ctx: AudioContext, seconds: number): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
    data[i] = last * 3.5;
  }
  return buffer;
}
