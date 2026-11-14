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
  const stop = editor.registerUpdateListener(({ prevEditorState, editorState, dirtyElements, dirtyLeaves, normalizedNodes, tags }) => {
    syncLexicalUpdateToYjsV2__EXPERIMENTAL(
      binding,
      HEADLESS_PROVIDER,
      prevEditorState,
      editorState,
      dirtyElements,
      dirtyLeaves,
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

const WIKI_ROOT_PREFIX = 'wiki-root-';

function* wikiLinkElements(element) {
  for (const child of element.toArray()) {
    if (!(child instanceof Y.XmlElement)) continue;
    if (child.nodeName === 'wiki-link') yield child;
    yield* wikiLinkElements(child);
  }
}

/**
 * Point one wiki-link element at a new title. A link showing its old title
 * shows the new one, as one run in the first run's format (Collab V2 keeps a
 * link's formatted runs in one XmlText); other text stays. The same rule as
 * `remapWikiLinks` applies to pasted wikis.
 */
function retitleLinkElement(link, { id, to }) {
  const oldTarget = link.getAttribute('__target');
  if (link.getAttribute('__targetId') !== id) link.setAttribute('__targetId', id);
  if (oldTarget !== to) link.setAttribute('__target', to);
  const displayText = link.getAttribute('__displayText');
  if (displayText != null && displayText !== oldTarget) return; // custom text stays
  if (displayText != null) link.removeAttribute('__displayText');
  const children = link.toArray();
  if (children.length !== 1 || !(children[0] instanceof Y.XmlText)) return;
  const text = children[0];
  const runs = text.toDelta();
  const visible = runs.map(({ insert }) => (typeof insert === 'string' ? insert : '')).join('');
  if (visible !== oldTarget || visible === to) return;
  const attributes = runs[0]?.attributes ?? {};
  text.delete(0, text.length);
  text.insert(0, to, attributes);
}

/**
 * After a restore gave concepts new titles, rewrite the wiki links that point
 * at them in every live wiki root: by UUID everywhere, and by their old title
 * inside the restored concepts' own wikis (where that title meant them). Only
 * the matching links change, so collaborators' other edits are untouched.
 * Plain Y.js operations on the Collab V2 layout: safe inside a transaction.
 *
 * @param {Y.Doc} ydoc
 * @param {Array<{id: string, from: string, to: string}>} renames
 * @param {{titleOnlyRootIds?: string[]}} [options]
 */
export function retitleWikiLinks(ydoc, renames, { titleOnlyRootIds = [] } = {}) {
  if (renames.length === 0) return;
  const byId = new Map(renames.map((rename) => [rename.id, rename]));
  const byOldTitle = new Map(renames.map((rename) => [rename.from.toLowerCase(), rename]));
  const titleOnlyRoots = new Set(titleOnlyRootIds.map(String));
  for (const name of [...ydoc.share.keys()]) {
    if (!name.startsWith(WIKI_ROOT_PREFIX)) continue;
    const rootId = name.slice(WIKI_ROOT_PREFIX.length);
    const root = ydoc.get(name, Y.XmlElement);
    for (const link of wikiLinkElements(root)) {
      const targetId = link.getAttribute('__targetId');
      const rename = targetId
        ? byId.get(String(targetId))
        : titleOnlyRoots.has(rootId) && byOldTitle.get(String(link.getAttribute('__target') ?? '').toLowerCase());
      if (rename) retitleLinkElement(link, rename);
    }
  }
}
