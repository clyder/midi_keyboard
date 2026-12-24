import { expect, it } from 'vitest';
import { defaultEffects, readEffects } from '../src/effects';

it('restores saved effects and ignores bad values', () => {
  const saved = defaultEffects();
  saved.reverb = { on: true, values: { size: 80, mix: 20 } };
  expect(readEffects(JSON.stringify(saved))).toEqual(saved);
  expect(readEffects('nonsense')).toEqual(defaultEffects());
  expect(readEffects('null')).toEqual(defaultEffects());
  expect(readEffects('{"echo":{"on":true,"values":{"repeats":500,"time":"x"}}}').echo).toEqual({
    on: true,
    values: defaultEffects().echo.values,
  });
});
