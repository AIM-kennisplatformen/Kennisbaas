import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

import RedactingReporter, { redactTraceArchive } from '../../e2e/support/redacting-reporter';

let directory;

afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

describe('redactTraceArchive', () => {
  it('removes credentials while keeping a readable trace archive', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'redacted-trace-'));
    const archive = path.join(directory, 'trace.zip');
    const secret = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.signature';
    await writeFile(archive, zipSync({
      'console.log': strToU8(`{"password":"raw-password"} Bearer raw-token ${secret}`),
      'image.png': new Uint8Array([0, 255, 0, 255]),
    }));

    await redactTraceArchive(archive);

    const entries = unzipSync(new Uint8Array(await readFile(archive)));
    const trace = strFromU8(entries['console.log']);
    expect(trace).toContain('Bearer [REDACTED]');
    expect(trace).toContain('[REDACTED_JWT]');
    expect(trace).not.toContain('raw-token');
    expect(trace).not.toContain('raw-password');
    expect(entries['image.png']).toEqual(new Uint8Array([0, 255, 0, 255]));
  });

  it('preserves escaped selectors and JSON records while redacting nested request credentials', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'redacted-trace-'));
    const archive = path.join(directory, 'trace.zip');
    const selector = 'internal:testid=[data-testid="login-screen"s]';
    const records = [
      { type: 'before', callId: 'call@1', params: { selector, expression: 'to.be.visible' } },
      { type: 'resource-snapshot', snapshot: {
        request: {
          url: 'http://localhost/login?token=query-secret',
          headers: [{ name: 'Authorization', value: 'Bearer header-secret' }],
          postData: { mimeType: 'application/json', text: JSON.stringify({ password: 'body-secret', email: 'member@example.test' }) },
        },
        response: { status: 200 },
      } },
    ];
    const resource = { token: 'resource-secret', nested: [{ password: 'nested-"secret"' }], selector, status: 200 };
    await writeFile(archive, zipSync({
      '0-trace.trace': strToU8(`${records.map((record) => JSON.stringify(record)).join('\n')}\n`),
      'resources/response.json': strToU8(JSON.stringify(resource)),
    }));

    await redactTraceArchive(archive);

    const entries = unzipSync(new Uint8Array(await readFile(archive)));
    const text = strFromU8(entries['0-trace.trace']);
    const redacted = text.trimEnd().split('\n').map((line) => JSON.parse(line));
    const response = JSON.parse(strFromU8(entries['resources/response.json']));
    expect(redacted[0]).toEqual(records[0]);
    expect(redacted[1].snapshot.response.status).toBe(200);
    expect(redacted[1].snapshot.request.headers[0].name).toBe('Authorization');
    expect(JSON.parse(redacted[1].snapshot.request.postData.text)).toEqual({ password: '[REDACTED]', email: 'member@example.test' });
    expect(response).toEqual({ token: '[REDACTED]', nested: [{ password: '[REDACTED]' }], selector, status: 200 });
    expect(text).not.toContain('query-secret');
    expect(text).not.toContain('header-secret');
    expect(text).not.toContain('body-secret');
  });

  it('redacts JSONL network headers, URL credentials, and embedded JSON without changing metadata', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'redacted-trace-'));
    const archive = path.join(directory, 'trace.zip');
    const selector = 'internal:role=textbox[name="Password \\"quoted\\""s]';
    const body = {
      password: 'quoted-"password"\\with\nnewline',
      nested: { access_token: 'nested-token', label: 'Password field' },
      selector,
    };
    const records = [
      { type: 'before', params: { selector, key: 'Enter' }, startTime: 12.5 },
      { type: 'resource-snapshot', snapshot: {
        request: {
          url: 'https://url-user:url-password@example.test/login?access_token=query-token&view=login',
          headers: [
            { name: 'Authorization', value: 'Basic basic-secret' },
            { name: 'Cookie', value: 'session=cookie-secret' },
            { name: 'X-Api-Key', value: 'api-key-secret' },
            { name: 'Content-Type', value: 'application/json' },
          ],
          postData: { mimeType: 'application/json; charset=utf-8', text: JSON.stringify(body) },
        },
        response: {
          status: 200,
          headers: [{ name: 'Set-Cookie', value: 'session=response-cookie' }],
          content: { mimeType: 'application/json', text: JSON.stringify({
            refreshToken: 'response-token',
            body: JSON.stringify({ password: 'inner-"password"', selector }),
            status: 'ok',
          }) },
        },
        timings: { wait: 1.25, receive: 2.5 },
      } },
    ];
    await writeFile(archive, zipSync({
      '0-trace.network': strToU8(`${records.map((record) => JSON.stringify(record)).join('\r\n')}\r\n`),
      '0-trace.stacks': strToU8(JSON.stringify({ files: ['login.ts'], stacks: [[1, [[0, 23, 4, selector]]]], secret: 'stack-secret' })),
      'resources/body-without-extension': strToU8(JSON.stringify({ api_key: 'resource-api-key', selector })),
    }));

    await redactTraceArchive(archive);

    const entries = unzipSync(new Uint8Array(await readFile(archive)));
    const text = strFromU8(entries['0-trace.network']);
    const redacted = text.trimEnd().split(/\r?\n/).map((line) => JSON.parse(line));
    const snapshot = redacted[1].snapshot;
    const url = new URL(snapshot.request.url);
    expect(redacted[0]).toEqual(records[0]);
    expect(decodeURIComponent(url.username)).toBe('[REDACTED]');
    expect(decodeURIComponent(url.password)).toBe('[REDACTED]');
    expect(url.searchParams.get('access_token')).toBe('[REDACTED]');
    expect(url.searchParams.get('view')).toBe('login');
    expect(snapshot.request.headers).toEqual([
      { name: 'Authorization', value: '[REDACTED]' },
      { name: 'Cookie', value: '[REDACTED]' },
      { name: 'X-Api-Key', value: '[REDACTED]' },
      { name: 'Content-Type', value: 'application/json' },
    ]);
    expect(JSON.parse(snapshot.request.postData.text)).toEqual({
      password: '[REDACTED]', nested: { access_token: '[REDACTED]', label: 'Password field' }, selector,
    });
    const response = JSON.parse(snapshot.response.content.text);
    expect(response.refreshToken).toBe('[REDACTED]');
    expect(JSON.parse(response.body)).toEqual({ password: '[REDACTED]', selector });
    expect(response.status).toBe('ok');
    expect(snapshot.response.status).toBe(200);
    expect(snapshot.response.headers).toEqual([{ name: 'Set-Cookie', value: '[REDACTED]' }]);
    expect(snapshot.timings).toEqual(records[1].snapshot.timings);
    expect(JSON.parse(strFromU8(entries['0-trace.stacks']))).toEqual({
      files: ['login.ts'], stacks: [[1, [[0, 23, 4, selector]]]], secret: '[REDACTED]',
    });
    expect(JSON.parse(strFromU8(entries['resources/body-without-extension']))).toEqual({ api_key: '[REDACTED]', selector });
    expect(text).not.toContain('quoted-');
    expect(text).not.toContain('nested-token');
    expect(text).not.toContain('inner-');
    expect(text).not.toContain('url-user');
    expect(text).not.toContain('url-password');
    expect(text).not.toContain('query-token');
    expect(text).not.toContain('basic-secret');
    expect(text).not.toContain('cookie-secret');
    expect(text).not.toContain('api-key-secret');
    expect(text).not.toContain('response-cookie');
    expect(text).not.toContain('response-token');
  });

  it('retains credential-presence flags and cookie metadata while masking cookie values', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'redacted-trace-'));
    const archive = path.join(directory, 'trace.zip');
    await writeFile(archive, zipSync({ '0-trace.network': strToU8(JSON.stringify({
      tokens: { userPresent: true, knowledgebasePresent: false },
      hasPassword: false,
      request: { cookies: [{ name: 'session', value: 'cookie-private', domain: 'example.test', httpOnly: true }] },
    })) }));

    await redactTraceArchive(archive);

    const entries = unzipSync(new Uint8Array(await readFile(archive)));
    expect(JSON.parse(strFromU8(entries['0-trace.network']))).toEqual({
      tokens: { userPresent: true, knowledgebasePresent: false },
      hasPassword: false,
      request: { cookies: [{ name: 'session', value: '[REDACTED]', domain: 'example.test', httpOnly: true }] },
    });
  });

  it('preserves opaque brace-prefixed JavaScript instead of mistaking it for embedded JSON', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'redacted-trace-'));
    const archive = path.join(directory, 'trace.zip');
    const record = { type: 'before', params: { expression: '{ value: 1 }' } };
    await writeFile(archive, zipSync({ '0-trace.trace': strToU8(JSON.stringify(record)) }));

    await redactTraceArchive(archive);

    const entries = unzipSync(new Uint8Array(await readFile(archive)));
    expect(JSON.parse(strFromU8(entries['0-trace.trace']))).toEqual(record);
  });

  it('preserves empty JSON body placeholders used for separately stored HAR resources', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'redacted-trace-'));
    const archive = path.join(directory, 'trace.zip');
    const record = { snapshot: { request: { postData: { mimeType: 'application/json', text: '', _sha1: 'body.json' } } } };
    await writeFile(archive, zipSync({
      '0-trace.network': strToU8(JSON.stringify(record)),
      'resources/body.json': strToU8(JSON.stringify({ password: 'resource-password' })),
    }));

    await redactTraceArchive(archive);

    const entries = unzipSync(new Uint8Array(await readFile(archive)));
    expect(JSON.parse(strFromU8(entries['0-trace.network']))).toEqual(record);
    expect(JSON.parse(strFromU8(entries['resources/body.json']))).toEqual({ password: '[REDACTED]' });
  });

  it('preserves zero-byte JSON resources for bodyless HTTP deletion responses', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'redacted-trace-'));
    const archive = path.join(directory, 'trace.zip');
    const record = { snapshot: { response: { status: 204, content: { mimeType: 'application/json', size: 0, _sha1: 'empty.json' } } } };
    await writeFile(archive, zipSync({
      '0-trace.network': strToU8(JSON.stringify(record)),
      'resources/empty.json': new Uint8Array(),
    }));

    await redactTraceArchive(archive);

    const entries = unzipSync(new Uint8Array(await readFile(archive)));
    expect(JSON.parse(strFromU8(entries['0-trace.network']))).toEqual(record);
    expect(entries['resources/empty.json']).toEqual(new Uint8Array());
  });

  it.each(['{ value: 1 }', '[value, other]'])('preserves non-JSON resource syntax %s while redacting credentials', async (resource) => {
    directory = await mkdtemp(path.join(tmpdir(), 'redacted-trace-'));
    const archive = path.join(directory, 'trace.zip');
    await writeFile(archive, zipSync({
      'resources/script': strToU8(resource),
      '0-trace.network': strToU8(JSON.stringify({ request: { headers: [{ name: 'Authorization', value: 'Bearer private-value' }] } })),
    }));
    await redactTraceArchive(archive);
    const entries = unzipSync(new Uint8Array(await readFile(archive)));
    expect(strFromU8(entries['resources/script'])).toBe(resource);
    expect(JSON.parse(strFromU8(entries['0-trace.network'])).request.headers[0].value).toBe('[REDACTED]');
  });

  it('uses network MIME metadata to reject malformed extensionless JSON resources', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'redacted-trace-'));
    const archive = path.join(directory, 'trace.zip');
    await writeFile(archive, zipSync({
      'resources/body': strToU8('{ value: 1 }'),
      '0-trace.network': strToU8(JSON.stringify({ snapshot: { response: {
        content: { mimeType: 'application/json', _sha1: 'body' },
      } } })),
    }));
    await expect(redactTraceArchive(archive)).rejects.toThrow(/resources\/body.*invalid JSON/);
    await expect(readFile(archive)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('removes every unsafe trace attachment even when an earlier trace fails redaction', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'redacted-trace-'));
    const first = path.join(directory, 'first.zip');
    const second = path.join(directory, 'second.zip');
    const unsafe = zipSync({ 'broken.trace': strToU8('{"password":"private-value"') });
    await writeFile(first, unsafe);
    await writeFile(second, unsafe);
    const screenshot = { name: 'screenshot', path: 'safe.png', contentType: 'image/png' };
    const result = { attachments: [
      { name: 'trace', path: first, contentType: 'application/zip' },
      screenshot,
      { name: 'trace', path: second, contentType: 'application/zip' },
    ] };
    await expect(new RedactingReporter().onTestEnd({}, result)).rejects.toThrow(/redact/);
    expect(result.attachments).toEqual([screenshot]);
    await expect(readFile(first)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(second)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.each([
    ['broken.json', '{"password":"private-value"', 'record 1'],
    ['broken.stacks', '{"token":"private-value"', 'record 1'],
    ['broken.trace', '{"type":"before"}\n{"password":"private-value"', 'record 2'],
    ['broken.network', '{"type":"before"}\n{"token":"private-value"', 'record 2'],
    ['resources/broken-body.json', '{"password":"private-value"', 'record 1'],
    ['body.trace', JSON.stringify({ request: { postData: {
      mimeType: 'application/json', text: '{"password":"private-value"',
    } } }), 'record 1'],
    ['response.network', JSON.stringify({ response: { content: {
      mimeType: 'application/problem+json', text: '["private-value",',
    } } }), 'record 1'],
  ])('removes malformed structured entry %s without exposing its content', async (name, content, record) => {
    directory = await mkdtemp(path.join(tmpdir(), 'redacted-trace-'));
    const archive = path.join(directory, 'trace.zip');
    const original = zipSync({
      'console.log': strToU8('Bearer plaintext-private-value'),
      [name]: strToU8(content),
    });
    await writeFile(archive, original);

    const failure = await redactTraceArchive(archive).then(() => null, (error) => error);

    expect(failure).toBeInstanceOf(Error);
    expect(failure.message).toContain(name);
    expect(failure.message).toContain(record);
    expect(failure.message).not.toContain('private-value');
    await expect(readFile(archive)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(`${archive}.redacting`)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects non-UTF8 structured entries instead of retaining unredacted credentials', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'redacted-trace-'));
    const archive = path.join(directory, 'trace.zip');
    const original = zipSync({ 'broken.json': new Uint8Array([123, 255, 125]) });
    await writeFile(archive, original);

    await expect(redactTraceArchive(archive)).rejects.toThrow(/broken\.json.*UTF-8/);

    await expect(readFile(archive)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
