import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';

const [mode, marker, reporter, output] = process.argv.slice(2);
if (mode === 'hang') {
  const child = spawn(process.execPath, [import.meta.filename, 'worker', marker], { stdio: 'ignore' });
  writeFileSync(`${marker}.parent`, String(process.pid));
  child.on('exit', () => process.exit(0));
} else if (mode === 'worker') {
  writeFileSync(marker, String(process.pid));
  setTimeout(() => process.exit(1), 100000);
} else {
  if (reporter !== '--json' || !output.startsWith('--outputFile=')) process.exit(2);
  if (mode === 'interrupt') {
    const run = process.env.FLAKECOURT_SCOUT_RUN;
    appendFileSync(`${marker}.calls`, `${run}\n`);
    if (run === '2' && !existsSync(`${marker}.interrupted`)) {
      writeFileSync(`${marker}.interrupted`, '');
      process.exit(2);
    }
  }
  const failed = !existsSync(marker);
  if (mode === 'startup' && !failed) process.exit(1);
  const status = failed ? 'failed' : 'passed';
  writeFileSync(output.slice('--outputFile='.length), JSON.stringify({
    success: !failed, numPassedTests: Number(!failed), numFailedTests: Number(failed),
    testResults: [{ name: 'sample.test.js', status, assertionResults: [{
      fullName: 'suite example', status, duration: 12, failureMessages: failed ? ['oops password=hidden'] : [],
    }] }],
  }));
  process.exitCode = Number(failed);
}
