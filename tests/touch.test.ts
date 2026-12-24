import { expect, it } from 'vitest';
import { applyTouch } from '../src/touch';

it('reshapes velocity without changing order or leaving the MIDI range', () => {
  const all = Array.from({ length: 127 }, (_, i) => i + 1);
  expect(all.map((v) => applyTouch(v, 0))).toEqual(all);
  for (const s of [-100, -40, 40, 100]) {
    const out = all.map((v) => applyTouch(v, s));
    expect(out).toEqual([...out].sort((a, b) => a - b));
    expect(out[0]).toBeGreaterThanOrEqual(1);
    expect(out[126]).toBe(127);
  }
  expect(applyTouch(50, 60)).toBeGreaterThan(50);
  expect(applyTouch(50, -60)).toBeLessThan(50);
});
