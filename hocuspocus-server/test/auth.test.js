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
    (error) => {
      assert.match(error.message, /Authentication required/);
      assert.notEqual(error.code, 'AUTHENTICATION_SERVICE_UNAVAILABLE');
      return true;
    },
  );
  assert.equal(fetched, false);
});

test('verifyTokenWithBackend reports network failures without exposing the token', async () => {
  const secret = 'kb-entry-secret';
  await assert.rejects(
    verifyTokenWithBackend(secret, 'kb-music', {
      backendUrl,
      fetchImpl: async () => {
        throw new Error(`connection refused for ${secret}`);
      },
    }),
    (error) => {
      assert.match(error.message, /Authentication service unavailable/);
      assert.match(error.message, /connection refused/);
      assert.equal(error.code, 'AUTHENTICATION_SERVICE_UNAVAILABLE');
      assert.doesNotMatch(error.message, new RegExp(secret));
      return true;
    },
  );
});

test('verifyTokenWithBackend classifies a backend 503 JSON response as unavailable without exposing the token', async () => {
  const secret = 'kb-entry-secret';
  await assert.rejects(
    verifyTokenWithBackend(secret, 'kb-music', {
      backendUrl,
      fetchImpl: async () => jsonResponse({ detail: `Backend unavailable for ${secret}` }, 503),
    }),
    (error) => {
      assert.equal(error.code, 'AUTHENTICATION_SERVICE_UNAVAILABLE');
      assert.doesNotMatch(error.message, new RegExp(secret));
      return true;
    },
  );
});

test('verifyTokenWithBackend classifies a backend 503 non-JSON response as unavailable without exposing the token', async () => {
  const secret = 'kb-entry-secret';
  await assert.rejects(
    verifyTokenWithBackend(secret, 'kb-music', {
      backendUrl,
      fetchImpl: async () => new Response(`Backend unavailable for ${secret}`, { status: 503 }),
    }),
    (error) => {
      assert.equal(error.code, 'AUTHENTICATION_SERVICE_UNAVAILABLE');
      assert.doesNotMatch(error.message, new RegExp(secret));
      return true;
    },
  );
});

test('verifyTokenWithBackend preserves a genuine 403 denial without marking it unavailable', async () => {
  const secret = 'bad-token';
  await assert.rejects(
    verifyTokenWithBackend(secret, 'kb-music', {
      backendUrl,
      fetchImpl: async () => jsonResponse({ detail: `Room does not match token ${secret}` }, 403),
    }),
    (error) => {
      assert.match(error.message, /Room does not match token/);
      assert.notEqual(error.code, 'AUTHENTICATION_SERVICE_UNAVAILABLE');
      assert.doesNotMatch(error.message, new RegExp(secret));
      return true;
    },
  );
});

test('verifyTokenWithBackend keeps a non-JSON 403 response denied rather than unavailable', async () => {
  await assert.rejects(
    verifyTokenWithBackend('bad-token', 'kb-music', {
      backendUrl,
      fetchImpl: async () => new Response('Forbidden', { status: 403 }),
    }),
    (error) => {
      assert.notEqual(error.code, 'AUTHENTICATION_SERVICE_UNAVAILABLE');
      return true;
    },
  );
});

test('verifyTokenWithBackend classifies malformed successful JSON as unavailable', async () => {
  await assert.rejects(
    verifyTokenWithBackend('valid-token', 'kb-music', {
      backendUrl,
      fetchImpl: async () => new Response('not-json', { status: 200 }),
    }),
    (error) => {
      assert.match(error.message, /malformed JSON/);
      assert.equal(error.code, 'AUTHENTICATION_SERVICE_UNAVAILABLE');
      return true;
    },
  );
});

test('verifyTokenWithBackend classifies a successful null payload as unavailable', async () => {
  await assert.rejects(
    verifyTokenWithBackend('valid-token', 'kb-music', {
      backendUrl,
      fetchImpl: async () => jsonResponse(null),
    }),
    (error) => {
      assert.match(error.message, /malformed JSON/);
      assert.equal(error.code, 'AUTHENTICATION_SERVICE_UNAVAILABLE');
      return true;
    },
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
