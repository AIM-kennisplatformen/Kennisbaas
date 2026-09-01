import { isUtf8 } from 'node:buffer';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

import { redactCredentials } from './logging';

export async function redactTraceArchive(archivePath: string): Promise<void> {
  const entries = unzipSync(new Uint8Array(await readFile(archivePath)));
  for (const [name, bytes] of Object.entries(entries)) {
    if (!isUtf8(bytes)) continue;
    const content = strFromU8(bytes);
    const redacted = redactCredentials(content);
    if (redacted !== content) entries[name] = strToU8(redacted);
  }

  const temporaryPath = `${archivePath}.redacting`;
  try {
    await writeFile(temporaryPath, zipSync(entries, { level: 6 }));
    await rename(temporaryPath, archivePath);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

export default class RedactingReporter implements Reporter {
  async onTestEnd(_test: TestCase, result: TestResult): Promise<void> {
    for (const attachment of result.attachments) {
      if (attachment.name === 'trace' && attachment.path) {
        await redactTraceArchive(attachment.path);
      }
    }
  }
}
