import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { collectScout } from './scout.ts';
import { readScoutConfig } from './scout-report.ts';
import { createRun, runDirectory } from './workflow.ts';

export async function openScout(args: string[]) {
  const restart = args[0] === 'resume';
  if (args.length !== (restart ? 2 : 1)) throw new Error('Expected <config.json> or resume <run-id>');
  const config = restart ? undefined : await readScoutConfig(args[0]);
  const id = restart ? args[1] : await createRun('runs');
  const dir = runDirectory('runs', id);
  const path = join(dir, 'scout.json');
  if (config) await writeFile(path, JSON.stringify(config), { flush: true, flag: 'wx', mode: 0o600 });
  console.log(`Run: ${id}`);
  console.log(`Scout report: ${join(dir, 'flakes.json')}`);
  async function Scout() {
    const flakes = await collectScout(path, join(dir, 'tests.jsonl'));
    console.log(JSON.stringify(flakes, null, 2));
    return flakes;
  }
  return { id, Scout };
}
