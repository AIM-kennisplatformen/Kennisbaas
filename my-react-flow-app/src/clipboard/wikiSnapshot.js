/**
 * Copy wiki content between Y.js roots as Lexical JSON.
 *
 * Both directions use a short-lived headless Lexical editor bound to the root
 * with the same Collab V2 binding as the interactive editor and the server's
 * serializer, so the stored layout is exactly what the editor reads.
 *
 * - Reading binds without listeners, so nothing can write back.
 * - Writing must run inside the caller's `ydoc.transact`: the V2 sync nests
 *   into it, so concepts, relations and wikis arrive as one update.
 */

import * as Y from 'yjs';
import { $getRoot, $parseSerializedNode, createEditor } from 'lexical';
import {
  createBindingV2__EXPERIMENTAL,
  syncLexicalUpdateToYjsV2__EXPERIMENTAL,
  syncYjsStateToLexicalV2__EXPERIMENTAL,
} from '@lexical/yjs';

import { EDITOR_NODES } from '../lexical/editorNodes';

const NOOP = () => {};
const HEADLESS_PROVIDER = {
  awareness: {
    getLocalState: () => null,
    getStates: () => new Map(),
    on: NOOP,
    off: NOOP,
    setLocalState: NOOP,
  },
  connect: NOOP,
  disconnect: NOOP,
  on: NOOP,
  off: NOOP,
};

function wikiRootName(conceptId) {
  return `wiki-root-${String(conceptId)}`;
}

function createHeadlessEditor() {
  return createEditor({
    namespace: 'wiki-snapshot',
    nodes: EDITOR_NODES,
    onError: (error) => {
      throw error;
    },
  });
}

function createBinding(editor, ydoc, rootName) {
  return createBindingV2__EXPERIMENTAL(editor, rootName, ydoc, new Map([[rootName, ydoc]]), { rootName });
}

function $appendSerializedChildren(state) {
  const root = $getRoot();
  for (const child of state.root.children ?? []) root.append($parseSerializedNode(child));
}

/**
 * @returns {object|null} the wiki as a serialized editor state, or null when
 *   the concept has no wiki content. Never creates a root.
 */
export function readWikiSnapshot(ydoc, conceptId) {
  const rootName = wikiRootName(conceptId);
  if (!ydoc.share.has(rootName)) return null;
  // A root that arrived from a collaborator stays an untyped placeholder until
  // something asks for its type; typing it is local and emits no update.
  const root = ydoc.get(rootName, Y.XmlElement);
  if (root.length === 0) return null;
  const editor = createHeadlessEditor();
  const binding = createBinding(editor, ydoc, rootName);
  syncYjsStateToLexicalV2__EXPERIMENTAL(binding, HEADLESS_PROVIDER);
  editor.update(NOOP, { discrete: true });
  return editor.getEditorState().toJSON();
}

/**
 * Import `state` into a detached editor and return the editor's own export of
 * it, which is what gets written. Throws when Lexical cannot hold the
 * content. Runs outside any document, so call it before a transaction: a
 * failure must never happen half-way through one, because Yjs keeps the
 * writes made before a throw.
 */
export function normalizeWikiSnapshot(state) {
  const editor = createHeadlessEditor();
  editor.update(() => $appendSerializedChildren(state), { discrete: true });
  return editor.getEditorState().toJSON();
}

/** Throw if Lexical cannot import `state` (see {@link normalizeWikiSnapshot}). */
export function assertWikiSnapshotImportable(state) {
  normalizeWikiSnapshot(state);
}

/**
 * Replace the concept's wiki root with `state`. Call inside `ydoc.transact`
 * (with no `typedb:hydrate` origin, or the server will not persist it), and
 * only with a state returned by {@link normalizeWikiSnapshot}.
 */
export function writeWikiSnapshot(ydoc, conceptId, state) {
  const rootName = wikiRootName(conceptId);
  const root = ydoc.get(rootName, Y.XmlElement);
  if (root.length > 0) root.delete(0, root.length);
  const editor = createHeadlessEditor();
  const binding = createBinding(editor, ydoc, rootName);
  const stop = editor.registerUpdateListener(({ prevEditorState, editorState, dirtyElements, normalizedNodes, tags }) => {
    syncLexicalUpdateToYjsV2__EXPERIMENTAL(
      binding,
      HEADLESS_PROVIDER,
      prevEditorState,
      editorState,
      dirtyElements,
      normalizedNodes,
      tags,
    );
  });
  try {
    editor.update(() => $appendSerializedChildren(state), { discrete: true });
  } finally {
    stop();
  }
}
