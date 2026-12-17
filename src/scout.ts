import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { parseReport, readScoutConfig, type ScoutConfig } from './scout-report.ts';

const execute = promisify(execFile);
const windows = process.platform === 'win32';

async function runSuite(config: ScoutConfig, reportPath: string) {
  const reporter = config.runner === 'vitest' ? '--reporter=json' : '--json';
  const output = windows ? '"%FLAKECOURT_REPORT%"' : '"$FLAKECOURT_REPORT"';
  // The command is trusted shell code. Keep the generated path out of the command text.
  const jobs = windows ? await import('./windows-job.ts') : undefined;
  const gate = windows ? 'set /p FLAKECOURT_READY= && ' : '';
  const child = spawn(`${gate}${config.command} ${reporter} --outputFile=${output}`, {
    cwd: config.repo, shell: true, detached: !windows, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'],
    env: { ...process.env, FLAKECOURT_REPORT: reportPath },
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

export async function collectScout(configPath: string, outputPath: string) {
  const config = await readScoutConfig(configPath);
  const temp = await mkdtemp(join(tmpdir(), 'flakecourt scout '));
  try {
    for (let run = 1; run <= config.runs; run++) {
      const { stdout } = await execute('git', ['rev-parse', '--verify', 'HEAD^{commit}'], { cwd: config.repo });
      const commitSha = stdout.trim();
      const reportPath = join(temp, `${run}.json`);
      const rows = await runSuite(config, reportPath).catch(error => {
        throw new Error(`Scout run ${run}: ${error.message}`);
      });
      const lines = rows.map(row => JSON.stringify({ ...row, run, commitSha }));
      await appendFile(outputPath, `${lines.join('\n')}\n`, { flush: true, flag: run === 1 ? 'wx' : 'a' });
      await rm(reportPath);
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
