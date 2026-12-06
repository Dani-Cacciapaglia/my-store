import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { handleGoogleAuth, handleGoogleCallback } from '../src/auth.js';
import { getSafeRedirectUrl, sanitizeRequestPath, secretsMatch, withFreshCorsHeaders } from '../src/utils.js';

const allowAll = { limit: async () => ({ success: true }) };

test('secretsMatch only accepts identical non-empty strings', () => {
  assert.equal(secretsMatch('abc123', 'abc123'), true);
  assert.equal(secretsMatch('abc124', 'abc123'), false);
  assert.equal(secretsMatch('abc', 'abc123'), false);
  assert.equal(secretsMatch('', ''), false);
  assert.equal(secretsMatch('abc', undefined), false);
});

test('OAuth setup rejects a wrong bearer token and stays closed without one configured', async () => {
  const wrong = await handleGoogleAuth(
    new Request('https://store.test/auth/google', { headers: { Authorization: 'Bearer nope' } }),
    { GOOGLE_AUTH_SETUP_TOKEN: 'right-token' },
  );
  assert.equal(wrong.status, 403);

  const closed = await handleGoogleAuth(
    new Request('https://store.test/auth/google', { headers: { Authorization: 'Bearer anything' } }),
    {},
  );
  assert.equal(closed.status, 503);
});

test('OAuth callback refuses an unknown state without exchanging the code', async () => {
  const kv = new Map();
  const env = {
    TOKENS: { get: async k => kv.get(k) ?? null, put: async (k, v) => kv.set(k, v), delete: async k => kv.delete(k) },
  };
  const response = await handleGoogleCallback(
    new Request('https://store.test/auth/google/callback?code=abc&state=forged'),
    env,
  );
  assert.equal(response.status, 400);
  assert.equal(kv.has('access_token'), false);
});

test('OAuth redirect URL must be HTTPS except on localhost', () => {
  assert.equal(getSafeRedirectUrl('https://lapapessavacanze.com/auth/google/callback'), 'https://lapapessavacanze.com/auth/google/callback');
  assert.equal(getSafeRedirectUrl('http://lapapessavacanze.com/auth/google/callback'), null);
  assert.equal(getSafeRedirectUrl('http://localhost:8787/auth/google/callback'), 'http://localhost:8787/auth/google/callback');
  assert.equal(getSafeRedirectUrl('https://evil.example/callback'), null);
});

test('path sanitiser rejects traversal and encoded separators', () => {
  assert.equal(sanitizeRequestPath('/css/style.css'), '/css/style.css');
  assert.equal(sanitizeRequestPath('/../wrangler.toml'), null);
  assert.equal(sanitizeRequestPath('/css/%2e%2e/secret'), null);
  assert.equal(sanitizeRequestPath('/a%5cb'), null);
});

test('malformed paths get a 404 instead of the home page', async () => {
  const response = await worker.fetch(new Request('https://store.test/css/%2e%2e/x'), {
    STATIC_FILES: { get: async () => null },
    PAGES_URL: 'http://localhost:8788',
    CLIENT_RATE_LIMITER: allowAll,
  }, {});
  assert.equal(response.status, 404);
});

test('unknown /api/ paths return JSON 404 even if they look like static files', async () => {
  const response = await worker.fetch(new Request('https://store.test/api/secret.json'), {
    CLIENT_RATE_LIMITER: allowAll,
  }, {});
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'Not found' });
});

test('cached responses never leak the Allow-Origin of a previous caller', () => {
  const cached = new Response('{}', {
    headers: { 'Access-Control-Allow-Origin': 'https://lapapessavacanze.com' },
  });
  const noOrigin = withFreshCorsHeaders(cached.clone(), new Request('https://store.test/api/availability'));
  assert.equal(noOrigin.headers.get('Access-Control-Allow-Origin'), null);

  const evil = withFreshCorsHeaders(cached.clone(), new Request('https://store.test/api/availability', {
    headers: { Origin: 'https://evil.example' },
  }));
  assert.equal(evil.headers.get('Access-Control-Allow-Origin'), null);
});
