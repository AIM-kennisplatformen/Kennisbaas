# Phase 6 Wiki Collaboration Fix — Implementation Plan

## Status: READY FOR IMPLEMENTATION

---

## 1. Architecture Decision

### The Two Defects

**Defect 1 — Client-side doc adapter shim** (root cause of broken propagation):
The [`providerFactory`](my-react-flow-app/src/components/MarkdownEditor.jsx:495) in `CollaborativeMarkdownEditor` creates a plain-object `docAdapter` that is NOT a real `Y.Doc`. It intercepts `doc.get('root', ...)` to redirect to `wiki-root-{entityId}`, but this object is stored as `binding.doc` by [`createBaseBinding()`](my-react-flow-app/node_modules/@lexical/yjs/LexicalYjs.dev.js:810). Any internal Lexical/Y.js code that relies on `Y.Doc` prototype methods, `instanceof` checks, or the `doc.share` internal map produces incorrect behavior. The adapter also exposes `share: ydoc.share` which means `binding.doc.share.get('root')` returns the REAL doc's `root` type, not the wiki-specific one — breaking any code path that traverses shared types via the `share` map rather than through `get()`.

**Defect 2 — Server-side onStoreDocument ambiguity** (not a functional bug, but confusing):
The Hocuspocus server config at [line 516](hocuspocus-server/src/index.js:516) defines an inline `onStoreDocument` stub that logs "changes are kept in memory only." Simultaneously, the [`createPersistenceExtension()`](hocuspocus-server/src/extensions/persistence.js:75) extension defines its own `onStoreDocument` that actually persists to the backend. Hocuspocus calls BOTH — inline first, then extension. The persistence IS working, but the misleading comment creates confusion during debugging.

### Approaches Evaluated

#### A) One Y.Doc subdocument per entity wiki ❌
Y.js subdocs have their own sync lifecycle and are NOT automatically synchronized through the parent Hocuspocus connection. Making this work would require custom subdoc sync logic through the HocuspocusProvider, adding significant complexity. **Rejected: too much infrastructure work for a POC.**

#### B) One HocuspocusProvider per entity wiki — separate rooms ❌
Each wiki gets room `team-{slug}-wiki-{entityId}`. CollaborationPlugin V1 gets a real provider and real doc — works natively. However:
- The backend stores Y.Docs per team slug. Wiki room `team-alpha-wiki-27` would yield slug `alpha-wiki-27`, which the backend doesn't recognize.
- Requires backend API changes, server-side wiki room detection, and separate persistence handling.
- Creates many small Y.Docs instead of one authoritative document.
- Only one wiki editor is open at a time, so only one extra WebSocket, but still adds connection management complexity.

**Rejected: too many infrastructure changes across server and backend for a POC.**

#### C) Direct Y.js binding without CollaborationPlugin ❌
Skip CollaborationPlugin entirely and build a custom Lexical↔Y.js binding that directly observes/mutates entity-specific `Y.XmlText` on the shared doc. Loses cursor sync, undo manager integration, and relies on reimplementing the complex bidirectional sync that Lexical's official bindings provide.

**Rejected: too risky and would lose collaboration features like cursors.**

#### D) Custom V2-based component with per-entity rootName ✅ SELECTED

**Key insight**: `@lexical/yjs@0.37.0` exports [`createBindingV2__EXPERIMENTAL`](my-react-flow-app/node_modules/@lexical/yjs/LexicalYjs.dev.js:841) which accepts a `rootName` option:

```js
function createBindingV2__EXPERIMENTAL(editor, id, doc, docMap, options = {}) {
  const { excludedProperties, rootName = 'root-v2' } = options;
  return {
    ...createBaseBinding(editor, id, doc, docMap, excludedProperties),
    mapping: new CollabV2Mapping(),
    root: doc.get(rootName, yjs.XmlElement)  // <-- per-entity root!
  };
}
```

The stock `CollaborationPluginV2__EXPERIMENTAL` component does NOT expose `rootName` as a prop — it hardcodes the default `'root-v2'`. But all the underlying V2 functions ARE exported:
- [`createBindingV2__EXPERIMENTAL`](my-react-flow-app/node_modules/@lexical/yjs/LexicalYjs.dev.js:841)
- [`syncYjsChangesToLexicalV2__EXPERIMENTAL`](my-react-flow-app/node_modules/@lexical/yjs/LexicalYjs.dev.js:2715)
- [`syncLexicalUpdateToYjsV2__EXPERIMENTAL`](my-react-flow-app/node_modules/@lexical/yjs/LexicalYjs.dev.js:2713)
- [`syncYjsStateToLexicalV2__EXPERIMENTAL`](my-react-flow-app/node_modules/@lexical/yjs/LexicalYjs.dev.js:2716)
- [`syncCursorPositions`](my-react-flow-app/node_modules/@lexical/yjs/LexicalYjs.dev.js), [`initLocalState`](my-react-flow-app/node_modules/@lexical/yjs/LexicalYjs.dev.js), [`CONNECTED_COMMAND`](my-react-flow-app/node_modules/@lexical/yjs/LexicalYjs.dev.js)

We build a ~80-line custom React component that replicates the internal pattern of `CollaborationPluginV2__EXPERIMENTAL` but passes our per-entity `rootName`.

**Why this approach wins for this POC:**

| Factor | Score |
|--------|-------|
| Uses real Y.Doc, not a shim | ✅ Fixes root cause |
| Single shared Y.Doc | ✅ No server/backend changes |
| Single HocuspocusProvider | ✅ No extra WebSockets |
| Persistence automatic | ✅ Wiki content in shared doc |
| Minimal code changes | ✅ ~80 lines new, ~120 lines removed |
| Server changes required | ✅ Comment cleanup only |
| Experimental API risk | ⚠️ Acceptable for POC |

### Target Architecture

```mermaid
graph TB
    subgraph Browser_A[Browser A]
        HP_A[HocuspocusProvider<br/>single shared connection]
        YDoc_A[Y.Doc]
        HP_A --> YDoc_A
        YDoc_A --> EM_A[entitiesMap - works]
        YDoc_A --> EDG_A[edgesMap - works]
        YDoc_A --> WR27_A[wiki-root-27<br/>Y.XmlElement]
        WR27_A --> V2Bind_A[V2 Binding<br/>rootName: wiki-root-27]
        V2Bind_A --> Lexical_A[Lexical Editor]
    end

    subgraph Server[Hocuspocus Server]
        S_Doc[Shared Y.Doc]
        S_Persist[Persistence Extension]
        S_Doc --> S_Persist
    end

    subgraph Browser_B[Browser B]
        HP_B[HocuspocusProvider<br/>single shared connection]
        YDoc_B[Y.Doc]
        HP_B --> YDoc_B
        YDoc_B --> EM_B[entitiesMap - works]
        YDoc_B --> EDG_B[edgesMap - works]
        YDoc_B --> WR27_B[wiki-root-27<br/>Y.XmlElement]
        WR27_B --> V2Bind_B[V2 Binding<br/>rootName: wiki-root-27]
        V2Bind_B --> Lexical_B[Lexical Editor]
    end

    HP_A <-->|WebSocket| Server
    HP_B <-->|WebSocket| Server
```

---

## 2. Implementation Steps

### Step 1: Remove the server-side onStoreDocument stub

**Files changed:**
- [`hocuspocus-server/src/index.js`](hocuspocus-server/src/index.js:516) — lines 516–523

**What changes and why:**
Remove the inline `onStoreDocument` handler from the `Server.configure()` call. This handler only logs and has a misleading comment saying "changes are kept in memory only" when in fact the persistence extension handles actual saves. Removing it eliminates the ambiguity and makes debugging clearer.

**Pattern:**
```js
// REMOVE this entire block from Server.configure():
async onStoreDocument({ documentName, document }) {
  console.log(`[STORE] Document modified: ${documentName} (${document.getMap('entities').size} entities)`);
  // For now, changes are kept in memory only.
},
```

Optionally, add entity count logging to [`persistence.js`](hocuspocus-server/src/extensions/persistence.js:77):
```js
onStoreDocument: async ({ documentName, document }) => {
  const teamSlug = getTeamSlug(documentName);
  try {
    const update = Y.encodeStateAsUpdate(document);
    const entityCount = document.getMap('entities').size;
    await storeYdoc(teamSlug, update);
    console.log(`[persistence] Stored ${update.byteLength} bytes for team ${teamSlug} (${entityCount} entities)`);
  } catch (error) {
    console.error(`[persistence] Failed to store Y.Doc for ${teamSlug}: ${error.message}`);
  }
},
```

**Verification criteria:**
- Server starts without errors
- Graph sync between browsers still works (entities/edges propagate)
- Server logs show persistence extension handling saves
- No `"changes are kept in memory only"` log message appears

**Risk:** LOW — This is a comment/logging cleanup. The persistence extension is already the authoritative save handler.

---

### Step 2: Build the custom V2 collaboration hook

**Files changed:**
- [`my-react-flow-app/src/components/MarkdownEditor.jsx`](my-react-flow-app/src/components/MarkdownEditor.jsx) — add new hook `useWikiCollaborationV2` after existing imports, before component definitions

**What changes and why:**
Create a custom React hook that replicates the internal logic of Lexical's [`useYjsCollaborationV2__EXPERIMENTAL`](my-react-flow-app/node_modules/@lexical/react/LexicalCollaborationPlugin.dev.js:105) but accepts `rootName` as a parameter. This hook wires up:
1. A V2 binding via `createBindingV2__EXPERIMENTAL` with per-entity `rootName`
2. Bidirectional Y.js ↔ Lexical sync observers
3. Provider event handling via `useProvider`-equivalent logic
4. Cursor position sync via awareness

**Pattern — the new hook:**

```jsx
import {
  createBindingV2__EXPERIMENTAL,
  syncYjsChangesToLexicalV2__EXPERIMENTAL,
  syncLexicalUpdateToYjsV2__EXPERIMENTAL,
  syncCursorPositions,
  initLocalState,
  CONNECTED_COMMAND,
  SKIP_COLLAB_TAG,
} from '@lexical/yjs';
import { useCollaborationContext } from '@lexical/react/LexicalCollaborationContext';
import { UndoManager } from 'yjs';
import { COMMAND_PRIORITY_EDITOR } from 'lexical';

/**
 * Custom V2 collaboration hook that supports per-entity rootName.
 *
 * Adapted from the internal useYjsCollaborationV2__EXPERIMENTAL + useProvider
 * pattern in @lexical/react/LexicalCollaborationPlugin.dev.js (lines 105-241).
 *
 * @param {LexicalEditor} editor - Lexical editor instance
 * @param {string} id - Unique ID for this collaboration session
 * @param {Y.Doc} doc - The shared Y.Doc
 * @param {object} providerAdapter - Provider adapter with event translation
 * @param {string} rootName - Y.js shared type key, e.g. 'wiki-root-27'
 * @param {object} options - { username, cursorColor, shouldBootstrap, awarenessData }
 */
function useWikiCollaborationV2(editor, id, doc, providerAdapter, rootName, options = {}) {
  const { username, cursorColor, shouldBootstrap = false, awarenessData = {} } = options;
  const collabContext = useCollaborationContext(username, cursorColor);
  const { yjsDocMap } = collabContext;

  // 1. Register doc in the shared doc map
  useEffect(() => {
    yjsDocMap.set(id, doc);
    return () => { yjsDocMap.delete(id); };
  }, [doc, yjsDocMap, id]);

  // 2. Create V2 binding with custom rootName
  const binding = useMemo(
    () => createBindingV2__EXPERIMENTAL(editor, id, doc, yjsDocMap, { rootName }),
    [editor, id, doc, yjsDocMap, rootName]
  );

  // 3. Set up bidirectional sync observers
  useEffect(() => {
    const { root } = binding;
    const { awareness } = providerAdapter;

    const onYjsTreeChanges = (events, transaction) => {
      if (transaction.origin !== binding) {
        const isFromUndoManager = transaction.origin instanceof UndoManager;
        syncYjsChangesToLexicalV2__EXPERIMENTAL(binding, providerAdapter, events, transaction, isFromUndoManager);
      }
    };

    root.observeDeep(onYjsTreeChanges);

    const removeListener = editor.registerUpdateListener(({
      prevEditorState, editorState, dirtyElements, normalizedNodes, tags,
    }) => {
      if (!tags.has(SKIP_COLLAB_TAG)) {
        syncLexicalUpdateToYjsV2__EXPERIMENTAL(
          binding, providerAdapter, prevEditorState, editorState,
          dirtyElements, normalizedNodes, tags,
        );
      }
    });

    const onAwarenessUpdate = () => syncCursorPositions(binding, providerAdapter);
    awareness?.on('update', onAwarenessUpdate);

    return () => {
      root.unobserveDeep(onYjsTreeChanges);
      removeListener();
      awareness?.off('update', onAwarenessUpdate);
    };
  }, [binding, providerAdapter, editor]);

  // 4. Provider lifecycle: connect, status, sync, bootstrap
  useEffect(() => {
    const onStatus = ({ status }) => {
      editor.dispatchCommand(CONNECTED_COMMAND, status === 'connected');
    };
    const onSync = (isSynced) => {
      if (isSynced && shouldBootstrap && binding.root._length === 0) {
        // Bootstrap will be handled by initialEditorState in the component
      }
    };

    initLocalState(
      providerAdapter,
      username || 'Anonymous',
      cursorColor || '#999999',
      document.activeElement === editor.getRootElement(),
      awarenessData,
    );

    providerAdapter.on('status', onStatus);
    providerAdapter.on('sync', onSync);
    providerAdapter.connect();

    return () => {
      providerAdapter.disconnect();
      providerAdapter.off('sync', onSync);
      providerAdapter.off('status', onStatus);
    };
  }, [editor, providerAdapter, username, cursorColor, shouldBootstrap, awarenessData, binding]);

  // 5. Mark collaboration as active
  useEffect(() => {
    collabContext.isCollabActive = true;
    return () => {
      if (editor._parentEditor == null) {
        collabContext.isCollabActive = false;
      }
    };
  }, [collabContext, editor]);

  return binding;
}
```

**Verification criteria:**
- No import errors — all V2 functions resolve from `@lexical/yjs`
- `useCollaborationContext` resolves from `@lexical/react/LexicalCollaborationContext`
- The hook compiles without errors (run the dev server)
- At this point the hook is not yet wired up, so no behavior change yet

**Risk:** MEDIUM — We are replicating internal Lexical logic. If any of the V2 exports have unexpected signatures, this will fail at runtime. The mitigation is that we've verified all exports exist in the installed 0.37.0 version.

---

### Step 3: Rewrite CollaborativeMarkdownEditor to use the V2 hook

**Files changed:**
- [`my-react-flow-app/src/components/MarkdownEditor.jsx`](my-react-flow-app/src/components/MarkdownEditor.jsx:398) — replace `CollaborativeMarkdownEditor` (lines 398–614)

**What changes and why:**
Replace the broken `CollaborativeMarkdownEditor` component that uses the doc adapter shim + `CollaborationPlugin` V1 with a new version that:
1. Passes the real `ydoc` to the V2 hook (not a plain-object shim)
2. Passes `rootName: 'wiki-root-{entityId}'` so each entity's Lexical content lives at its own shared type
3. Uses the existing `createProviderAdapter` for event translation (it correctly bridges `synced` → `sync`)
4. Drops `CollaborationPlugin` import and `CollaborativeSeedPlugin` (seeding is handled by the V2 hook's bootstrap)

**What to REMOVE:**
- The `docAdapter` plain object (lines 498–517)
- The `providerFactory` callback (lines 495–523)
- The `CollaborativeSeedPlugin` component (lines 231–255)
- The `<CollaborationPlugin>` JSX (lines 596–604)
- The `<CollaborativeSeedPlugin>` JSX (lines 605–609)
- The `<LexicalCollaboration>` wrapper (line 566, 612) — V2 doesn't need it

**What to ADD:**
- A new inner component `WikiCollaborationBridge` that uses `useLexicalComposerContext()` to get the editor and calls `useWikiCollaborationV2`
- Cursor rendering via `useYjsCursors` from `@lexical/react/LexicalCollaborationPlugin` (check if exported) or manual cursor container management

**Pattern for the rewritten CollaborativeMarkdownEditor:**

```jsx
function WikiCollaborationBridge({ entityId, ydoc, providerAdapter, rootName, initialEditorState, username, cursorColor }) {
  const [editor] = useLexicalComposerContext();
  
  const binding = useWikiCollaborationV2(editor, entityId, ydoc, providerAdapter, rootName, {
    username,
    cursorColor,
    shouldBootstrap: true,
    awarenessData: {},
  });

  // Bootstrap: seed initial content if the root is empty after sync
  useEffect(() => {
    if (binding && binding.root._length === 0 && initialEditorState) {
      editor.update(() => {
        initialEditorState(editor);
      }, { tag: 'collaboration-bootstrap' });
    }
  }, [binding, editor, initialEditorState]);

  return null;
}

function CollaborativeMarkdownEditor({
  entityId,
  markdown = '',
  onWikiLinkClick,
  entities = [],
  isUnfinished = false,
}) {
  const yjsContext = useOptionalYjsContext();
  const normalizedEntityId = normalizeEntityId(entityId);
  const provider = yjsContext?.provider ?? null;
  const awareness = yjsContext?.awareness ?? provider?.awareness ?? null;
  const ydoc = yjsContext?.ydoc ?? null;
  const getInitialMarkdown = yjsContext?.getInitialMarkdown;
  const editorTheme = useMemo(() => createEditorTheme(isUnfinished), [isUnfinished]);
  const rootName = useMemo(() => getWikiRootDocKey(normalizedEntityId), [normalizedEntityId]);

  // Provider adapter (translates synced → sync events)
  const providerAdapter = useMemo(() => createProviderAdapter(provider), [provider]);

  // Initial markdown state (for bootstrap)
  const [initialMarkdown, setInitialMarkdown] = useState(markdown);
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!normalizedEntityId || !ydoc) {
      setIsReady(false);
      return;
    }

    // Check if the wiki root already has content
    const existingRoot = ydoc.get(rootName, Y.XmlElement);
    if (existingRoot._length > 0) {
      // Content already exists in Y.js, no need to load markdown
      setIsReady(true);
      return;
    }

    // Load initial markdown for first-time seeding
    const loadMarkdown = async () => {
      if (typeof getInitialMarkdown === 'function') {
        try {
          const loaded = await getInitialMarkdown(normalizedEntityId);
          if (!cancelled && typeof loaded === 'string') {
            setInitialMarkdown(loaded);
          }
        } catch (e) {
          console.warn('[CollaborativeMarkdownEditor] Failed to load initial markdown', e);
        }
      }
      if (!cancelled) setIsReady(true);
    };

    loadMarkdown();
    return () => { cancelled = true; };
  }, [normalizedEntityId, ydoc, rootName, getInitialMarkdown, markdown]);

  const seedInitialEditorState = useCallback(() => {
    if (initialMarkdown) {
      $convertFromMarkdownString(initialMarkdown, TRANSFORMERS_WITH_WIKI);
    }
  }, [initialMarkdown]);

  const localState = awareness?.getLocalState?.();
  const localUserName = localState?.user?.name || DEFAULT_COLLABORATOR_NAME;
  const localUserColor = localState?.user?.color || DEFAULT_COLLABORATOR_COLOR;

  if (!isReady || !ydoc || !provider) {
    return (
      <div className="h-full overflow-auto p-4 text-sm italic text-gray-500">
        Loading collaborative wiki content...
      </div>
    );
  }

  const initialConfig = {
    namespace: 'MarkdownEditorCollaboration',
    theme: editorTheme,
    onError: (error) => console.error('Lexical collaboration error:', error),
    nodes: EDITOR_NODES,
    editorState: null,
    editable: true,
  };

  return (
    <LexicalComposer key={normalizedEntityId} initialConfig={initialConfig}>
      <div className="relative h-full flex flex-col">
        <RichTextPlugin
          contentEditable={
            <ContentEditable
              className="outline-none h-full overflow-auto p-4 prose max-w-none text-left leading-[1.8]"
              style={{
                fontFamily: isUnfinished ? 'var(--font-handwritten)' : 'var(--font-serif)',
                fontWeight: isUnfinished ? 300 : 'inherit'
              }}
              aria-placeholder="Enter markdown text..."
            />
          }
          placeholder={
            <div className="absolute top-4 left-4 text-gray-400 pointer-events-none">
              Enter markdown text...
            </div>
          }
          ErrorBoundary={LexicalErrorBoundary}
        />
        <ClickableLinkPlugin />
        {onWikiLinkClick && <LinkClickPlugin onLinkClick={onWikiLinkClick} interceptWikiLinks={false} />}
        <WikiLinkColorPlugin entities={entities} />
        {onWikiLinkClick && <WikiLinkHoverPlugin onWikiLinkClick={onWikiLinkClick} />}
        <WikiCollaborationBridge
          entityId={normalizedEntityId}
          ydoc={ydoc}
          providerAdapter={providerAdapter}
          rootName={rootName}
          initialEditorState={seedInitialEditorState}
          username={localUserName}
          cursorColor={localUserColor}
        />
      </div>
    </LexicalComposer>
  );
}
```

**Verification criteria:**
- Open browser A, select entity 27 → wiki editor loads
- Type text in browser A → check browser console for no errors
- The Y.Doc should now have a `wiki-root-27` shared type (verify via `window.ydoc.share` in DevTools)
- Check that `ydoc.get('wiki-root-27', Y.XmlElement)` has content matching what was typed

**Risk:** MEDIUM — The V2 binding uses `Y.XmlElement` for the root, while V1 uses `Y.XmlText`. The Lexical V2 serialization format may differ. If there are issues, the symptom would be content not appearing or appearing garbled. The mitigation is that this is a fresh start (wiki collaboration never worked) so there's no old data to be incompatible with.

---

### Step 4: Simplify useWikiYjsBinding — remove XmlFragment registry

**Files changed:**
- [`my-react-flow-app/src/hooks/useWikiYjsBinding.js`](my-react-flow-app/src/hooks/useWikiYjsBinding.js:126) — simplify `getWikiXmlFragment` and `seedWikisIfEmpty`

**What changes and why:**
The wiki content now lives in top-level `Y.XmlElement` shared types at `wiki-root-{entityId}`, created lazily by the V2 binding's `doc.get(rootName, Y.XmlElement)`. The `wikisMap` Y.Map that stored `Y.XmlFragment` registry entries is no longer needed for the editor binding. However, we keep it as an index/registry of which entities have wikis, which is useful for:
- The `seedWikisIfEmpty` seeding flow
- The `isSeeded` state

Changes:
1. Change [`getWikiXmlFragment`](my-react-flow-app/src/hooks/useWikiYjsBinding.js:126) to stop creating XmlFragment entries in the wikisMap. Instead, make it a no-op or rename to `ensureWikiRegistered` that just marks the entity as having a wiki in the registry.
2. Change [`seedWikisIfEmpty`](my-react-flow-app/src/hooks/useWikiYjsBinding.js:180) to seed the wikisMap with simple boolean/string markers instead of XmlFragment objects (e.g., `wikisMap.set(normalizedId, 'registered')`).
3. The actual wiki content creation happens lazily when the CollaborativeMarkdownEditor opens and the V2 binding calls `doc.get('wiki-root-{id}', Y.XmlElement)`.

**Pattern:**
```js
const getWikiXmlFragment = useCallback((entityId) => {
  const normalizedId = normalizeEntityId(entityId);
  if (!ydoc || !wikisMap || !normalizedId) return null;

  // Register that this entity has a wiki (lightweight marker)
  if (!wikisMap.has(normalizedId)) {
    ydoc.transact(() => {
      wikisMap.set(normalizedId, 'registered');
    }, 'wiki:register');
  }

  // Return the actual Y.XmlElement from the shared doc
  // (created lazily by Y.js on first access)
  return ydoc.get(`wiki-root-${normalizedId}`, Y.XmlElement);
}, [ydoc, wikisMap]);
```

**Verification criteria:**
- App starts without errors
- `YjsInitializer`'s seed flow (lines 1179–1209 in App.jsx) still runs without complaints
- The `wikisMap` in the Y.Doc has simple string entries (not XmlFragment objects)
- Opening a wiki editor for entity 27 creates `wiki-root-27` in the Y.Doc

**Risk:** LOW — This is simplification of a registry layer. The actual content is managed by the V2 binding. The only risk is if other code depends on `getWikiXmlFragment` returning a `Y.XmlFragment` — checking [`MarkdownEditor.jsx`](my-react-flow-app/src/components/MarkdownEditor.jsx:440) line 440: it calls `getWikiXmlFragment(normalizedEntityId)` and then separately does `ydoc.get(getWikiRootDocKey(normalizedEntityId), Y.XmlText)`. Since we're rewriting that component in Step 3, this is no longer a concern.

---

### Step 5: Clean up unused imports and dead code

**Files changed:**
- [`my-react-flow-app/src/components/MarkdownEditor.jsx`](my-react-flow-app/src/components/MarkdownEditor.jsx:1) — remove unused imports

**What changes and why:**
After Steps 2-3, several imports are no longer needed:
- Remove `CollaborationPlugin` import (line 10) — replaced by custom V2 hook
- Remove `LexicalCollaboration` import (line 3) — V2 doesn't use it
- Add new imports for V2 functions from `@lexical/yjs`
- Add `useCollaborationContext` from `@lexical/react/LexicalCollaborationContext`
- Remove `CollaborativeSeedPlugin` component definition (lines 231–255)
- Verify `createProviderAdapter` is still used ✓ (needed for event translation)
- Verify `createNoOpProvider` is still used ✓ (fallback in provider adapter)

**Pattern for updated imports:**
```jsx
// REMOVE:
import { LexicalCollaboration } from '@lexical/react/LexicalCollaborationContext';
import { CollaborationPlugin } from '@lexical/react/LexicalCollaborationPlugin';

// ADD:
import { useCollaborationContext } from '@lexical/react/LexicalCollaborationContext';
import {
  createBindingV2__EXPERIMENTAL,
  syncYjsChangesToLexicalV2__EXPERIMENTAL,
  syncLexicalUpdateToYjsV2__EXPERIMENTAL,
  syncCursorPositions,
  initLocalState,
  CONNECTED_COMMAND,
  SKIP_COLLAB_TAG,
} from '@lexical/yjs';
import { COMMAND_PRIORITY_EDITOR } from 'lexical';
import { UndoManager } from 'yjs';
```

**Verification criteria:**
- `npm run build` completes with no import errors
- No unused import warnings from ESLint
- Dev server starts cleanly

**Risk:** LOW — Import cleanup.

---

### Step 6: Verify cross-browser wiki propagation

**Files changed:** None — this is a manual verification step.

**What to verify:**
1. Start the full stack: backend, hocuspocus-server, frontend
2. Open Browser A and Browser B, both logged into the same team
3. Browser A: click on entity 27 → wiki editor opens
4. Browser A: type "Hello from Browser A"
5. Browser B: click on entity 27 → wiki editor opens
6. **VERIFY**: Browser B shows "Hello from Browser A"
7. Browser B: add text "and Browser B"
8. **VERIFY**: Browser A shows "Hello from Browser A and Browser B"
9. Refresh both browsers
10. **VERIFY**: Both show the combined text (persistence works)

**Console checks:**
- No `doc is null or undefined` errors
- No `Cannot read properties of undefined` errors
- Server logs show `[persistence] Stored ... bytes` after edits
- `window.ydoc.share` shows `wiki-root-27` entry in both browsers

**Verification criteria:**
- All 10 checks above pass
- Entity/edge graph sync still works (select/drag nodes)
- Cursor positions may or may not show (V2 cursor rendering is a stretch goal)

**Risk:** This is where we discover if the V2 binding works end-to-end. If propagation fails, the most likely causes are:
1. Provider adapter event timing — the `sync` event doesn't fire or fires too early
2. V2 binding `rootName` XmlElement isn't properly observed across clients
3. `syncWithTransaction` uses `binding.doc` which is the real Y.Doc, so transactions should work

---

### Step 7: Handle cursor rendering — stretch goal

**Files changed:**
- [`my-react-flow-app/src/components/MarkdownEditor.jsx`](my-react-flow-app/src/components/MarkdownEditor.jsx) — add cursor container and rendering

**What changes and why:**
The V2 hook setup from Step 2 already calls `syncCursorPositions` on awareness updates. To render cursors, we need:
1. A DOM container element for cursor overlays
2. Use `useYjsCursors` if it's exported, or implement a simple cursor renderer

Check if `useYjsCursors` is exported from `@lexical/react/LexicalCollaborationPlugin`:

```js
// In LexicalCollaborationPlugin.dev.js, the exports are:
exports.CollaborationPlugin = CollaborationPlugin;
exports.CollaborationPluginV2__EXPERIMENTAL = CollaborationPluginV2__EXPERIMENTAL;
// useYjsCursors is NOT exported
```

Since `useYjsCursors` is not exported, cursor rendering would require either:
- Copying the cursor rendering logic from the Lexical source
- Or accepting no cursor rendering for the POC

**Recommendation:** Skip cursor rendering for the initial fix. Cross-browser propagation and persistence are the priority. Cursor rendering can be added later when/if we migrate away from the experimental V2 API.

**Verification criteria:** N/A — stretch goal.

**Risk:** LOW — purely additive, doesn't affect core functionality.

---

## 3. Summary of Files Changed Per Step

| Step | File | Lines Changed | Change Type |
|------|------|---------------|-------------|
| 1 | `hocuspocus-server/src/index.js` | 516–523 | Remove stub |
| 1 | `hocuspocus-server/src/extensions/persistence.js` | 82 | Add entity count log |
| 2 | `my-react-flow-app/src/components/MarkdownEditor.jsx` | New section after line 35 | Add V2 hook |
| 3 | `my-react-flow-app/src/components/MarkdownEditor.jsx` | 398–614 | Rewrite component |
| 4 | `my-react-flow-app/src/hooks/useWikiYjsBinding.js` | 126–155, 214–229 | Simplify registry |
| 5 | `my-react-flow-app/src/components/MarkdownEditor.jsx` | 1–35 | Update imports |
| 6 | No files | — | Manual verification |
| 7 | `my-react-flow-app/src/components/MarkdownEditor.jsx` | — | Stretch: cursor UI |

## 4. Risk Ledger

| Risk | Severity | Likelihood | Mitigation |
|------|----------|------------|------------|
| V2 experimental API changes in future Lexical versions | Medium | Medium | Pin @lexical/* versions; this is a POC |
| V2 binding XmlElement format differs from V1 XmlText | Low | Low | No existing wiki data to migrate |
| Provider adapter event timing causes sync race | Medium | Medium | The existing adapter already handles timeouts; add defensive logging |
| `useCollaborationContext` is not importable as a standalone hook | Medium | Low | Falls back to importing from `LexicalCollaborationContext` which we verified exists |
| Cursor rendering not available without forking Lexical code | Low | High | Accept no cursors for POC; presence indicators still work via awareness |
| `initLocalState` or `CONNECTED_COMMAND` not exported | Medium | Low | Verified exports exist in the installed 0.37.0 |
| Wiki content XmlElement grows large with many entities | Low | Low | Each entity's wiki is a separate top-level shared type; Y.js handles this efficiently |

## 5. Rollback Plan

If the V2 approach fails at Step 6 (propagation doesn't work), the fallback is **Approach B** — separate rooms per wiki entity:
1. Create a `useWikiProvider` hook that manages a per-entity HocuspocusProvider
2. Use stock `CollaborationPlugin` V1 with the per-entity provider
3. Requires server changes to handle wiki rooms (skip graph seeding, separate persistence)
4. This is a larger change but uses no experimental APIs

The decision point is after Step 3 — if the V2 binding fails to create content in the Y.Doc that propagates, switch to Approach B before investing in Steps 4-5.
