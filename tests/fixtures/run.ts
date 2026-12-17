import { controlledFlake } from './controlled-flake.ts';

controlledFlake(Number(process.env.FLAKECOURT_FIXTURE_RUN ?? 1));
