# Implementation Plan: `has_wiki` Completeness Signal

## Scope of This Revision

This revision updates the plan to reflect the newly agreed strategy for required change 3:

- `has_wiki` remains a derived completeness projection
- the **Hocuspocus server** becomes the authoritative maintainer of that projection during the live session
- clients no longer own runtime writes of `has_wiki`

This revision also preserves the already agreed decisions that remain valid:

1. semantic emptiness is based on **user-visible text**
2. a full clear must persist as an explicit empty wiki value
3. whitespace-only or structure-only content does not count as wiki content
4. `CustomNode` must consume the same validation-driven completeness state as the Todo and DetailPanel paths

The document has been revised end to end so the assumptions about ownership, event ordering, synchronization, persistence, debouncing, and UI behavior are aligned with the reviewed code paths in:

- `hocuspocus-server/src/extensions/typedb-sync.js`
- `my-react-flow-app/src/components/MarkdownEditor.jsx`
- `my-react-flow-app/src/hooks/useGraphYjsBinding.js`
- `my-react-flow-app/src/store/knowledgeGraphAtoms.js`

---

## Problem Statement

The unfinished/completeness pipeline currently ignores wiki presence.

- `validateNode()` only inspects entity fields and schema constraints
- the collaborative wiki document lives in per-entity shared Yjs roots keyed as `wiki-root-{entityId}`
- the completeness UI path is driven by entity records mirrored through `Y.Map('entities')` → Jotai → React

As a result, the system cannot currently answer this product question reliably:

> When an entity's wiki first becomes non-empty, or is fully cleared back to empty, does the entity's finished/unfinished status update correctly in every connected client?

There is also an existing architectural smell:

- the full `wiki_content` markdown string is currently stored redundantly in `Y.Map('entities')`
- the authoritative collaborative wiki state already lives in the Yjs wiki root
- the string in `entitiesMap` goes stale after edits
- that stale string can leak into the graph upsert path during `onStoreDocument`

That redundancy should be removed regardless of the runtime ownership decision.

---

## Code-Grounded Current Flow

### Current entity/UI path

The reviewed code shows this flow:

1. `populateYDocFromGraph()` in `hocuspocus-server/src/extensions/typedb-sync.js` loads backend concepts into `Y.Map('entities')`
2. `useGraphYjsBinding()` in `my-react-flow-app/src/hooks/useGraphYjsBinding.js` mirrors `entitiesMap` into Jotai entity atoms
3. `unfinishedNodesAtom` in `my-react-flow-app/src/store/knowledgeGraphAtoms.js` derives unfinished state from `validateNode()`
4. `useUnfinishedNodes()` and `TodoDrawer` consume that derived validation state
5. `DetailPanel` and `CustomNode` are expected to align with that same completeness path

### Current wiki path

The reviewed code also shows a separate path for collaborative wiki content:

1. `getWikiRootDocKey(entityId)` in `my-react-flow-app/src/components/MarkdownEditor.jsx` names wiki roots as `wiki-root-{entityId}`
2. Lexical ↔ Yjs collaboration in `MarkdownEditor.jsx` writes into that wiki root
3. `hydrateWikiRoots()` in `hocuspocus-server/src/extensions/typedb-sync.js` imports backend wiki markdown into shared Yjs wiki roots
4. `serializeAndPersistWikiRoots()` in `typedb-sync.js` later serializes wiki roots back to the backend

### Current mismatch

The entity/UI path and wiki path are separate.

That means:

- real wiki content can be correct in the shared wiki root
- completeness UI can still be wrong because it only reads entity fields

---

## Agreed Strategy

### 1. Source of truth boundaries

This plan now uses the following boundaries explicitly.

#### Durable source of truth

**TypeDB `wiki_content`** remains the durable source of truth for persisted wiki content.

#### Live collaborative source of truth

**Per-entity shared Yjs wiki roots** remain the live-session source of truth for collaborative wiki document state.

#### Completeness projection

`entity.has_wiki` in `Y.Map('entities')` remains a **derived projection** used by the existing validation pipeline.

#### Local editor state

Lexical editor-local state is **not** a source of truth for completeness.

It may temporarily reflect what a user is typing, but completeness must be derived from the **shared Yjs wiki root**, not from unsynchronized local editor state.

### 2. Authoritative runtime writer

The **Hocuspocus server** becomes the authoritative runtime writer of `has_wiki`.

That means:

- clients edit wiki content
- the shared Yjs wiki root changes
- the server observes those shared wiki-root changes
- the server derives semantic emptiness from the shared root
- the server writes `entity.has_wiki` into `Y.Map('entities')`
- all clients receive that entity update through normal Yjs sync

Clients should treat `has_wiki` as **read-only derived state**.

### 3. Semantic emptiness rule

A wiki is **empty if the user is not seeing any text content**.

The following count as empty:

- `null`, `undefined`, or `''`
- whitespace-only markdown
- Lexical/Yjs structure nodes with no visible text content
- a shared wiki root whose rendered/plain text trims to empty

The following must **not** be used as the definition of wiki presence:

- raw string truthiness
- `Y.XmlElement._length`
- structure presence alone
- registry presence in `wikisMap`

### 4. Full clears must persist explicitly

If a user deletes all visible wiki text, the persisted backend value must become `''`.

The current non-empty-only persistence behavior is incorrect for this feature and must be removed.

### 5. Validation/UI contract

`validateNode()` becomes the single completeness contract consumed by:

- `unfinishedNodesAtom`
- `useUnfinishedNodes()`
- `TodoDrawer`
- `DetailPanel`
- `CustomNode`

No separate UI-specific wiki-presence interpretation should exist.

---

## Why the Server-Owned Model Is Better

The previous version of the plan depended on a mounted client editor noticing wiki transitions and writing `has_wiki`.

That was fragile because:

- it created multiple possible writers of the same derived field
- it depended on a browser UI component being mounted at the right time
- it allowed `has_wiki` to drift from the real shared wiki root during the live session

With the server-owned model:

- there is one authoritative runtime writer of `has_wiki`
- the derivation happens from shared Yjs state, not editor-local state
- drift is actively repaired by the same server that already hosts the shared document

This is a better fit for the current codebase because the UI already consumes entity-derived validation state via `useGraphYjsBinding()` and `unfinishedNodesAtom`.

---

## Revised Architecture

### High-level flow

```text
TypeDB
  │
  ▼ GET /teams/{slug}/graph
Backend returns concept payloads, including wiki_content
  │
  ▼ Hocuspocus populateYDocFromGraph()
  │  1. derive has_wiki from semantic visible-text emptiness of wiki_content
  │  2. strip wiki_content from entity payloads
  │  3. write entity.has_wiki into Y.Map('entities')
  │
  │  separately hydrateWikiRoots() imports semantically non-empty wiki markdown
  ▼
Y.Doc syncs to clients
  │
  ▼ useGraphYjsBinding() mirrors entity.has_wiki into Jotai entity atoms
  │
  ▼ validateNode() includes wiki-presence validation via entity.has_wiki
  │
  ├─ unfinishedNodesAtom / useUnfinishedNodes() / TodoDrawer update
  ├─ DetailPanel unfinished messaging updates
  └─ CustomNode validation-driven styling updates

Live edit path
  │
  ▼ MarkdownEditor / WikiCollaborationBridge writes shared wiki-root updates
  │
  ▼ Hocuspocus observes actual shared wiki-root changes
  │
  ▼ short server-side debounce schedules recomputation of has_wiki
  │
  ▼ server derives semantic emptiness from the shared wiki root
  │
  ▼ server updates entity.has_wiki in Y.Map('entities') only if value changed
  │
  ▼ all clients receive the updated completeness projection via Yjs sync

Persistence path
  │
  ▼ onStoreDocument()
      1. extractGraphFromYDoc() strips has_wiki before POST /teams/{slug}/graph
      2. serializeAndPersistWikiRoots() persists actual wiki roots
         including empty-string clears
```

---

## Event Ordering and Correctness Model

### Load path

1. backend graph is loaded
2. `populateYDocFromGraph()` derives initial `has_wiki` from backend `wiki_content`
3. `wiki_content` is stripped from entities
4. `hydrateWikiRoots()` imports semantically non-empty wiki markdown into shared wiki roots
5. server-side wiki-projection maintenance is attached for ongoing runtime edits

Result:

- the initial completeness projection is available immediately from entity data
- hydration fills the actual collaborative wiki roots
- runtime changes after load are maintained by the server

### Live edit path

1. a client edits wiki text in the collaborative editor
2. Lexical syncs that edit into the shared Yjs wiki root
3. the Hocuspocus server sees the shared root change
4. the server debounces projection recomputation for that wiki/entity
5. when the debounce fires, the server derives semantic emptiness from the shared root
6. if the derived boolean differs from the entity's current `has_wiki`, the server writes the new value into `entitiesMap`
7. clients receive the new entity state through standard Yjs sync
8. `useGraphYjsBinding()` updates Jotai atoms and the validation-derived UI re-renders

### Persistence path

Persistence remains separate from projection maintenance.

The existing `onStoreDocument()` debounce is still for durable backend writes. It is **not** the mechanism that keeps `has_wiki` correct in the live session.

This distinction is important:

- **live correctness** of `has_wiki` comes from server-side shared-state observation
- **durable backend correctness** comes from `serializeAndPersistWikiRoots()` including empty-string clears

### Reconnect / reload path

If a client reconnects or the server reloads a document:

- backend `wiki_content` seeds initial `has_wiki`
- shared wiki roots are rehydrated
- server-side observation resumes

This provides a natural recovery path even if a prior live projection write was missed.

---

## Debouncing Policy

Debouncing is useful here, but only in specific places.

### Where debouncing is acceptable

#### Acceptable: short server-side debounce for recomputing `has_wiki` after shared wiki-root changes

This is acceptable because `has_wiki` is a derived projection, not the wiki content itself.

Recommended shape:

- keep the wiki root update immediate and lossless
- debounce only the **projection recomputation**
- prefer a **per-entity debounce** keyed by entity id / root name
- if exact changed-root tracking is awkward with the chosen Yjs observation API, a room-level rescan of existing actual wiki roots is acceptable at current scale, but only if it does **not** create missing roots

The debounce window should be **short**. The goal is to coalesce bursts of typing, not to turn completeness updates into delayed background work.

#### Why this debounce is acceptable

- correctness still comes from shared Yjs state on the server
- the debounce only delays the derived flag slightly
- it reduces pointless server writes to `entitiesMap`
- it avoids re-deriving on every keystroke

### Where debouncing is unsafe

#### Unsafe: relying on `onStoreDocument()` debounce for `has_wiki` correctness

This is unsafe because `onStoreDocument()` is a persistence mechanism, not a live-sync mechanism.

If `has_wiki` waits for store debounce, the UI will lag behind shared wiki state and correctness becomes tied to backend persistence timing.

#### Unsafe: debouncing initial load or initial hydration derivation

Initial `has_wiki` seeding from backend data should happen immediately in `populateYDocFromGraph()`.

Delaying initial projection creation would introduce avoidable startup inconsistency.

#### Unsafe: debouncing based on editor-local state

Do not debounce off Lexical local state before it has become shared Yjs state.

The server-owned model depends on observing **shared wiki roots**, not speculative local editor state.

#### Unsafe: long global debounce windows

Long delays damage UX and increase the time window in which completeness UI is stale relative to the real shared wiki content.

The debounce is meant to smooth typing bursts, not to make `has_wiki` eventually consistent over multiple seconds.

#### Unsafe: creating missing wiki roots just to make observation easier

Calling `document.get(rootName, Y.XmlElement)` for roots that do not yet exist can instantiate empty roots.

That is unsafe because later persistence logic treats real roots differently from registry-only entries. The observation strategy must not create roots as a side effect.

### Debounce tradeoffs

#### Benefits

- fewer `entitiesMap` writes during typing bursts
- reduced server-side churn
- lower chance of unnecessary Yjs updates for unchanged boolean values

#### Costs

- same-browser completeness UI may lag by one network roundtrip plus debounce window
- other clients may see a small delay before Todo/DetailPanel/node styling update

That tradeoff is acceptable because:

- the wiki text itself remains immediate in the editor
- the delayed value is only the derived completeness bit
- the server becomes the clear authority, which is more important than shaving the last few milliseconds off the completeness indicator

---

## Important Implementation Constraints

### Constraint 1: semantic emptiness must be shared and explicit

All of the following must use the same visible-text semantics:

- backend-markdown-to-`has_wiki` derivation
- wiki-root-to-`has_wiki` derivation on the server
- any client-side bootstrap check in `MarkdownEditor.jsx`
- persistence decisions about whether a wiki root is empty

No path may fall back to `_length`, truthiness, or registry presence.

### Constraint 2: clients must not authoritatively write `has_wiki`

Clients may read `has_wiki` and render UI from it.

Clients must not be the authoritative runtime maintainers of that field.

### Constraint 3: the server must derive from shared Yjs state, not local editor state

The authoritative runtime derivation must happen from the shared wiki root in the server's Yjs document.

This preserves a clean boundary:

- local editor state = transient UI state
- shared wiki root = live collaborative truth
- `has_wiki` = server-maintained projection of that truth

### Constraint 4: full clears must persist as `''`

If the shared wiki root has no visible text, the persisted backend value must be the empty string.

Skipping empty values is incorrect for this feature.

### Constraint 5: registry-only entries must not clear backend wiki content

`wikisMap` may contain registry entries for entities whose actual wiki root does not yet exist.

The system must not interpret registry presence alone as evidence that an empty wiki root exists and should be persisted.

### Constraint 6: server write-back must be idempotent

When the server recomputes `has_wiki`, it must write to `entitiesMap` **only if the value actually changed**.

This avoids noisy write loops and unnecessary client churn.

### Constraint 7: `has_wiki` remains non-persistent through the graph API

Even though the server owns it at runtime, `has_wiki` remains a session projection and must still be stripped in `extractGraphFromYDoc()` before `POST /teams/{slug}/graph`.

---

## Step-by-Step Implementation Changes

### Step 1: Add shared semantic wiki-emptiness helpers

**Primary files:**

- `hocuspocus-server/src/lexical/wiki-serializer.js`
- `my-react-flow-app/src/components/MarkdownEditor.jsx`

**Goal:** replace truthy-string, `_length`, and structure-only checks with one visible-text rule.

#### Server helper requirements

Add helper(s) in `wiki-serializer.js` for two cases:

1. markdown input → has visible text?
2. shared Yjs wiki root → has visible text?

The implementation should use the same Lexical-grounded content semantics already used for markdown import/export so the emptiness rule matches what the user actually sees.

#### Client helper requirements

The collaborative editor bootstrap path in `MarkdownEditor.jsx` still needs to answer:

> does the shared wiki root already contain meaningful content?

That bootstrap/readiness answer must use the same visible-text rule, even though the client no longer owns `has_wiki` writes.

### Step 2: Strip `wiki_content` from entities and derive initial `has_wiki` in `populateYDocFromGraph()`

**File:** `hocuspocus-server/src/extensions/typedb-sync.js`

**Function:** `populateYDocFromGraph(document, concepts, arrows)`

**Change:**

For each concept:

1. derive `has_wiki` from semantic visible-text emptiness of backend `wiki_content`
2. strip `wiki_content` from the entity payload before inserting into `entitiesMap`
3. write the cleaned entity record with `has_wiki`

**Why:**

- removes stale duplicated wiki payloads from entity data
- ensures initial validation state is available immediately through the existing entity/Jotai pipeline
- keeps the load path aligned with the agreed visible-text rule

### Step 3: Strip `has_wiki` in `extractGraphFromYDoc()`

**File:** `hocuspocus-server/src/extensions/typedb-sync.js`

**Function:** `extractGraphFromYDoc(document)`

**Change:** delete `has_wiki` from each entity payload before building the graph POST body.

**Why:**

`has_wiki` is still a session projection. If it reaches the backend graph upsert path, `GraphService.upsert_full_graph()` will treat it as an unknown domain attribute.

### Step 4: Seed path uses the same semantic wiki rule

**File:** `hocuspocus-server/src/index.js`

**Functions / paths:**

- `transformSeedData()`
- `seedDocument(document, documentName, schemaName)`

**Change:** seed wiki content must be evaluated with the same visible-text rule as runtime and backend data.

That means:

- whitespace-only seed wiki content does not imply `has_wiki: true`
- visible-text seed wiki content does imply `has_wiki: true`

### Step 5: Hydrate only semantically non-empty wiki content

**File:** `hocuspocus-server/src/extensions/typedb-sync.js`

**Functions / paths:**

- `fetchAllWikiContent()`
- `hydrateWikiRoots(document, teamSlug, concepts)`

**Change:** hydration should only import backend wiki markdown that is semantically non-empty.

**Why:**

This avoids creating structure-only wiki roots that would be visually empty but appear non-empty by implementation detail.

### Step 6: Add a server-side wiki projection manager in `typedb-sync.js`

**Primary file:** `hocuspocus-server/src/extensions/typedb-sync.js`

**Goal:** make Hocuspocus the authoritative live-session maintainer of `has_wiki`.

#### Responsibilities

The projection manager must:

1. observe actual shared wiki-root changes on the server
2. schedule short debounced recomputation of `has_wiki`
3. derive semantic emptiness from the shared wiki root
4. write the resulting boolean into `entitiesMap` only if changed
5. clean up timers/observers when the document is destroyed

#### Observation rules

- observe the shared Yjs document on the server side, not the editor UI
- avoid creating missing wiki roots merely to observe them
- if exact changed-root tracking is practical, prefer per-entity recomputation
- otherwise a debounced rescan of **existing actual** `wiki-root-*` entries in `document.share` is acceptable at current scale

#### Why this step matters

This is the key resolution of required change 3.

It removes the fragility of client-owned writes and makes the shared document host the authoritative source of the derived completeness projection.

### Step 7: Remove client runtime ownership of `has_wiki`

**Primary file:** `my-react-flow-app/src/components/MarkdownEditor.jsx`

**Change:** remove the prior plan's idea of a client-side `WikiPresencePlugin` or any equivalent client-authored `entitiesMap.set(...has_wiki...)` logic.

Clients still need semantic wiki-root bootstrap checks for editor readiness, but they do **not** authoritatively maintain `has_wiki`.

**Why:**

- avoids multiple writers of the same derived field
- removes dependence on whether a given editor instance is mounted
- keeps ownership model simple and explicit

### Step 8: Debounce implementation details for server-owned `has_wiki`

**Primary file:** `hocuspocus-server/src/extensions/typedb-sync.js`

#### Required behavior

- debounce only the server-side projection recomputation
- use a short debounce window
- prefer per-entity debouncing
- cancel and replace pending recomputation for the same entity/root when new wiki edits arrive
- on debounce fire, derive from current shared root state, not cached prior state

#### Why derive from current root state on debounce fire

Because correctness should reflect the final shared wiki state after a burst of edits, not an intermediate transition captured when the timer was scheduled.

### Step 9: Persist empty clears explicitly, but only for real wiki roots

**File:** `hocuspocus-server/src/extensions/typedb-sync.js`

**Function:** `serializeAndPersistWikiRoots(document, teamSlug)`

#### Required behavior

1. if a real wiki root exists and serializes to `''`, persist `wiki_content: ''`
2. do not skip the clear just because the markdown is empty
3. do not clear backend data merely because `wikisMap` contains a registry entry for an entity whose actual wiki root does not exist

#### Why

The feature requires that full clears survive reload/restart, but registry-only entries must not cause accidental data loss.

### Step 10: Validation path includes wiki presence

**File:** `my-react-flow-app/src/utils/nodeValidation.js`

**Change:** add a wiki validation issue when `entity.has_wiki` is false.

This is the validation path consumed by:

- `unfinishedNodesAtom`
- `useUnfinishedNodes()`
- `TodoDrawer`
- `DetailPanel`
- `CustomNode`

### Step 11: DetailPanel consumes entity/validation state only

**File:** `my-react-flow-app/src/components/DetailPanel.jsx`

**Change:** remove its ad hoc Yjs wiki-presence listener and local `hasWikiContent` state.

Replace those checks with `entity.has_wiki` and validation-derived state.

### Step 12: CustomNode consumes the same validation-driven completeness state

**File:** `my-react-flow-app/src/components/CustomNode.jsx`

**Change:** derive node styling from the same validation/completeness path used elsewhere.

The node should not implement a separate wiki-specific completeness rule.

### Step 13: New entity defaults remain `has_wiki: false`

**Files:**

- `my-react-flow-app/src/hooks/useGraphYjsBinding.js`
- `hocuspocus-server/src/index.js`

**Functions / paths:**

- `createEntity()`
- `buildRuntimeConcept()`

**Change:** newly created entities still start with `has_wiki: false`.

That is consistent with the server-owned model because the server will update the projection later when a real wiki root gains visible text.

---

## Race Conditions and Failure Modes to Avoid

### RC-1: load/hydration race

`populateYDocFromGraph()` seeds `has_wiki` from backend `wiki_content` before `hydrateWikiRoots()` finishes.

This is acceptable because:

- the initial projection already comes from durable backend truth
- hydration fills the live collaborative roots afterward
- later server-side root observation is idempotent if it re-derives the same value

### RC-2: client edit arrives before debounce fires

This is expected.

The completeness UI may lag slightly behind the editor text, but correctness still comes from the server deriving from the final shared root state after the edit burst.

### RC-3: using persistence debounce as a repair loop

Unsafe.

If `has_wiki` only becomes correct on `onStoreDocument()`, live-session completeness can remain stale far longer than acceptable and becomes tied to persistence timing.

### RC-4: creating empty roots on the server by accident

Unsafe.

Observation code must not instantiate missing roots simply to inspect them. That would interact badly with the explicit-clear persistence rules.

### RC-5: registry-only entities getting cleared

Unsafe.

Persistence logic must distinguish between:

- an actual existing wiki root that is now semantically empty
- an entity that merely has a `wikisMap` registry entry

Only the former should persist `''`.

### RC-6: concurrent edits from multiple clients

Yjs remains responsible for merging the wiki document itself.

The server-side projection manager must derive `has_wiki` from the **post-merge shared root state**, not from assumptions about who typed last.

### RC-7: repeated clear/add/clear cycles

The derivation must always use current shared root state when the debounce fires.

That ensures the final `has_wiki` reflects the final visible wiki content after the burst, not an earlier transition.

### RC-8: reconnect and stale clients

When stale clients reconnect:

- Yjs sync brings them current shared entity and wiki-root state
- because the server owns the projection, `has_wiki` is repaired from shared wiki roots during the live session rather than only after a full reload

### RC-9: server restart with pending debounced recomputation

If the server restarts before a pending projection recomputation fires, the session projection may be temporarily lost.

Recovery path:

- backend wiki content remains the durable source of truth
- load path re-derives `has_wiki`
- shared wiki roots are rehydrated

This is acceptable, but it is another reason not to use an unnecessarily long debounce window.

---

## Validation Guidance

### Manual testing

- [ ] **Fresh load with real wiki content:** Open a team with semantically non-empty wiki content in TypeDB. Verify the entity is finished in Todo, DetailPanel, and node styling.
- [ ] **Fresh load with whitespace-only wiki content:** Seed or persist a whitespace-only wiki. Verify the entity is still unfinished.
- [ ] **New entity creation:** Create a new entity and verify it starts with `has_wiki: false`.
- [ ] **First visible wiki edit:** Type the first visible wiki text into an empty wiki and verify the completeness UI updates after the expected short debounce plus sync delay.
- [ ] **Whitespace does not count:** Enter only spaces/newlines or structure-only empty content and verify the entity remains unfinished.
- [ ] **Full clear:** Delete all visible wiki text and verify the entity becomes unfinished after the expected short debounce plus sync delay.
- [ ] **Full clear after reload:** Clear a wiki, flush persistence, reload/restart, and verify it stays unfinished.
- [ ] **Two-tab add:** Add wiki content in tab A and verify tab B updates without manual refresh.
- [ ] **Two-tab clear:** Clear wiki content in tab A and verify tab B updates without manual refresh.
- [ ] **CustomNode alignment:** Verify node styling changes in step with Todo and DetailPanel; there should be no separate interpretation of wiki presence.

### Automated / integration testing

- [ ] **Load-time semantic derivation:** backend `wiki_content` with visible text loads as `has_wiki: true`; whitespace-only wiki loads as `has_wiki: false`.
- [ ] **Entity map cleanup:** after load, `Y.Map('entities')` contains `has_wiki` but not `wiki_content`.
- [ ] **Graph payload stripping:** `extractGraphFromYDoc()` never sends `has_wiki` to `POST /teams/{slug}/graph`.
- [ ] **Server-owned runtime projection:** changing a shared wiki root causes the server to write the correct `has_wiki` value into `entitiesMap`.
- [ ] **Short debounce correctness:** multiple rapid wiki edits coalesce into one final correct `has_wiki` value based on final shared wiki-root state.
- [ ] **No client-owned writes:** client code no longer writes `has_wiki` directly during wiki editing.
- [ ] **Explicit empty persistence:** a real wiki root cleared to empty causes the wiki bulk payload to include `wiki_content: ''`.
- [ ] **No accidental registry-only clear:** a registry entry without an actual wiki root does not produce a clearing write.
- [ ] **Persistence round-trip after clear:** clear wiki content, flush, reload/restart, verify `has_wiki: false` and empty wiki content.
- [ ] **Repeated add/clear/add cycle:** verify final state is correct in connected peers and after reload.

### Code review checklist

- [ ] one shared semantic wiki-emptiness rule is defined and reused
- [ ] no `Boolean(wiki_content)` presence derivation remains
- [ ] no `_length > 0` wiki-presence derivation remains for completeness logic
- [ ] `populateYDocFromGraph()` strips `wiki_content` and adds semantic `has_wiki`
- [ ] `extractGraphFromYDoc()` strips `has_wiki`
- [ ] `hydrateWikiRoots()` follows semantic emptiness, not truthiness
- [ ] Hocuspocus is the authoritative runtime writer of `has_wiki`
- [ ] client editing code does not authoritatively write `has_wiki`
- [ ] server-side recomputation is debounced only at the projection layer, not at the persistence layer
- [ ] server-side observation does not create missing wiki roots as a side effect
- [ ] `serializeAndPersistWikiRoots()` persists empty-string clears for real roots
- [ ] `serializeAndPersistWikiRoots()` does not clear backend data from registry-only entries
- [ ] `validateNode()` checks `entity.has_wiki`
- [ ] `DetailPanel` no longer uses its own wiki-presence observer
- [ ] `CustomNode` consumes validation-driven completeness state

---

## Files Modified (Revised Summary)

| File | Change Type | Description |
|------|-------------|-------------|
| `hocuspocus-server/src/extensions/typedb-sync.js` | Modify | Derive semantic `has_wiki`, strip `wiki_content`, strip `has_wiki` before graph persistence, hydrate only semantically non-empty wiki content, add server-side wiki projection manager with short debounce, persist empty-string clears for real wiki roots only |
| `hocuspocus-server/src/index.js` | Modify | Seed path sets `has_wiki` using the same semantic emptiness rule; runtime-created concepts still default to `has_wiki: false` |
| `hocuspocus-server/src/lexical/wiki-serializer.js` | Modify | Add shared semantic emptiness helpers grounded in visible-text semantics for markdown and shared wiki roots |
| `backend/app/routers/graph_v2.py` | Confirm behavior | Bulk wiki endpoint continues accepting `wiki_content: ''` as a valid clear |
| `backend/app/services/graph_service.py` | Confirm behavior | Bulk wiki update path continues storing explicit empty-string clears |
| `my-react-flow-app/src/utils/nodeValidation.js` | Modify | Add wiki-presence validation driven by `entity.has_wiki` |
| `my-react-flow-app/src/components/MarkdownEditor.jsx` | Modify | Replace raw structure-based bootstrap checks with semantic visible-text checks; remove client runtime ownership of `has_wiki` |
| `my-react-flow-app/src/components/DetailPanel.jsx` | Modify | Remove ad hoc wiki presence state and consume `entity.has_wiki` / validation state |
| `my-react-flow-app/src/components/CustomNode.jsx` | Modify | Consume validation-driven completeness state so node styling matches Todo and DetailPanel |
| `my-react-flow-app/src/store/knowledgeGraphAtoms.js` | No structural change | Existing `unfinishedNodesAtom` remains the central derived validation path |
| `my-react-flow-app/src/hooks/useGraphYjsBinding.js` | No structural change | Existing Yjs → Jotai entity mirroring remains the path by which server-maintained `has_wiki` reaches the UI |
| `my-react-flow-app/src/hooks/useUnfinishedNodes.js` | No structural change | Continues exposing unfinished-node derived state |
| `my-react-flow-app/src/components/TodoDrawer.jsx` | No structural change | Continues consuming unfinished-node derived state |

---

## Final Design Principle

For this feature, the architecture should be understood as:

- **wiki-root state is the live collaborative truth**
- **TypeDB wiki_content is the durable truth**
- **`has_wiki` is a server-maintained projection used by the UI validation pipeline**

That separation is what keeps the plan correct, debuggable, and internally consistent across client behavior, collaborative sync, server observation, persistence, and completeness computation.
