import { execFileSync } from 'node:child_process';
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { collectScout } from '../src/scout.ts';

let root: string;
let config: string;
let output: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'scout test '));
  config = join(root, 'config.json');
  output = join(root, 'results.jsonl');
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function collect(mode: string, timeoutMs = 15000) {
  const marker = mode === 'hang' ? join(root, 'worker.pid') : output;
  const command = `node tests/fixtures/scout-runner.mjs ${mode} "${marker}"`;
  await writeFile(config, JSON.stringify({ repo: process.cwd(), runner: 'jest', command, runs: 2, timeoutMs }));
  return collectScout(config, output);
}

it('flushes each run before the next command and records the target SHA for passes and failures', async () => {
  await collect('repeat');
  const commitSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const common = { testId: 'sample.test.js::suite example', durationMs: 12, commitSha };
  const lines = (await readFile(output, 'utf8')).trim().split('\n');
  expect(lines.map(line => JSON.parse(line))).toEqual([
    { ...common, run: 1, status: 'fail', error: 'oops [redacted]' },
    { ...common, run: 2, status: 'pass', error: null },
  ]);
}, 40000);

it('does not reuse an old report when the next suite cannot start', async () => {
  await expect(collect('startup')).rejects.toThrow('Scout run 2: Suite did not produce');
  expect((await readFile(output, 'utf8')).trim().split('\n')).toHaveLength(1);
}, 40000);

it('resumes only the interrupted run, discarding uncommitted bytes and reporting once', async () => {
  await expect(collect('interrupt')).rejects.toThrow('Scout run 2');
  const first = await readFile(output, 'utf8');
  await appendFile(output, `${first}{"partial":`);
  await expect(collect('repeat')).rejects.toThrow('config changed');
  const results = await collect('interrupt');
  expect(results).toEqual([{ testId: 'sample.test.js::suite example', commitSha: JSON.parse(first).commitSha,
    failures: 1, runs: 2, failureRate: 0.5 }]);
  expect(await collectScout(config, output)).toEqual(results);
  expect(JSON.parse(await readFile(join(root, 'flakes.json'), 'utf8'))).toEqual(results);
  expect(await readFile(`${output}.calls`, 'utf8')).toBe('1\n2\n2\n');
  expect((await readFile(output, 'utf8')).trim().split('\n')).toHaveLength(2);
  await writeFile(output, first);
  await expect(collectScout(config, output)).rejects.toThrow('missing committed results');
}, 60000);

it('kills both the test process and its worker on timeout without writing test failures', async () => {
  await expect(collect('hang', 4000)).rejects.toThrow('Suite timed out after 4000 ms');
  await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' });
  for (const path of ['worker.pid', 'worker.pid.parent'].map(name => join(root, name))) {
    const pid = Number(await readFile(path, 'utf8'));
    expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
  }
}, 90000);
