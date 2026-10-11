import { isUtf8 } from 'node:buffer';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

import { redactCredentials, redactDiagnosticUrl } from './logging';

const SENSITIVE_KEY = /(?:token|password|passwd|secret|authorization|credential|api[-_]?key|cookie)/i;
const JSON_MIME_TYPE = /(?:\/|\+)json(?:\s*;|$)/i;
const JSON_CONTENT = /^\s*(?:\{|\[\s*(?:\{|\[|"|-?\d|true\b|false\b|null\b|\]))/;

function parseJson(content: string, diagnostic: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    // JSON.parse errors can include private source content.
    throw new Error(`Cannot redact trace archive ${diagnostic}: invalid JSON`);
  }
}

function redactString(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return redactCredentials(value);
  }

  const hasCredentials = Boolean(url.username || url.password);
  const queryKeys = [...url.searchParams.keys()];
  const hasSensitiveQuery = queryKeys.some((key) => SENSITIVE_KEY.test(key));
  if (!hasCredentials && !hasSensitiveQuery) return redactCredentials(value);

  if (url.username) url.username = '[REDACTED]';
  if (url.password) url.password = '[REDACTED]';
  for (const key of queryKeys) {
    if (SENSITIVE_KEY.test(key)) url.searchParams.set(key, '[REDACTED]');
  }
  return redactDiagnosticUrl(url.toString());
}

function redactJson(value: unknown, diagnostic: string, credentialContainer = false): unknown {
  if (typeof value === 'string') {
    if (credentialContainer) return '[REDACTED]';
    if (JSON_CONTENT.test(value)) {
      let parsed: unknown;
      try { parsed = JSON.parse(value); } catch { return redactString(value); }
      return JSON.stringify(redactJson(parsed, diagnostic));
    }
    return redactString(value);
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      value[index] = redactJson(value[index], diagnostic, credentialContainer);
    }
  } else if (value !== null && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    const namedCredential = typeof object.name === 'string' && SENSITIVE_KEY.test(object.name);
    const jsonText = typeof object.mimeType === 'string' && JSON_MIME_TYPE.test(object.mimeType);
    for (const [key, item] of Object.entries(object)) {
      if (typeof item === 'string' && (SENSITIVE_KEY.test(key)
        || (key === 'value' && (namedCredential || credentialContainer))
        || (key === 'username' && credentialContainer))) {
        object[key] = '[REDACTED]';
      } else if (key === 'text' && jsonText && typeof item === 'string' && item.trim()) {
        object[key] = JSON.stringify(redactJson(parseJson(item, `${diagnostic}, embedded JSON`), diagnostic));
      } else {
        object[key] = redactJson(item, diagnostic, SENSITIVE_KEY.test(key) && item !== null && typeof item === 'object');
      }
    }
  }
  return value;
}

function redactEntry(name: string, content: string): string {
  const diagnostic = `entry ${JSON.stringify(name)}`;
  if (name.startsWith('resources/') && !content.trim()) return content;
  if (/\.(?:trace|network)$/i.test(name)) {
    return content.split('\n').map((line, index) => {
      if (!line.trim()) return line;
      const recordDiagnostic = `${diagnostic}, record ${index + 1}`;
      return JSON.stringify(redactJson(parseJson(line, recordDiagnostic), recordDiagnostic));
    }).join('\n');
  }
  if (/\.(?:json|stacks)$/i.test(name) || (name.startsWith('resources/') && JSON_CONTENT.test(content))) {
    const recordDiagnostic = `${diagnostic}, record 1`;
    return JSON.stringify(redactJson(parseJson(content, recordDiagnostic), recordDiagnostic));
  }
  return redactCredentials(content);
}

export async function redactTraceArchive(archivePath: string): Promise<void> {
  const entries = unzipSync(new Uint8Array(await readFile(archivePath)));
  for (const [name, bytes] of Object.entries(entries)) {
    if (!isUtf8(bytes)) {
      if (/\.(?:trace|network|json|stacks)$/i.test(name)) {
        throw new Error(`Cannot redact trace archive entry ${JSON.stringify(name)}: invalid UTF-8`);
      }
      continue;
    }
    const content = strFromU8(bytes);
    const redacted = redactEntry(name, content);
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
