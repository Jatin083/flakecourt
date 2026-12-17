import { appendFile, readFile } from 'node:fs/promises';
import { maskKnownCredentialValues } from '@future-agi/omega-core';
import type { CaseData, Role } from './types.js';

// Match credential syntax, not length: a commit SHA and a test name can both be long.
const providerToken = /\b(?:sk-|gh[pousr]_|github_pat_|AKIA|ASIA(?=[A-Z0-9]{16})|xox[baprs]-|sq[aurp]_|npm_|AIza)[\w.-]+|\beyJ[\w-]+\.[\w-]+\.[\w-]+/g;
const assignment = /\b(?:[\w-]+[_-])?(?:password|passwd|token|api[-_ ]?key|secret|credentials?|sessionid|access_key|signature|authorization|cookie)["']?\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s&,;]+)/gi;

// Treat all role text as untrusted, including exception messages and test IDs.
export function redact(text: string, limit = 140) {
  if (text.length > 2048) return '[oversized detail omitted]';
  let safe = maskKnownCredentialValues(text);
  for (const [name, value] of Object.entries(process.env)) {
    if (value && /token|secret|password|credential|key|auth/i.test(name)) {
      safe = safe.replaceAll(value, '[redacted]');
    }
  }
  return safe
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*/gi, '[redacted]')
    .replace(/\b(?:authorization|(?:set-)?cookie)\s*:\s*[^\r\n]*/gi, '[redacted]')
    .replace(/\b(?:bearer|basic|token|password|passwd|secret|api[-_ ]?key)\s+(?![:=])\S+/gi, '[redacted]')
    .replace(assignment, '[redacted]')
    .replace(/\bsecret-[\w-]+/gi, '[redacted]')
    .replace(providerToken, '[redacted]')
    .replace(/[a-z][\w+.-]*:\/\/\S+/gi, '[redacted]')
    .replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ')
    .slice(0, limit);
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
  return appendFile(path, `${new Date().toISOString()} ${event} — ${redact(message, 512)}\n`, { flush: true });
}
