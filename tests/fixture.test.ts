import { expect, it } from 'vitest';
import { controlledFlake } from './fixtures/controlled-flake.js';

it('reproduces the same synthetic failure every third run without random CI failures', () => {
  for (const run of [1, 2, 4, 5]) expect(() => controlledFlake(run)).not.toThrow();
  for (const run of [3, 6]) expect(() => controlledFlake(run)).toThrow('Read before operation completed');
  expect(() => controlledFlake(0)).toThrow(RangeError);
});
