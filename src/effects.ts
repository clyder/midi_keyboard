export interface EffectParam {
  id: string;
  name: string;
  min: number;
  max: number;
  step: number;
  initial: number;
  unit: string;
}
export interface EffectInfo {
  id: EffectId;
  name: string;
  params: EffectParam[];
}
export type EffectId = 'vibrato' | 'distortion' | 'eq' | 'delay' | 'echo' | 'reverb';
export type EffectSettings = Record<EffectId, { on: boolean; values: Record<string, number> }>;

const percent = (id: string, name: string, initial: number, max = 100): EffectParam => ({
  id, name, min: 0, max, step: 1, initial, unit: '%',
});
const decibels = (id: string, name: string): EffectParam => ({
  id, name, min: -15, max: 15, step: 1, initial: 0, unit: ' dB',
});
const millis = (min: number, max: number, initial: number): EffectParam => ({
  id: 'time', name: 'Time', min, max, step: 10, initial, unit: ' ms',
});

/** In the order the sound passes through them. Vibrato is made by bending the notes themselves. */
export const EFFECTS: EffectInfo[] = [
  {
    id: 'vibrato',
    name: 'Vibrato',
    params: [
      { id: 'speed', name: 'Speed', min: 2, max: 9, step: 0.5, initial: 5.5, unit: ' Hz' },
      percent('depth', 'Depth', 40),
    ],
  },
  { id: 'distortion', name: 'Distortion', params: [percent('drive', 'Drive', 35), percent('tone', 'Tone', 60)] },
  { id: 'eq', name: 'EQ', params: [decibels('bass', 'Bass'), decibels('mid', 'Mid'), decibels('treble', 'Treble')] },
  { id: 'delay', name: 'Delay', params: [millis(40, 1000, 250), percent('mix', 'Level', 45)] },
  {
    id: 'echo',
    name: 'Echo',
    // Below 100% so the repeats always die away.
    params: [millis(80, 1000, 380), percent('repeats', 'Repeats', 45, 85), percent('mix', 'Level', 40)],
  },
  { id: 'reverb', name: 'Reverb', params: [percent('size', 'Size', 45), percent('mix', 'Level', 35)] },
];

export function defaultEffects(): EffectSettings {
  return Object.fromEntries(
    EFFECTS.map((e) => [e.id, { on: false, values: Object.fromEntries(e.params.map((p) => [p.id, p.initial])) }]),
  ) as EffectSettings;
}

/** Reads saved settings, ignoring anything missing or out of range. */
export function readEffects(json: string): EffectSettings {
  const settings = defaultEffects();
  try {
    const saved = JSON.parse(json);
    for (const { id, params } of EFFECTS) {
      settings[id].on = saved?.[id]?.on === true;
      for (const p of params) {
        const value = saved?.[id]?.values?.[p.id];
        if (typeof value === 'number' && value >= p.min && value <= p.max) settings[id].values[p.id] = value;
      }
    }
  } catch {
    // Nothing usable was saved.
  }
  return settings;
}

/** The chain of effects that all sound passes through. */
export class Effects {
  readonly input: GainNode;
  readonly output: GainNode;
  private readonly clean: GainNode;
  private readonly dirty: GainNode;
  private readonly shaper: WaveShaperNode;
  private readonly tone: BiquadFilterNode;
  private readonly bands: Record<string, BiquadFilterNode>;
  private readonly delay: DelayNode;
  private readonly delaySend: GainNode;
  private readonly echo: DelayNode;
  private readonly echoSend: GainNode;
  private readonly echoRepeat: GainNode;
  private readonly reverb: ConvolverNode;
  private readonly reverbSend: GainNode;
  private drive = -1;
  private size = -1;

  constructor(private readonly context: BaseAudioContext) {
    const gain = (value: number) => new GainNode(context, { gain: value });
    this.input = gain(1);
    this.output = gain(1);

    this.clean = gain(1);
    this.dirty = gain(0);
    this.shaper = new WaveShaperNode(context, { oversample: '4x' });
    this.tone = new BiquadFilterNode(context, { type: 'lowpass', Q: 0.5 });
    const afterDrive = gain(1);
    this.input.connect(this.clean).connect(afterDrive);
    this.input.connect(this.dirty).connect(this.shaper).connect(this.tone).connect(afterDrive);

    this.bands = {
      bass: new BiquadFilterNode(context, { type: 'lowshelf', frequency: 200 }),
      mid: new BiquadFilterNode(context, { type: 'peaking', frequency: 1000, Q: 0.8 }),
      treble: new BiquadFilterNode(context, { type: 'highshelf', frequency: 3500 }),
    };
    const { bass, mid, treble } = this.bands;
    const afterDelay = gain(1);
    const afterEcho = gain(1);
    afterDrive.connect(bass).connect(mid).connect(treble).connect(afterDelay);

    this.delaySend = gain(0);
    this.delay = new DelayNode(context, { maxDelayTime: 1 });
    treble.connect(this.delaySend).connect(this.delay).connect(afterDelay);

    this.echoSend = gain(0);
    this.echo = new DelayNode(context, { maxDelayTime: 1 });
    this.echoRepeat = gain(0);
    // Each repeat loses some treble, like an old tape echo.
    const darken = new BiquadFilterNode(context, { type: 'lowpass', frequency: 2600, Q: 0.5 });
    afterDelay.connect(afterEcho);
    afterDelay.connect(this.echoSend).connect(this.echo).connect(darken).connect(afterEcho);
    darken.connect(this.echoRepeat).connect(this.echo);

    this.reverbSend = gain(0);
    this.reverb = new ConvolverNode(context);
    afterEcho.connect(this.output);
    afterEcho.connect(this.reverbSend).connect(this.reverb).connect(this.output);
  }

  apply(settings: EffectSettings) {
    const { distortion, eq, delay, echo, reverb } = settings;
    const share = (e: { on: boolean; values: Record<string, number> }, id: string) => (e.on ? e.values[id] / 100 : 0);

    if (distortion.on && distortion.values.drive !== this.drive) {
      this.drive = distortion.values.drive;
      this.shaper.curve = driveCurve(this.drive / 100);
    }
    this.set(this.clean.gain, distortion.on ? 0 : 1);
    this.set(this.dirty.gain, distortion.on ? 1 : 0);
    this.set(this.tone.frequency, 700 * 2 ** ((distortion.values.tone / 100) * 4));

    for (const [id, band] of Object.entries(this.bands)) this.set(band.gain, eq.on ? eq.values[id] : 0);

    this.set(this.delay.delayTime, delay.values.time / 1000);
    this.set(this.delaySend.gain, share(delay, 'mix'));

    this.set(this.echo.delayTime, echo.values.time / 1000);
    this.set(this.echoSend.gain, share(echo, 'mix'));
    this.set(this.echoRepeat.gain, share(echo, 'repeats'));

    if (reverb.on && reverb.values.size !== this.size) {
      this.size = reverb.values.size;
      this.reverb.buffer = room(this.context, 0.4 + (this.size / 100) * 4.5);
    }
    this.set(this.reverbSend.gain, share(reverb, 'mix') * 1.5);
  }

  /** Glides to the new value, so moving a slider does not crackle. */
  private set(param: AudioParam, value: number) {
    param.setTargetAtTime(value, this.context.currentTime, 0.02);
  }
}

/** Soft clipping. Harder drive is turned down again so it does not just get louder. */
function driveCurve(drive: number): Float32Array<ArrayBuffer> {
  const push = 3 * 25 ** drive;
  const level = 0.9 / push ** 0.55;
  return Float32Array.from({ length: 4097 }, (_, i) => Math.tanh((i / 2048 - 1) * push) * level);
}

/** A made-up room: noise that dies away over some seconds, different in each ear. */
function room(context: BaseAudioContext, seconds: number): AudioBuffer {
  const length = Math.ceil(seconds * context.sampleRate);
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    let smooth = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      // Air soaks up treble, so the tail gets darker.
      smooth += (Math.random() * 2 - 1 - smooth) * (0.75 - 0.6 * t);
      data[i] = smooth * 10 ** (-3 * t) * Math.min(1, i / 200);
    }
  }
  return buffer;
}
