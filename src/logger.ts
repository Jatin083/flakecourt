import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Role } from './types.js';

export interface Event {
  time: number;
  role: Role;
  attempt: number;
  status: 'started' | 'completed' | 'interrupted' | 'accepted' | 'rejected' | 'needs-human';
}

// One writer per run. A crash before rename leaves the previous snapshot intact.
export async function replace(path: string, text: string) {
  await writeFile(`${path}.tmp`, text, { flush: true });
  await rename(`${path}.tmp`, path);
}

// Rebuild from the checkpoint, never append untrusted agent output or errors.
export function writeLog(dir: string, events: Event[]) {
  const lines = events.map(({ time, role, attempt, status }) => {
    if (!['Scout', 'Diagnoser', 'Fixer', 'Judge', 'Reporter'].includes(role) ||
        !['started', 'completed', 'interrupted', 'accepted', 'rejected', 'needs-human'].includes(status) ||
        !Number.isInteger(attempt) || attempt < 1 || attempt > 3 || !Number.isSafeInteger(time)) {
      throw new Error('Invalid log event');
    }
    return `${new Date(time).toISOString()} ${role} attempt=${attempt} ${status}\n`;
  });
  return replace(join(dir, 'run.log'), lines.join(''));
}
