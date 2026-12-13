import { createEditor } from 'lexical';
import { $convertFromMarkdownString, CHECK_LIST, LINK, TRANSFORMERS } from '@lexical/markdown';

import { EDITOR_NODES } from '../lexical/editorNodes';
import { normalizeExternalUrl } from '../utils/urlUtils';
import { CLIPBOARD_LIMITS } from './graphClipboardFormat';

const NATIVE_LINK = {
  ...LINK,
  importRegExp: /(?<!\\)\[((?:\\.|[^\]\\])+)\]\(([^()\s]+)(?:\s"((?:[^"]*\\")*[^"]*)"\s*)?\)/,
};
const UNSUPPORTED_MARKDOWN = {
  type: 'text-match',
  dependencies: [],
  importRegExp: /(?<!\\)!(?=\[)|(?<!\\)\](?=\()|(?<!\\)\[[^\]\n]+\]\[[^\]\n]*\]|^\s*\[[^\]\n]+\]:|(?<!\\)<\/?[A-Za-z][^>]*>|(?<!\\)<!--|(?<!\\)<https?:|^\s*(?:-{3,}|\*{3,}|_{3,}|={3,})\s*$|^\s*\|?\s*:?-{3,}:?\s*\|/m,
  replace: () => { throw new Error('Wiki Markdown contains an unsupported or malformed image, link, HTML or block.'); },
};
const TRANSFER_TRANSFORMERS = [CHECK_LIST, UNSUPPORTED_MARKDOWN, ...TRANSFORMERS.map((item) => item === LINK ? NATIVE_LINK : item)];

function editor() {
  return createEditor({ namespace: 'graph-fragment-markdown', nodes: EDITOR_NODES, onError: (error) => { throw error; } });
}

function externalUrl(url) {
  const normalized = normalizeExternalUrl(url);
  if (normalized === null || normalized.length > 2048 || /[\p{Cc} ]/u.test(normalized)) {
    throw new Error('Wiki link has an unsupported external URL. Use http, https, mailto or tel.');
  }
  return normalized;
}

function readMarkdown(text) {
  const instance = editor();
  instance.update(() => $convertFromMarkdownString(text, TRANSFER_TRANSFORMERS, undefined, true), { discrete: true });
  return instance.getEditorState().toJSON();
}

function checkFences(markdown) {
  let open = null;
  for (const line of markdown.split('\n')) {
    const fence = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence) continue;
    if (open === null && fence[1][0] === '~') throw new Error('Wiki Markdown uses an unsupported tilde code fence. Use backticks.');
    if (open === null) open = fence[1];
    else if (fence[1][0] === open[0] && fence[1].length >= open.length && fence[2].trim() === '') open = null;
  }
  if (open !== null) throw new Error('Wiki Markdown has an unclosed code block.');
}

/**
 * Portable Markdown from the server's normalized graph becomes editor state in a
 * detached editor; wiki syntax is deliberately not a transformer. File-local
 * `#concept-<id>` links become wiki-links keyed by that local ID, for the paste
 * planner to point at the copies and their final titles.
 */
export function decodeFragmentWiki(markdown, concepts) {
  if (typeof markdown !== 'string' || new TextEncoder().encode(markdown).byteLength > CLIPBOARD_LIMITS.maxWikiLength) {
    throw new Error('Wiki Markdown must be text within the wiki size limit.');
  }
  checkFences(markdown);
  const state = readMarkdown(markdown);
  const visit = (node) => {
    if (node.type === 'link') {
      if (node.url.startsWith('#concept-')) {
        const id = node.url.slice('#concept-'.length);
        const concept = concepts.get(id);
        if (!concept) throw new Error(`Wiki link refers to missing concept "${id}".`);
        const display = node.children.map((child) => child.text ?? '').join('');
        node.type = 'wiki-link';
        node.target = concept.label;
        node.targetId = id;
        node.displayText = display === concept.label ? null : display;
        node.entityType = null;
        delete node.url;
        delete node.rel;
        delete node.title;
      } else node.url = externalUrl(node.url);
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(state.root);
  return state;
}
