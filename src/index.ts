import { redact } from './logger.ts';
import { openScout } from './scout-cli.ts';
import { stubs } from './stubs.ts';
import { resume } from './workflow.ts';

try {
  const args = process.argv.slice(2);
  const standalone = args[0] === 'scout';
  const { id, Scout } = await openScout(standalone ? args.slice(1) : args);
  if (standalone) await Scout();
  else console.log(`Workflow: ${await resume('runs', id, { ...stubs, Scout })}`);
} catch (error) {
  console.error(redact(error instanceof Error ? error.message : 'Run interrupted'));
  process.exitCode = 1;
}
