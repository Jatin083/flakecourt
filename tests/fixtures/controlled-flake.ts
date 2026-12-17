// Made by us for Flakecourt. Synthetic timing race, not an observed project failure.
import assert from 'node:assert/strict';

export function controlledFlake(run: number) {
  if (!Number.isSafeInteger(run) || run < 1) throw new RangeError('Expected a positive run number');
  const completionMs = run % 3 === 0 ? 11 : 9;
  const observedAtMs = 10;
  assert.ok(completionMs <= observedAtMs, 'Read before operation completed');
}
