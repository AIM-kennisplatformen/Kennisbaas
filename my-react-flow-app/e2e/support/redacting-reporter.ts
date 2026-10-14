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

function collectJsonResources(value: unknown, resources: Set<string>): void {
  if (!value || typeof value !== 'object') return;
  const object = value as Record<string, unknown>;
  if (typeof object.mimeType === 'string' && JSON_MIME_TYPE.test(object.mimeType) && typeof object._sha1 === 'string') {
    resources.add(`resources/${object._sha1}`);
  }
  for (const item of Object.values(object)) collectJsonResources(item, resources);
}

function redactEntry(name: string, content: string, jsonResources: Set<string>): string {
  const diagnostic = `entry ${JSON.stringify(name)}`;
  if (name.startsWith('resources/') && !content.trim()) return content;
  if (/\.(?:trace|network)$/i.test(name)) {
    return content.split('\n').map((line, index) => {
      if (!line.trim()) return line;
      const recordDiagnostic = `${diagnostic}, record ${index + 1}`;
      const record = parseJson(line, recordDiagnostic);
      collectJsonResources(record, jsonResources);
      return JSON.stringify(redactJson(record, recordDiagnostic));
    }).join('\n');
  }
  if (/\.(?:json|stacks)$/i.test(name) || jsonResources.has(name)) {
    const recordDiagnostic = `${diagnostic}, record 1`;
    return JSON.stringify(redactJson(parseJson(content, recordDiagnostic), recordDiagnostic));
  }
  if (name.startsWith('resources/') && JSON_CONTENT.test(content)) {
    let value: unknown;
    try { value = JSON.parse(content); } catch { return redactCredentials(content); }
    return JSON.stringify(redactJson(value, diagnostic));
  }
  return redactCredentials(content);
}

export async function redactTraceArchive(archivePath: string): Promise<void> {
  const temporaryPath = `${archivePath}.redacting`;
  try {
    const entries = unzipSync(new Uint8Array(await readFile(archivePath)));
    const jsonResources = new Set<string>();
    const redact = (name: string, bytes: Uint8Array): void => {
      if (!isUtf8(bytes)) {
        if (/\.(?:trace|network|json|stacks)$/i.test(name) || jsonResources.has(name)) {
          throw new Error(`Cannot redact trace archive entry ${JSON.stringify(name)}: invalid UTF-8`);
        }
        return;
      }
      const content = strFromU8(bytes);
      const redacted = redactEntry(name, content, jsonResources);
      if (redacted !== content) entries[name] = strToU8(redacted);
    };
    for (const [name, bytes] of Object.entries(entries)) {
      if (!name.startsWith('resources/')) redact(name, bytes);
    }
    for (const [name, bytes] of Object.entries(entries)) {
      if (name.startsWith('resources/')) redact(name, bytes);
    }
    await writeFile(temporaryPath, zipSync(entries, { level: 6 }));
    await rename(temporaryPath, archivePath);
  } catch (error) {
    await rm(archivePath, { force: true });
    throw error;
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

export default class RedactingReporter implements Reporter {
  async onTestEnd(_test: TestCase, result: TestResult): Promise<void> {
    const failures: unknown[] = [];
    for (const attachment of [...result.attachments]) {
      if (attachment.name !== 'trace' || !attachment.path) continue;
      try {
        await redactTraceArchive(attachment.path);
      } catch (error) {
        result.attachments.splice(result.attachments.indexOf(attachment), 1);
        failures.push(error);
      }
    }
    if (failures.length) throw new AggregateError(failures, 'Trace redaction failed; unsafe attachments removed');
  }
}
