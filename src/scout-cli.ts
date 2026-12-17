import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { redact } from './logger.ts';
import { collectScout } from './scout.ts';

try {
  const args = process.argv.slice(2);
  if (args.length !== 1) throw new Error('Usage: npm run scout -- <config.json>');
  const dir = join('runs', randomUUID());
  const output = join(dir, 'tests.jsonl');
  await mkdir(dir, { recursive: true });
  console.log(`Scout output: ${output}`);
  await collectScout(args[0], output);
} catch (error) {
  console.error(redact(error instanceof Error ? error.message : 'Scout failed'));
  process.exitCode = 1;
}
