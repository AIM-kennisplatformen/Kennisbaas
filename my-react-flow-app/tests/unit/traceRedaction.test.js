import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

import { redactTraceArchive } from '../../e2e/support/redacting-reporter';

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
      'test.trace': strToU8(`Bearer raw-token {"password":"raw-password"} ${secret}`),
      'image.png': new Uint8Array([0, 255, 0, 255]),
    }));

    await redactTraceArchive(archive);

    const entries = unzipSync(new Uint8Array(await readFile(archive)));
    const trace = strFromU8(entries['test.trace']);
    expect(trace).toContain('Bearer [REDACTED]');
    expect(trace).toContain('[REDACTED_JWT]');
    expect(trace).not.toContain('raw-token');
    expect(trace).not.toContain('raw-password');
    expect(entries['image.png']).toEqual(new Uint8Array([0, 255, 0, 255]));
  });
});
