import { describe, expect, it } from 'vitest';
import { detectPitch, layOut, noteFromName, readWavInfo } from '../src/ownSounds';

const RATE = 44100;
const tone = (hz: number, seconds = 1) =>
  Float32Array.from({ length: RATE * seconds }, (_, i) => {
    const t = (2 * Math.PI * hz * i) / RATE;
    return 0.3 * Math.sin(t) + 0.2 * Math.sin(2 * t) + 0.15 * Math.sin(3 * t);
  });

describe('own sounds', () => {
  it('finds notes in file names', () => {
    const notes = { 'C4.wav': 60, 'Piano_F#3_loud.wav': 54, 'cello-Bb2.wav': 46, 'gtr As3.wav': 58, 'a4.wav': 69, 'C-1.wav': 0 };
    for (const [name, note] of Object.entries(notes)) expect(noteFromName(name), name).toBe(note);
    for (const name of ['kick.wav', 'take 12.wav', 'Bass1.wav', 'C44.wav', 'mp3.wav']) expect(noteFromName(name), name).toBeNull();
  });

  it('hears the pitch of a recording', () => {
    for (const midi of [33, 45, 60, 69, 81, 93]) {
      expect(detectPitch(tone(440 * 2 ** ((midi - 69) / 12)), RATE), String(midi)).toBeCloseTo(midi, 0.7);
    }
    expect(detectPitch(tone(452), RATE)).toBeCloseTo(69.47, 1);
    let seed = 1;
    const noise = Float32Array.from({ length: RATE }, () => ((seed = (seed * 16807) % 2147483647) / 1073741823 - 1) * 0.5);
    expect(detectPitch(noise, RATE)).toBeNull();
    expect(detectPitch(new Float32Array(RATE), RATE)).toBeNull();
    expect(detectPitch(new Float32Array(10), RATE)).toBeNull();
  });

  it('gives every key the nearest recording', () => {
    expect(layOut([{ note: 60 }], true)).toEqual([[0, 127]]);
    expect(layOut([{ note: 72 }, { note: 60 }], true)).toEqual([[67, 127], [0, 66]]);
    expect(layOut([{ note: 60 }, { note: 61 }], false)).toEqual([[60, 60], [61, 61]]);
  });

  it('reads the note and loop inside a WAV file', () => {
    const view = new DataView(new ArrayBuffer(12 + 24 + 68));
    const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); text(8, 'WAVE'); text(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint32(24, 1000, true);
    text(36, 'smpl');
    view.setUint32(40, 60, true); view.setUint32(56, 57, true); view.setUint32(72, 1, true);
    view.setUint32(88, 500, true); view.setUint32(92, 1499, true);
    expect(readWavInfo(view.buffer)).toEqual({ note: 57, loop: [0.5, 1.5] });
    expect(readWavInfo(view.buffer.slice(0, 50))).toEqual({});
    expect(readWavInfo(new ArrayBuffer(4))).toEqual({});
  });
});
