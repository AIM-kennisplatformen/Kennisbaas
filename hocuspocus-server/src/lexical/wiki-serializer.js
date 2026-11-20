/**
 * Headless Lexical ↔ Y.js wiki serializer.
 *
 * Converts between markdown strings and Y.XmlElement roots stored in a
 * Hocuspocus Y.Doc, using a headless Lexical editor bound to Y.js via
 * the @lexical/yjs V2 collaboration layer.
 *
 * Uses the same V2 experimental APIs as the frontend
 * (createBindingV2__EXPERIMENTAL, syncLexicalUpdateToYjsV2__EXPERIMENTAL, etc.)
 * to ensure serialization-format parity with the CollaborativeMarkdownEditor.
 */

import * as Y from 'yjs';
import { $convertFromMarkdownString, $convertToMarkdownString } from '@lexical/markdown';
import {
  createBindingV2__EXPERIMENTAL,
  syncLexicalUpdateToYjsV2__EXPERIMENTAL,
  syncYjsChangesToLexicalV2__EXPERIMENTAL,
  syncYjsStateToLexicalV2__EXPERIMENTAL,
} from '@lexical/yjs';

import { createHeadlessWikiEditor, TRANSFORMERS_WITH_WIKI } from './editor-config.js';

// ---------------------------------------------------------------------------
// No-op provider for headless collaboration (no network / awareness needed)
// ---------------------------------------------------------------------------

function createNoOpProvider() {
  const emptyFunction = () => {};

  return {
    awareness: {
      getLocalState: () => null,
      getStates: () => new Map(),
      off: emptyFunction,
      on: emptyFunction,
      setLocalState: emptyFunction,
    },
    connect: emptyFunction,
    disconnect: emptyFunction,
    off: emptyFunction,
    on: emptyFunction,
  };
}

// ---------------------------------------------------------------------------
// Register V2 Lexical ↔ Y.js collaboration listeners (bidirectional sync)
// ---------------------------------------------------------------------------

/**
 * Register bidirectional sync listeners between the headless Lexical editor
 * and the Y.js document via the V2 binding API.
 *
 * @returns {() => void} Cleanup function that removes all listeners.
 */
function registerCollaborationListenersV2(editor, provider, binding) {
  const removeUpdateListener = editor.registerUpdateListener(({
    prevEditorState,
    editorState,
    dirtyElements,
    dirtyLeaves,
    normalizedNodes,
    tags,
  }) => {
    if (!tags.has('skip-collab')) {
      syncLexicalUpdateToYjsV2__EXPERIMENTAL(
        binding,
        provider,
        prevEditorState,
        editorState,
        dirtyElements,
        dirtyLeaves,
        normalizedNodes,
        tags,
      );
    }
  });

  const handleYjsTreeChanges = (events, transaction) => {
    if (transaction.origin === binding) {
      return;
    }

    syncYjsChangesToLexicalV2__EXPERIMENTAL(
      binding,
      provider,
      events,
      transaction,
      false, // isFromUndoManager
    );
  };

  binding.root.observeDeep(handleYjsTreeChanges);

  return () => {
    removeUpdateListener();
    binding.root.unobserveDeep(handleYjsTreeChanges);
  };
}

// ---------------------------------------------------------------------------
// Internal: execute a callback with a headless Lexical ↔ Y.js editor (V2)
// ---------------------------------------------------------------------------

/**
 * Spin up a short-lived headless editor bound to the given Y.Doc and root
 * name using the V2 experimental API, run `callback`, then tear down.
 *
 * With `readOnly: true` only the binding object is created and no listeners
 * are registered in either direction, so nothing the editor does can reach
 * the Y.Doc. That makes it safe to bind straight to the live document for
 * reads (see {@link yDocToMarkdown}).
 *
 * @template T
 * @param {Y.Doc} doc          Y.Doc to bind to
 * @param {string} rootName    Root key within the Y.Doc (e.g. "wiki-root-{uuid}")
 * @param {(editor: import('lexical').LexicalEditor, binding: any, provider: any) => T} callback
 * @param {{ readOnly?: boolean }} [options]
 * @returns {T}
 */
function withHeadlessCollaborationEditor(doc, rootName, callback, { readOnly = false } = {}) {
  const editor = createHeadlessWikiEditor();
  const id = rootName;
  const docMap = new Map([[id, doc]]);
  const provider = createNoOpProvider();
  const binding = createBindingV2__EXPERIMENTAL(editor, id, doc, docMap, { rootName });
  const unsubscribe = readOnly
    ? () => {}
    : registerCollaborationListenersV2(editor, provider, binding);

  try {
    return callback(editor, binding, provider);
  } finally {
    unsubscribe();
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Import a markdown string into a Y.XmlElement on the given Y.Doc.
 *
 * Creates a headless Lexical editor, parses the markdown, and syncs the
 * resulting editor state into the Y.XmlElement at `ydoc.get(rootName)`.
 *
 * @param {string} markdown   Markdown content to import
 * @param {Y.Doc}  ydoc       The Hocuspocus shared Y.Doc
 * @param {string} rootName   Root key (e.g. "wiki-root-{uuid}")
 */
export function markdownToYDoc(markdown, ydoc, rootName) {
  if (typeof markdown !== 'string') {
    return;
  }

  withHeadlessCollaborationEditor(ydoc, rootName, (editor) => {
    editor.update(
      () => {
        $convertFromMarkdownString(markdown, TRANSFORMERS_WITH_WIKI);
      },
      { discrete: true },
    );
  });
}

/**
 * Export the content of a Y.XmlElement to a markdown string.
 *
 * Binds a read-only headless Lexical editor straight to the live root, syncs
 * the Y.js state into Lexical with syncYjsStateToLexicalV2__EXPERIMENTAL,
 * then exports markdown.
 *
 * The binding is read-only: no update listener and no Y.js observer are
 * registered, so Lexical normalisation cannot write back into the document.
 * This deliberately avoids the earlier approach of cloning the whole Y.Doc per
 * read: with hundreds of wiki roots that made every read (and therefore every
 * has_wiki rescan and every store) copy the entire knowledgebase, which
 * scaled quadratically and blocked the event loop for minutes.
 *
 * @param {Y.Doc}  ydoc       The Hocuspocus shared Y.Doc
 * @param {string} rootName   Root key (e.g. "wiki-root-{uuid}")
 * @returns {string}          Markdown content, or empty string if the root is empty
 */
export function yDocToMarkdown(ydoc, rootName) {
  // Quick-check: if the Y.XmlElement has no children, return empty string
  const xmlElement = ydoc.get(rootName, Y.XmlElement);
  if (!xmlElement || xmlElement.length === 0) {
    return '';
  }

  let markdown = '';

  withHeadlessCollaborationEditor(ydoc, rootName, (editor, binding, provider) => {
    // Sync existing Y.js state → Lexical editor using V2 initial sync
    syncYjsStateToLexicalV2__EXPERIMENTAL(binding, provider);

    // Force the editor to process any pending updates
    editor.update(() => {}, { discrete: true });

    // Read the markdown from the now-populated editor state
    editor.getEditorState().read(() => {
      markdown = $convertToMarkdownString(TRANSFORMERS_WITH_WIKI);
    });
  }, { readOnly: true });

  return markdown;
}

// ---------------------------------------------------------------------------
// Wiki-emptiness helpers
// ---------------------------------------------------------------------------

/**
 * Returns `true` if the markdown string contains at least one visible
 * (non-whitespace) character after all markdown formatting is stripped.
 *
 * Handles `null`, `undefined`, `''`, whitespace-only, and structure-only
 * markdown (e.g. `"# \n\n---\n\n"`) correctly — all return `false`.
 *
 * @param {string | null | undefined} markdown
 * @returns {boolean}
 */
export function markdownHasVisibleText(markdown) {
  if (!markdown || typeof markdown !== 'string') {
    return false;
  }

  const stripped = markdown
    // Remove images before links so ![alt](url) doesn't leave "alt"
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    // Remove links but keep their text: [text](url) → text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    // Remove HTML tags
    .replace(/<[^>]+>/g, '')
    // Remove code fences (``` ... ```)
    .replace(/```[\s\S]*?```/g, '')
    // Remove inline code backticks but keep their content
    .replace(/`([^`]*)`/g, '$1')
    // Remove heading markers
    .replace(/^#{1,6}\s*/gm, '')
    // Remove blockquote markers
    .replace(/^>\s*/gm, '')
    // Remove horizontal rules (---, ***, ___)
    .replace(/^[-*_]{3,}\s*$/gm, '')
    // Remove bold/italic markers (**, __, *, _)
    .replace(/(\*{1,3}|_{1,3})/g, '')
    // Remove unordered list markers (-, *, +)
    .replace(/^[\s]*[-*+]\s+/gm, '')
    // Remove ordered list markers (1., 2., etc.)
    .replace(/^[\s]*\d+\.\s+/gm, '')
    // Remove strikethrough
    .replace(/~~(.*?)~~/g, '$1');

  // Zero-width characters (esp. U+200B, used in the concept wiki templates to
  // seed visible-but-empty paragraphs) are NOT matched by \s nor removed by
  // trim(), so strip them explicitly before deciding if any real text remains.
  return stripZeroWidth(stripped).trim().length > 0;
}

/**
 * Remove zero-width / invisible formatting characters. These are treated as
 * insignificant for both the "has visible text" check and the whitespace-
 * insensitive template comparison, because the wiki templates use U+200B
 * (zero-width space) to seed empty paragraphs that Lexical would otherwise
 * drop on markdown import.
 *
 * Covers: U+200B ZERO WIDTH SPACE, U+200C ZWNJ, U+200D ZWJ, U+FEFF BOM/ZWNBSP.
 *
 * @param {string} text
 * @returns {string}
 */
function stripZeroWidth(text) {
  return text.replace(/[\u200B\u200C\u200D\uFEFF]/g, '');
}

/**
 * Normalize markdown for whitespace-insensitive equality comparison:
 * strip zero-width characters, collapse every run of whitespace to a single
 * space, and trim. Zero-width chars are stripped so a template that seeds
 * blank paragraphs with U+200B compares equal "modulo whitespace".
 *
 * @param {string | null | undefined} markdown
 * @returns {string}
 */
export function normalizeMarkdown(markdown) {
  if (!markdown || typeof markdown !== 'string') {
    return '';
  }
  return stripZeroWidth(markdown).replace(/\s+/g, ' ').trim();
}

/**
 * Returns `true` if the given markdown is equal to `template` after
 * normalizing whitespace. A non-empty template that still matches the wiki
 * content means the user has not written anything real yet, so the node
 * should be treated as "does not have a wiki article yet".
 *
 * Returns `false` when `template` is empty/absent (nothing to match against).
 *
 * @param {string | null | undefined} markdown
 * @param {string | null | undefined} template
 * @returns {boolean}
 */
export function markdownEqualsTemplate(markdown, template) {
  const normalizedTemplate = normalizeMarkdown(template);
  if (normalizedTemplate.length === 0) {
    return false;
  }
  return normalizeMarkdown(markdown) === normalizedTemplate;
}

/**
 * Returns `true` if the wiki root in the given Y.Doc contains visible text.
 *
 * Safe to call at any time — never creates a missing root as a side effect.
 * Uses `ydoc.share.get()` (read-only lookup) instead of `ydoc.get()`.
 *
 * If the root exists and has children, delegates to {@link yDocToMarkdown}
 * and {@link markdownHasVisibleText} to reuse the Lexical-grounded semantics.
 *
 * @param {Y.Doc}  ydoc       The Hocuspocus shared Y.Doc
 * @param {string} rootName   Root key (e.g. "wiki-root-{uuid}")
 * @returns {boolean}
 */
export function wikiRootHasVisibleText(ydoc, rootName) {
  const sharedType = ydoc.share.get(rootName);

  // Root doesn't exist at all, or exists but is not an XmlElement
  if (!sharedType || !(sharedType instanceof Y.XmlElement)) {
    return false;
  }

  // Root exists but has no children
  if (sharedType.length === 0) {
    return false;
  }

  // Full Lexical-grounded check: serialize to markdown, then test for visible text
  const markdown = yDocToMarkdown(ydoc, rootName);
  return markdownHasVisibleText(markdown);
}
