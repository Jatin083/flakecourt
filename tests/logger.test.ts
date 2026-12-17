import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { log, redact } from '../src/logger.ts';

afterEach(() => vi.unstubAllEnvs());

const sha = 'f0340bd054c07ae70780c6dc72a99728826c8c05';
const testId = 'packages/authentication/tests/refresh-token.test.ts::refreshes an expired token';

it.each([
  `commit=${sha}`, `test=${testId}`, 'src/security/authorization/password-reset/validation.test.ts',
  String.raw`packages\authentication\tests\credentials\session-handler.test.ts`,
  'a_long_descriptive_test_identifier_that_exceeds_32_characters', 'src/task-runner/dispatch.test.ts',
  'packages/secret-manager/token.test.ts::token refresh handles password changes',
])('keeps report detail: %s', text => {
  expect(redact(text)).toBe(text);
});

const github = `https://github.com/Jatin083/flakecourt/blob/${sha}/src/logger.ts#L12-L24`;
const sonar = 'https://sonarcloud.io/dashboard?id=Jatin083_flakecourt&pullRequest=42';

it('writes complete report details together on one log line', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'logger-'));
  try {
    const path = join(dir, 'run.log');
    const message = `test=${testId} commit=${sha} ${github} ${sonar}`;
    await log(path, 'Reporter', message);
    expect(await readFile(path, 'utf8')).toContain(`Reporter — ${message}\n`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('strips URL credentials, tracking parameters and unsafe fragments', () => {
  const link = sonar.replace('https://', 'https://user:not-for-logs@');
  expect(redact(`${link}&token=not-for-logs&extra=private#not-for-logs`)).toBe(sonar);
  expect(redact(`${github.split('#')[0]}?access_token=not-for-logs`)).toBe(github.split('#')[0]);
});

it('rejects encoded secrets even in otherwise allowed URL fields', () => {
  vi.stubEnv('SCOUT_TEST_SECRET', 'sensitive/value');
  const masked = redact(`${sonar}&branch=sensitive%2Fvalue`);
  expect(masked).toContain('[redacted]');
  expect(masked).not.toContain('sensitive');
  expect(redact(`${sonar}&branch=ghp%5Fnot-for-logs`)).toBe('[redacted]');
});

it('checks parsed origins, including the configured SonarQube server', () => {
  vi.stubEnv('SONAR_HOST_URL', 'https://quality.example.test:9443/');
  const dashboard = 'https://quality.example.test:9443/dashboard?id=flakecourt&branch=fix%2Frace';
  expect(redact(dashboard)).toBe(dashboard);
  for (const link of ['https://github.com.example.test/path', 'https://github.com@example.test/path',
    'https://quality.example.test/path', 'http://sonarcloud.io/path', 'file:///private/data']) {
    expect(redact(link)).toBe('[redacted]');
  }
});

it('masks configured values even if they look like a commit', () => {
  vi.stubEnv('SCOUT_TEST_SECRET', sha);
  expect(redact(`revision=${sha}`)).not.toContain(sha);
});

it.each([
  'Authorization: Bearer not-for-logs', 'Basic not-for-logs', 'Cookie: a=1; b=not-for-logs',
  'password="two words not-for-logs"', 'api_key=not-for-logs', 'GITHUB_TOKEN=not-for-logs',
  'ghp_not-for-logs', 'github_pat_not-for-logs', 'sqp_not-for-logs', 'sk-not-for-logs',
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.not-for-logs', '-----BEGIN PRIVATE KEY-----\nnot-for-logs',
])('masks credential case %#', credential => {
  expect(redact(credential)).not.toContain('not-for-logs');
});

it('masks the whole quoted value, including spaces', () => {
  const value = 'sensitive data with spaces';
  expect(redact(`password="${value}" after`)).toBe('[redacted] after');
});

it('keeps nearby evidence after masking a secret and prevents forged lines', () => {
  expect(redact(`token=not-for-logs\r\ncommit=${sha}`)).toBe(`[redacted] commit=${sha}`);
});
