import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { classify, parseReport, readScoutConfig } from '../src/scout-report.ts';

it('resolves the target from the config directory and rejects invalid run limits', async () => {
  const root = await mkdtemp(join(tmpdir(), 'scout config '));
  try {
    const path = join(root, 'config.json');
    const config = { repo: 'target', command: 'npm test --', runner: 'jest', runs: 2, timeoutMs: 5000 };
    await writeFile(path, JSON.stringify(config));
    expect(await readScoutConfig(path)).toEqual({ ...config, repo: join(root, 'target') });
    for (const invalid of [{ runner: 'other' }, { command: ' ' }, { repo: '' }, { runs: 1.5 },
      { runs: 0 }, { timeoutMs: -1 }, { timeoutMs: 2 ** 31 }]) {
      await writeFile(path, JSON.stringify({ ...config, ...invalid }));
      await expect(readScoutConfig(path)).rejects.toThrow();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('counts only mixed outcomes for the same test on the same commit', async () => {
  const row = (testId: string, commitSha: string, run: number, status: 'pass' | 'fail') =>
    ({ testId, commitSha, run, status });
  expect(await classify([
    row('mixed', 'a', 1, 'fail'), row('stable', 'a', 1, 'pass'), row('broken', 'a', 1, 'fail'),
    row('mixed', 'a', 2, 'pass'), row('stable', 'a', 2, 'pass'), row('broken', 'a', 2, 'fail'),
    row('mixed', 'a', 4, 'fail'), row('stable', 'b', 5, 'fail'), row('mixed', 'b', 5, 'pass'),
    row('mixed', 'b', 6, 'fail'),
  ])).toEqual([
    { testId: 'mixed', commitSha: 'a', runs: 3, failures: 2, failureRate: 2 / 3 },
    { testId: 'mixed', commitSha: 'b', runs: 2, failures: 1, failureRate: 0.5 },
  ]);
  const first = row('duplicate', 'a', 1, 'pass');
  await expect(classify([first, { ...first, status: 'fail' }])).rejects.toThrow('Duplicate');
});

const repo = process.cwd();
const passed = { status: 'passed', fullName: 'group works', duration: 0 };
const file = { name: join(repo, 'src', 'a.test.js'), status: 'passed', assertionResults: [passed] };
const report = { success: true, numPassedTests: 1, numFailedTests: 0, testResults: [file] };

it('parses Vitest fractional timings and Jest pending tests without conflating equal names across files', () => {
  const failed = { ...passed, status: 'failed', duration: 1.25,
    failureMessages: ['\x1b[31mtimeout token=private-value\x1b[0m\nstack details'] };
  const second = { name: 'b.test.js', status: 'failed', assertionResults: [failed, { status: 'pending' }, { status: 'todo' }] };
  expect(parseReport({ ...report, success: false, numFailedTests: 1, testResults: [file, second] }, repo, 1)).toEqual([
    { testId: 'src/a.test.js::group works', status: 'pass', durationMs: 0, error: null },
    { testId: 'b.test.js::group works', status: 'fail', durationMs: 1.25, error: 'timeout [redacted]' },
  ]);
});

it('rejects missing, partial, interrupted and startup-failure reports instead of inventing failures', () => {
  for (const invalid of [null, {}, { ...report, numRuntimeErrorTestSuites: 1 }, { ...report, wasInterrupted: true },
    { ...report, testResults: [], numPassedTests: 0 }, { ...report, numPassedTests: 2 },
    { ...report, testResults: [file, { ...file, status: 'failed', assertionResults: [] }] }]) {
    expect(() => parseReport(invalid, repo, 0)).toThrow();
  }
  expect(() => parseReport(report, repo, 1)).toThrow();
});
