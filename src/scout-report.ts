import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { redact } from './logger.ts';

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export async function readScoutConfig(path: string) {
  const config: unknown = JSON.parse(await readFile(path, 'utf8'));
  if (!object(config)) throw new Error('Expected a Scout configuration object');
  const { repo, command, runner, runs, timeoutMs } = config;
  if (typeof repo !== 'string' || !repo.trim()) throw new Error('Expected a target repo path');
  if (typeof command !== 'string' || !command.trim()) throw new Error('Expected a test command');
  if (runner !== 'vitest' && runner !== 'jest') throw new Error('Expected runner vitest or jest');
  if (typeof runs !== 'number' || !Number.isSafeInteger(runs) || runs < 1) throw new Error('Invalid runs');
  if (typeof timeoutMs !== 'number' || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    throw new Error('Invalid timeoutMs'); // Node treats overflowing timers as 1 ms.
  }
  return { repo: resolve(dirname(path), repo), command, runner, runs, timeoutMs } as const;
}

export type ScoutConfig = Awaited<ReturnType<typeof readScoutConfig>>;

export interface FlakyTest {
  testId: string;
  commitSha: string;
  failures: number;
  runs: number;
  failureRate: number;
}

type Result = Pick<Observation, 'testId' | 'status'> & { commitSha: string; run: number };

// Input is the append-ordered JSONL stream. Keep counts, not every assertion in memory.
export async function classify(results: AsyncIterable<Result> | Iterable<Result>): Promise<FlakyTest[]> {
  const totals = new Map<string, { testId: string; commitSha: string; failures: number; runs: number; last: number }>();
  for await (const { testId, commitSha, status, run } of results) {
    const key = `${commitSha}:${testId}`;
    const count = totals.get(key) ?? { testId, commitSha, failures: 0, runs: 0, last: 0 };
    if (run <= count.last) throw new Error('Duplicate or unordered test observation');
    count.last = run;
    count.runs++;
    if (status === 'fail') count.failures++;
    totals.set(key, count);
  }
  const flakes: FlakyTest[] = [];
  for (const { testId, commitSha, failures, runs } of totals.values()) {
    if (failures > 0 && failures < runs) {
      flakes.push({ testId, commitSha, failures, runs, failureRate: failures / runs });
    }
  }
  return flakes;
}

interface Observation {
  testId: string;
  status: 'pass' | 'fail';
  durationMs: number | null;
  error: string | null;
}

// Both JSON reporters expose Jest's testResults / assertionResults structure.
// Validate the entire run before writing anything, even if earlier files passed.
export function parseReport(report: unknown, repo: string, exitCode: number): Observation[] {
  if (!object(report) || !Array.isArray(report.testResults) || report.numRuntimeErrorTestSuites || report.wasInterrupted) {
    throw new Error('Invalid or interrupted test suite');
  }
  const rows: Observation[] = [];
  let failures = 0;
  for (const file of report.testResults) {
    if (!object(file) || typeof file.name !== 'string' || !file.name || !Array.isArray(file.assertionResults)) {
      throw new Error('Invalid suite report');
    }
    const path = (isAbsolute(file.name) ? relative(repo, file.name) : file.name).split(sep).join('/');
    const before = failures;
    for (const test of file.assertionResults) {
      if (!object(test)) throw new Error('Invalid assertion report');
      const { status, fullName, duration, failureMessages } = test;
      if (status === 'pending' || status === 'skipped' || status === 'todo' || status === 'disabled') continue;
      if ((status !== 'passed' && status !== 'failed') || typeof fullName !== 'string' || !fullName.trim()) {
        throw new Error('Invalid assertion result');
      }
      if (duration != null && (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0)) {
        throw new Error('Invalid assertion duration');
      }
      const failed = status === 'failed';
      if (failed) failures++;
      const message = Array.isArray(failureMessages) && typeof failureMessages[0] === 'string'
        ? stripVTControlCharacters(failureMessages[0]).trim().split(/\r?\n/, 1)[0] : '';
      rows.push({
        testId: `${path}::${fullName}`, status: failed ? 'fail' : 'pass', durationMs: duration ?? null,
        error: failed ? redact(message || 'Test failed') : null,
      });
    }
    if (file.status === 'failed' && failures === before) throw new Error('Suite failed outside a test');
  }
  if (!rows.length || report.numFailedTests !== failures || report.numPassedTests !== rows.length - failures ||
      report.success !== (failures === 0) || exitCode !== (failures ? 1 : 0)) {
    throw new Error('No executed tests or inconsistent suite result');
  }
  return rows;
}
