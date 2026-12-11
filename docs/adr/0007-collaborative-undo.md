# ADR-0007: Local, per-tab undo for the graph and the wiki

Date: 2026-11-13

Status: Implemented on `feature/undo` for [epic #141](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/141) (issues #142-#149); it delivers story [#60](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/60); documented by [issue #150](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/150). The data-model change (#142, format `3`) and the persistence change (#143) need Robert Holwerda's review before merge or release. Browser BDD and the new backend Changes scenarios for undo are run by the user; they had not been run when this was written.

Amends the statements in [ADR-0004](0004-retained-changes-projection.md), [ADR-0005](0005-track-live-label-input-cancellation.md) and [ADR-0006](0006-ten-minute-wiki-activity-groups.md) that the product has no local graph or wiki undo. Builds on [ADR-0003](0003-field-grained-graph-collaboration.md) (nested records, live format `3`), and reuses the Changes projection of ADR-0004 and the label-input lifecycle of ADR-0005 unchanged.

## Context

Several people edit one graph and its wiki pages at the same time. A shared "undo" that reverts the newest change in the document would revert someone else's work. The product needed an undo that:

- reverts only what the invoking user did in this tab;
- never destroys work others added afterwards;
- is honest when it cannot do everything, without naming or blaming a colleague;
- needs no new backend contract: the Changes feed (ADR-0004), the journal (ADR-0001) and TypeDB projection already handle arbitrary field-level commands.

The graph state is a set of nested Y.Maps (ADR-0003), so Yjs's own `UndoManager` can track it, but not as-is. Before format `3`, entity IDs lived in a separate `entityIds` array that `deleteEntities` rewrote whole; an undo of a delete after a concurrent delete could restore duplicate or orphan IDs. That array is gone (#142).

## Decision

### Scope and storage of the history

- The history is local to one tab and one `Y.Doc`. Nothing is persisted or shared. A reload, a new knowledgebase or a `STALE_DOCUMENT` replacement of the Y.Doc starts with empty stacks, and the old manager is destroyed so Yjs releases the content it retained for it.
- There are two independent histories: the graph (`createGraphUndo`, `src/collaboration/graphUndo.js`, mounted per document by `useGraphUndo`) and the wiki (one manager per mounted Lexical editor). They are not linked. Mod+Z in the wiki never touches the graph and the other way round.
- Each history keeps the newest 100 steps per stack. A step that falls off is released (`releaseStackItem`), because Yjs otherwise keeps every deleted item that an undoable step removed until `clear()`.
- While editing is not permitted (`canUserMutate` is false, e.g. paused or format mismatch), `undo()` and `redo()` do nothing and the history is kept.

### Graph: one `Y.UndoManager` over the nested maps, driven by the command layer

One `Y.UndoManager` covers the `entities` and `edges` maps. Its `captureTransaction` is `isUndoableTransaction`, so only transactions that `runGraphCommand` opened as commands, and the manager's own undo and redo, become steps. Yjs's default origin filter still applies: a transaction whose origin is neither `null` nor the manager is not captured, even when a command runs inside it. Step boundaries come from the command layer, not from Yjs's 500 ms capture timer.

**Command boundaries.** Every graph write goes through `runGraphCommand` (`collaboration/graphCommands.js`), which calls `stopCapturing()` before and after the command, so a command is exactly one step. A descriptor may set `undoable: false`; the automatic first layout of a seeded knowledgebase does (`isUndoableLayoutSource`). A write outside `runGraphCommand` is never captured, whatever its origin.

**Label-input sessions.** The writes of one open label input (same handle, ADR-0005) are one step however slowly or quickly they are typed. They widen the capture window with `mergeIntoPreviousStep` instead of relying on a timer. Any other command while the input is open, for example a touch drag, is its own step and splits the session. Canvas and arrow label inputs close on `pointerdown` outside (mouse, touch, pen).

**Un-nested undo and redo.** `undo()` and `redo()` must not run inside another `Y.Doc.transact`. Yjs would then commit the undo under the outer transaction's origin, which the manager does not track, and record it as a new edit instead of a redo. `attachGraphUndoManager` therefore throws on a nested call before anything changes (an exception, not a `refused` result).

**Attribution: an undo is an ordinary command.** An undo or redo transaction gets command metadata in `beforeTransaction` and leaves the tab as a normal attributed `changes-command` frame. Its kind is the step's kind with the inverse for create and delete (undoing a create is a `delete`, undoing a delete is a `create`; `move`, `layout` and `set-field` keep their kind), and its targets are the records the undo actually changed. Hocuspocus, the journal, TypeDB and Changes need no change. See [Relationship to Changes](#relationship-to-changes).

**One step per call, partial results.** Yjs's `undo()` keeps popping the stack until some step has an effect. The graph history hands Yjs only the top step (`isolateStep`), so one keypress is one step. The result is `{ status, label, skipped, deadEdges, reason?, affected?, affectedArrows? }` with status:

- `done`: the whole step was undone (or redone).
- `partial`: some fields or edges were kept. `skipped` lists fields someone changed after the step; `deadEdges` counts edges that could not come back.
- `blocked`: nothing could be done because every field was overwritten. The step is dropped.
- `refused`: a precondition failed (below). The step stays, except when someone else connected an edge to a node the step created, which drops it.
- `empty`: nothing to do.

**Field-level skip.** A field that someone else (or this user later, outside the step) changed is not reverted. A `deleteFilter` keeps the step's current value whenever Yjs could not bring the old value back, so a concurrent write cannot leave the field empty. The same applies to nested typed attributes and to Escape-cancel. Because a type change replaces the whole `typed` map (ADR-0003), a type-change undo is skipped when the live `typed` map holds an attribute the step did not write (someone else's, or a later edit from this tab); a typed edit made after the type change conflicts with its undo.

**Integrity rules.**
- Undoing a create (and redoing a delete) is refused, and the step dropped, when an edge that the step did not insert connects to the node. A struct that this tab's own earlier undo restored is still someone else's for this purpose.
- Undoing a delete leaves out edges whose other endpoint is gone. They are cut out of the step's deletions before the single undo transaction, so concept and surviving edges come back in the same transaction; `deadEdges` reports how many were left out.
- A restore over the 10,000-record capacity, a command owner that is not current, or a full pending-command queue (`canRunGraphCommand`) refuses before anything runs and keeps the step.

**Escape on a label input is an undo of the session step.** When an input made exactly one step, Escape runs that step's un-nested undo through the same mutation guard as the setter, discards the step and its redo, and ends the input with the cancellation frame of ADR-0005. Robert Holwerda decided this. The first implementation restored the original value through the setter without tracking it. That untracked restore made a later undo of an earlier rename of the same label conflict with it. Undoing the session step through the manager keeps the earlier step undoable and keeps concurrent edits through the field-level rules. An input with no step, or one split into several steps by an unrelated command, falls back to the setter restore, and the steps it replaces are dropped. A refused cancellation keeps the document and the history and closes the input metadata-only.

**Labels.** Each step stores a label when it is recorded (`rename of “Jazz”`, `move of 3 concepts`, `delete of “Miles Davis” and 2 arrows`), cut at 40 graphemes, for tooltips and messages.

### Wiki: Lexical's own manager

The wiki uses `createUndoManager` from `@lexical/yjs`, wrapped by `WikiYjsHistoryPlugin` and `yjs/wikiHistory.js`, one per editor binding. It tracks only the user's own binding and null-origin transactions. Collaborator updates (provider origin), bootstrap (`typedb:hydrate`) and wiki seeding (`wiki:register`, `wiki:bulk-seed`) are not tracked. History ends when the editor unmounts or rebinds; the cleanup clears the stacks before it destroys the manager. Completing a `[[link]]` tags the update `history-merge`, which the binding sync joins to the step that typed `[[`, so one undo removes the whole link, and the shortcuts stop inside the editor so they never reach graph handlers. This history has no skipped or refused results: Yjs resolves concurrent text on its own.

### Yjs internals

The design relies on parts of Yjs that have no public API: the pop-until-effect loop, `stackItem.insertions` and `deletions` as `DeleteSet`s, `item.keep`, `item.redone`, the `_map` and `_item` of retained deleted records, `deleteFilter` calling children before parents, and the replacement of the previous map value on integration. Each is pinned by a test in `my-react-flow-app/tests/unit/yjsUndoInternals.test.js`, so a Yjs upgrade that changes one fails there. `yjs/graphHistory.js` reads steps; `yjs/undoHistory.js` holds the helpers.

### Interface

- **Toolbar.** An undo and redo button group sits at the bottom right, left of Fit Map. Tooltips read "Undo <verb> <object>" plus the platform shortcut, "Nothing to undo" when empty, and a paused text while editing is blocked. The buttons use `aria-disabled`, not `disabled`, so keyboard focus stays on them. They always act on the graph history, via the commands `edit.undo` and `edit.redo` (`commands/historyCommands.js`), which first close an open context menu.
- **Shortcuts.** Mod+Z, Mod+Shift+Z and Mod+Y act on the graph history only when the key press landed on the canvas (`keyTargetKind`). Text inputs keep native text undo, the wiki keeps its own history, and dialogs, popovers and the wiki formatting toolbar are excluded. Non-Latin keyboard layouts fall back to the physical key.
- **Messages.** `partial`, `blocked` and `refused` results show a neutral message for 4 seconds (for example "Undid rename of “Jazz”; 1 change kept because it was edited later.", or "Not undone: another arrow now connects to “Jazz”.") in a polite live region anchored to the toolbar. A message never names a person and belongs to the current Y.Doc. A `done` result shows nothing.
- **Selection and pan.** After a `done` or `partial` step the concepts it changed are selected; a step that changed only arrows selects the ends of those arrows instead (a single arrow is selected itself and its two concepts are shown). A layout undo selects every moved concept. The detail panel does not follow the selection. A plain click on the only selected concept that is not open opens it, so a click on an undo-restored concept opens it (React Flow reports no selection change for that click; `isConceptOpeningClick`). The view jumps, without animation, only when the affected concepts are not entirely visible. The open detail panel and the left drawer (todo list, Changes) count as covering the canvas. Positions are read from the document, because the node projection lags the Yjs update.
- **Layout.** A user layout (arranging a selection from the Layout menu) animates locally and publishes its final positions once as one `layout` command, which is one step; undo returns the concepts at once, without animation, and keeps positions that others moved afterwards (a `partial` result). Undo during a running layout stops the animation and publishes nothing; redo is unavailable until it ends. The initial layout stays non-undoable. When another client's running layout (or a crashed claim younger than 15 s) holds the layout claim, the command is refused: it shows the neutral message "Another layout is running. Try again in a moment." in the same live region, never names the other client, and leaves selection, detail panel, positions and history alone. The whole-map Clean-up layout button this ADR introduced was removed on 10 December 2026.
- **Deletion.** Deleting a concept no longer asks for confirmation on any path (Delete/Backspace, context menu, multi-select), because it is reversible and the wiki text comes back (#143, #149). `DeleteConfirmationDialog`, the `kb:skip-delete-confirm` preference and the "re-enable delete confirmation" control are removed. Without that safety net, key auto-repeat is ignored, Backspace and Delete act alike and delete the selection, else the focused concept, else the open concept, never more than one, and Backspace in dialogs, popovers, the wiki toolbar and on dropdowns or buttons deletes nothing. A deleted focused concept hands focus to its neighbour so the next press cannot fall through to the open concept. A delete refused while editing is blocked keeps the concept and its wiki open.

### Persistence of wiki text on re-create

Deleting a concept removes it and its `wiki_content` from TypeDB, but the wiki root and the registry entry survive in the live Y.Doc. When undo re-creates the concept with the same UUID, `trackDocumentChanges` (Hocuspocus) marks the surviving root dirty so the text is saved again, and drops a pending registry clear for it. A wiki whose registry entry was removed stays cleared. Without this, the text was lost on the next room load (#143).

### Relationship to Changes

ADR-0004 and ADR-0006 stay valid: Changes is a catch-up feed, not an undo stack or revision archive, and it records no inverse commands of its own. Undo changes no schema, journal format, activity capability or feed contract. An undo or redo arrives as fresh activity by the account that invoked it: undoing a created concept is a deletion by that account, undoing another person's rename is a rename by the invoker, and a layout and its undo are two layout summaries. Net-zero suppression and grouping apply as to any command. A wiki undo is an ordinary Yjs update from the user's editor; ADR-0006's capture and grouping do not change for it. New backend BDD scenarios cover create, cascaded delete and layout undo; they need TypeDB and were not run when this was written.

## Consequences

- Undo is safe in a shared document: it reverts only the invoker's own step, skips what others changed, and refuses or drops a step instead of breaking others' work.
- The history is volatile. A reload, a replaced document or a closed wiki ends it. There is no persisted or cross-tab history, and the graph and wiki stacks are not linked, so a user cannot interleave them in one chronology.
- A label session that an unrelated command split into several steps falls back to the setter restore on Escape. That restore is not tracked, which re-opens the earlier conflict for that rare case.
- A type-change undo conflicts with later typed edits: the type is kept and the result is `partial`, or `blocked` when nothing else in the step remains. The user sees a neutral message.
- Retention: each tracked step keeps deleted Yjs items in memory until it leaves the stack, so a depth of 100 bounds that cost per tab.
- Callers must keep the rules: new graph writes go through `runGraphCommand`; a system command that must not become a step sets `undoable: false` (or runs inside a transaction with a non-null origin); a system write to a wiki root uses a non-null origin; `undo()` and `redo()` are never called inside another transaction. The rule is in `my-react-flow-app/CLAUDE.md`.
- The format `3` change (#142) and the `trackDocumentChanges` change (#143) are deployed with the same coordinated image rollout as ADR-0003; a client on the old format gets the existing format-mismatch message.
- The Yjs-internals test file is a release gate for any Yjs or `@lexical/yjs` upgrade.

## Alternatives considered

- **A plain `Y.UndoManager` over the maps** with default tracking. Rejected: the 500 ms capture timer does not match command boundaries, and Yjs's pop-until-effect loop and its handling of concurrently changed fields need the extra rules in Decision.
- **A server-side or shared history.** Rejected: it reverts others' work, needs persistence, and conflicts with ADR-0004's "not an audit trail or revision archive".
- **A single combined graph and wiki history.** Not done: the wiki text is a collaborative CRDT with its own manager and selection model, and a combined stack cannot define a safe order between them.
- **Untracked setter restore for Escape.** Replaced by an undo of the session step (see above): the restore was invisible to the history and conflicted with a later undo of an earlier rename.
