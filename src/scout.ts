import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { appendFile, mkdtemp, readFile, rename, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { classify, parseReport, readScoutConfig, type ScoutConfig } from './scout-report.ts';

const execute = promisify(execFile);
const windows = process.platform === 'win32';

async function runSuite(config: ScoutConfig, reportPath: string, run: number) {
  const reporter = config.runner === 'vitest' ? '--reporter=json' : '--json';
  const output = windows ? '"%FLAKECOURT_REPORT%"' : '"$FLAKECOURT_REPORT"';
  // The command is trusted shell code. Keep the generated path out of the command text.
  const jobs = windows ? await import('./windows-job.ts') : undefined;
  const gate = windows ? 'set /p FLAKECOURT_READY= && ' : '';
  const child = spawn(`${gate}${config.command} ${reporter} --outputFile=${output}`, {
    cwd: config.repo, shell: true, detached: !windows, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'],
    env: { ...process.env, FLAKECOURT_REPORT: reportPath, FLAKECOURT_SCOUT_RUN: String(run) },
  });
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>(resolve => {
    timer = setTimeout(() => resolve(undefined), config.timeoutMs);
  });
  let job;
  try {
    const exited = once(child, 'exit');
    if (child.pid) {
      job = jobs?.attachJob(child.pid);
      child.stdin.end(windows ? 'ready\r\n' : undefined);
    }
    const exit = await Promise.race([exited, timeout]);
    if (!exit) {
      try {
        if (job) job.kill();
        else process.kill(-child.pid!, 'SIGKILL'); // detached POSIX process group
        await exited;
      } catch (cause) {
        child.kill('SIGKILL');
        throw new Error('Suite timed out; process tree termination failed', { cause });
      }
      throw new Error(`Suite timed out after ${config.timeoutMs} ms`);
    }
    const [code] = exit;
    if (code !== 0 && code !== 1) throw new Error(`Suite exited unexpectedly (${code})`);
    let report: unknown;
    try {
      report = JSON.parse(await readFile(reportPath, 'utf8'));
    } catch {
      throw new Error('Suite did not produce a valid JSON report; check the command and runner');
    }
    return parseReport(report, config.repo, code);
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    job?.close();
  }
}

async function saveJson(path: string, data: unknown) {
  await writeFile(`${path}.tmp`, JSON.stringify(data), { flush: true });
  await rename(`${path}.tmp`, path);
}

async function* observations(path: string) {
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  for await (const line of lines) yield JSON.parse(line);
}

async function restore(path: string, output: string, config: ScoutConfig) {
  const fingerprint = createHash('sha256').update(JSON.stringify(config)).digest('hex');
  const log = await stat(output).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  let saved;
  try {
    saved = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    // Do not overwrite a pre-existing log without a known committed boundary.
    if (log) throw new Error('Missing Scout progress');
    saved = { fingerprint, completed: 0, bytes: 0 };
    await saveJson(path, saved);
  }
  if (saved.fingerprint !== fingerprint) throw new Error('Scout config changed since collection started');
  const { completed, bytes } = saved;
  if (!Number.isSafeInteger(completed) || completed < 0 || completed > config.runs ||
      !Number.isSafeInteger(bytes) || bytes < 0 || (completed === 0) !== (bytes === 0)) {
    throw new Error('Invalid Scout progress');
  }
  const size = log?.size ?? 0;
  if (size < bytes) throw new Error('Scout log is missing committed results');
  // A crash may leave a partial or even complete append before the atomic progress rename.
  if (size > bytes) await truncate(output, bytes);
  return { fingerprint, completed: Number(completed), bytes: Number(bytes) };
}

export async function collectScout(configPath: string, outputPath: string) {
  const config = await readScoutConfig(configPath);
  const dir = dirname(outputPath);
  const path = join(dir, 'scout-progress.json');
  const progress = await restore(path, outputPath, config);
  const temp = await mkdtemp(join(tmpdir(), 'flakecourt scout '));
  try {
    for (let run = progress.completed + 1; run <= config.runs; run++) {
      const { stdout } = await execute('git', ['rev-parse', '--verify', 'HEAD^{commit}'], { cwd: config.repo });
      const commitSha = stdout.trim();
      const reportPath = join(temp, `${run}.json`);
      const rows = await runSuite(config, reportPath, run).catch(error => {
        throw new Error(`Scout run ${run}: ${error.message}`);
      });
      const chunk = rows.map(row => JSON.stringify({ ...row, run, commitSha }) + '\n').join('');
      await appendFile(outputPath, chunk, { flush: true });
      progress.bytes += Buffer.byteLength(chunk);
      progress.completed = run;
      await saveJson(path, progress);
      await rm(reportPath);
    }
    const flakes = await classify(observations(outputPath));
    await saveJson(join(dir, 'flakes.json'), flakes);
    return flakes;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
