import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyTokenWithBackend } from '../src/extensions/auth.js';

const backendUrl = 'http://backend.test';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('verifyTokenWithBackend rejects a missing token without fetching', async () => {
  let fetched = false;
  await assert.rejects(
    verifyTokenWithBackend('', 'kb-music', {
      backendUrl,
      fetchImpl: async () => {
        fetched = true;
        return jsonResponse({});
      },
    }),
    /Authentication required/,
  );
  assert.equal(fetched, false);
});

test('verifyTokenWithBackend reports network failures without exposing the token', async () => {
  const secret = 'kb-entry-secret';
  await assert.rejects(
    verifyTokenWithBackend(secret, 'kb-music', {
      backendUrl,
      fetchImpl: async () => {
        throw new Error('connection refused');
      },
    }),
    (error) => {
      assert.match(error.message, /Authentication service unavailable/);
      assert.match(error.message, /connection refused/);
      assert.doesNotMatch(error.message, new RegExp(secret));
      return true;
    },
  );
});

test('verifyTokenWithBackend returns the backend authentication error for non-2xx responses', async () => {
  await assert.rejects(
    verifyTokenWithBackend('bad-token', 'kb-music', {
      backendUrl,
      fetchImpl: async () => jsonResponse({ detail: 'Room does not match token' }, 403),
    }),
    /Room does not match token/,
  );
});

test('verifyTokenWithBackend rejects malformed JSON', async () => {
  await assert.rejects(
    verifyTokenWithBackend('valid-token', 'kb-music', {
      backendUrl,
      fetchImpl: async () => new Response('not-json', { status: 200 }),
    }),
    /malformed JSON/,
  );
});

test('verifyTokenWithBackend posts the room credential and returns canonical kb_slug auth', async () => {
  let request;
  const payload = await verifyTokenWithBackend('valid-token', 'kb-music', {
    backendUrl,
    fetchImpl: async (url, options) => {
      request = { url, options };
      return jsonResponse({ username: 'alice', kb_slug: 'music', schema_name: 'music' });
    },
  });

  assert.equal(request.url, 'http://backend.test/auth/verify');
  assert.equal(request.options.method, 'POST');
  assert.deepEqual(JSON.parse(request.options.body), {
    token: 'valid-token',
    document_name: 'kb-music',
  });
  assert.deepEqual(payload, {
    username: 'alice',
    kb_slug: 'music',
    schema_name: 'music',
  });
  assert.equal('team_slug' in payload, false);
});
