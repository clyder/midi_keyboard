import { Effects, type EffectSettings } from './effects';
import { INSTRUMENTS, type Playable } from './instruments';

/** One sounding note. */
interface Voice {
  stop(): void;
  bend(semitones: number): void;
}

/** How far the pitch wheel reaches each way, in semitones. This is the usual MIDI default. */
export const BEND_RANGE = 2;
/** Smooths the steps between pitch wheel messages. */
const BEND_GLIDE = 0.015;

export type LoadStatus = { state: 'loading'; percent: number } | { state: 'ready' } | { state: 'failed' };

export class AudioEngine {
  readonly context = new AudioContext({ latencyHint: 'interactive' });
  onStatus: (status: LoadStatus) => void = () => {};
  private readonly master = this.context.createGain();
  private instrument: Playable | null = null;
  private request = 0;
  private readonly held = new Map<number, Voice>();
  private readonly pedalled = new Map<number, Voice>();
  private readonly auto = new Set<Voice>();
  private pedal = false;
  private bend = 0;
  private readonly effects = new Effects(this.context);

  constructor() {
    // A gentle limiter, so big chords do not crackle.
    const limiter = new DynamicsCompressorNode(this.context, { threshold: -8, ratio: 12, attack: 0.003, release: 0.15 });
    this.effects.output.connect(this.master).connect(limiter).connect(this.context.destination);
  }

  get running() {
    return this.context.state === 'running';
  }

  resume() {
    return this.context.resume();
  }

  /** 0 to 1 */
  setVolume(volume: number) {
    this.master.gain.setTargetAtTime(volume * volume * 1.4, this.context.currentTime, 0.01);
  }

  async setInstrument(id: string) {
    const choice = INSTRUMENTS.find((i) => i.id === id) ?? INSTRUMENTS[0];
    const request = ++this.request;
    this.stopAll();
    this.instrument?.dispose();
    this.instrument = null;
    this.onStatus({ state: 'loading', percent: 0 });
    let loaded = 0;
    let next: Playable | undefined;
    try {
      next = choice.create(this.context, {
        destination: this.effects.input,
        onLoadProgress: (p) => {
          loaded = p.loaded;
          if (request === this.request) {
            this.onStatus({ state: 'loading', percent: Math.round((100 * p.loaded) / Math.max(1, p.total)) });
          }
        },
      });
      await next.ready;
      if (loaded === 0) throw new Error('No samples arrived');
    } catch (error) {
      next?.dispose();
      if (request === this.request) {
        console.warn('Instrument failed to load', error);
        this.onStatus({ state: 'failed' });
      }
      return;
    }
    if (request !== this.request) {
      next.dispose();
      return;
    }
    this.stopAll();
    this.instrument = next;
    this.onStatus({ state: 'ready' });
  }

  noteOn(midi: number, velocity: number) {
    this.held.get(midi)?.stop();
    this.pedalled.get(midi)?.stop();
    this.pedalled.delete(midi);
    const voice = this.start(midi, velocity);
    if (this.bend !== 0) voice.bend(this.bend);
    this.held.set(midi, voice);
  }

  noteOff(midi: number) {
    const voice = this.held.get(midi);
    if (!voice) return;
    this.held.delete(midi);
    if (this.pedal) this.pedalled.set(midi, voice);
    else voice.stop();
  }

  setPedal(down: boolean) {
    this.pedal = down;
    if (down) return;
    this.pedalled.forEach((voice) => voice.stop());
    this.pedalled.clear();
  }

  /** Bends the player's notes, not the song's. From -1 to 1. */
  setBend(wheel: number) {
    this.bend = wheel * BEND_RANGE;
    for (const voices of [this.held, this.pedalled]) voices.forEach((voice) => voice.bend(this.bend));
  }

  setEffects(settings: EffectSettings) {
    this.effects.apply(settings);
  }

  /** Plays a note of the song, starting after some real seconds. */
  playAuto(midi: number, velocity: number, delay: number, duration: number) {
    const voice = this.start(midi, velocity, this.context.currentTime + delay, duration);
    this.auto.add(voice);
    setTimeout(() => this.auto.delete(voice), (delay + duration + 1) * 1000);
  }

  stopAuto() {
    this.auto.forEach((voice) => voice.stop());
    this.auto.clear();
  }

  private stopAll() {
    this.stopAuto();
    this.held.forEach((voice) => voice.stop());
    this.held.clear();
    this.pedalled.forEach((voice) => voice.stop());
    this.pedalled.clear();
  }

  private start(note: number, velocity: number, time?: number, duration?: number): Voice {
    if (!this.instrument) return this.simpleTone(note, velocity, time, duration);
    const handle = this.instrument.start({ note, velocity, time, duration });
    return { stop: () => handle(), bend: (semitones) => handle.glideTo(semitones, BEND_GLIDE) };
  }

  /** A plain built-in tone, used while samples load or when there is no internet. */
  private simpleTone(midi: number, velocity: number, time = this.context.currentTime, duration?: number): Voice {
    const osc = new OscillatorNode(this.context, { type: 'triangle', frequency: 440 * 2 ** ((midi - 69) / 12) });
    const gain = new GainNode(this.context, { gain: 0 });
    const peak = 0.35 * (velocity / 127) ** 1.5;
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(peak, time + 0.005);
    gain.gain.setTargetAtTime(0, time + 0.005, 0.7);
    osc.connect(gain).connect(this.effects.input);
    osc.start(time);
    osc.stop(time + 5);
    let stopped = false;
    const stop = (at = this.context.currentTime) => {
      if (stopped) return;
      gain.gain.setTargetAtTime(0, at, 0.05);
      osc.stop(at + 0.4);
    };
    if (duration !== undefined) stop(time + duration);
    return {
      stop: () => {
        stop();
        stopped = true;
      },
      bend: (semitones) => osc.detune.setTargetAtTime(semitones * 100, this.context.currentTime, BEND_GLIDE / 3),
    };
  }
}
