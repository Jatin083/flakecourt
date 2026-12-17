import { appendFile, readFile } from 'node:fs/promises';
import { maskKnownCredentialValues } from '@future-agi/omega-core';
import type { CaseData, Role } from './types.js';

// Treat all role text as untrusted, including exception messages and test IDs.
export function redact(text: string) {
  if (text.length > 2048) return '[oversized detail omitted]';
  let safe = maskKnownCredentialValues(text);
  for (const [name, value] of Object.entries(process.env)) {
    if (value && /token|secret|password|credential|key|auth/i.test(name)) {
      safe = safe.replaceAll(value, '[redacted]');
    }
  }
  return safe
    .replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/(?:authorization|bearer|basic|password|passwd|token|api[-_ ]?key|secret|credential|cookie|private key|sessionid|access_key|signature).*/i, '[redacted]')
    .replace(/\S+:\/\/\S+|(?:sk-|gh[pousr]_|github_pat_|AKIA|xox[baprs]-)\S+|[\w+\/=.-]{32,}/gi, '[redacted]')
    .slice(0, 140);
}

export async function lastLine(path: string) {
  try {
    return (await readFile(path, 'utf8')).trimEnd().split('\n').at(-1);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export function detail(role: Role, data: CaseData): string {
  const sample = data.sample;
  switch (role) {
    case 'Scout': return sample
      ? `test=${sample.testId} failures=${sample.failures}/${sample.runs} rate=${(100 * sample.failureRate).toFixed(2)}%`
      : 'no flaky tests';
    case 'Diagnoser': return `cause=${data.cause ?? 'unknown'}`;
    case 'Fixer': return `revision=${data.revision ?? 'none'}`;
    case 'Judge': return `reason=${data.judgment?.reason ?? 'missing'}`;
    case 'Reporter': return `outcome=${data.outcome}`;
  }
}

export function log(path: string, event: string, message: string) {
  return appendFile(path, `${new Date().toISOString()} ${event} — ${redact(message)}\n`, { flush: true });
}
