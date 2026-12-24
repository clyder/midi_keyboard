import { INSTRUMENTS, type Playable } from './instruments';

type Stop = (time?: number) => void;
export type LoadStatus = { state: 'loading'; percent: number } | { state: 'ready' } | { state: 'failed' };

export class AudioEngine {
  readonly context = new AudioContext({ latencyHint: 'interactive' });
  onStatus: (status: LoadStatus) => void = () => {};
  private readonly master = this.context.createGain();
  private instrument: Playable | null = null;
  private request = 0;
  private readonly held = new Map<number, Stop>();
  private readonly pedalled = new Map<number, Stop>();
  private readonly auto = new Set<Stop>();
  private pedal = false;

  constructor() {
    // A gentle limiter, so big chords do not crackle.
    const limiter = new DynamicsCompressorNode(this.context, { threshold: -8, ratio: 12, attack: 0.003, release: 0.15 });
    this.master.connect(limiter).connect(this.context.destination);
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
        destination: this.master,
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
    this.held.get(midi)?.();
    this.pedalled.get(midi)?.();
    this.pedalled.delete(midi);
    this.held.set(midi, this.start(midi, velocity));
  }

  noteOff(midi: number) {
    const stop = this.held.get(midi);
    if (!stop) return;
    this.held.delete(midi);
    if (this.pedal) this.pedalled.set(midi, stop);
    else stop();
  }

  setPedal(down: boolean) {
    this.pedal = down;
    if (down) return;
    this.pedalled.forEach((stop) => stop());
    this.pedalled.clear();
  }

  /** Plays a note of the song, starting after some real seconds. */
  playAuto(midi: number, velocity: number, delay: number, duration: number) {
    const stop = this.start(midi, velocity, this.context.currentTime + delay, duration);
    this.auto.add(stop);
    setTimeout(() => this.auto.delete(stop), (delay + duration + 1) * 1000);
  }

  stopAuto() {
    this.auto.forEach((stop) => stop());
    this.auto.clear();
  }

  private stopAll() {
    this.stopAuto();
    this.held.forEach((stop) => stop());
    this.held.clear();
    this.pedalled.forEach((stop) => stop());
    this.pedalled.clear();
  }

  private start(note: number, velocity: number, time?: number, duration?: number): Stop {
    if (!this.instrument) return this.simpleTone(note, velocity, time, duration);
    const handle = this.instrument.start({ note, velocity, time, duration });
    return () => handle();
  }

  /** A plain built-in tone, used while samples load or when there is no internet. */
  private simpleTone(midi: number, velocity: number, time = this.context.currentTime, duration?: number): Stop {
    const osc = new OscillatorNode(this.context, { type: 'triangle', frequency: 440 * 2 ** ((midi - 69) / 12) });
    const gain = new GainNode(this.context, { gain: 0 });
    const peak = 0.35 * (velocity / 127) ** 1.5;
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(peak, time + 0.005);
    gain.gain.setTargetAtTime(0, time + 0.005, 0.7);
    osc.connect(gain).connect(this.master);
    osc.start(time);
    osc.stop(time + 5);
    let stopped = false;
    const stop = (at = this.context.currentTime) => {
      if (stopped) return;
      gain.gain.setTargetAtTime(0, at, 0.05);
      osc.stop(at + 0.4);
    };
    if (duration !== undefined) stop(time + duration);
    return () => {
      stop();
      stopped = true;
    };
  }
}
