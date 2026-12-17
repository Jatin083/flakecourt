import { it } from 'vitest';
import { controlledFlake } from './controlled-flake.ts';

it('labelled synthetic timing race', () => {
  controlledFlake(Number(process.env.FLAKECOURT_SCOUT_RUN));
});
