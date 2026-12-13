/**
 * Headless wiki conversion for `.kb.yaml` transfer.
 *
 * Stored wiki Markdown (what the live room reads and writes) links concepts by
 * title: `[[title]]` or `[[display|title]]`. The portable file links concepts
 * of the same file with `[display](#concept-<file id>)`. Both directions parse
 * with the installed Lexical editor, never by text substitution, so code spans,
 * code blocks and literal HTML are not rewritten.
 *
 * A conversion is only reported as `ok` when the produced Markdown re-reads to
 * exactly the content that was intended. Anything else is an error for that
 * document; neighbours still convert.
 */

import { createHeadlessEditor } from '@lexical/headless';
import { $isTextNode } from 'lexical';
import { $convertFromMarkdownString, $convertToMarkdownString, CHECK_LIST, LINK, TRANSFORMERS } from '@lexical/markdown';

import { acceptanceError } from './acceptance-operation.js';
import { EDITOR_NODES, TRANSFORMERS_WITH_WIKI } from './lexical/editor-config.js';

export const WIKI_TRANSFER_LIMITS = Object.freeze({
  maxDocuments: 10_000,
  maxTargets: 20_000,
  maxIdLength: 128,
  maxTitleLength: 4_096,
  /** Same per-wiki and whole-file ceilings as the native transfer file. */
  maxMarkdownBytes: 4 * 1024 * 1024,
  maxTotalBytes: 16 * 1024 * 1024,
  maxDepth: 100,
  maxIssuesPerDocument: 50,
});

const FILE_REFERENCE_PREFIX = '#concept-';
const TEXT_FORMAT_CODE = 16;
// bold, italic, strikethrough, code, highlight: the formats Markdown can carry.
const MARKDOWN_FORMATS = 1 | 2 | 4 | 16 | 128;
const SLICE_MS = 20;
const ALLOWED_SCHEME = /^(https?:|mailto:|tel:)/i;
const BARE_DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/[^\s]*)?$/i;
const WIKI_SYNTAX = /\[\[[^\]]+\]\]/;
const HTML_TEXT = /<\/?[A-Za-z][^>]*>|<!--/;

// ---------------------------------------------------------------------------
// Portable Markdown dialect. Matches the editor-side transfer codec: wiki
// syntax is deliberately not a transformer, and anything the editor cannot
// store is refused rather than approximated.
// ---------------------------------------------------------------------------

const NATIVE_LINK = {
  ...LINK,
  importRegExp: /(?<!\\)\[((?:\\.|[^\]\\])+)\]\(([^()\s]+)(?:\s"((?:[^"]*\\")*[^"]*)"\s*)?\)/,
};
const UNSUPPORTED_MARKDOWN = {
  type: 'text-match',
  dependencies: [],
  importRegExp: /(?<!\\)!(?=\[)|(?<!\\)\](?=\()|(?<!\\)\[[^\]\n]+\]\[[^\]\n]*\]|^\s*\[[^\]\n]+\]:|(?<!\\)<\/?[A-Za-z][^>]*>|(?<!\\)<!--|(?<!\\)<https?:|^\s*(?:-{3,}|\*{3,}|_{3,}|={3,})\s*$|^\s*\|?\s*:?-{3,}:?\s*\|/m,
  replace: () => {
    throw new TransferIssue('unsupported_markdown', 'Wiki Markdown contains an unsupported or malformed image, link, HTML or block.');
  },
};
const LITERAL_TEXT = {
  type: 'text-match',
  dependencies: [],
  export: (node, _children, exportFormat) => {
    if (!$isTextNode(node) || node.hasFormat('code')) return null;
    return exportFormat(node, node.getTextContent().replace(/[\\[\]#!|=+.<>()-]/g, '\\$&'));
  },
};
const PORTABLE_TRANSFORMERS = [
  CHECK_LIST, UNSUPPORTED_MARKDOWN, LITERAL_TEXT, ...TRANSFORMERS.map((item) => (item === LINK ? NATIVE_LINK : item)),
];

class TransferIssue extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

// ---------------------------------------------------------------------------
// Editor plumbing. A fresh headless editor per use: nothing leaks between
// documents, and a failed parse cannot poison the next one.
// ---------------------------------------------------------------------------

function createEditor() {
  return createHeadlessEditor({ namespace: 'kb-transfer-wiki', nodes: EDITOR_NODES, onError: (error) => { throw error; } });
}

function readMarkdown(markdown, transformers) {
  const editor = createEditor();
  try {
    editor.update(() => $convertFromMarkdownString(markdown, transformers, undefined, true), { discrete: true });
  } catch (error) {
    if (error instanceof TransferIssue) throw error;
    throw new TransferIssue('unsupported_markdown', 'Wiki Markdown could not be read by the editor.');
  }
  return editor.getEditorState().toJSON();
}

function writeMarkdown(state, transformers) {
  const editor = createEditor();
  editor.setEditorState(editor.parseEditorState(state));
  return editor.getEditorState().read(() => $convertToMarkdownString(transformers, undefined, true));
}

function checkFences(markdown) {
  let open = null;
  for (const line of markdown.split('\n')) {
    const fence = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence) continue;
    if (open === null && fence[1][0] === '~') {
      throw new TransferIssue('unsupported_markdown', 'Wiki Markdown uses an unsupported tilde code fence. Use backticks.');
    }
    if (open === null) open = fence[1];
    else if (fence[1][0] === open[0] && fence[1].length >= open.length && fence[2].trim() === '') open = null;
  }
  if (open !== null) throw new TransferIssue('unsupported_markdown', 'Wiki Markdown has an unclosed code block.');
}

function externalUrl(url) {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  const normalized = ALLOWED_SCHEME.test(trimmed) ? trimmed : (BARE_DOMAIN.test(trimmed) ? `https://${trimmed}` : null);
  if (normalized === null || normalized.length > 2048 || /[\p{Cc} ]/u.test(normalized)) return null;
  return normalized;
}

// ---------------------------------------------------------------------------
// Per-document findings
// ---------------------------------------------------------------------------

function createReport() {
  const report = {
    warnings: [], errors: [], converted: 0, truncated: false, once: new Set(),
    add(list, issue) {
      if (list.length >= WIKI_TRANSFER_LIMITS.maxIssuesPerDocument) { report.truncated = true; return; }
      list.push(issue);
    },
    warn(code, message, details = {}) { report.add(report.warnings, { code, message, ...details }); },
    warnOnce(code, message) {
      if (report.once.has(code)) return;
      report.once.add(code);
      report.warn(code, message);
    },
    error(code, message, details = {}) { report.add(report.errors, { code, message, ...details }); },
  };
  return report;
}

function textOf(node) {
  if (typeof node.text === 'string') return node.text;
  if (node.type === 'linebreak') return '\n';
  return (node.children ?? []).map(textOf).join('');
}

function textNode(text) {
  return { type: 'text', version: 1, text, format: 0, style: '', mode: 'normal', detail: 0 };
}

/**
 * Reject structure the portable format cannot carry and classify literal text.
 * Wiki-link children are display text only and are not scanned.
 */
function inspect(node, report, depth = 1, inCode = false) {
  if (!node || typeof node !== 'object' || depth > WIKI_TRANSFER_LIMITS.maxDepth) {
    throw new TransferIssue('invalid_structure', 'Wiki content is malformed or too deeply nested.');
  }
  if ((node.type === 'text' || node.type === 'tab') && ((node.format ?? 0) & ~MARKDOWN_FORMATS) !== 0) {
    throw new TransferIssue('unsupported_formatting', 'Wiki text formatting cannot be represented by Markdown.');
  }
  if ((typeof node.format === 'string' && node.format !== '') || node.direction != null || (node.style && node.style !== '')) {
    throw new TransferIssue('unsupported_formatting', 'Wiki layout or styling cannot be represented by Markdown.');
  }
  if (node.type === 'wiki-link') return;
  if (node.type === 'text') {
    if (inCode || ((node.format ?? 0) & TEXT_FORMAT_CODE) !== 0) {
      if (/\[\[|#concept-/.test(node.text)) {
        report.warnOnce('literal_code', 'Code containing wiki or file-reference syntax is kept as literal text.');
      }
    } else {
      if (WIKI_SYNTAX.test(node.text)) {
        report.error('literal_wiki_syntax', 'Literal [[wiki link]] text outside code cannot be stored without becoming a link.');
      }
      if (HTML_TEXT.test(node.text)) report.warnOnce('literal_html', 'HTML-like text is kept as literal text, not interpreted.');
    }
  }
  const children = inCode || node.type === 'code';
  for (const child of node.children ?? []) inspect(child, report, depth + 1, children);
}

// ---------------------------------------------------------------------------
// Title resolution
// ---------------------------------------------------------------------------

function buildResolver(targets) {
  const byTitle = new Map();
  const byFileId = new Map();
  for (const target of targets) {
    if (target.file_id != null) {
      if (byFileId.has(target.file_id)) throw acceptanceError('INVALID_REQUEST', 'Duplicate target file_id');
      byFileId.set(target.file_id, target);
    }
    if (target.title === '') continue;
    const key = target.title.toLowerCase();
    const list = byTitle.get(key);
    if (list) list.push(target); else byTitle.set(key, [target]);
  }
  return { byFileId, matches: (title) => byTitle.get(String(title).toLowerCase()) ?? [] };
}

function titleProblem(title) {
  return title === '' || title !== title.trim() || /[\]|\n\r\u2028\u2029]/.test(title);
}

// ---------------------------------------------------------------------------
// Tree conversion. Each function returns replacement nodes for its input.
// ---------------------------------------------------------------------------

function toPortable(node, report, resolver) {
  if (node.type === 'wiki-link') {
    const title = node.target;
    const display = textOf(node) || node.displayText || title;
    const matches = resolver.matches(title);
    if (matches.length === 1 && matches[0].file_id != null) {
      report.converted += 1;
      return [{
        type: 'link', version: 1, direction: null, format: '', indent: 0,
        url: `${FILE_REFERENCE_PREFIX}${matches[0].file_id}`, rel: null, target: null, title: null,
        children: [textNode(display)],
      }];
    }
    if (matches.length === 0) report.warn('link_unresolved', 'Link target does not exist; its text was kept.', { target: title });
    else if (matches.length > 1) report.warn('link_ambiguous', 'Link target matches several concepts; its text was kept.', { target: title });
    else {
      report.warn('link_excluded', 'Link target is not part of this file; its text was kept.',
        { target: title, ...(matches[0].id != null ? { target_id: matches[0].id } : {}) });
    }
    return [textNode(display)];
  }
  const children = node.children?.flatMap((child) => toPortable(child, report, resolver));
  if (node.type === 'link') {
    const url = externalUrl(node.url);
    if (url === null) {
      report.warn('link_url_unsupported', 'Link destination is not an external http, https, mailto or tel URL; its text was kept.',
        { target: String(node.url ?? '').slice(0, 200) });
      return children ?? [];
    }
    return [{ ...node, url, children }];
  }
  return [children ? { ...node, children } : node];
}

function toStored(node, report, resolver) {
  const children = node.children?.flatMap((child) => toStored(child, report, resolver));
  if (node.type !== 'link') return [children ? { ...node, children } : node];
  if (typeof node.url === 'string' && node.url.startsWith(FILE_REFERENCE_PREFIX)) {
    const id = node.url.slice(FILE_REFERENCE_PREFIX.length);
    const target = resolver.byFileId.get(id);
    if (!target) {
      report.error('missing_reference', 'Wiki link refers to a concept that is not in the file.', { target: id });
      return children;
    }
    if (titleProblem(target.title)) {
      report.error('title_not_linkable', 'The final title of a linked concept cannot be saved in a wiki link.', { target: id });
      return children;
    }
    if (resolver.matches(target.title).length !== 1) {
      report.error('ambiguous_title', 'The final title of a linked concept is not unique, so the link would not survive a reload.', { target: id });
      return children;
    }
    if (!(children ?? []).every((child) => child.type === 'text' && (child.format ?? 0) === 0)) {
      report.error('unsupported_link_text', 'Text of a link to a concept cannot be formatted.', { target: id });
      return children;
    }
    const display = (children ?? []).map((child) => child.text).join('');
    report.converted += 1;
    return [{
      type: 'wiki-link', version: 1, direction: null, format: '', indent: 0,
      target: target.title, targetId: null, displayText: display === target.title ? null : display, entityType: null,
      children: [],
    }];
  }
  const url = externalUrl(node.url);
  if (url === null) {
    report.error('invalid_url', 'Wiki link has an unsupported external URL. Use http, https, mailto or tel.',
      { target: String(node.url ?? '').slice(0, 200) });
    return children;
  }
  return [{ ...node, url, children }];
}

// ---------------------------------------------------------------------------
// Content comparison used to prove a conversion lost nothing.
// ---------------------------------------------------------------------------

function projectChildren(children) {
  const result = [];
  for (const child of children ?? []) {
    const value = project(child);
    if (value === null) continue;
    const last = result.at(-1);
    if (value.t === 'text' && last?.t === 'text' && last.format === value.format) last.text += value.text;
    else result.push(value);
  }
  return result;
}

function project(node) {
  switch (node.type) {
    case 'text':
    case 'tab': {
      const text = node.type === 'tab' ? '\t' : node.text;
      return text === '' ? null : { t: 'text', text, format: node.format ?? 0 };
    }
    case 'linebreak': return { t: 'linebreak' };
    case 'wiki-link':
      return { t: 'wiki-link', target: node.target, display: node.displayText && node.displayText !== node.target ? node.displayText : null };
    case 'link': return { t: 'link', url: node.url, children: projectChildren(node.children) };
    case 'paragraph': {
      const children = projectChildren(node.children);
      return children.length ? { t: 'paragraph', children } : null;
    }
    case 'heading': return { t: 'heading', tag: node.tag, children: projectChildren(node.children) };
    case 'list': return { t: 'list', listType: node.listType, start: node.start ?? 1, children: projectChildren(node.children) };
    case 'listitem': return { t: 'listitem', checked: node.checked ?? null, children: projectChildren(node.children) };
    case 'code': return { t: 'code', language: node.language ?? null, children: projectChildren(node.children) };
    default: return { t: node.type, children: projectChildren(node.children) };
  }
}

function sameContent(expected, actual) {
  return JSON.stringify(project(expected.root)) === JSON.stringify(project(actual.root));
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

function finish(document, report, markdown) {
  const failed = report.errors.length > 0;
  return {
    id: document.id,
    status: failed ? 'error' : 'ok',
    markdown: failed ? null : markdown,
    links_converted: failed ? 0 : report.converted,
    warnings: report.warnings,
    errors: report.errors,
    ...(report.truncated ? { issues_truncated: true } : {}),
  };
}

function notRepresentable(report) {
  report.error('not_representable', 'This wiki cannot be converted without changing its content, for example literal text that looks like Markdown syntax.');
}

function convertDocument(direction, document, resolver) {
  const report = createReport();
  if (document.markdown === '') return finish(document, report, '');
  try {
    if (direction === 'import') {
      checkFences(document.markdown);
      const portable = readMarkdown(document.markdown, PORTABLE_TRANSFORMERS);
      inspect(portable.root, report);
      const stored = { root: toStored(portable.root, report, resolver)[0] };
      if (report.errors.length) return finish(document, report, null);
      const markdown = writeMarkdown(stored, TRANSFORMERS_WITH_WIKI);
      if (!sameContent(stored, readMarkdown(markdown, TRANSFORMERS_WITH_WIKI))) {
        notRepresentable(report);
        return finish(document, report, null);
      }
      return finish(document, report, markdown);
    }
    const stored = readMarkdown(document.markdown, TRANSFORMERS_WITH_WIKI);
    inspect(stored.root, report);
    const portable = { root: toPortable(stored.root, report, resolver)[0] };
    if (report.errors.length) return finish(document, report, null);
    const markdown = writeMarkdown(portable, PORTABLE_TRANSFORMERS);
    let reread;
    try { reread = readMarkdown(markdown, PORTABLE_TRANSFORMERS); } catch (error) {
      if (!(error instanceof TransferIssue)) throw error;
      notRepresentable(report);
      return finish(document, report, null);
    }
    if (!sameContent(portable, reread)) {
      notRepresentable(report);
      return finish(document, report, null);
    }
    return finish(document, report, markdown);
  } catch (error) {
    if (!(error instanceof TransferIssue)) throw error;
    report.error(error.code, error.message, error.details);
    return finish(document, report, null);
  }
}

// ---------------------------------------------------------------------------
// Request contract
// ---------------------------------------------------------------------------

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = (message) => acceptanceError('INVALID_REQUEST', message);

function boundedString(value, max, { allowEmpty = false } = {}) {
  return typeof value === 'string' && value.length <= max && (allowEmpty || value !== '');
}

function normalizeRequest(request) {
  const { maxDocuments, maxTargets, maxIdLength, maxTitleLength, maxMarkdownBytes, maxTotalBytes } = WIKI_TRANSFER_LIMITS;
  if (!isRecord(request) || Object.keys(request).some((key) => !['direction', 'documents', 'targets'].includes(key))) {
    throw invalid('Unknown conversion request fields');
  }
  if (request.direction !== 'export' && request.direction !== 'import') throw invalid('direction must be export or import');
  if (!Array.isArray(request.documents) || request.documents.length > maxDocuments) throw invalid('documents must be a bounded array');
  if (!Array.isArray(request.targets) || request.targets.length > maxTargets) throw invalid('targets must be a bounded array');
  const ids = new Set();
  let total = 0;
  for (const document of request.documents) {
    if (!isRecord(document) || Object.keys(document).some((key) => key !== 'id' && key !== 'markdown')
      || !boundedString(document.id, maxIdLength) || typeof document.markdown !== 'string' || ids.has(document.id)) {
      throw invalid('Invalid wiki document');
    }
    ids.add(document.id);
    const bytes = Buffer.byteLength(document.markdown);
    total += bytes;
    if (bytes > maxMarkdownBytes || total > maxTotalBytes) throw invalid('Wiki documents exceed the size limit');
  }
  for (const target of request.targets) {
    if (!isRecord(target) || Object.keys(target).some((key) => !['id', 'title', 'file_id'].includes(key))
      || !boundedString(target.title, maxTitleLength, { allowEmpty: true })
      || (target.id != null && !boundedString(target.id, maxIdLength))
      || (target.file_id != null && !boundedString(target.file_id, maxIdLength))) {
      throw invalid('Invalid conversion target');
    }
  }
  return request;
}

/**
 * Convert wiki Markdown between stored (room) and portable (file) form.
 *
 * `documents` carries only the wikis to convert. `targets` carries every title
 * fact needed to resolve links: `{title, file_id?, id?}`. A target with a
 * `file_id` is part of the file; one without is a concept that exists but is
 * excluded (export) or a title already taken (import).
 *
 * @param {{direction: 'export'|'import', documents: {id: string, markdown: string}[], targets: object[]}} request
 */
export async function convertWikis(request) {
  const { direction, documents, targets } = normalizeRequest(request);
  const resolver = buildResolver(targets);
  const results = [];
  let sliceStarted = performance.now();
  for (const document of documents) {
    results.push(convertDocument(direction, document, resolver));
    if (performance.now() - sliceStarted > SLICE_MS) {
      // Keep the collaboration event loop responsive during a large file.
      await new Promise((resolve) => setImmediate(resolve));
      sliceStarted = performance.now();
    }
  }
  return { status: 'ok', direction, documents: results };
}
