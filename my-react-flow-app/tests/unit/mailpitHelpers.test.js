import { createServer } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';

let server;

afterEach(async () => {
  delete process.env.MAILPIT_URL;
  vi.resetModules();
  if (server) {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    server = undefined;
  }
});

describe('clearMailbox', () => {
  it('fails when MailPit rejects message deletion', async () => {
    let method;
    server = createServer((request, response) => {
      method = request.method;
      response.writeHead(500, { 'content-type': 'text/plain' });
      response.end('injected failure');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    process.env.MAILPIT_URL = `http://127.0.0.1:${address.port}`;

    const { clearMailbox } = await import('../../e2e/support/mailpit-helpers');

    await expect(clearMailbox()).rejects.toThrow('MailPit message deletion failed with status 500');
    expect(method).toBe('DELETE');
  });
});
