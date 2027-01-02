import { expect, it } from 'vitest';
import { MidiStream } from '../src/androidMidi';
import { soundFile } from '../src/instruments';

it('cuts what Android delivers into single MIDI messages', () => {
  const stream = new MidiStream();
  const read = (...bytes: number[]) => stream.read(bytes).map((m) => [...m]);
  expect(read(0x90, 60, 100, 0x90, 64, 90)).toEqual([[0x90, 60, 100], [0x90, 64, 90]]);
  // The same kind of message again, without its first byte.
  expect(read(67, 80, 60, 0)).toEqual([[0x90, 67, 80], [0x90, 60, 0]]);
  // Split over two deliveries, with a clock tick in between.
  expect(read(0xe0, 0xf8, 1)).toEqual([]);
  expect(read(65)).toEqual([[0xe0, 1, 65]]);
  expect(read(0xd0, 5, 0xb0, 64, 127)).toEqual([[0xd0, 5], [0xb0, 64, 127]]);
  expect(read(0xf0, 1, 2, 3, 0xf7, 60, 100)).toEqual([]);
});

it('gives sounds file names without special characters', () => {
  expect(soundFile('https://example.com/samples/PP%20D%230.ogg')).toBe('PP_Ds0.ogg');
});
