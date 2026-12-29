import { expect, test } from 'vitest';
import { isAppleMobile } from '../src/device';

const is = (userAgent: string, maxTouchPoints: number) => isAppleMobile({ userAgent, maxTouchPoints });

test('finds iPhones and iPads, also when an iPad says it is a Mac', () => {
  expect(is('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15', 5)).toBe(true);
  expect(is('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 5)).toBe(true);
  expect(is('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 0)).toBe(false);
  expect(is('Mozilla/5.0 (Linux; Android 15) Chrome/140.0', 5)).toBe(false);
  expect(is('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0', 10)).toBe(false);
});
