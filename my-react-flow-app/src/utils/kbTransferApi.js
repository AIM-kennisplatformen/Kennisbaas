import { authedFetch } from './apiClient';

/**
 * Client for the portable `.kb.yaml` transfer API (`backend/app/routers/kb_transfer.py`).
 *
 * Every call makes exactly one request: there is no retry and no alternate
 * route. The server's filenames, headers and links are never followed as-is;
 * they are re-validated here before use.
 */

const BASE = '/registry/knowledgebases';
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_ISSUES = 20;
const MAX_DISPLAY_ISSUES = 10;
const MAX_TEXT = 300;
const MAX_LINE = 400;
const MAX_ERROR_BODY_CHARS = 1024 * 1024;
const MAX_WARNINGS = 20;
const MAX_OPAQUE_ID = 128;
const WARNING_CODE = /^[a-z][a-z0-9_]{0,63}$/;
const ERROR_CODE = /^[A-Z0-9_]{1,128}$/;
const SAFE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const EXPORT_SCOPES = Object.freeze({
  schema: '-schema.kb.yaml',
  selection: '-selection.kb.yaml',
  full: '.kb.yaml',
});
const IMPORT_MODES = new Set(['schema_only', 'schema_and_data']);

export class KbTransferError extends Error {
  constructor(status, issues, { code = '', truncated = false, message } = {}) {
    super(message || issues[0]?.message || `Request failed (${status}).`);
    this.name = 'KbTransferError';
    this.status = status;
    this.issues = issues;
    this.code = code;
    this.truncated = truncated;
  }
}

function bounded(value, limit = MAX_TEXT) {
  const text = typeof value === 'string' ? value : '';
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function sanitizeIssue(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const issue = {
    code: bounded(raw.code ?? raw.type, 64),
    path: Array.isArray(raw.loc)
      ? bounded(raw.loc.filter((part) => typeof part === 'string' || Number.isSafeInteger(part)).join('/'))
      : bounded(raw.path),
    message: bounded(raw.message ?? raw.msg),
  };
  const line = positiveInteger(raw.line);
  const column = positiveInteger(raw.column);
  if (line !== undefined) issue.line = line;
  if (column !== undefined) issue.column = column;
  return issue;
}

const STATUS_MESSAGES = {
  401: 'Your session has expired. Sign in again.',
  403: 'You do not have permission to do this.',
  404: 'The knowledgebase or import was not found.',
  409: 'The knowledgebase changed. Try again.',
  410: 'The preview expired. Upload the file again.',
  413: 'The file is too large.',
};

function fallbackMessage(status) {
  if (STATUS_MESSAGES[status]) return STATUS_MESSAGES[status];
  if (status >= 500) return 'Import and export are temporarily unavailable. Try again later.';
  return `Request failed (${status}).`;
}

async function problemFrom(response) {
  let detail = null;
  try {
    const text = await response.text();
    if (text.length <= MAX_ERROR_BODY_CHARS) detail = JSON.parse(text)?.detail ?? null;
  } catch {
    detail = null;
  }
  let raw = [];
  let truncated = false;
  let code = '';
  if (Array.isArray(detail)) {
    raw = detail;
  } else if (typeof detail === 'string') {
    raw = [{ message: detail }];
  } else if (detail && typeof detail === 'object') {
    if (Array.isArray(detail.issues)) {
      raw = detail.issues;
      truncated = detail.truncated === true;
    } else {
      raw = [{ code: detail.errorCode, message: detail.message }];
    }
    if (typeof detail.errorCode === 'string' && ERROR_CODE.test(detail.errorCode)) code = detail.errorCode;
  }
  const headerCode = response.headers.get('X-Auth-Error-Code') || '';
  if (!code && ERROR_CODE.test(headerCode)) code = headerCode;
  if (raw.length > MAX_ISSUES) truncated = true;
  const issues = raw.slice(0, MAX_ISSUES).map(sanitizeIssue).filter((issue) => issue && issue.message);
  if (!code && issues[0]?.code) code = issues[0].code;
  return new KbTransferError(response.status, issues, {
    code,
    truncated,
    message: issues.length > 0 ? undefined : fallbackMessage(response.status),
  });
}

/** Display lines for a failed transfer call: at most a handful, each bounded, with path and source location. */
export function formatTransferIssues(error) {
  if (!(error instanceof KbTransferError)) return ['Could not reach the server. Try again.'];
  if (error.issues.length === 0) return [bounded(error.message, MAX_LINE) || fallbackMessage(error.status)];
  const lines = error.issues.slice(0, MAX_DISPLAY_ISSUES).map((issue) => {
    const where = [
      issue.line === undefined ? null : `line ${issue.line}`,
      issue.column === undefined ? null : `column ${issue.column}`,
    ].filter(Boolean).join(', ');
    const prefix = [issue.path, where ? `(${where})` : ''].filter(Boolean).join(' ');
    return bounded(prefix ? `${prefix}: ${issue.message}` : issue.message, MAX_LINE);
  });
  if (error.truncated || error.issues.length > MAX_DISPLAY_ISSUES) lines.push('More problems were found.');
  return lines;
}

function localProblem(status, code, message) {
  return new KbTransferError(status, [{ code, path: '', message }]);
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
}

async function request(path, { method, body, headers, signal, accept = 'application/json' }) {
  throwIfAborted(signal);
  const response = await authedFetch(path, {
    method,
    body,
    signal,
    redirect: 'error',
    cache: 'no-store',
    headers: { Accept: accept, ...headers },
  });
  throwIfAborted(signal);
  if (!response.ok) throw await problemFrom(response);
  return response;
}

async function readObject(response) {
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw localProblem(response.status, 'invalid_response', 'The server returned an unexpected response.');
  }
  return data;
}

function opaqueId(value, what) {
  if (typeof value !== 'string' || !value || value.length > MAX_OPAQUE_ID) {
    throw localProblem(400, 'invalid_request', `A valid ${what} is required.`);
  }
  return encodeURIComponent(value);
}

function checkFile(file) {
  if (!file || typeof file.size !== 'number') {
    throw localProblem(400, 'invalid_file', 'Choose a file to import.');
  }
  if (file.size > MAX_FILE_BYTES) {
    throw localProblem(413, 'file_too_large', 'The file is too large.');
  }
}

function uploadHeaders() {
  return { 'Content-Type': 'application/yaml' };
}

// ── Export ───────────────────────────────────────────────────────

function exportReceiptBody(receipt) {
  if (receipt === undefined || receipt === null) return undefined;
  const text = (value) => typeof value === 'string' && value.length > 0 && value.length <= MAX_OPAQUE_ID;
  if (!text(receipt.kb_id) || !text(receipt.data_epoch)
    || !Number.isSafeInteger(receipt.accepted_sequence) || receipt.accepted_sequence < 0
    || (receipt.room_generation != null && !text(receipt.room_generation))) {
    throw localProblem(400, 'invalid_receipt', 'The save receipt is not valid. Try again.');
  }
  const body = { kb_id: receipt.kb_id, data_epoch: receipt.data_epoch, accepted_sequence: receipt.accepted_sequence };
  if (receipt.room_generation != null) body.room_generation = receipt.room_generation;
  return body;
}

function parseWarnings(header) {
  if (!header) return [];
  let parsed;
  try {
    parsed = JSON.parse(header);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.slice(0, MAX_WARNINGS).flatMap((entry) => (
    entry && typeof entry.code === 'string' && WARNING_CODE.test(entry.code)
      && Number.isSafeInteger(entry.count) && entry.count > 0
      ? [{ code: entry.code, count: entry.count }] : []
  ));
}

const warningMessages = {
  selection_unavailable: 'Some selected concepts no longer exist or are not visible to this team; they were skipped',
  subset_tags_trimmed: "Domain tags outside this team's assigned values were left out",
  link_excluded: 'Wiki links to concepts outside the file were exported as plain text',
  link_unresolved: 'Wiki links to concepts that do not exist were exported as plain text',
  link_ambiguous: 'Wiki links to titles shared by several concepts were exported as plain text',
  link_url_unsupported: 'Links with an unsupported destination were exported as plain text',
};

export function exportWarningText(code, count) {
  const message = Object.hasOwn(warningMessages, code) ? warningMessages[code] : 'Some wiki content changed during export';
  return `${message}${count === undefined ? '' : ` (${count})`}.`;
}

function downloadName(disposition, scope) {
  const suffix = EXPORT_SCOPES[scope];
  const name = /filename="([^"]*)"/.exec(disposition || '')?.[1];
  return name && SAFE_FILENAME.test(name) && name.endsWith(suffix) ? name : `knowledgebase${suffix}`;
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/**
 * Export a knowledgebase as one `.kb.yaml` download and return its warnings as
 * `[{ code, count }]`. The signal is checked after the body arrives and before
 * the browser download starts.
 */
export async function downloadKnowledgebase(kbId, { scope, teamId, conceptIds, receipt, signal } = {}) {
  if (!Object.hasOwn(EXPORT_SCOPES, scope)) {
    throw localProblem(400, 'invalid_scope', 'Choose what to export.');
  }
  const body = { scope };
  if (teamId) body.team_id = String(teamId);
  if (scope === 'selection') body.concept_ids = (conceptIds ?? []).filter((id) => typeof id === 'string');
  const receiptBody = exportReceiptBody(receipt);
  if (receiptBody) body.receipt = receiptBody;

  const response = await request(`${BASE}/${opaqueId(kbId, 'knowledgebase')}/exports`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
    accept: 'application/yaml, application/json;q=0.5',
    signal,
  });
  if (!(response.headers.get('Content-Type') || '').toLowerCase().startsWith('application/yaml')) {
    throw localProblem(response.status, 'invalid_response', 'The server returned an unexpected response.');
  }
  const blob = await response.blob();
  throwIfAborted(signal);
  triggerDownload(blob, downloadName(response.headers.get('Content-Disposition'), scope));
  return parseWarnings(response.headers.get('X-KB-Export-Warnings'));
}

// ── Add copies to a live canvas ──────────────────────────────────

/** Upload a file for a canvas import preview. Resolves the backend preview as-is. */
export async function previewCanvasImport(kbId, file, { teamId, signal } = {}) {
  checkFile(file);
  const query = new URLSearchParams();
  if (teamId) query.set('team_id', String(teamId));
  const suffix = query.size > 0 ? `?${query}` : '';
  const response = await request(`${BASE}/${opaqueId(kbId, 'knowledgebase')}/import-previews${suffix}`, {
    method: 'POST', body: file, headers: uploadHeaders(), signal,
  });
  return readObject(response);
}

/** Recheck access and destination for a preview. Resolves `undefined`; a changed destination rejects with status 409. */
export async function recheckCanvasImport(kbId, previewId, { signal } = {}) {
  await request(
    `${BASE}/${opaqueId(kbId, 'knowledgebase')}/import-previews/${opaqueId(previewId, 'preview')}/recheck`,
    { method: 'POST', signal },
  );
}

// ── Create from file ─────────────────────────────────────────────

/** Upload a file for a creation preview. `mode` is `schema_only` or `schema_and_data`. */
export async function previewKnowledgebaseImport(file, { name, mode, signal } = {}) {
  checkFile(file);
  if (!IMPORT_MODES.has(mode)) {
    throw localProblem(400, 'invalid_mode', 'Choose Schema only or Schema and data.');
  }
  if (typeof name !== 'string' || !name.trim()) {
    throw localProblem(400, 'name_required', 'A knowledgebase name is required.');
  }
  const query = new URLSearchParams({ name, mode });
  const response = await request(`${BASE}/import-previews?${query}`, {
    method: 'POST', body: file, headers: uploadHeaders(), signal,
  });
  return readObject(response);
}

/** Claim a preview for one durable creation job. Resolves `{ operation_id, status }`; repeating it returns the same operation. */
export async function confirmKnowledgebaseImport(previewId, { signal } = {}) {
  const response = await request(`${BASE}/import-previews/${opaqueId(previewId, 'preview')}/confirm`, {
    method: 'POST', signal,
  });
  const { operation_id: operationId, status } = await readObject(response);
  if (typeof operationId !== 'string' || !operationId || typeof status !== 'string') {
    throw localProblem(response.status, 'invalid_response', 'The server returned an unexpected response.');
  }
  return { operation_id: operationId, status };
}

/** Progress of a creation job. The route is fixed here; the server's `status_url` is never followed. */
export async function getKnowledgebaseImportStatus(operationId, { signal } = {}) {
  const response = await request(`${BASE}/import-operations/${opaqueId(operationId, 'operation')}`, { signal });
  return readObject(response);
}
