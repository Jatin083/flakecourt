import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRun, hasProof, resume } from '../src/workflow.js';
import { stubs } from '../src/stubs.js';
import type { Checks, Context, Judgment } from '../src/types.js';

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

it('rejects traversal in a resume ID', async () => {
  await expect(resume(root, '../other', stubs)).rejects.toThrow('Invalid run ID');
});
