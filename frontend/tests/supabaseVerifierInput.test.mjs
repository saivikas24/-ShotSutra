import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeAuthFailure, parseCredentials } from '../scripts/supabaseVerifierInput.mjs';

test('Credential transport preserves password spaces, punctuation, and Unicode', () => {
  const credentials = [
    { email: '  fixture-a@example.test  ', password: '  fictitious "quote" \' $ ` & \\ Ω 😀  ' },
    { email: 'fixture-b@example.test', password: '\t other fake value \t' },
  ];
  for (const end of ['', '\n', '\r\n']) {
    assert.deepEqual(parseCredentials(JSON.stringify(credentials) + end), [
      { ...credentials[0], email: 'fixture-a@example.test' }, credentials[1],
    ]);
  }
});

test('Malformed, missing, or duplicate credentials are rejected generically', () => {
  assert.equal(parseCredentials('not JSON'), null);
  assert.equal(parseCredentials(JSON.stringify([{ email: 'a@example.test', password: 'x' }])), null);
  assert.equal(parseCredentials(JSON.stringify([
    { email: 'a@example.test', password: 'x' }, { email: ' A@example.test ', password: 'y' },
  ])), null);
  assert.equal(parseCredentials(JSON.stringify([
    { email: 'a@example.test', password: '' }, { email: 'b@example.test', password: 'y' },
  ])), null);
});

test('Supabase diagnostic output uses only recognized codes and bounded status values', () => {
  const cases = [
    [{ code: 'invalid_credentials', status: 400 }, /Credentials rejected.*HTTP 400, invalid_credentials/],
    [{ code: 'email_not_confirmed', status: 400 }, /not confirmed.*HTTP 400, email_not_confirmed/],
    [{ status: 429 }, /rate limit.*HTTP 429/],
    [{ code: 'over_request_rate_limit', status: 429 }, /rate limit.*over_request_rate_limit/],
    [{ name: 'AuthRetryableFetchError', status: 0 }, /connectivity.*no HTTP status, transport error/],
    [{ name: 'TimeoutError' }, /transport error/],
  ];
  for (const [error, expected] of cases) assert.match(describeAuthFailure(error), expected);
  assert.doesNotMatch(describeAuthFailure({ message: 'SECRET', code: 'SECRET', status: 'SECRET' }), /SECRET/);
});
