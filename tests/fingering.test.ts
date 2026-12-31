import { describe, expect, it } from 'vitest';
import { scaleFingers, type Hand } from '../src/fingering';
import { isBlack } from '../src/song';
import { SCALES } from '../src/theory';
import { makeDrill } from '../src/training';

/** The way up, for keys from C to B. */
const climbs = (scale: string, hand: Hand) =>
  Array.from({ length: 12 }, (_, key) => scaleFingers(key, scale, hand, 1).slice(0, 8).join('')).join(' ');

describe('scale fingering', () => {
  // Checked against the charts on pianoscales.org.
  it('is the usual one for major scales', () => {
    expect(climbs('major', 'right')).toBe(
      '12312345 23123412 12312345 31234123 12312345 12341234 23412312 12312345 34123123 12312345 21231234 12312345');
    expect(climbs('major', 'left')).toBe(
      '54321321 32143213 54321321 32143213 54321321 54321321 43213214 54321321 32143213 54321321 32143213 43214321');
  });
  it('is the usual one for minor scales', () => {
    expect(climbs('minor', 'right')).toBe(
      '12312345 34123123 12312345 31234123 12312345 12341234 34123123 12312345 34123123 12312345 21231234 12312345');
    expect(climbs('minor', 'left')).toBe(
      '54321321 32143213 54321321 21432132 54321321 54321321 43213214 54321321 32132143 54321321 21321432 43214321');
    expect(climbs('harmonic', 'left').split(' ')[8]).toBe('32143213');
  });
  it('changes on the way down a melodic minor', () => {
    expect(scaleFingers(6, 'melodic', 'right', 1).join('')).toBe('231234132132143');
  });
  it('repeats in every octave', () => {
    expect(scaleFingers(0, 'major', 'right', 2).join('')).toBe('12312341231234543213214321321');
    expect(scaleFingers(0, 'major', 'left', 2).join('')).toBe('54321321432132123123412312345');
    expect(scaleFingers(0, 'chromatic', 'right', 1).slice(0, 13).join('')).toBe('1313123131312');
  });
  it('is playable in every scale', () => {
    for (const scale of SCALES) for (let key = 0; key < 12; key++) for (const hand of ['right', 'left'] as const) for (const octaves of [1, 2]) {
      const { notes } = makeDrill({ key, scale: scale.id, drill: 'scale', hands: hand, octaves, range: [21, 108] });
      const where = `${scale.id} ${key} ${hand}`;
      // Smaller scales can lie almost wholly on black keys, and then the thumb has to go there too.
      const seven = scale.up.split(' ').length === 7;
      notes.forEach((n, i) => {
        expect(n.finger, where).toBeGreaterThanOrEqual(1);
        expect(n.finger, where).toBeLessThanOrEqual(5);
        if (seven && n.finger === 1) expect(isBlack(n.midi), where).toBe(false);
        // No finger plays two notes in a row.
        if (i > 0) expect(n.finger, where).not.toBe(notes[i - 1].finger);
      });
    }
  });
  it('gives each hand its own', () => {
    const { notes } = makeDrill({ key: 0, scale: 'major', drill: 'scale', hands: 'both', octaves: 1, range: [21, 108] });
    expect([0, 1].map((p) => notes.filter((n) => n.part === p).slice(0, 5).map((n) => n.finger).join(''))).toEqual(['12312', '54321']);
  });
});
