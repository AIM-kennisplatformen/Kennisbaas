import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { main } from '../../../scripts/run-test-stack.mjs';

const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));
const lockDirectory = path.join(repositoryRoot, '.test-stack.lock');
const ownerFile = path.join(lockDirectory, 'owner.json');
const originalServiceToken = process.env.HOCUSPOCUS_SERVICE_TOKEN;
let ownsTestLock = false;

afterEach(async () => {
  if (ownsTestLock) await rm(lockDirectory, { recursive: true, force: true });
  if (originalServiceToken === undefined) delete process.env.HOCUSPOCUS_SERVICE_TOKEN;
  else process.env.HOCUSPOCUS_SERVICE_TOKEN = originalServiceToken;
  ownsTestLock = false;
});

describe('test stack ownership', () => {
  it('rejects a second owner without changing the live owner', async () => {
    process.env.HOCUSPOCUS_SERVICE_TOKEN = 'unit-test-service-token';
    const owner = { runId: 'existing-live-owner', pid: process.pid };
    try {
      await mkdir(lockDirectory);
      ownsTestLock = true;
    } catch (error) {
      if (error?.code === 'EEXIST') return;
      throw error;
    }
    await writeFile(ownerFile, JSON.stringify(owner));

    await expect(main(['e2e'])).rejects.toThrow(`Test stack is owned by live PID ${process.pid}`);

    expect(JSON.parse(await readFile(ownerFile, 'utf8'))).toEqual(owner);
  });
});
