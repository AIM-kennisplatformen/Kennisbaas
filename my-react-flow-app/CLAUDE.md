# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build & Development Commands

```bash
npm run dev      # Start dev server (http://localhost:5173)
npm run build    # Production build
npm run preview  # Preview production build
npm run lint     # ESLint check
```

**Prerequisites:** Node.js >= 20.19.0

## Architecture Overview

This is a **React Flow-based Knowledge Graph visualization app** that uses TypeDB as a backend. The architecture separates visualization (React Flow) from layout computation (headless Cytoscape.js).

### State Management (Jotai)

Entity state is managed via Jotai atoms in `src/store/knowledgeGraphAtoms.js`:

- **`entityAtomFamily(id)`** - Per-entity atoms for fine-grained updates. Editing entity #5 only re-renders components subscribed to that entity.
- **`entityIdsAtom`** - Array of IDs, only changes when entities are added/removed
- **`allEntitiesAtom`** - Derived atom reconstructing full array (use sparingly)
- **`unfinishedNodesAtom`** - Derived atom with validation issues for the Todo tab in `SharedDrawer`.

`SharedDrawer` owns one active Todo/Changes panel with distinct slate/charcoal surfaces. Both compact handles remain visible, including an empty Todo state. Only the active handle moves with the panel and says Hide; the inactive handle stays at the window edge. Panel and active handle slide together for 300 ms (disabled for reduced motion); exiting content is inert and cannot consume responses or acknowledge unseen history. `ChangesPanel` reads retained snapshots through the authorized Changes API; entry `kbId` and `accountId` fence responses. Names, initials, target labels and coordinates come from retained records, not live graph state. Avatar colors derive deterministically from immutable account IDs through `collaboratorColors`, shared with live presence. KB-login supplies those immutable entry IDs; older session metadata renews through the existing entry flow.

Panel shells stay mounted to preserve slide origins; tab switches animate both surfaces with the incoming one above the outgoing one. Todo and Changes have separate scroll refs. Pass per-panel `active` state to `ChangesPanel` so an exiting reader cannot consume responses while Todo is open. `useDrawerItemReveal` animates side insets within a stable row hit area, revealing covered content without clipping the opposite edge.

The drawer keeps one in-memory reading cache for its current KB/account, including loaded pages/cursor, inline expansion and a visible group/pixel anchor. Closing or switching to Todo captures that anchor before unmounting. Same-account credential renewal revalidates without discarding older reading; old-token responses are fenced, and authorization failures clear private cached history. `useChangesReading` owns scroll/resize restoration and the actual `latest`, `older` and `restored` (older only) modes. Fresh content while reading older history exposes **New changes**, which deliberately returns to the current newest ordering and physical top. Status/availability refresh and expiry are not new content. These modes are reading intent, not seen acknowledgments; browser-local unseen markers remain separate later work.

`ChangesPanel` keeps contributor/category filters and all-history facet choices in that owner cache. Its keyed `ChangesFeed` owns only the active query's rows, cursor, expansion and anchors. Query switches discard that reading state; same-account credential renewal retains it and revalidates both endpoints. Pages and known-ID refresh send identical predicates. Facet errors remain visible without replacing loaded history; authorization failure clears private rows and choices. `data-filters-active` is orthogonal to `latest`/`older`/`restored`, including after **New changes**. No filtered state or clearing action is a seen receipt.

Main-description object labels link to the current object only when authorized read-time availability and the current visible flat projection both contain that exact identity. Concept/wiki labels subscribe to their exact entity atom for type color (retained record type as fallback); arrows use cyan. No underlines or repeated object headings in expanded details. Wiki rows have no empty expansion control. Details omit technical IDs and first/latest-edit lines; coordinate rounding is presentation-only. Collapsed rows combine contributors/action with guillemet-quoted historical subjects and a humanized recent timestamp underneath. Concepts and attached wikis reuse current CCN/detail-panel selection; arrows use ephemeral React Flow selection and endpoint fitting, without opening an editor. App rechecks KB/account and indexed current targets at activation. Missing targets leave the drawer open with feedback; matching labels never substitute for missing IDs. Navigation and historical expansion install no saved values and do not bypass guarded editing or format-mismatch blocking. Navigation ID sets reuse stable visible membership/topology, rather than rebuilding on position frames or ordinary property edits.

Changes invalidations contain only KB/revision/generation metadata and follow matched TypeDB application, not command processing or SQLite acceptance. The open reader refetches authorized head pages and known IDs, preserving loaded rows and its oldest cursor. Reconnect and authoritative status/expiry timers resynchronize missed signals without advancing content timestamps or contributor markers.

`SharedDrawer` owns browser-local unseen state even when closed. Its authorized `/changes/summary` read uses the maximum OTHER-account contributor content sequence across all visible, unexpired groups, independent of loaded pages and filters. Metadata may decrease after expiry/net-zero suppression. Only a DOM-committed, visible-document, latest unfiltered `ChangesFeed` presentation acknowledges its `head_snapshot`, computed in the same TypeDB read transaction as that head. Cursor pages, known-ID refresh, metadata responses, technical synchronization and own aggregate sequence advances are not acknowledgment boundaries. `useChangesUnseen` fences credential/KB/account responses and retires metadata on any feed authorization denial. Local storage contains only a monotonic safe-integer marker keyed by full immutable KB/account IDs, never slug, generation or document; storage failure is in-memory only. No marker means retained others are unseen. No acknowledgment or reading timestamp is sent to the server.

Request ownership includes credentials; retained summary data belongs to the immutable KB/account. Same-account token renewal preserves known unseen activity during ordinary read failures, while old-token responses remain fenced. Ordinary invalidations coalesce into one follow-up behind the active metadata read so a busy collaborator cannot starve publication. Scope replacement, authoritative denial and unmount abort and retire the active read and queued follow-up.

Client command kinds and targets are semantic hints, not authority. Server capture derives existing action kinds from observed effects and repairs incompatible targets while retaining valid original selections. A compound graph transaction can produce multiple action IDs with one command UUID, actor and capture instant; mixed wiki contributions retain one wiki-edit action.

Unreceived local Yjs update bytes and graph command frames share a bounded, document-owned causal queue. Same-account/same-generation provider renewal retains raw predecessors ahead of dependent command frames; account or generation replacement retires them. Processed command replies cover only their preceding raw prefix, and durable receipts prune only the captured acceptance prefix, including wiki-only edits. Newer input remains queued; binding/provider origins are never serialized.

Label input lifetimes are explicit; values alone cannot distinguish Escape from an intentional rename back. When changing label widgets, lifecycle transport or cancellation, follow [ADR-0005](../docs/adr/0005-track-live-label-input-cancellation.md). Keep one opaque handle per opened input, tag immediate scalar writes, and close through commit or Escape (the undo of the input's single step, or the guarded setter restore; see "Undo and redo"). Arrow inputs keep the exact forward/backward field selected at opening. Metadata-only closure still needs new durable acceptance; a content-only cached receipt cannot confirm it.

**Entity updates go through the guarded collaborative mutation context:**
```javascript
const updateEntityField = useEntityFieldMutation();
updateEntityField(String(nodeId), 'label', newLabel);
```

### Collaborative graph records

When changing graph mutations, observers or fixtures, follow [ADR-0003](../docs/adr/0003-field-grained-graph-collaboration.md). `entities[id]` and `edges[id]` are stable nested Y.Maps. Entity IDs are the keys of `entities` (`getEntityIds`); there is no separate ID array. `src/yjs/graphRecords.js` owns schema-aware construction, field routing, atomic positions, typed-group replacement and flat snapshots. Publish flat immutable records into Jotai; ordinary edits mutate the existing map rather than replacing it.

Position is one `{x, y}` value. Type-specific inputs retain the typed-map identity from focus/open time and reject writes after that scope is replaced. A type change replaces `typed`, preserving common fields. Arrow `persisted_required` controls removal; its UI `required` flag is not database requiredness.

Deep observers update only touched snapshots. Keep hydration and derived `has_wiki` outside save revisions. Layout reacts to nested geometry/topology changes, not unrelated label changes. The provider requires collaborative format `3` before editing; mismatch blocks editing instead of entering offline grace.

After startup, inspect a flat record with `window.graphRecords.readGraphRecord(window.ydoc.getMap('entities').get(id))`. `window.graphSchema` is the current ready catalogue; raw `.toJSON()` now shows the nested representation rather than the public snapshot shape.

### Undo and redo

Decisions, integrity rules and known limits are in [ADR-0007](../docs/adr/0007-collaborative-undo.md). There are two independent histories per browser tab: the graph (`Y.UndoManager` over `entities` and `edges`) and the wiki (one manager per editor). Neither is persisted or shared.

**Rule for new graph writes.** Every new graph write goes through `runGraphCommand` (`collaboration/graphCommands.js`). That makes it exactly one undo step (`stopCapturing()` before and after, not Yjs's 500 ms timer) and one command with a kind and targets for the Changes feed. A command that is not a user action (the automatic first layout, see `useAutoSeededLayout`) must not become a step: set `undoable: false` in its descriptor. A command that runs inside a transaction with a non-null origin is not recorded either, because the graph manager tracks only `null`-origin transactions and its own. Graph writes outside `runGraphCommand` (such as `initializeYjs`) are never recorded, whatever their origin, and send no command to Changes. A system write to a wiki root must use a non-null origin, as bootstrap does with `typedb:hydrate`, because the wiki manager records `null`-origin transactions.

**Graph history** (`useGraphUndo(ydoc, canUserMutate)`, mounted in `YjsInitializer` and exposed as `graphUndo` in the Yjs context; a thin hook over the framework-free `createGraphUndo` in `collaboration/graphUndo.js`):
- The manager is registered with `attachGraphUndoManager`, which gives undo and redo transactions command metadata. They leave as ordinary attributed `changes-command` frames with the inverse kind (create ↔ delete; move, layout and set-field unchanged), targeting the records the undo actually changed. Call `undo()` and `redo()` un-nested, never inside `doc.transact`: the attached manager throws before it changes anything.
- Depth is 100 per stack. The manager is destroyed (retention released) when the Y.Doc is replaced, so a new knowledgebase or `STALE_DOCUMENT` document starts empty.
- The writes of one open label input (same handle) are one step however slowly they are typed (`mergeIntoPreviousStep` widens the capture window); any other command, such as a touch drag while the input is open, is its own step. Canvas and arrow label inputs close on `pointerdown` outside (mouse, touch and pen).
- Escape on an input that made exactly one step is the un-nested undo of that step, run through the same mutation guard as the setter. Yjs tracks the restoration, it leaves as the input's cancellation frame (ADR-0005), and the step and its redo are discarded (`stack-item-dropped`). A refused cancellation keeps document and history and closes the input metadata-only. An input with no step, or split into several by an unrelated command, restores through its setter.
- `undo()` and `redo()` hand Yjs only the top step (`isolateStep`; Yjs would pop on until a step has an effect) and return `{ status, label, skipped, deadEdges, reason?, affected?, affectedArrows? }`. `status` is `done`, `partial`, `blocked`, `refused` or `empty`. `affected` lists the concepts a done or partial step changed or, for a step that changed only arrows, the ends of those arrows (some may no longer exist); `affectedArrows` lists the arrows of a step that changed only arrows.
- Fields someone changed later are kept and listed in `skipped`; a `deleteFilter` keeps the step's value when Yjs could not bring the old one back, instead of leaving the field empty. A step that changes nothing is dropped (`blocked`). A type change is skipped when the live `typed` map holds an attribute the step did not write.
- Undoing a create (or redoing a delete) is refused and the step dropped when an edge that the step did not insert connects to the node (only `madeBy(step)` counts, also for structs this tab restored). Edges whose other endpoint is gone are cut out of the step's `deletions` before the single undo transaction (`removeFromDeleteSet`) and counted in `deadEdges`. A restore over the 10,000-record limit, a command owner that is not current and a full pending queue (`canRunGraphCommand`) refuse and keep the step; nothing runs while `canUserMutate` is false.
- Step labels (`rename of “Jazz”`, `delete of “Miles Davis” and 2 arrows`) are captured when the step is recorded (`graphUndoLabels.js`). `yjs/graphHistory.js` reads steps. The Yjs internals all this needs (`item.redone`, `stackItem.insertions` and `deletions` as `DeleteSet`s, `keep`, `_map` and `_item` of retained deleted records, the pop-until-effect loop) are pinned in `tests/unit/yjsUndoInternals.test.js`; keep that file green when upgrading Yjs.

**User interface.** `edit.undo` and `edit.redo` (`commands/historyCommands.js`) act on `ctx.history`; they close an open context menu first. `useGraphHistory` wraps `graphUndo` (disabled while `canUserMutate` is false, history kept), shows the neutral message of `describeHistoryResult` (`utils/graphHistoryText.js`; never an author; only for `partial`, `blocked` and `refused`) for about 4 s in the `aria-live="polite"` region of `UndoToolbar`, and hands `affected` and `affectedArrows` to `useRevealAffectedNodes`. `useGraphUndoControls` composes these for `App` and the component test renderer alike. A message is `{ text, id }` (a repeat is a new message) and belongs to the Y.Doc it was made on. The buttons are `aria-disabled`, not `disabled`, so focus stays on them, and they always dispatch the commands. `useHistoryShortcuts` dispatches them for Mod+Z, Mod+Shift+Z and Mod+Y only when `keyTargetKind` (`utils/keyTarget.js`) says the press landed on the canvas and `isOwnKeySurface` says it is not inside a dialog, popover or the wiki formatting toolbar; text fields keep native text undo and the wiki handles its own history.

`useRevealAffectedNodes` applies the selection and pan rules of ADR-0007 (Interface). The detail panel does not follow that selection, but a plain click on the only selected, not-open concept opens it (`isConceptOpeningClick` in `utils/conceptClick.js`, used by `App`'s `onNodeClick`), so a click on an undo-restored concept opens it.

**Layout.** Arranging a selection from the **Layout** menu (`useGraphLayoutTools`, shared by `App` and the test renderer) is one undoable `layout` step: the animation frames only move local nodes and `createFcoseAnimation` publishes the final positions once through `syncAllPositions(…, { kind: 'layout' })`, so Yjs, the Changes feed (category `layout`) and the history see one command. Undo restores the concepts at once and keeps positions others moved afterwards. While a layout still animates it is no step yet: `useGraphHistory(onApplied, layoutRun)` offers "Undo layout", and `undo()` stops the animation (nothing is published) without touching earlier steps; redo is unavailable until it ends. A command refused because another client's layout holds the claim (`onBusy`; `useGraphHistory`'s `notify`) shows "Another layout is running. Try again in a moment." (`LAYOUT_BUSY_MESSAGE`) in the same live region. The automatic first layout of a seeded knowledgebase (`useAutoSeededLayout`) is saved and shared but is no step (`undoable: false`). There is no whole-map layout command.

**Delete.** Deleting concepts asks no confirmation (`useConceptDeletion`, shared by `App` and the test renderer): it is one undo step and brings the wiki text back. Backspace and Delete act alike: they delete the selected concepts, else the concept that has keyboard focus (a Tab-focused `.react-flow__node`, found by its `data-id`), else the open concept; never more than one of these. A deleted focused concept passes focus to its neighbouring concept (not while editing is blocked), so the next press cannot fall through to the open concept. Key auto-repeat is ignored, and Backspace inside dialogs, popovers and the wiki toolbar (`isOwnKeySurface`), and on a dropdown or button, deletes nothing.

**Clipboard.** Paste and duplicate write through `insertGraphFragment` (`useGraphYjsBinding`), one `create` command for every pasted concept and arrow, so each is one undo step; cut deletes through `deleteEntities` and is an ordinary `delete` step. `insertGraphFragmentTransaction` builds nested records against the schema before it writes and refuses an id that is already taken. The clipboard (`src/clipboard/`) reads the document only as flat snapshots (`readGraphRecord`). The context menu's delete acts on the whole selection when the clicked concept is part of it (`onContextDeleteNodes`).

**Wiki history.** `plugins/WikiYjsHistoryPlugin.jsx` owns a per-editor manager from `yjs/wikiHistory.js` (`createUndoManager` from `@lexical/yjs`, capped at 100 steps; dropped and cleared steps release their Yjs retention). It tracks only the user's own binding transactions: remote updates (provider origin) and the `typedb:hydrate`, `wiki:register` and `wiki:bulk-seed` origins never enter it, and closing the wiki discards the history. It handles Mod+Z, Mod+Shift+Z and Mod+Y and stops those key events so they never reach graph shortcuts. Updates tagged `history-merge` (a `[[link]]` replacing a typed `[[`) join the previous step.

### Core Data Flow

1. **JotaiInitializer** (App.jsx) - Hydrates atoms on app load
2. **App.jsx** - Orchestrates graph state (nodes/edges), selection, and React Flow integration
3. **useFlowAnimation** hook - Handles animated layout transitions via requestAnimationFrame
4. **Cytoscape (headless)** - Computes layouts without DOM rendering, positions fed to React Flow

### Key Patterns

- **Headless Layout Computation:** Cytoscape.js runs in `utils/cytoscapeLayout.js` purely for position math. React Flow handles all DOM rendering.
- **Graph projection:** `utils/graphProjection.js` owns one cache per canvas/document. Unchanged nodes and data retain their references. Source-coordinate changes update only their records, preserving unrelated local drags, measured dimensions and subtitle freshness. While an inline arrow editor is open, keep its hidden SVG label stable to avoid per-keystroke label measurement feedback; shared data and the editor stay live, and closing reveals the latest directional label.
- **Topology and geometry:** Distances depend on membership, endpoints and the CCN, not coordinates. Geometry-only updates choose handles only for incident edges; unchanged handles retain the rendered-edge array. `useGraphBounds` maintains exact measured extrema and selection count with `graphGeometryIndex`, rather than scanning every footprint during pointer movement.
- **Card subscriptions:** CustomNode reads its entity atom, `useEntityFieldMutation` and `useLabelInputMutations`, not the broad collaboration context. `YjsProvider` supplies stable narrow operation contexts. Save receipts and awareness must not rerender every card; editing/grace or identity changes still replace the guarded mutation operations. DetailPanel retains entity/wiki-link subscriptions but does not receive new props for unrelated local movement.
- **Offscreen dimensions:** Keep viewport culling disabled until offscreen subtitle edits can refresh dimensions, handles and freshness without mounting the card. Stored measurements alone became stale in the Phase 3 trial.
- **Animation System:** `useFlowAnimation.js` interpolates positions with cubic ease-out, terminates at <0.5px movement for snap effect.
- **Node Scaling:** CSS transforms (`scale(1.3)`) for selected nodes, NOT dimension changes. Maintains handle accuracy.
- **Wiki Links:** `MarkdownEditor.jsx` (Lexical) parses `[[WikiLinks]]` which trigger graph selection in App.jsx.
- **Wiki undo/redo:** see "Undo and redo" above.
- **Distance Highlighting:** BFS algorithm (`graphTraversal.js`) calculates degrees of separation for visual styling.
- **Help and releases:** `src/help/` holds the in-app manual (`manual.js`), release notes (`releases.js`, the only version source), displayed shortcuts (`shortcuts.js`) and drawings (`figures.jsx`). A change to behaviour, controls, shortcuts or how the canvas looks updates them in the same commit; see AGENTS.md, "Help, releases and tooltips". Tooltips go through `components/Hint.jsx`.

### Layout Algorithms

Available in `utils/cytoscapeLayout.js`:
- **fCoSE** (default) - Force-directed with collision detection
- **Cola** - Constraint-based force simulation
- **AVSDF** - Circular arrangement

## Project Structure

```
src/
├── App.jsx                       # Main orchestrator
├── database.js                   # TypeDB HTTP driver singleton
├── store/
│   └── knowledgeGraphAtoms.js    # Jotai atoms for entity state
├── components/
│   ├── CustomNode.jsx            # Scalable node with drag handles (subscribes to own entity)
│   ├── DetailPanel.jsx           # Slide-out wiki viewer (subscribes to selected entity)
│   ├── MarkdownEditor.jsx        # Lexical editor with WikiLink support
│   ├── SharedDrawer.jsx          # One Todo/Changes panel controller
│   ├── ChangesPanel.jsx          # Account/KB-scoped retained movement and rename reader
│   ├── Hint.jsx                  # The app's tooltip: label, consequence, key chips
│   └── ui/                       # shadcn/ui components (Radix-based)
├── hooks/
│   ├── useFlowAnimation.js       # Animation loop & layout transitions
│   └── useUnfinishedNodes.js     # Uses unfinishedNodesAtom
├── utils/
│   ├── cytoscapeLayout.js        # Layout algorithm adapters
│   ├── graphTraversal.js         # BFS for node distance calculation
│   ├── entitySchema.js           # Entity type definitions
│   └── nodeValidation.js         # Required field validation
├── help/                         # In-app manual, release notes, shortcuts, figures (see AGENTS.md)
├── nodes/
│   └── WikiLinkNode.js           # Lexical custom node
├── plugins/
│   └── WikiLinkColorPlugin.js    # Lexical plugin
└── transformers/
    └── WikiLinkTransformer.js    # Lexical markdown transformer
```

## Tech Stack

- **React 19.1** + **Vite 7.1**
- **Jotai** (state management with fine-grained reactivity)
- **@xyflow/react 12.8** (React Flow)
- **Cytoscape.js 3.33** (headless) + fcose/cola/avsdf extensions
- **Lexical 0.46** (rich text editor; collaborative wiki via experimental Yjs Collab V2 API, kept in lockstep with `hocuspocus-server`)
- **Tailwind CSS 4.1** (via Vite plugin)
- **Radix UI** (via shadcn/ui components)
- **TypeDB Driver HTTP 3.5**

## Path Alias

`@/` resolves to `src/` (configured in `vite.config.js`)

## Important Implementation Details

- **Edge routing:** `getEdgeHandles()` in `utils/graphProjection.js` chooses shortest measured-boundary handle pairs. Geometry-only updates revisit incident edges; React Flow supplies the actual measured handle coordinates.
- **Viewport calculation:** `calculateViewportForSelection()` computes bounding box of selected node + neighbors for auto-panning

---

## Mandatory: Test-first at the lowest proving layer

Write the failing executable contract before production code. Choose the lowest
layer that proves the observable behavior; an E2E test is not the default.

1. Write or update the owning test and run it red.
2. Implement the minimum production change.
3. Run the owning lane green.
4. Refactor without weakening the assertion.

Each behavior has exactly one owning runner:

| Contract | Owner | Format |
| --- | --- | --- |
| Technical unit, boundary matrix, pure transformation | pytest or Vitest `unit` | Native test |
| Business-readable backend/API behavior | pytest-bdd | Executable Gherkin |
| Business-readable deterministic browser/component behavior | Vitest `component` | Executable Gherkin |
| Cross-service transport, persistence, or multi-client behavior | Playwright | Executable Gherkin |

Gherkin is mandatory for business-readable behavior at every layer. Native
pytest/Vitest owns technical units and data matrices. Do not copy a scenario
between runners during migration: land and pass the new owner, then delete the
old owner in the same change.

### Test commands

```bash
npm run test:unit       # Node Vitest project
npm run test:component  # Chromium Vitest Browser Mode project
npm run test:e2e        # Full-stack Playwright BDD
```

### E2E test structure

```text
e2e/
├── features/      # Gherkin owned by Playwright
├── steps/         # Playwright-BDD bindings
├── fixtures/      # Custom fixtures and GraphPage
├── support/       # Y.js, API, and React Flow helpers
└── .features-gen/ # Generated and ignored
```

Tests must fail closed: assert authoritative state, exact stable identities, and
real user-visible actions. A wait that times out is a failure; do not swallow it
or accept stale local state.

### Y.js State Verification

Tests can directly inspect Y.js state via `window.ydoc`:

```typescript
// In step definition
const entity = await graphPage.getYjsEntity('1');
expect(entity.title).toBe('Expected Title');

// Or use helpers
import { expectPositionChanged } from '../support/yjs-helpers';
await expectPositionChanged(page, entityId, originalPosition);
```

### Critical: React Flow Drag Testing

Standard Playwright `dragTo()` does NOT work with React Flow. Use the custom `dragNode()` method which uses `page.mouse` API:

```typescript
// ✅ Correct - uses page.mouse with steps
await graphPage.dragNode(nodeLocator, 100, 50);

// ❌ Wrong - won't trigger onNodeDragStop
await nodeLocator.dragTo(targetLocator);
```
