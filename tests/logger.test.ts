import { afterEach, expect, it, vi } from 'vitest';
import { redact } from '../src/logger.ts';

afterEach(() => vi.unstubAllEnvs());

const sha = 'f0340bd054c07ae70780c6dc72a99728826c8c05';
const testId = 'packages/authentication/tests/refresh-token.test.ts::refreshes an expired token';

it.each([
  `commit=${sha}`, `test=${testId}`, 'src/security/authorization/password-reset/validation.test.ts',
  String.raw`packages\authentication\tests\credentials\session-handler.test.ts`,
  'a_long_descriptive_test_identifier_that_exceeds_32_characters', 'src/task-runner/dispatch.test.ts',
])('keeps report detail: %s', text => {
  expect(redact(text)).toBe(text);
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
