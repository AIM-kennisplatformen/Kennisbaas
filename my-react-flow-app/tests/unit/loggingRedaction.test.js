import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { request as playwrightRequest } from '@playwright/test';

import { redactCredentials, redactDiagnosticUrl } from '../../e2e/support/logging';
import * as logging from '../../e2e/support/logging';
import { TestWorkspaceFactory } from '../../e2e/support/test-workspace';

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
  it.each([500, 503])('waits through an HTTP %s unload refusal before deleting the knowledgebase', async (status) => {
    vi.useFakeTimers();
    const warning = vi.spyOn(logging, 'logWarn').mockImplementation(() => {});
    const { factory, request } = await ownedWorkspace();
    request.fetch.mockResolvedValueOnce(apiResponse(status, { errorCode: 'ROOM_ACTIVE_OR_UNCONFIRMED' }));
    request.fetch.mockResolvedValueOnce(apiResponse(200, { unloaded: true }));
    request.fetch.mockResolvedValueOnce(apiResponse(204, undefined));

    const cleanup = factory.cleanup({ timeoutMs: 250 });
    await vi.advanceTimersByTimeAsync(100);
    await cleanup;

    expect(request.fetch.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      ['http://localhost:1235/unload/kb-owned-music', 'POST'],
      ['http://localhost:1235/unload/kb-owned-music', 'POST'],
      ['http://localhost:8000/registry/knowledgebases/owned-kb', 'DELETE'],
    ]);
    expect(warning).not.toHaveBeenCalled();
  });

  it('keeps repeated transient unload failures visible and stops at the total deadline', async () => {
    vi.useFakeTimers();
    const warning = vi.spyOn(logging, 'logWarn').mockImplementation(() => {});
    const { factory, request } = await ownedWorkspace();
    request.fetch.mockResolvedValue(apiResponse(503, { errorCode: 'ROOM_ACTIVE_OR_UNCONFIRMED', token: JWT }));
    const startedAt = Date.now();

    const cleanup = factory.cleanup({ timeoutMs: 150 });
    await vi.advanceTimersByTimeAsync(150);
    await cleanup;

    expect(Date.now() - startedAt).toBe(150);
    expect(request.fetch).toHaveBeenCalledTimes(2);
    expect(request.fetch.mock.calls.map(([, options]) => options.timeout)).toEqual([150, 50]);
    expect(warning.mock.calls.flat().join('\n')).toContain('HTTP 503');
    expect(warning.mock.calls.flat().join('\n')).toContain('ROOM_ACTIVE_OR_UNCONFIRMED');
    expect(warning.mock.calls.flat().join('\n')).not.toContain(JWT);
    expect(request.fetch.mock.calls.every(([, options]) => options.method === 'POST')).toBe(true);
  });

  it('does not retry permanent unload rejections or delete an unconfirmed room', async () => {
    const warning = vi.spyOn(logging, 'logWarn').mockImplementation(() => {});
    const { factory, request } = await ownedWorkspace();
    request.fetch.mockResolvedValue(apiResponse(401, { error: 'Service authentication is required' }));

    await factory.cleanup();

    expect(request.fetch).toHaveBeenCalledTimes(1);
    expect(warning.mock.calls.flat().join('\n')).toContain('HTTP 401');
  });

  it('retains useful redacted transport diagnostics without retrying unload transport failures', async () => {
    const warning = vi.spyOn(logging, 'logWarn').mockImplementation(() => {});
    const { factory, request } = await ownedWorkspace();
    request.fetch.mockRejectedValue(new Error(`socket hang up Bearer ${JWT}`));

    await factory.cleanup();

    const diagnostics = warning.mock.calls.flat().join('\n');
    expect(request.fetch).toHaveBeenCalledTimes(1);
    expect(diagnostics).toContain('socket hang up');
    expect(diagnostics).not.toContain(JWT);
  });
});
