import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { request as playwrightRequest } from '@playwright/test';

import { redactCredentials, redactDiagnosticUrl } from '../../e2e/support/logging';
import * as logging from '../../e2e/support/logging';
import { TestWorkspaceFactory } from '../../e2e/support/test-workspace';
import {
  ROOM_UNLOAD_REQUEST_TIMEOUT_MS,
  ROOM_MAINTENANCE_REQUEST_TIMEOUT_MS,
} from '../../../hocuspocus-server/src/room-registry.js';

vi.mock('node:http', async (importOriginal) => ({
  ...await importOriginal(),
  get: vi.fn((_url, _options, callback) => {
    callback({ statusCode: 200, resume: vi.fn() });
    return { setTimeout: vi.fn(), once: vi.fn() };
  }),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const apiResponse = (status, body) => ({
  status: () => status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const adminResponse = () => apiResponse(200, {
  token: JWT,
  user_id: 'admin-id',
  email: 'admin@example.test',
  name: 'Administrator',
  is_admin: true,
});

async function ownedWorkspace() {
  vi.stubEnv('HOCUSPOCUS_SERVICE_TOKEN', 'unit-test-service-token');
  const request = { fetch: vi.fn() };
  request.fetch.mockResolvedValueOnce(adminResponse());
  request.fetch.mockResolvedValueOnce(apiResponse(201, {
    kb_id: 'owned-kb', name: 'Music', slug: 'owned-music', schema_name: 'music',
  }));
  const factory = new TestWorkspaceFactory(request);
  await factory.getOrCreateKnowledgebase('Music');
  request.fetch.mockClear();
  return { factory, request };
}

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.signature';

describe('E2E credential redaction', () => {
  it('redacts browser messages before logging or storage', () => {
    const message = `Bearer secret-value ${JWT} {"password":"visible"} {\\"token\\":\\"escaped\\"}`;

    expect(redactCredentials(message)).toBe(
      'Bearer [REDACTED] [REDACTED_JWT] {"password":"[REDACTED]"} {\\"token\\":\\"[REDACTED]\\"}',
    );
  });

  it('redacts credential query values from diagnostic URLs', () => {
    expect(redactDiagnosticUrl('http://localhost/reset?token=secret&next=%2Fadmin')).toBe(
      'http://localhost/reset?token=[REDACTED]&next=%2Fadmin',
    );
  });
});

describe('E2E fixture request error redaction', () => {
  it('reports account provisioning transport failure without retrying or retaining credentials', async () => {
    const request = { fetch: vi.fn() };
    request.fetch.mockResolvedValueOnce(adminResponse());
    request.fetch.mockRejectedValueOnce(new Error(
      `socket hang up\nCall log:\n  - Authorization: Bearer ${JWT}\n  - {"password":"E2e-Test-Password-123!"}`,
    ));
    const factory = new TestWorkspaceFactory(request);

    const error = await factory.getOrCreateAccount('Alice').catch((failure) => failure);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toContain('POST http://localhost:8000/admin/users');
    expect(error.message).toContain('socket hang up');
    expect(error.message).toContain('HTTP 200');
    expect(error.stack).not.toContain(JWT);
    expect(error.stack).not.toContain('E2e-Test-Password-123!');
    expect(error.cause).toBeUndefined();
    expect(request.fetch).toHaveBeenCalledTimes(2);
  });

  it('redacts login transport failures without preserving the unsafe original cause', async () => {
    const request = { fetch: vi.fn().mockRejectedValue(new Error(`socket hang up Bearer ${JWT}`)) };
    const factory = new TestWorkspaceFactory(request);

    const error = await factory.getAdminAccount().catch((failure) => failure);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toContain('socket hang up');
    expect(error.stack).not.toContain(JWT);
    expect(error.cause).toBeUndefined();
    expect(request.fetch).toHaveBeenCalledTimes(1);
  });

  it('redacts credentials in unsuccessful authenticated response bodies', async () => {
    const request = { fetch: vi.fn() };
    request.fetch.mockResolvedValueOnce(adminResponse());
    request.fetch.mockResolvedValueOnce(apiResponse(403, { token: JWT, password: 'visible' }));
    const factory = new TestWorkspaceFactory(request);

    const error = await factory.getOrCreateAccount('Alice').catch((failure) => failure);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toContain('403');
    expect(error.message).not.toContain(JWT);
    expect(error.message).not.toContain('visible');
  });
});

describe('E2E provisioning transport', () => {
  it('creates an account once without reusing a connection the server can close', async () => {
    const seenSockets = new WeakSet();
    let rejectedReuse = 0;
    let accountsCreated = 0;
    const server = createServer((request, response) => {
      // Model an idle connection being closed as the next request arrives.
      if (seenSockets.has(request.socket)) {
        rejectedReuse += 1;
        request.socket.destroy();
        return;
      }
      seenSockets.add(request.socket);
      response.setHeader('Content-Type', 'application/json');
      if (request.url === '/admin/users') {
        accountsCreated += 1;
        response.statusCode = 201;
        response.end(JSON.stringify({ user_id: 'alice', email: 'alice@example.test', name: 'Alice', is_admin: false }));
      } else {
        response.end(JSON.stringify({ token: JWT, user_id: 'admin', email: 'admin@example.test', name: 'Admin', is_admin: true }));
      }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const api = await playwrightRequest.newContext();
    const origin = `http://127.0.0.1:${server.address().port}`;
    const factory = new TestWorkspaceFactory({
      fetch: (url, options) => api.fetch(`${origin}${new URL(url).pathname}`, options),
    });
    try {
      const account = await factory.getOrCreateAccount('Alice');
      expect(account.userId).toBe('alice');
      expect(accountsCreated).toBe(1);
      expect(rejectedReuse).toBe(0);
    } finally {
      await api.dispose();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('E2E workspace cleanup diagnostics', () => {
  it('waits for an 8.2 second protected unload before deleting the knowledgebase', async () => {
    vi.useFakeTimers();
    const { factory, request } = await ownedWorkspace();
    let unloaded = false;
    let deleted = false;
    request.fetch.mockImplementation((_url, options) => new Promise((resolve, reject) => {
      if (options.method === 'POST') {
        setTimeout(() => { unloaded = true; resolve(apiResponse(200, { unloaded: true })); }, 8_225);
        setTimeout(() => reject(new Error('request deadline exceeded')), options.timeout);
      } else {
        expect(unloaded).toBe(true);
        deleted = true;
        resolve(apiResponse(204));
      }
    }));

    const cleanup = factory.cleanup();
    await vi.advanceTimersByTimeAsync(8_000);
    expect(deleted).toBe(false);
    await vi.advanceTimersByTimeAsync(225);
    await expect(cleanup).resolves.toBeUndefined();
    expect(deleted).toBe(true);
    expect(request.fetch.mock.calls[0][1].timeout).toBe(ROOM_UNLOAD_REQUEST_TIMEOUT_MS);
  });

  it('reserves a full unload and maintenance-backed deletion budget for every owned knowledgebase', async () => {
    vi.useFakeTimers();
    const { factory, request } = await ownedWorkspace();
    request.fetch.mockResolvedValueOnce(apiResponse(201, {
      kb_id: 'second-kb', name: 'Second', slug: 'second-music', schema_name: 'music',
    }));
    await factory.getOrCreateKnowledgebase('Second');
    request.fetch.mockClear();
    const deleted = [];
    const unloadDelay = ROOM_UNLOAD_REQUEST_TIMEOUT_MS - 1;
    const deleteDelay = 2 * ROOM_MAINTENANCE_REQUEST_TIMEOUT_MS + 7_999;
    request.fetch.mockImplementation((url, options) => new Promise((resolve, reject) => {
      const delay = options.method === 'POST' ? unloadDelay : deleteDelay;
      setTimeout(() => {
        if (options.method === 'DELETE') deleted.push(url);
        resolve(apiResponse(options.method === 'POST' ? 200 : 204, { unloaded: true }));
      }, delay);
      setTimeout(() => reject(new Error('request deadline exceeded')), options.timeout);
    }));

    const cleanup = factory.cleanup();
    await vi.advanceTimersByTimeAsync(2 * (unloadDelay + deleteDelay));
    await expect(cleanup).resolves.toBeUndefined();
    expect(deleted).toEqual([
      'http://localhost:8000/registry/knowledgebases/second-kb',
      'http://localhost:8000/registry/knowledgebases/owned-kb',
    ]);
  });

  it('fails a blocked unload at its bounded request deadline and never deletes the room', async () => {
    vi.useFakeTimers();
    const { factory, request } = await ownedWorkspace();
    request.fetch.mockImplementation((_url, options) => new Promise((_resolve, reject) => {
      setTimeout(() => reject(new Error('request deadline exceeded')), options.timeout);
    }));

    const cleanup = factory.cleanup().catch((error) => error);
    await vi.advanceTimersByTimeAsync(ROOM_UNLOAD_REQUEST_TIMEOUT_MS);
    expect((await cleanup).message).toContain('request deadline exceeded');
    expect(request.fetch).toHaveBeenCalledTimes(1);
    expect(request.fetch.mock.calls[0][1].method).toBe('POST');
  });

  it.each([500, 503])('waits through an HTTP %s unload refusal before deleting the knowledgebase', async (status) => {
    vi.useFakeTimers();
    const { factory, request } = await ownedWorkspace();
    request.fetch.mockResolvedValueOnce(apiResponse(status, { errorCode: 'ROOM_ACTIVE_OR_UNCONFIRMED' }));
    request.fetch.mockResolvedValueOnce(apiResponse(200, { unloaded: true }));
    request.fetch.mockResolvedValueOnce(apiResponse(204, undefined));

    const cleanup = factory.cleanup({ timeoutMs: 250 });
    await vi.advanceTimersByTimeAsync(100);
    await expect(cleanup).resolves.toBeUndefined();

    expect(request.fetch.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      ['http://localhost:1235/unload/kb-owned-music', 'POST'],
      ['http://localhost:1235/unload/kb-owned-music', 'POST'],
      ['http://localhost:8000/registry/knowledgebases/owned-kb', 'DELETE'],
    ]);
  });

  it('fails with redacted transient unload refusals once the total deadline passes', async () => {
    vi.useFakeTimers();
    const { factory, request } = await ownedWorkspace();
    request.fetch.mockResolvedValue(apiResponse(503, { errorCode: 'ROOM_ACTIVE_OR_UNCONFIRMED', token: JWT }));
    const startedAt = Date.now();

    const cleanup = factory.cleanup({ timeoutMs: 150 }).catch((failure) => failure);
    await vi.advanceTimersByTimeAsync(150);
    const error = await cleanup;

    expect(Date.now() - startedAt).toBe(150);
    expect(request.fetch).toHaveBeenCalledTimes(2);
    expect(request.fetch.mock.calls.map(([, options]) => options.timeout)).toEqual([150, 50]);
    expect(error.message).toContain('HTTP 503');
    expect(error.message).toContain('ROOM_ACTIVE_OR_UNCONFIRMED');
    expect(error.message).not.toContain(JWT);
    expect(request.fetch.mock.calls.every(([, options]) => options.method === 'POST')).toBe(true);
  });

  it('fails without retrying a permanent unload rejection or deleting the unconfirmed room', async () => {
    const { factory, request } = await ownedWorkspace();
    request.fetch.mockResolvedValue(apiResponse(401, { error: 'Service authentication is required' }));

    await expect(factory.cleanup()).rejects.toThrow('HTTP 401');

    expect(request.fetch).toHaveBeenCalledTimes(1);
  });

  it('fails with redacted transport diagnostics without retrying unload transport failures', async () => {
    const { factory, request } = await ownedWorkspace();
    request.fetch.mockRejectedValue(new Error(`socket hang up Bearer ${JWT}`));

    const error = await factory.cleanup().catch((failure) => failure);

    expect(request.fetch).toHaveBeenCalledTimes(1);
    expect(error.message).toContain('socket hang up');
    expect(error.message).not.toContain(JWT);
  });

  it('fails when the knowledgebase deletion is refused after a confirmed unload', async () => {
    const { factory, request } = await ownedWorkspace();
    request.fetch.mockResolvedValueOnce(apiResponse(200, { unloaded: true }));
    request.fetch.mockResolvedValueOnce(apiResponse(500, { detail: 'TypeDB unavailable' }));

    await expect(factory.cleanup()).rejects.toThrow('knowledgebase owned-kb: HTTP 500');
  });
});
