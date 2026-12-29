import { Effects, type EffectSettings } from './effects';
import { Drums } from './drums';
import { INSTRUMENTS, type Playable } from './instruments';
import type { SongNote } from './song';

/** One sounding note. */
interface Voice {
  stop(): void;
  bend(semitones: number): void;
}

/** How far the pitch wheel reaches each way, in semitones. This is the usual MIDI default. */
export const BEND_RANGE = 2;
/** The deepest vibrato, in semitones each way. */
export const VIBRATO_RANGE = 0.5;
/** Smooths the steps between pitch wheel messages. */
const BEND_GLIDE = 0.015;

/** The band's instruments. The offline version carries these too. */
const BAND = { chords: 'electric_piano_1', bass: 'electric_bass_finger' };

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
  /** The modulation wheel, 0 to 1. */
  private wheel = 0;
  private steadyVibrato = 0;
  private vibratoSpeed = 5.5;
  private vibratoPhase = 0;
  private vibratoAt = 0;
  private vibratoTimer = 0;
  private readonly effects = new Effects(this.context);
  /** The backing band skips the effects, which are for the player's own sound. */
  private readonly bandOut = this.context.createGain();
  private readonly band: Partial<Record<'chords' | 'bass', Playable>> = {};
  private bandLoad: Promise<boolean> | null = null;
  private readonly drums = new Drums(this.context, this.bandOut);

  constructor() {
    // Without this, the silent switch of an iPhone also silences the app.
    const { audioSession } = navigator as { audioSession?: { type: string } };
    if (audioSession) audioSession.type = 'playback';
    // A gentle limiter, so big chords do not crackle.
    const limiter = new DynamicsCompressorNode(this.context, { threshold: -8, ratio: 12, attack: 0.003, release: 0.15 });
    this.bandOut.connect(this.master);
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

  setBandVolume(volume: number) {
    this.bandOut.gain.setTargetAtTime(volume * volume * 1.4, this.context.currentTime, 0.01);
  }

  /** Fetches the band's sounds once. False if some are missing; those parts then use a simple tone. */
  loadBand(): Promise<boolean> {
    this.bandLoad ??= Promise.all(
      Object.entries(BAND).map(async ([part, id]) => {
        let loaded = 0;
        const sound = INSTRUMENTS.find((i) => i.id === id)!.create(this.context, {
          destination: this.bandOut,
          onLoadProgress: (p) => (loaded = p.loaded),
        });
        try {
          await sound.ready;
          if (loaded === 0) throw new Error('No samples arrived');
          this.band[part as keyof typeof BAND] = sound;
          return true;
        } catch (error) {
          console.warn('Band sound failed to load', error);
          sound.dispose();
          return false;
        }
      }),
    ).then((all) => {
      const complete = all.every(Boolean);
      // Try again next time.
      if (!complete) this.bandLoad = null;
      return complete;
    });
    return this.bandLoad;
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
    const pitch = this.bend + this.vibrato;
    if (pitch !== 0) voice.bend(pitch);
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
    this.bendVoices();
  }

  /** Adds vibrato to the player's notes. From 0 to 1. */
  setModulation(wheel: number) {
    this.wheel = wheel;
    this.runVibrato();
  }

  /** How deep the vibrato is, 0 to 1. */
  get vibratoDepth() {
    return Math.max(this.wheel, this.steadyVibrato);
  }

  /** Where the vibrato is right now, in semitones. */
  get vibrato() {
    if (this.vibratoDepth === 0) return 0;
    const now = this.context.currentTime;
    this.vibratoPhase += (now - this.vibratoAt) * this.vibratoSpeed * 2 * Math.PI;
    this.vibratoAt = now;
    return Math.sin(this.vibratoPhase) * this.vibratoDepth * VIBRATO_RANGE;
  }

  private runVibrato() {
    const on = this.vibratoDepth > 0;
    if (on === this.vibratoTimer > 0) return;
    if (on) {
      this.vibratoPhase = 0;
      this.vibratoAt = this.context.currentTime;
      this.vibratoTimer = window.setInterval(() => this.bendVoices(), 12);
    } else {
      clearInterval(this.vibratoTimer);
      this.vibratoTimer = 0;
      this.bendVoices();
    }
  }

  private bendVoices() {
    const pitch = this.bend + this.vibrato;
    for (const voices of [this.held, this.pedalled]) voices.forEach((voice) => voice.bend(pitch));
  }

  setEffects(settings: EffectSettings) {
    const { on, values } = settings.vibrato;
    this.steadyVibrato = on ? values.depth / 100 : 0;
    this.vibratoSpeed = values.speed;
    this.runVibrato();
    this.effects.apply(settings);
  }

  /** Plays a note of the song, starting after some real seconds. */
  playAuto(midi: number, velocity: number, delay: number, duration: number, part?: SongNote['voice']) {
    const time = this.context.currentTime + delay;
    if (part === 'drums') return this.drums.hit(midi, velocity, time);
    const voice = part
      ? this.start(midi, velocity, time, duration, this.band[part], this.bandOut)
      : this.start(midi, velocity, time, duration);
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

  private start(
    note: number, velocity: number, time?: number, duration?: number,
    sound: Playable | null | undefined = this.instrument, output: AudioNode = this.effects.input,
  ): Voice {
    if (!sound) return this.simpleTone(note, velocity, time, duration, output);
    const handle = sound.start({ note, velocity, time, duration });
    return { stop: () => handle(), bend: (semitones) => handle.glideTo(semitones, BEND_GLIDE) };
  }

  /** A plain built-in tone, used while samples load or when there is no internet. */
  private simpleTone(midi: number, velocity: number, time = this.context.currentTime, duration: number | undefined, output: AudioNode): Voice {
    const osc = new OscillatorNode(this.context, { type: 'triangle', frequency: 440 * 2 ** ((midi - 69) / 12) });
    const gain = new GainNode(this.context, { gain: 0 });
    const peak = 0.35 * (velocity / 127) ** 1.5;
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(peak, time + 0.005);
    gain.gain.setTargetAtTime(0, time + 0.005, 0.7);
    osc.connect(gain).connect(output);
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
