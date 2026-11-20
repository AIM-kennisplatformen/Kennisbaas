# Copy, cut, paste and duplicate for graph concepts — design

Status: design for review, 5 Nov 2026. Branch `feature/copy-paste` (from `development` at `4eca81c`).
Scope: the canvas only. Frontend (`my-react-flow-app`). **No server, schema or WebSocket-contract change.**

## 0. Decisions at a glance

| Topic | Decision |
| --- | --- |
| What is copied | The multi-selection, else the CCN. All its concepts, every relation with **both** ends in the set, user fields allowed by the schema, the wiki, relative positions. |
| Transport | Native `copy`/`cut`/`paste` events write/read `text/html` (payload in a `data-` attribute) plus `text/plain` titles. Keyboard shortcuts route through a hidden contenteditable "clipboard sink" so WebKit and Gecko fire the events too. An in-memory clipboard (synced across tabs with `BroadcastChannel`) serves the context menu. |
| Wiki | Copied as Lexical JSON via a read-only headless V2 binding; pasted through a headless V2 binding **inside the same Y.js transaction**. Links between copied concepts are remapped (UUID **and** title). |
| Paste | New UUIDs, strict projection onto the target schema, one Y.js transaction, capacity pre-check, centred on the pointer (else on the visible graph area), cascading by 24 screen px, pasted concepts become the selection, viewport pans/zooms out only if needed. |
| Titles | **Unique-title rule**: keep the title unless the target knowledgebase already has it (case-insensitive); then `Title (copy)`, `Title (copy 2)`, … |
| Cut | No confirmation. The **first paste of a cut in the same knowledgebase restores the originals** (same UUIDs, boundary relations to surviving concepts, wiki). Later pastes are copies. |
| Duplicate | ⌘D/Ctrl+D: in place + 24 px offset, clipboard untouched. Alt-drag duplication: **not included** (§7). |
| Selection | Add ⌘A/Ctrl+A on the canvas (select every visible concept). Nothing else. |
| Feedback | The new selection is the feedback. Messages only for capacity, unreadable clipboard data, and lossy cross-knowledgebase paste, in the existing `CollaborationStatus` message slot. |

## 1. Findings that drive the design (with evidence)

1. **One Y.Doc holds everything.** `entities` (Y.Map by `concept_uuid`), `entityIds` (Y.Array), `edges` (Y.Map by `arrow_uuid`), `wikis` (registry, value `'registered'`), and one top-level `Y.XmlElement` per wiki, `wiki-root-<uuid>` (`src/hooks/useGraphYjsBinding.js`, `src/hooks/useWikiYjsBinding.js`, `src/yjs/graphTransactions.js`). `deleteEntities` (useGraphYjsBinding.js:284) cascades edges in one transaction but **leaves the wiki root and registry entry in place**.
2. **One bad record blocks all saving.** The server serialises dirty records (`captureDocumentChanges`, `hocuspocus-server/src/extensions/typedb-sync.js:375`). The backend raises `ValueError` for an unknown attribute (`_wrap_values`, `backend/app/services/graph_service.py:1035`), an unknown concept/arrow type (`_concept_class_for`:555, `_upsert_delta_arrow`), a value it cannot coerce (`_wrap`: `float('')`), or an arrow to a missing concept (`LookupError`). The whole delta is rejected and the room "keeps the document dirty for the next attempt" (`attemptStore`, typedb-sync.js:605), so **every later save fails too**. Paste must therefore project records strictly onto the target schema before writing.
3. **Fields.** The schema payload (`backend/app/models/schemas.py:193`) gives `base_attributes` (`label, description, wiki_content, position_x, position_y, is_unplaced`), per concept type `attributes[]` with `value_type`, `multi_valued`, `options`, and per arrow type its attributes. Internal: `concept_uuid`, `arrow_uuid`, `created_at`, `updated_at` (`_CONCEPT_INTERNAL_FIELDS`, `_ARROW_INTERNAL_FIELDS`); also `iid`, `has_wiki` (server-maintained), `wiki_content` (stripped from Y records). Records in Y carry `created_at`/`updated_at` from hydration, and the backend **honours them on insert** (`_build_concept_instance`:957), so a naive record copy would back-date the copy.
4. **Wiki links are only durable by title.** TypeDB stores wiki markdown; the transformer exports `[[display|target]]` with **no UUID** (`hocuspocus-server/src/lexical/wiki-link-transformer.js:12`). A room reload re-imports markdown without `targetId` (`hydrateWikiRoots`, typedb-sync.js:327), and `WikiLinkColorPlugin` later backfills `targetId` from the **first** concept with that title (`src/plugins/WikiLinkColorPlugin.js:92`). So remapping only `targetId` would not survive a reload, and two concepts with the same title make every `[[Title]]` ambiguous after one.
5. **V2 Y.Xml layout** (verified with a headless experiment): a wiki link is `Y.XmlElement('wiki-link')` with attributes `__target` (title), `__targetId` (UUID, omitted when null), `__displayText` (omitted when null), plus `__entityType`/`__color`/`__linkStatus` when plugins set them; its visible text is a child `Y.XmlText`. Example: `<wiki-link __target="Jazz" __targetId="B">Jazz</wiki-link>`.
6. **Lexical-JSON round trip works inside one transaction** (experiment, `@lexical/yjs` 0.45 in Node): read via a listener-free V2 binding + `syncYjsStateToLexicalV2__EXPERIMENTAL` → `editorState.toJSON()`; write via a V2 binding with an update listener and `$parseSerializedNode` under `editor.update(…, {discrete: true})`, nested in an outer `doc.transact(…)`. Result: exactly **one** transaction, outer origin preserved, source root untouched, a second doc receives it intact; ~0.25 ms per typical wiki each way; unknown node types are rejected by Lexical. This is the same mechanism the server already uses (`markdownToYDoc` nested in `document.transact` in `hydrateWikiRoots`).
7. **Bug found: `WikiLinkNode.importJSON` doubles link text** (`src/nodes/WikiLinkNode.js:270`). It calls `$createWikiLinkNode`, which already appends a text child, and Lexical then appends the serialized children: `[[Jazz]]` becomes "JazzJazz". Collab sync is unaffected (V2 constructs nodes with `new klass()`, `SyncV2.ts:99`), but every JSON import is, which probably includes Lexical's own in-wiki copy/paste of links. Fix: build the bare node in `importJSON` and let Lexical add the children (verified with the same experiment).
8. **The component harness re-implements App wiring.** `tests/component/renderers/render-graph-workspace.jsx` has its own selection, Delete and context-menu handlers. Clipboard logic must live in production modules and a hook that both `App.jsx` and the harness mount, or component tests would test the harness.
9. **WebKit/Gecko clipboard events.** WebKit fires `copy` only with a range selection ([WebKit 156529](https://bugs.webkit.org/show_bug.cgi?id=156529)) and does not fire `paste` on non-editable content ([WebKit 75891](https://bugs.webkit.org/show_bug.cgi?id=75891); Gecko takes the same position, [Mozilla 920405](https://bugzilla.mozilla.org/show_bug.cgi?id=920405)). Chromium fires both on `<body>`.
10. **Existing pieces to reuse.** Mutation guard + capacity check: `mutate()` in useGraphYjsBinding.js:39 (`userMutationGuard`, `canAddGraphRecords`); message slot: `capacityError` → `CollaborationStatus` (`App.jsx:3382`); delete targeting: `deleteNodeCommand` (`src/commands/nodeCommands.js`); text-field detection: `keyTargetKind` (`App.jsx:271`); shortcut text: `formatShortcut`/`isMod` (`src/utils/platform.js`); visible graph area: `getDetailPanelFrame` (`src/utils/flowLayoutGeometry.js:192`). There is no undo.

## 2. Selection parity (Q1)

| Gesture | Today | Needed for copy? |
| --- | --- | --- |
| Click | Selects one concept; opens it as CCN after 250 ms | ✓ exists |
| Shift-click | Toggles in the multi-selection, CCN untouched | ✓ exists |
| Plain drag on pane | Marquee, partial mode | ✓ exists |
| Escape | Clears multi-selection, keeps CCN | ✓ exists |
| Pane click | Clears CCN and selection | ✓ exists |
| ⌘A / Ctrl+A on canvas | Browser selects all page text | **Add**: select every rendered (subset-visible) concept, CCN untouched. Needed for "copy everything", and because the browser's text select-all would otherwise trip the "user selected text" guard (§10) and turn ⌘C into a text copy. |

Not added: additive marquee, ⌘-click, select by type, edge selection for copying, arrow-key nudging.

**Target set** for copy, cut, duplicate and keyboard delete: the selected concepts if any, else the CCN, else nothing. This is exactly `deleteNodeCommand`'s rule; extract it as `resolveTargetNodeIds(ctx, args)` and share it.

## 3. Copy (Q2)

Copy is read-only, so it is allowed even while editing is paused.

**Concept fields** (built from an allow-list, never by spreading the Y record):

| Field | In the payload | On paste |
| --- | --- | --- |
| `concept_uuid` | Payload-local `id` (the original UUID) | New `crypto.randomUUID()`; the original only for a cut restore (§6) |
| `type_name` | Copied | Kept if the target schema has the type, else `unidentified_flying_concept` (its attributes are then dropped, as the backend does) |
| `label` | Copied | Unique-title rule (§8) |
| `description` | Copied | Copied (string) |
| `position_x/y` | Offset from the fragment's top-left, from the **live React Flow positions** (what the user sees), plus fragment width/height from measured sizes (fallback 160×80) | Placement (§5) |
| Domain attributes of the source type (`concept_types[].attributes`) | Copied, only declared ones | Projected (§9) |
| `has_wiki` | Copied as a hint | Copied if a wiki is pasted, else `false`; the server's `WikiProjectionManager` corrects it within 300 ms |
| `is_unplaced` | Not copied | `false` (pasted concepts are placed) |
| `created_at`, `updated_at`, `iid`, `wiki_content`, anything else | Never copied | Backend stamps `now` |

**Relation fields:** payload-local `id`, `source`/`target` (payload-local ids), `type_name`, `label_forward`, `label_backward`, `flipped_direction`, `description`, declared arrow attributes. Only relations with both ends in the set are copied. Never `created_at`/`updated_at`/`iid`.

**Wiki:** read `ydoc.share.get('wiki-root-<id>')` (never `ydoc.get`, which would create a root). Missing or empty → no wiki. Otherwise a listener-free headless V2 binding produces the Lexical `SerializedEditorState` (finding 6). While copying, **resolve every wiki link to a UUID the way the app does**: the `targetId` if that concept exists, else the first concept whose title matches case-insensitively in `entityIds` order (the same rule as `WikiLinkColorPlugin`). Links that went title-only after a room reload still remap correctly that way.

**Cost:** ~0.25 ms per typical wiki, run synchronously inside the `copy` event. A 2,000-concept select-all takes about 0.5–1 s, which is acceptable for that size.

## 4. Clipboard transport (Q3)

### 4.1 Format v1 (untrusted on read)

```json
{
  "kind": "kennisbaas.graph-fragment",
  "version": 1,
  "id": "<random uuid per write>",
  "source": { "kbSlug": "music", "schemaName": "music" },
  "size": { "width": 640, "height": 220 },
  "concepts": [{ "id": "…", "type_name": "musician", "label": "Miles Davis", "description": "",
                 "x": 0, "y": 40, "has_wiki": true, "attributes": { "genre": ["jazz"] },
                 "wiki": { "root": { "type": "root", "children": [ … ] } } }],
  "relations": [{ "id": "…", "source": "…", "target": "…", "type_name": "generic_arrow",
                  "label_forward": "plays", "label_backward": "", "flipped_direction": false,
                  "description": "", "attributes": {} }]
}
```

**Carriers written by one serializer:**
- `text/html`: `<meta charset="utf-8"><div data-kennisbaas-clipboard="v1.<base64url(UTF-8 JSON)>"><p>Miles Davis</p><p>Jazz</p></div>`. Like Figma's `data-buffer`, it is the only carrier that crosses tabs, windows, browsers and knowledgebases without permission prompts. Base64url contains no `"`, `<` or `&`, so the value can be extracted with plain string scanning; no `DOMParser` is needed and it works in the Node unit tests. Pasting into the wiki editor or another rich editor yields the titles as paragraphs.
- `text/plain`: titles, one per line.
- No custom MIME type: it would double the size and does not cross browsers.

**Validation** (`validateClipboardPayload`, all before any write):
- Exact `kind`; `version === 1` (a newer version is rejected).
- Caps: 32 MiB attribute value before decoding; ≤ 10,000 concepts + relations; strings ≤ 64 KiB each; wiki trees ≤ 4 MiB and depth ≤ 100; ids are strings ≤ 128 chars and unique; numbers finite.
- Unknown fields are dropped. Relations with a dangling end or a self-loop are dropped, and so is the second relation for an already-seen unordered pair (one relation per pair, `plans/graph-editing-UX.md` §3.5).
- Wiki nodes must be in the editor's registered type set (a shared `EDITOR_NODES` module; see §14), then dry-run parsed in a detached headless editor.
- Any failure rejects the **whole** paste. A partial paste would surprise the user more than none.

### 4.2 Event routing

- **Keyboard ⌘C/⌘X/⌘V** (capture-phase `keydown`, guards from §10 pass): focus a visually hidden, `aria-hidden`, `tabindex=-1` contenteditable **clipboard sink**. For copy/cut, put one character in it and select it. Do *not* `preventDefault` the keydown, so the browser's own edit command runs and fires `copy`/`cut`/`paste` **on the sink** in Chromium, WebKit and Gecko (finding 9). The handler restores focus to the previously focused element synchronously; a `setTimeout(0)` fallback covers a browser that sends no event. When there is nothing to copy or cut, focus does not move and the native default runs.
- **One document-level `copy`/`cut`/`paste` listener** handles events whose target is the sink *or* a canvas context (body, `.react-flow` subtree, non-text chrome). It calls `preventDefault()` only when it handled the event. That also covers Chromium's Edit menu. Limitation: Safari's Edit menu stays disabled for graph content (no selection).
- **Context-menu Copy/Cut** fill the in-memory clipboard and write the same `text/html` + `text/plain` with `navigator.clipboard.write` (needs no permission inside a click). If that write fails, the in-memory clipboard still serves this browser.
- **Context-menu "Paste here"** uses the in-memory clipboard only, so it never triggers a `navigator.clipboard.read` prompt.

### 4.3 In-memory clipboard (`graphClipboardStore`, module singleton outside `FlowContent`)

Holds `{ payload, html, text, kbSlug, cut? }`. It is kept consistent with the system clipboard as far as a web page can:
- Every Kennisbaas copy/cut is broadcast to same-origin tabs over a `BroadcastChannel`, so "Paste here" in tab B pastes tab A's latest copy.
- A copy/cut this app does not handle (text in the wiki, inputs or page) clears it in all tabs.
- A ⌘V that finds no Kennisbaas payload clears it, because the system clipboard has moved on.
- Logout clears it.
- Residual case: after copying concepts, a copy in *another application* cannot be detected. "Paste here" would still offer the concepts, while ⌘V correctly follows the system clipboard.

The **cut record** (§6) lives only here, never on the system clipboard.

## 5. Paste (Q4)

All steps up to 6 are pure or read-only. **Yjs has no rollback**: a throw inside `transact` keeps the writes made before it, so nothing that can fail may run inside the transaction.

1. **Get the payload**: from the `paste` event (`text/html` → extract → decode → validate) or from the in-memory store.
2. **Guards**: mutation allowed (`canUserMutate`), schema ready, no layout animation, no drag in progress (§10).
3. **Mode**: *restore* only if the in-memory cut record matches `payload.id`, the target `kbSlug` equals the cut's, the cut is not yet consumed, and **every** original concept and relation UUID is free. Otherwise *copy*. All-or-nothing, so no mix of reused and new ids.
4. **Plan** (`planGraphPaste`, pure): id map (new UUIDs, or identity for restore), schema projection (§9), titles (§8), positions, relations (internal ones; for restore also boundary relations whose other end still exists), and remapped wiki JSON:
   - A link whose resolved UUID is in the set gets `targetId` = new UUID and `target` = the copy's (possibly suffixed) title. If it had no custom display text (`displayText` null or equal to the old title), `displayText` becomes null and the child text becomes the new title. That keeps the markdown in TypeDB (`[[Jazz (copy)]]`) pointing at the copy after a reload.
   - A link to a concept outside the set keeps `targetId` when that UUID exists in the target document; otherwise `targetId` becomes null so the title fallback applies cleanly.
5. **Dry-run** every wiki JSON in a detached headless editor.
6. **Capacity**: `canAddGraphRecords(ydoc, entityIds, edgeIds)`. On failure nothing is written and a paste-specific message is shown: "Pasting 12 concepts and 9 relations would exceed this knowledgebase's limit of 10,000 nodes and edges combined. Nothing was pasted." The server-side guard (`GRAPH_LIMIT_EXCEEDED`) still backs this up against concurrent additions.
7. **One transaction**: a new `insertGraphFragment(plan)` in useGraphYjsBinding goes through `mutate(…, { entityIds, edgeIds })` and calls `insertGraphFragmentTransaction(ydoc, plan)` (new, in `src/yjs/graphTransactions.js`, next to `createEntityAndEdgeTransaction`). Inside it: entity records, `entityIds.push`, edge records, `wikis.set(id,'registered')`, and each wiki written through a headless V2 binding (finding 6). It uses **no** `'typedb:hydrate'` origin and no `wiki-collaboration-bootstrap` tag; either would hide the change from server persistence.
8. **After the write**:
   - The pasted ids go into a pending-selection ref. A `FlowContent` effect marks exactly those nodes `selected` once the projection has rendered them (new `applyNodeSelectionSet`).
   - The **CCN is never changed** by paste (multi-select stays decoupled from the CCN, #17).
   - If the pasted bounds are not fully inside the visible graph area (window minus the detail panel, as in `handleCreateEntityFromWiki`), pan to centre them, zooming **out only** if they don't fit (`getRevealViewport`, pure, 300 ms).

**Placement**: the fragment's centre lands on the pointer when the pointer is over `.react-flow` (tracked by `pointermove`/`pointerleave`; panels and toolbars are siblings, so they count as "not over the canvas"). Otherwise it lands on the centre of the visible graph area; "Paste here" uses the right-click point. Pasting the same payload again at the same anchor offsets by n × 24 **screen** px (divided by zoom), like Miro and Figma. Overlap is not avoided.

**Persistence** needs no server change: the new concepts, arrows and dirty wiki roots arrive in one acceptance batch, the same path as wiki-created concepts (`createEntityAndEdgeTransaction` with `registerWiki`).

## 6. Cut (Q5) — identity-preserving restore: **recommended**

Without it, cut → paste in the same knowledgebase quietly destroys every boundary relation (with labels and direction), and leaves incoming UUID wiki links broken until someone opens each wiki. With no undo, that would be the one destructive surprise in the feature. With restore:

- **Cut** builds the payload like copy, and also records **boundary relations** (full records) in the in-memory cut record. It writes the clipboard, then calls `deleteEntities(targetIds)` (one transaction). It clears the CCN if the CCN is cut and cancels the pending CCN timer (the `deleteNodeCommand` note applies). If the mutation guard refuses, the record degrades to a plain copy.
- **First paste in the same knowledgebase** (§5 step 3): same UUIDs, same titles (no `(copy)`), internal relations and boundary relations to concepts that still exist, the same attribute values (subset tags are not narrowed to the user's team; the snapshot is trusted because it never left this tab). For the wiki: if `wiki-root-<id>` still exists and is non-empty (same room session; `deleteEntities` keeps roots), keep it, since it is the latest content, and re-set `wikis.set(id,'registered')` so the server marks it dirty and stores `wiki_content` with the re-inserted concept. Otherwise write the snapshot. Incoming UUID links in other wikis heal automatically. The record is then consumed.
- **Later pastes** are ordinary copies (`(copy)` titles, internal relations only).
- **Cross-knowledgebase** paste of a cut is a copy with new UUIDs; the restore stays available back in the source knowledgebase.
- **No confirmation dialog.** Cut is "remove and keep for pasting", the first paste is a complete restore, and no editor confirms ⌘X. Delete keeps its confirmation.
- Server interplay: the backend has no tombstones (`apply_delta` inserts a concept whose UUID is absent). If cut and restore fall into one acceptance batch, the capture sees only the final state (an update). The Playwright scenario (§13) proves the delete-then-reinsert case across two batches.

## 7. Duplicate (Q6)

⌘D/Ctrl+D on the canvas and "Duplicate" in the node menu run the paste pipeline (copy mode, same knowledgebase) on the target set without touching either clipboard. The copies sit at original position + 24 screen px and become the selection; repeating ⌘D cascades naturally. Wikis and internal relations are duplicated, and titles follow §8. `keydown` calls `preventDefault()` (it is the bookmark shortcut) only when the shortcut is handled; held-key repeats are swallowed.

**Alt/Option-drag: excluded.** React Flow 12 binds a drag to the node under the pointer at `pointerdown` and cannot transfer an active drag to newly created nodes. The only cheap trick (insert copies under the originals and keep dragging the originals) moves the *identity* away: the dragged node keeps the boundary relations and incoming links, and the stationary one gets "(copy)". Doing it right means a parallel custom drag pipeline (multi-select moves, persistence on drop, Escape cancel, Alt-keyup menu focus on Windows), which cannot meet the bar cheaply. ⌘D covers the need.

## 8. Titles (Q7) — unique-title rule

A pasted concept keeps its title unless a concept with the same title (case-insensitive) exists in the target document's full entity map (including subset-hidden concepts) or earlier in the same paste. Then: strip an existing ` (copy)`/` (copy N)` suffix and append ` (copy)`, ` (copy 2)`, ….
- Empty and `????` placeholder titles are left alone (already flagged as unfinished).
- A restore keeps titles.
- Wiki links between copied concepts follow the new titles (§5 step 4).

Why not Figma's identical names: in Figma a name is a label. Here the title is the **durable link key** (finding 4). Identical titles would make `[[Jazz]]` resolve to whichever concept comes first after the next room reload, possibly the copy, and would show two indistinguishable "Jazz" entries in wiki-link autocomplete. Obsidian, where links are also by title, avoids this with unique names ("Note 1"). The rule only renames on an actual collision, so pasting "Jazz" into a knowledgebase that has none keeps "Jazz". Duplicating a concept as a template for a new one is a common use, and there the suffix doubles as a visible "still to rename" marker.

## 9. Cross-knowledgebase paste (Q8)

The same projection serves every paste; within one knowledgebase it changes nothing. For each record:
- **Concept type** missing in the target → `unidentified_flying_concept`, attributes dropped (backend parity). The concept then shows in the TodoDrawer as "Needs a concept type".
- **Attributes**: kept only if declared for the target type and the value fits:
  - `string` → string; `integer` → integer; `double` → finite number; `boolean` → boolean; `datetime` → parseable ISO string.
  - `multi_valued` → array of valid items; single-valued → scalar.
  - Values outside `options` are dropped; empty strings for numeric types are dropped.
- **Subset field** (`graph_subset_field`, whose `options` the backend narrows to the team's assigned values): intersect with the user's assigned values. If nothing is left, apply the new-concept default (one assigned value → `[it]`, else `[]`), as `initializeSubsetField` does. The paste is then visible to the pasting team and never publishes into a subset the user cannot assign.
- **Relation type** missing → the target's default arrow type (`getDefaultArrowTypeFromSchema`). If the target has no single default, those relations are dropped and the message names them.
- **Links** to concepts that don't exist there: `targetId` cleared; the title fallback resolves or shows the existing "broken" state with its repair menu.
- **Permissions**: pasting requires an open, editable room in the target (`userMutationGuard`: identity, schema readiness, editing not blocked). Copying needs only read access to the source. A user can carry data only between knowledgebases they can already open.
- **Lossy result** → one message: "Pasted 5 concepts. Left out because this knowledgebase doesn't have them: type “Album” (2 concepts are now unidentified); fields “bpm”, “label_name”."

## 10. Guards (Q9)

The clipboard handler and the ⌘A/⌘D handler act only if **all** of these hold, checked in this order:
1. Not already `defaultPrevented`.
2. The target is not an `input`, `textarea`, `select` or contenteditable (the sink excepted). That covers the Lexical editor, inline title editing, the edge-label input and the panel title.
3. No `[role="dialog"]` or `[role="alertdialog"]` is in the document (Radix dialogs and popovers: delete confirmation, management drawer, knowledgebase transition, session expired, type selector, wiki popovers). `DetailPanel` has no dialog role, so an open wiki does not block canvas copy.
4. **Copy/cut only**: no non-collapsed DOM text selection with text in it; the user is copying text. To make that guard reliable, a capture-phase `pointerdown` on `.react-flow` (outside text fields) clears any stale document selection. Today clicking a `user-select: none` canvas does not collapse an earlier text selection in the panel, so it would block ⌘C indefinitely.
5. **Mutations only** (cut, paste, duplicate):
   - `canUserMutate` holds; `mutate()` stays the final authority.
   - No layout animation (`isAnimating`) and no drag in progress.
   - Otherwise it is a silent no-op: the menu items are disabled and the `CollaborationStatus` band already explains "Editing is paused".

## 11. UI (Q10)

**Node menu.** Its target is the selection when the right-clicked concept is selected, otherwise that concept alone (as in Figma and Miro). When N > 1 the labels show the count.

| Item | Hint (Mac / other) | Disabled when |
| --- | --- | --- |
| Copy / Copy N Concepts | ⌘C / Ctrl+C | never |
| Cut / Cut N Concepts | ⌘X / Ctrl+X | editing blocked, animating |
| Duplicate / Duplicate N Concepts | ⌘D / Ctrl+D | editing blocked, animating |
| — separator — | | |
| Edit Title, Change Type | — | shown only when N = 1 |
| — separator — | | |
| Delete Concept / Delete N Concepts | ⌫ / Del | (unchanged) |

Delete from the menu then follows the same targeting, which changes today's "menu deletes only the clicked node". It is listed as a product question in §16.

**Canvas menu.** Add Concept, **Paste Here** (⌘V / Ctrl+V; disabled when the in-memory clipboard is empty or editing is blocked), Fit Map, Zoom to 100%, Deselect N.

**Rendering**
- Hints use the `ContextMenuShortcut` classes (`ml-auto text-xs tracking-widest text-muted-foreground`), with text from `formatShortcut`, and the buttons carry `aria-keyshortcuts`.
- Disabled items are `aria-disabled`, 50% opacity and inert (DESIGN.md).
- Test ids are explicit (`context-menu-copy`, `-cut`, `-duplicate`, `-paste-here`, `-delete`), because counts in labels would break the derived ids.

**Feedback**
- Success shows nothing visually: the selection is the feedback, and cut makes the concepts disappear.
- A visually hidden `aria-live="polite"` region announces "3 concepts copied/cut/pasted/duplicated" for screen-reader users.
- Failures and limits (capacity, unreadable Kennisbaas clipboard data, lossy cross-knowledgebase paste) appear in the existing `CollaborationStatus` message slot. The binding's `mutate` gets an optional `capacityMessage`; the other messages go through a small `graphNoticeAtom` that `YjsInitializer` passes into the same slot. Info messages clear after 10 s or at the next clipboard action. Foreign clipboard content (plain text, images) is ignored silently.

## 12. Collaboration (Q11)

- Collaborators receive a paste as one update: concepts, relations and wikis appear together. Selection is local (React Flow `selected`, never in Y.js or awareness; `selection-model-collaboration.feature`), so nothing is selected for them.
- The clipboard is a **snapshot**. A source deleted by someone else between copy and paste still pastes. A restore skips boundary relations whose other end has been deleted, checked at plan time.
- Concurrent pastes cannot collide on ids (random UUIDs). Two people pasting the same title at the same moment can both get "X (copy)"; titles are computed locally, the same as typing.
- If a room reset discards an unaccepted cut (`STALE_DOCUMENT`, `discardedUnconfirmedChanges`), the originals exist again and the paste falls back to copy mode. That is correct.
- A collaborator who keeps the cut concept's wiki open and types into the orphaned root keeps that text, because a restore reuses a non-empty live root.

## 13. Tests (Q12) — test-first, one owner per contract

**Vitest `unit`** (Node; Lexical and Yjs run headless):
- `tests/unit/wikiLinkNode.test.js`: `importJSON` + serialized children yields one text child (red today).
- `tests/unit/graphClipboardFormat.test.js`:
  - payload allow-list: strips `created_at`/`updated_at`/`iid`/`has_wiki`/`wiki_content`/undeclared fields; relative positions;
  - HTML/plain serialization round trip;
  - validation matrix: kind/version, size and count caps, duplicate ids, dangling/self/duplicate-pair relations, non-finite numbers, unknown fields dropped, unknown wiki node types, depth cap.
- `tests/unit/graphPastePlan.test.js`:
  - schema projection matrix (types, attributes, value types, options, subset intersection and default, arrow fallback);
  - unique-title matrix;
  - id remap and internal-only relations;
  - restore eligibility (all-or-nothing, same knowledgebase, consumed) and boundary relations;
  - placement, cascade (zoom-scaled) and `getRevealViewport`.
- `tests/unit/wikiSnapshot.test.js`:
  - read emits no doc update;
  - write nests in exactly one outer transaction with the caller's origin;
  - link remap (UUID, title, child text; custom display text kept);
  - title-only links resolved at copy time; external links kept or cleared;
  - unknown node type rejected before any write.
- `tests/unit/graphTransactions.test.js` (extend): `insertGraphFragmentTransaction` writes entities, `entityIds`, edges, registry and roots in one transaction.

**Vitest `component`, Gherkin**: `tests/component/features/graph-clipboard.feature` + `graph-clipboard.browser.test.jsx`, using real `userEvent.copy/cut/paste` (already used in `collaboration-safety.browser.test.jsx`). Scenarios:
1. Copy and paste creates selected copies with new UUIDs, "(copy)" titles and a copy of their relation; the focused wiki is unchanged.
2. A pasted wiki links to the pasted copy, not the original.
3. Paste lands centred on the pointer; a second paste cascades.
4. Cut removes concepts without confirmation; the first paste restores the same UUIDs and the boundary relation; a second paste creates copies.
5. Duplicate places selected copies beside the originals and leaves the clipboard unchanged.
6. ⌘A selects every concept on the canvas; ⌘A in a rename input selects its text only.
7. Copy inside the wiki editor, a rename input, or with page text selected copies text, not concepts.
8. Nothing is pasted while editing is paused; clipboard menu items are disabled.
9. A paste beyond capacity creates nothing and explains why.
10. The node menu offers Copy/Cut/Duplicate/Delete with platform shortcut hints and the selection count.
11. Canvas "Paste Here" pastes at the clicked point and is disabled with an empty clipboard.
12. A concept from another knowledgebase whose type is missing becomes unidentified, and the user is told.
13. Clipboard content that is not from Kennisbaas is ignored.

Harness change: `GraphWorkspace` mounts the production `useGraphClipboard` and **mirrors its state from Y.js observers** (entities, `entityIds`, edges), so production transactions render. It then stops hand-syncing new records.

**Playwright, one scenario** (cross-service persistence + multi-client): `e2e/features/copy-paste.feature`, lane `chromium-serial`, tagged `@collaboration @multi-user @serial`:
> Alice cuts "Rock" and waits until it is saved; she pastes, and "Rock" is back under its original UUID with its relations and wiki in TypeDB. She then copies "Rock" and pastes; Bob sees "Rock (copy)" with its wiki, and after a reload both come back from TypeDB, the copy's wiki markdown linking to the copy.

This is the riskiest server interplay: delete then re-insert of the same UUIDs across batches, plus wiki persistence for new concepts. The user runs it:
`cd my-react-flow-app && npm run test:e2e -- -- e2e/features/copy-paste.feature --project=chromium-serial --no-deps --workers=1`

**One-off browser check** (not a lane): run `graph-clipboard.browser.test.jsx` once with Vitest `instances: [{browser:'webkit'},{browser:'firefox'}]`, and once by hand in real Safari, to prove the sink routing.

## 14. Module plan

| File | Change |
| --- | --- |
| `src/clipboard/graphClipboardFormat.js` | new, pure: build, serialize, extract, validate, limits |
| `src/clipboard/graphPastePlan.js` | new, pure: projection, titles, ids, relations, wiki remap, placement, reveal |
| `src/clipboard/wikiSnapshot.js` | new: headless V2 read/dry-run/write |
| `src/clipboard/graphClipboardStore.js` | new: in-memory store, cut record, `BroadcastChannel`, subscribe |
| `src/lexical/editorNodes.js` | new: `EDITOR_NODES`, shared by `MarkdownEditor` and the snapshot code (single source for the type allow-list) |
| `src/hooks/useGraphClipboard.js` | new: event routing, sink, guards, pointer anchor, ⌘A/⌘D, actions |
| `src/commands/clipboardCommands.js` (+ `index.js`, `types.js`) | `node.copy`, `node.cut`, `node.duplicate`, `canvas.paste`, `canvas.selectAll`; shared `resolveTargetNodeIds` |
| `src/yjs/graphTransactions.js` | `insertGraphFragmentTransaction` |
| `src/hooks/useGraphYjsBinding.js` | `insertGraphFragment`; optional `capacityMessage` in `mutate` |
| `src/nodes/WikiLinkNode.js` | `importJSON` fix |
| `src/components/GraphContextMenu.jsx` | items, hints, disabled state, counts, explicit test ids |
| `src/utils/flowNodeChanges.js` | `applyNodeSelectionSet` |
| `src/App.jsx` | mount hook, pending selection, stale-selection clearing, menu handlers, notice wiring |
| `tests/component/renderers/render-graph-workspace.jsx` | Y-observer mirroring, mount the hook |

Implementation order follows the test list top-down: `importJSON` fix → format → plan → snapshot → transaction → harness → component scenarios → App wiring → Playwright (the user runs it) → browser check.

## 15. Non-goals

- **Undo/redo**: not designed (graph-editing-UX §17); paste → Delete is the escape hatch, and the first paste restores a cut.
- **Pasting external text, HTML or images as concepts**: only Kennisbaas payloads are accepted.
- **Copying relations alone, or pasting onto existing concepts**: relations travel only with both ends.
- **Alt/Option-drag duplication**: see §7.
- **Figma's "smart duplicate"** (remembering a moved offset) and **paste in place / paste over selection**: extras.
- **Overlap avoidance or auto-layout** for pasted concepts: the cascade offset is enough.
- **Pasting concepts into a wiki as `[[links]]`**: the titles paste as text for now.
- **Merging into existing same-titled concepts**: paste always creates or restores.
- **Copying from the public site**: separate read-only app without Y.js.
- **Safari's Edit menu for graph content**: WebKit needs a selection; the keyboard and context menu work.
- **Durable wiki-link UUIDs in TypeDB**: a server change, flagged below.

## 16. Risks, flags for Robert, open questions

**Flags (server-owned; none blocks this design, and no server change is required):**
1. Wiki-link UUIDs are not persisted (markdown is title-only), so UUID links do not survive a room reload. This design compensates with title remapping and unique titles. A durable form (for example a UUID in the markdown link syntax) would need a lockstep change to the frontend transformer, the server transformer and the serializer.
2. **One invalid concept or arrow record blocks all saves for the knowledgebase** (finding 2). Paste avoids this by strict projection, but existing paths can probably trigger it already:
   - `AttributeForm` writes `''` for a cleared numeric field, which the backend reads as `float('')`;
   - an edge created concurrently with the deletion of its endpoint leaves a dangling arrow.
3. Very large pastes (thousands of records with wikis) produce one large Y update and one large acceptance batch: within the 10,000 cap, but untested at that scale.

**Riskiest parts:** the clipboard sink across browsers (verification step in §13); the restore path's interplay with persistence (Playwright scenario); validating everything before the transaction, since Yjs has no rollback.

**Open product questions:**
1. Unique-title rule with "(copy)", versus Figma-style identical titles that accept ambiguous wiki links after a reload.
2. Node-menu actions target the whole selection when the right-clicked concept is selected, and "Delete" follows (a behaviour change for menu delete).
3. Cut without confirmation, relying on the first-paste restore.
4. Show the lossy cross-knowledgebase message (proposed), or stay silent and rely on the TodoDrawer.

## 17. Implementation notes (after review)

Decisions confirmed by the product owner: unique-title rule, node-menu selection targeting (including Delete, whose confirmation states the count), cut without confirmation, and the lossy cross-knowledgebase message.

Changes from the sections above, from implementation and the Phase 1 review:
- **Restore titles** (§6, §8): a restore keeps its UUIDs but applies the unique-title rule when the title was reused meanwhile. It also keeps the original `created_at` of concepts and relations, which the cut record holds in memory.
- **Storable values** (§9): datetimes must match the subset of ISO 8601 that Python's `datetime.fromisoformat` accepts, and integers must be safe integers. Non-empty values that don't fit are named in a second sentence of the lossy message ("Left out because they don't fit here: …").
- **Wiki sanitising** (§4.1): every wiki node is rebuilt from a per-type field allow-list with range checks (heading tag h1–h6, list type, numeric format/indent/detail, text mode). Inline styles become `''`, and node state and unknown keys are dropped. Missing fields get Lexical's defaults, because its `importJSON` copies `undefined` and V2 would sync it. Coordinates are capped at ±1,000,000.
- **Normalised writes** (§5): every wiki is imported into a detached editor before the transaction, and Lexical's own export is what gets written. `insertGraphFragmentTransaction` checks this itself, so a bad wiki writes nothing at all.
- **Reveal** (§5): bounds come from the planned positions, not the payload's claimed size, and the zoom is clamped to the canvas limits.
- **Collaborators' wikis**: a wiki root received from a collaborator is an untyped Y.js placeholder until typed; reading types it (no update emitted).
- **Keyboard**: `keyTargetKind` lives in `src/utils/keyTargetKind.js` and returns `'dialog'` inside `[role="dialog"]`/`[role="alertdialog"]`, so Delete, Escape and the clipboard shortcuts ignore keys pressed in dialogs. The focused-concept Delete key became `useFocusedConceptDeleteKey`, so component tests run the production listener.
- **Sink focus**: the keydown handler moves focus to the `position: fixed` sink but never restores it. The clipboard event handler restores it, and a `setTimeout(0)` acts as fallback. The sink has no `aria-hidden`: Chromium warns about focus on hidden elements, and focus leaves it within the same task.
- **Component tests**: vitest-cucumber runs each step as its own test, so the feature renders with `vitest-browser-react/pure` and cleans up per scenario. The test workspace's opt-in `clipboard` mode mirrors only the entity, id and edge collections, never wiki edits (mirroring every transaction looped with the wiki plugins).
- **Second review round**:
  - Restores rewrite links in live wikis to a concept whose title took a suffix.
  - A pending cut, or a copy whose system clipboard write failed, survives foreign copies and pastes; only its restore, a new graph copy or cut, or logout drop it.
  - Cuts that could not paste back are refused, and a single long wiki text is bounded by the wiki cap.
  - Entries from other tabs must validate.
  - Restoring focus after a shortcut no longer auto-pans React Flow.
  - Shortcuts fall back to `event.code` on non-Latin layouts, and held-down paste, cut and duplicate are ignored.
  - Delete works next to Backspace.
  - The wiring around `useGraphClipboard` lives in `useCanvasClipboard`, which App and the component-test workspace both mount. The pending paste selection settles within 2 s.
- **Third review round**:
  - A paste of concepts this tab did not copy mirrors them for Paste Here (`rememberPasted`, broadcast as `pasted`) only when nothing must be kept. A pending cut, or a copy whose system clipboard write failed, survives such a paste, whether it fits or not, here and in other tabs. Only an explicit copy or cut replaces them.
  - React Flow's delete key listens on the whole document and treats a focused button as the canvas. `refuseDeleteBehindDialogs` wraps `onBeforeDelete` in App and in the test workspace, so Delete and Backspace delete no concepts and no relations while a dialog is open. Every React Flow deletion here comes from those keys, so nothing else is refused.
  - A context-menu cut waits for the clipboard write. `cutSourceSignature` (the concepts' records, every relation touching them, and their wiki registration) is taken before the write and compared after it; if anything changed, nothing is cut and the concepts stay on the clipboard as a copy. Wiki text is not compared, because a cut leaves the wiki root alone and a restore keeps a live root.
  - **Links that follow a title while a cut concept is gone** (not changed): decision D-7 (Option C in `rich-text-editing-UX.md`) resolves a link whose UUID no longer exists by its title, and finding 4 applies: stored wikis keep only the title. So after cutting "Jazz" and creating another "Jazz", a mounted wiki's `WikiLinkColorPlugin` rebinds `[[Jazz]]` to the new concept, which is also what a reload would do. If the original is then restored as "Jazz (copy)", that link stays on the new "Jazz", the concept it has shown all along; links still bound to the original UUID follow the restored concept and its suffix. Changing the fallback would be a change to the plugin's semantics and is out of scope here.
  - A cut restores only in the tab that cut it, before that tab is reloaded or closed: the cut record lives in memory. A paste anywhere else makes copies. The manual and the 0.17 release say so.
- **Fourth review round**:
  - A paste whose transaction refuses (capacity, or a wiki Lexical cannot import) now counts as no paste: `insertGraphFragment` returns the transaction's result, so a pending cut is not consumed and nothing is selected. Outside the capacity limit, which has its own message, the user reads "The clipboard content could not be pasted."
  - Copying or cutting text in the wiki clears the in-memory clipboard again (§4.3). Lexical prevents the default of every copy it handles, and the document listener used to stop at `defaultPrevented` before clearing.
  - Link URLs in a pasted wiki must pass `normalizeExternalUrl`, the link dialog's rule (http, https, mailto, tel; a bare domain gets `https://`). A link to anything else (`javascript:`, `data:`, a relative path) keeps its text and loses the link. `LinkEditPlugin` still opens a stored URL the rule rejects as it is; that predates this feature and is left alone.
  - The keyboard paste of this tab's own copy that is too large to travel compares the `data-kennisbaas-clipboard` value, not the whole HTML, which clipboards rewrite on read.
  - Retitling a link (§5 step 4 for pasted wikis, `retitleWikiLinks` for restores) follows one rule: a link showing its old title, perhaps split over formatted runs, shows the new title as one run in the first run's format; any other text stays. Pasted wikis used to replace only the first run.
