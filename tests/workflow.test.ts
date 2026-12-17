import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRun, hasProof, resume } from '../src/workflow.js';
import { stubs as remainingRoles } from '../src/stubs.js';
import type { Checks, Context, Judgment } from '../src/types.js';

const stubs = { ...remainingRoles, Scout: async () => [
  { testId: 'case-1', failures: 1, runs: 4, failureRate: 0.25, commitSha: 'abc' },
] };

let root: string;
let id: string;
let log: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'flakecourt test '));
  id = await createRun(root);
  log = join(root, id, 'run.log');
});
afterEach(() => rm(root, { recursive: true, force: true }));

const proof: Judgment = {
  accepted: true, reason: 'All checks verified',
  checks: {
    cleanRerunsFromOriginalFailureRate: 'passed', noCheatingInDiff: 'passed',
    failsOnDeliberateBreak: 'passed', pullRequestQualityGate: 'passed',
  },
};

it.each(Object.keys(proof.checks) as (keyof Checks)[])('requires positive evidence for %s', key => {
  for (const value of ['missing', 'failed', undefined]) {
    expect(hasProof({ ...proof, checks: { ...proof.checks, [key]: value } })).toBe(false);
  }
});

it('reports a clean Scout result without attempting diagnosis or repair', async () => {
  const Diagnoser = vi.fn(stubs.Diagnoser);
  const Reporter = vi.fn(stubs.Reporter);
  const team = { ...stubs, Scout: async () => [], Diagnoser, Reporter };
  expect(await resume(root, id, team)).toBe('no-flakes');
  expect(Diagnoser).not.toHaveBeenCalled();
  expect(Reporter).toHaveBeenCalledTimes(1);
  expect(Reporter.mock.calls[0][0].data.outcome).toBe('no-flakes');
});

it('routes each rejection back to Fixer, then reports once and restores a lost log', async () => {
  const Fixer = vi.fn(stubs.Fixer);
  const Reporter = vi.fn(stubs.Reporter);
  const team = { ...stubs, Fixer, Reporter };
  expect(await resume(root, id, team)).toBe('needs-human');
  expect(Fixer.mock.calls.map(([ctx]) => ctx.attempt)).toEqual([1, 2, 3]);
  expect(Fixer.mock.calls[1][0].data.judgment?.reason).toBe('Stub: no evidence collected');
  expect(Reporter.mock.calls[0][0].data.outcome).toBe('needs-human');
  const text = await readFile(log, 'utf8');
  expect(text.trim().split('\n')).toHaveLength(20);
  expect(text).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z Scout attempt=1 started/m);
  expect(text).toContain('Judge attempt=3 rejected — reason=Stub: no evidence collected');
  expect(text).toContain('Run stopped — succeeded: needs-human');
  await rm(log);
  expect(await resume(root, id, team)).toBe('needs-human');
  expect(await readFile(log, 'utf8')).toContain('Reporter attempt=3 recovered');
  expect(Reporter).toHaveBeenCalledTimes(1);
});

it('replays only interrupted work with the same effect key and keeps free text out of logs', async () => {
  const Scout = vi.fn(stubs.Scout);
  const effects = new Set<string>();
  const Fixer = vi.fn(async ({ key }: Context) => {
    if (!effects.has(key)) {
      effects.add(key);
      throw new Error('secret-error');
    }
    return 'revision';
  });
  const team = { ...stubs, Scout, Fixer, Diagnoser: async () => 'secret-cause', Judge: async () => proof };
  await expect(resume(root, id, team)).rejects.toThrow('Step interrupted');
  expect(await resume(root, id, team)).toBe('accepted');
  expect(Scout).toHaveBeenCalledTimes(1);
  expect(Fixer).toHaveBeenCalledTimes(2);
  expect(effects.size).toBe(1);
  expect(Fixer.mock.calls[1][0].data.cause).toBe('secret-cause');
  const text = await readFile(log, 'utf8');
  expect(text).toContain('Fixer attempt=1 interrupted');
  expect(text).not.toContain('secret');
});

it('keeps useful error context but strips credentials and forged lines', async () => {
  vi.stubEnv('FLAKECOURT_TEST_KEY', 'sensitive-value');
  try {
    const team = {
      ...stubs,
      Diagnoser: async () => 'race sensitive-value',
      Fixer: async () => { throw new Error('timeout\r\nAuthorization: Bearer not-for-logs'); },
    };
    await expect(resume(root, id, team)).rejects.toThrow('Step interrupted');
    const text = await readFile(log, 'utf8');
    expect(text).toContain('cause=race');
    expect(text).toContain('interrupted — timeout');
    expect(text).not.toMatch(/sensitive-value|not-for-logs|Authorization/i);
    expect(text).toContain('Run stopped — failed');
  } finally {
    vi.unstubAllEnvs();
  }
});

it('logs a checkpoint write failure and stops before the next role', async () => {
  await mkdir(join(root, id, 'checkpoint.json.tmp'));
  const Diagnoser = vi.fn(stubs.Diagnoser);
  await expect(resume(root, id, { ...stubs, Diagnoser })).rejects.toThrow('Step interrupted');
  expect(Diagnoser).not.toHaveBeenCalled();
  expect(await readFile(log, 'utf8')).toContain('Run stopped — failed: checkpoint save failed: EISDIR');
});

it('resumes a killed Omega loop in a fresh process without replaying finished roles', async () => {
  const worker = new URL('./fixtures/crash-worker.ts', import.meta.url);
  const start = (mode: string) => fork(worker, [root, id, mode], { execArgv: [] });
  const first = start('crash');
  const exit = once(first, 'exit');
  try {
    expect((await Promise.race([once(first, 'message'), exit]))[0]).toBe('inside Fixer');
    expect(first.kill('SIGKILL')).toBe(true);
    await exit;
    const saved = JSON.parse(await readFile(join(root, id, 'checkpoint.json'), 'utf8'));
    expect(saved.phase).toBe('after_superstep');
    expect(saved.nextNodeIds).toEqual(['Fixer']);
    const second = start('resume');
    expect(await once(second, 'exit')).toEqual([0, null]);
    const final = JSON.parse(await readFile(join(root, id, 'checkpoint.json'), 'utf8'));
    expect(final.phase).toBe('finished');
    expect(final.nextNodeIds).toEqual([]);
    const calls = await readFile(join(root, 'calls'), 'utf8');
    expect(calls.trim().split('\n')).toEqual([
      'Scout:1', 'Diagnoser:1', 'Fixer:1', 'Judge:1', 'Fixer:2',
      'Fixer:2', 'Judge:2', 'Fixer:3', 'Judge:3', 'Reporter:3',
    ].map(step => `${id}:${step}`));
    const text = await readFile(log, 'utf8');
    expect(text).toContain('test=timing.test failures=2/6');
    expect(text).toContain('cause=late completion');
    expect(text).toContain('Run stopped — unexpected interruption');
    expect(text).toContain('Run resumed — after superstep');
  } finally {
    if (!first.killed) first.kill();
  }
}, 90000);

it('rejects traversal in a resume ID', async () => {
  await expect(resume(root, '../other', stubs)).rejects.toThrow('Invalid run ID');
});
