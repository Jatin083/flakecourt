import { createRun, resume } from './workflow.js';
import { stubs } from './stubs.js';

try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== 'resume')) throw new Error();
  const id = args.length ? args[1] : await createRun('.stub-runs');
  if (!args.length) console.log(`Stub run: ${id}`);
  const outcome = await resume('.stub-runs', id, stubs);
  console.log(outcome === 'accepted' ? 'Stub: accepted' : 'Stub: needs-human');
} catch {
  console.error('Run unavailable or interrupted. Usage: npm run resume -- <run-id>');
  process.exitCode = 1;
}
