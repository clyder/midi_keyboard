/** A small drum kit made from noise and tones, so there is nothing to download. */
export class Drums {
  private readonly noise: AudioBuffer;

  constructor(
    private readonly context: AudioContext,
    private readonly output: AudioNode,
  ) {
    this.noise = context.createBuffer(1, context.sampleRate * 0.4, context.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }

  /** Takes General MIDI drum numbers: 36 bass drum, 38 snare, 42 hi-hat. */
  hit(drum: number, velocity: number, time: number) {
    const loud = (velocity / 127) ** 1.5;
    if (drum === 36) this.tone(150, 48, 0.9 * loud, 0.28, time);
    else if (drum === 38) {
      this.tone(230, 170, 0.3 * loud, 0.12, time);
      this.hiss(1800, 0.45 * loud, 0.17, time);
    } else this.hiss(8000, 0.3 * loud, 0.05, time);
  }

  private fade(level: number, length: number, time: number) {
    const gain = new GainNode(this.context, { gain: 0 });
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + length);
    gain.connect(this.output);
    return gain;
  }

  private tone(from: number, to: number, level: number, length: number, time: number) {
    const osc = new OscillatorNode(this.context, { frequency: from });
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + length * 0.4);
    osc.connect(this.fade(level, length, time));
    osc.start(time);
    osc.stop(time + length);
  }

  private hiss(above: number, level: number, length: number, time: number) {
    const source = new AudioBufferSourceNode(this.context, { buffer: this.noise });
    const filter = new BiquadFilterNode(this.context, { type: 'highpass', frequency: above });
    source.connect(filter).connect(this.fade(level, length, time));
    source.start(time, Math.random() * 0.2, length);
  }
}
