import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resume } from '../../src/workflow.ts';
import { stubs } from '../../src/stubs.ts';
import type { Context } from '../../src/types.ts';

const [root, id, mode] = process.argv.slice(2);
const record = ({ key }: Context) => appendFile(join(root, 'calls'), `${key}\n`, { flush: true });
const outcome = await resume(root, id, {
  async Scout(ctx) {
    await record(ctx);
    return { testId: 'timing.test', failures: 2, runs: 6 };
  },
  async Diagnoser(ctx) {
    await record(ctx);
    return 'late completion';
  },
  async Fixer(ctx) {
    await record(ctx);
    if (mode === 'crash' && ctx.attempt === 2) {
      // Hold this specific tool open until the parent forcibly terminates us.
      await new Promise(() => {
        setInterval(() => {}, 1000);
        process.send!('inside Fixer');
      });
    }
    return `patch-${ctx.attempt}`;
  },
  async Judge(ctx) {
    await record(ctx);
    return stubs.Judge(ctx);
  },
  Reporter: record,
});
if (outcome !== 'needs-human') throw new Error('Unexpected outcome');
