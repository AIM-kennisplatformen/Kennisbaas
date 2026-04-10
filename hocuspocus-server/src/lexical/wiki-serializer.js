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
 * @template T
 * @param {Y.Doc} doc          Y.Doc to bind to
 * @param {string} rootName    Root key within the Y.Doc (e.g. "wiki-root-{uuid}")
 * @param {(editor: import('lexical').LexicalEditor, binding: any, provider: any) => T} callback
 * @returns {T}
 */
function withHeadlessCollaborationEditor(doc, rootName, callback) {
  const editor = createHeadlessWikiEditor();
  const id = rootName;
  const docMap = new Map([[id, doc]]);
  const provider = createNoOpProvider();
  const binding = createBindingV2__EXPERIMENTAL(editor, id, doc, docMap, { rootName });
  const unsubscribe = registerCollaborationListenersV2(editor, provider, binding);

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
  if (!markdown || typeof markdown !== 'string') {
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
 * Clones the Y.Doc state into a temporary document, binds a headless
 * Lexical editor to it via V2, syncs the initial Y.js state to Lexical
 * using syncYjsStateToLexicalV2__EXPERIMENTAL, then exports markdown.
 * The clone ensures no side-effects on the live document.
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

  // Clone the live Y.Doc state into a disposable temp doc so we don't
  // mutate the live document while reading.
  const tempDoc = new Y.Doc();
  const stateUpdate = Y.encodeStateAsUpdate(ydoc);
  Y.applyUpdate(tempDoc, stateUpdate);

  let markdown = '';

  withHeadlessCollaborationEditor(tempDoc, rootName, (editor, binding, provider) => {
    // Sync existing Y.js state → Lexical editor using V2 initial sync
    syncYjsStateToLexicalV2__EXPERIMENTAL(binding, provider);

    // Force the editor to process any pending updates
    editor.update(() => {}, { discrete: true });

    // Read the markdown from the now-populated editor state
    editor.getEditorState().read(() => {
      markdown = $convertToMarkdownString(TRANSFORMERS_WITH_WIKI);
    });
  });

  tempDoc.destroy();

  return markdown;
}
