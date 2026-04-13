# UX Specification Audit — `graph-editing-UX.md`

> Audit date: 2026-04-12
> Auditor lens: Nielsen heuristics, Fitts's Law, direct-manipulation principles, progressive disclosure, consistency & standards, error prevention, recognition over recall.
> Reference tools: Figma, Miro, draw.io, Lucidchart, React Flow conventions.

---

## A. Contradictions

Issues where one part of the spec states or implies behaviour that conflicts with another.

---

### A-1 · Escape on concept title: "cancel" vs "immediate sync" (lines 4 + 39) — HIGH IMPACT

Line 4 says the concept title in the editor panel "changes the concept label. Changes are reflected **immediately** in the node label, and vice versa." Line 39 says Escape in the editor-panel concept title should "**cancel changes** and close editor panel." If changes propagate character-by-character in real time (and via Y.js to other users), there is nothing left to cancel — the old value is already gone.

> **Question — how should we resolve the cancel-vs-immediate-sync conflict?**
>
> **A.** Make the concept title behave like an inline label: changes are local-only until committed with Enter/Tab, and Escape reverts to the pre-edit value (breaking the "immediate" claim on line 4, but giving a consistent commit/cancel model).
>
> **B.** Keep changes truly immediate (each keystroke syncs) and redefine Escape in the concept title as "close panel without further action" — i.e. there is nothing to cancel, so Escape simply dismisses.
>
> **C.** Introduce a debounce: keystrokes propagate after a short delay (~500 ms), and Escape within the delay window reverts the uncommitted buffer, while Escape after the delay just closes the panel.

---

### A-2 · Escape commits in wiki editor but cancels in concept title (line 39) — HIGH IMPACT

Within the same Escape shortcut row, the spec says:
- Wiki text editor → **commit** changes and close panel.
- Concept title / Data panel input → **cancel** changes and close panel.

These are both text-editing contexts inside the same panel. Escape meaning "save" in one field and "discard" in the adjacent field violates Nielsen #4 (consistency & standards) and will cause data loss or surprise saves.

> **Question — how should Escape behave uniformly inside the editor panel?**
>
> **A.** Escape always **cancels** uncommitted changes and closes the panel (wiki editor auto-saves on blur or on a short debounce, so Escape just abandons the latest unsaved buffer).
>
> **B.** Escape always **commits** the current state and closes the panel — across wiki editor, concept title, and Data panel inputs alike.
>
> **C.** Escape never commits or cancels — it only **closes/collapses** the panel. All fields auto-save on blur or debounce, so close = save. A separate "Revert" affordance handles undo when needed.

---

### A-3 · Double-click canvas: shortcut table omits TSM (lines 26 vs 36) — MEDIUM IMPACT

Line 26 (context menu "Add Node") explicitly says "shows TSM, then keyboard focus goes to node label." But line 36 (keyboard shortcuts table) lists "Double-click canvas → Add node at click position" with no mention of TSM or type selection. If double-clicking canvas creates a node without asking for a type, it contradicts the design principle that every node needs a type (line 11 routes through TSM on edge-drop-to-empty too).

> **Question — should double-click canvas show the TSM?**
>
> **A.** Yes — double-click canvas shows TSM at the click position, matching the "Add Node" context-menu flow exactly.
>
> **B.** No — double-click canvas creates an "Unidentified Flying Concept" (UFC) node immediately (no TSM), and the user can change the type later via the context menu "Change Type." This is faster for rapid ideation.
>
> **C.** Double-click shows a compact inline palette (a simplified, single-row version of TSM) that can be dismissed by clicking away — lighter than the full TSM but still lets the user pick a type.

---

### A-4 · Tab key: commit vs navigate — scope ambiguity (lines 2 vs 11) — MEDIUM IMPACT

Line 2 says "Enter/Return or **Tab** commits the change" when editing any label. Line 11 says "During (only) this state (initial edge label editing), pressing the tab-key moves the keyboard focus to the ???? label of the new node." These are overlapping: Tab both commits the edge label *and* moves focus. The word "only" on line 11 implies Tab does NOT navigate focus in any other editing context — but the spec never says what Tab does after committing a non-initial label edit. Does it move focus back to the canvas? To the next element? It just commits?

> **Question — what should Tab do outside the initial-creation flow?**
>
> **A.** Tab always commits the current inline edit and returns keyboard focus to the canvas (matching simple "done editing" semantics).
>
> **B.** Tab commits and moves focus to the "next logical element" — e.g., after editing a node label, Tab moves to the first connected edge label; after an edge label, Tab moves to the target node label. This enables keyboard-efficient sequential labelling.
>
> **C.** Tab commits the edit and triggers no further focus change — the browser's default tab order takes over (which may land on a React Flow internal element or the next DOM node, producing unpredictable results). Document that this is intentional to avoid custom tab-trapping.

---

## B. Inconsistencies

Variations in terminology, interaction patterns, or design logic that appear unintentional.

---

### B-1 · "Label" vs "Title" dual terminology (lines 2, 4, 21, 37) — HIGH IMPACT

- Line 2: nodes have **labels**; double-clicking a **label** edits it.
- Line 4: the editor panel has a **concept title** that syncs with the **node label**.
- Line 21 (context menu): node option is **"Edit Title"**.
- Line 37 (shortcuts): **"Double-click node label"** → edit mode.

The same text string on a node is called "label" in some places and "title" in others. Developers and designers will not know whether these are the same thing or two different fields.

> **Question — which term should be canonical?**
>
> **A.** Use **"label"** everywhere (nodes, edges, canvas, editor panel). The editor-panel heading becomes "Concept Label." Context menu becomes "Edit Label."
>
> **B.** Use **"title"** for nodes (matching the editor-panel heading) and **"label"** for edges (since edges typically have labels, not titles, in graph conventions). Context menu stays "Edit Title" for nodes and "Edit Label" for edges.
>
> **C.** Use **"name"** for nodes (keeping "label" for edges). Change the editor panel heading to "Concept Name" and the context menu to "Edit Name." This avoids the label/title ambiguity entirely and aligns with domain modelling vocabulary.

---

### B-2 · Escape behaviour is inconsistent across editing contexts (lines 2, 39) — HIGH IMPACT

(This overlaps with contradiction A-2 but the inconsistency framing is distinct.)

- Inline node/edge label: Escape **cancels** and reverts.
- Wiki editor: Escape **commits** and closes.
- Concept title: Escape **cancels** and closes.
- Data panel input: Escape **cancels** and closes.

Four editing contexts, two different Escape semantics. Users cannot form a reliable mental model.

> **Question — should we unify Escape semantics?**
>
> **A.** Escape always means "abandon what I just typed" — cancel everywhere. Auto-save for the wiki is handled separately (on blur or debounce), and Escape simply discards the unsaved delta.
>
> **B.** Escape always means "I'm done" — commit everywhere. Cancelling requires a dedicated Undo or Ctrl+Z.
>
> **C.** Split by context depth: in **inline** edits (labels on the canvas), Escape cancels. In **panel** contexts (wiki, title, data), Escape closes the panel and auto-saves. The rationale is that inline edits are quick and disposable, while panel editing implies intention.

---

### B-3 · Initial focus target differs across node-creation flows (lines 7, 11, 26) — MEDIUM IMPACT

| Creation method | Initial focus |
|---|---|
| Drag edge to existing node (line 7) | Edge label ("????") |
| Drag edge to empty canvas → TSM → new node (line 11) | Edge label ("????"), then Tab → node label |
| Context menu "Add Node" (line 26) | Node label ("????") |
| Double-click canvas (line 36) | Unspecified |

The first thing a user types after creating a node varies depending on *how* they created it. This breaks muscle memory.

> **Question — should focus be unified across creation methods?**
>
> **A.** Always focus the **node label** first (since naming the concept is the primary act of creation). For edge-initiated creation, the node label comes first, and Tab moves to the edge label.
>
> **B.** Keep the current varied focus — it's intentional because the creation context is different (edge-first creation naturally focuses the edge, node-first creation focuses the node). Document this explicitly so developers and users understand the rationale.
>
> **C.** Always focus the **most recently created element's label** — if an edge was just created, focus its label; if only a node was created, focus its label. This is the current implicit pattern; make it explicit and add it to the spec.

---

### B-4 · Context-menu options: formatting discrepancy (lines 20–22) — LOW IMPACT

The canvas options are formatted as three distinct quoted items: `"Add Node", "Fit Map", "Zoom to 100%"`. The node options are a single string: `"Edit Title, Change Type, Delete Node"`. Same for edges. This looks like the node/edge rows are missing quotation marks around individual items, making it unclear whether these are three separate menu items or one compound item.

> **Question — is this simply a Markdown formatting issue, or is the intent to have sub-groups?**
>
> **A.** Treat it as a typo. Each is a separate menu item. Fix formatting: `"Edit Title", "Change Type", "Delete Node"`.
>
> **B.** Add logical groups with separators: destructive actions ("Delete Node") are separated from non-destructive ones by a divider, matching macOS/Figma context-menu conventions.
>
> **C.** Keep as-is but add a clarifying note that each comma-separated value is a distinct menu item. No grouping needed at this stage.

---

## C. Omissions

Missing specifications that a developer or designer would need to implement fully.

---

### C-1 · No visual specification for the Currently Central Node (CCN) (lines 52–53) — CRITICAL

The spec defines complex rules for *when* a node becomes the CCN (click only, not double-click, not hover-UI interaction) but never describes **what the CCN looks like**. The existing implementation in [`CustomNode.jsx`](my-react-flow-app/src/components/CustomNode.jsx:27) uses `distance === 0` to apply `scale-110` and a warm background, but this is not documented in the spec. Without this, the CCN concept is invisible in the spec.

> **Question — what visual treatment should the CCN receive?**
>
> **A.** Document the current implementation: CCN gets `scale(1.1)`, a warm background (`#ebe4da`), and a colored box-shadow derived from its entity type. Neighbour nodes (distance = 1) are slightly de-emphasised; distant nodes (distance > 1) are at 30% opacity.
>
> **B.** Define a richer CCN indicator: a subtle pulsing ring or glow around the node, plus the editor panel animating open from the CCN's screen position (which the code already does in [`DetailPanel.jsx`](my-react-flow-app/src/components/DetailPanel.jsx:126)). Document both.
>
> **C.** Specify that the CCN has no visual distinction on the canvas itself — the only indicator is the editor panel being open and showing that node's content. This avoids visual clutter in dense graphs.

---

### C-2 · Editor panel: when it appears, its layout, and how it relates to CCN — not specified (referenced lines 4, 39, 54) — CRITICAL

The spec references "the editor panel" many times but never introduces it. When does it appear? Where on screen? How wide? Can it be resized? What happens when no CCN is selected? The implementation in [`DetailPanel.jsx`](my-react-flow-app/src/components/DetailPanel.jsx:166) shows it's an overlay panel pinned to the left, taking ~50% of the viewport, but none of this is in the spec.

> **Question — should the editor panel be fully specified?**
>
> **A.** Add a dedicated section (e.g., §3) describing: the panel appears when a CCN is selected, slides in from the left, occupies ~50% of the viewport, is resizable via a drag-handle, and closes when the CCN is deselected or Escape is pressed. Include a wireframe sketch.
>
> **B.** Add a brief inline note: "The editor panel opens on CCN selection, anchored to the left, and can be resized. See implementation in DetailPanel for details." Keep the spec lightweight and rely on the code as the source of truth for layout.
>
> **C.** Specify it as a first-class design element with explicit breakpoints: at desktop widths (≥ 1024px) it's a side panel; at tablet widths (768–1023px) it overlays the full canvas; at mobile widths (< 768px) it replaces the canvas view entirely. Include panel-open/close animation timing.

---

### C-3 · TSM (Type Selector Menu): no design specification (lines 11, 26, 50) — HIGH IMPACT

The spec references TSM three times but never describes it. What does it look like? A dropdown? A modal? A popover anchored to the cursor? Is it searchable/filterable? Can it be navigated with arrow keys? What happens if the user dismisses it (Escape or click-away) — is the pending action cancelled?

> **Question — what level of TSM specification is needed?**
>
> **A.** Fully specify: TSM is a popover anchored to the trigger point (click position or handle position), shows all concept types as a vertical list with icons and type-coloured dots, supports keyboard arrow navigation and type-ahead filtering, and is dismissable with Escape (which cancels the pending node/edge creation).
>
> **B.** Specify only the behavioural contract: TSM shows all available concept types plus "UFC"; user must select one to proceed; Escape dismisses TSM and cancels creation; keyboard navigation is required. Leave visual design to the component library.
>
> **C.** Describe TSM as a reusable component with a contract: accepts a list of types, returns the selected type or `null` on dismiss. Spec its invocation points (edge-drop-to-empty, "Add Node" context-menu, "Create new..." from wiki autocomplete, double-click canvas if applicable) and what happens on `null` return for each invocation.

---

### C-4 · TSM dismissal: what happens to pending creation? (line 11) — HIGH IMPACT

When a user drags from a handle and drops on empty canvas, TSM appears. The spec describes what happens when the user selects a type, but not what happens when the user **dismisses** the TSM (Escape, click-away). Is the drag cancelled entirely? Is a temporary "ghost" node left? Does the edge disappear?

> **Question — what should happen when TSM is dismissed?**
>
> **A.** Dismiss = full cancellation. No node is created, no edge is created, the canvas returns to its pre-drag state. If a "ghost" preview was shown during dragging, it vanishes.
>
> **B.** Dismiss = create a UFC (Unidentified Flying Concept) node at the drop position, with "????" label in edit mode. This treats dismissal as "I don't know the type yet" rather than "I changed my mind."
>
> **C.** Dismiss = the drag is paused and a small "resume" affordance (a floating "+" badge) remains at the drop position for 10 seconds. The user can click it to re-open TSM. After 10 seconds it fades away and the drag is fully cancelled.

---

### C-5 · Edge direction: never stated as "directed," no arrowheads specified (line 22) — HIGH IMPACT

The context menu includes "Flip Direction" for edges, which implies edges are **directed**. But the spec never explicitly states this, never mentions arrowheads, and never specifies how direction is visually represented. The phrase "source and target" appears (lines 7, 11), further implying direction, but a developer without graph-tool experience might implement undirected edges.

> **Question — how should edge direction be specified?**
>
> **A.** Add an explicit statement: "All edges are directed. They are rendered with an arrowhead at the target end. 'Flip Direction' swaps source and target." Include a note on arrowhead style (filled triangle, open chevron, etc.).
>
> **B.** State that edges are directed, but arrowhead visibility is contextual: arrowheads appear on hover or when the edge is selected, and are hidden otherwise to reduce visual noise. "Flip Direction" swaps source/target.
>
> **C.** State that edges are directed, arrowheads are always visible, and the arrowhead style is determined by the edge's type (if edge types exist in the schema) or uses a default style. Also specify what "Flip Direction" does to the edge label — does it stay the same, or does it need reversal (e.g., "parent of" → "child of")?

---

### C-6 · Edge selection mechanics: how are edges selected? (lines 35, 61) — HIGH IMPACT

The shortcuts table says "Delete / Backspace → Delete selected node(s) or **edge(s)**." Line 61 says "Edges are never part of the selected set." These two can coexist if edges have a separate, single-selection mechanism, but the spec never describes how a user **selects** an edge. Click? The clickable region for an edge (a thin line) is notoriously hard to hit (Fitts's Law). React Flow requires explicit `interactionWidth` or edge components for click targets.

> **Question — how should edge selection work?**
>
> **A.** Edges are selected by clicking on them (React Flow default). Specify an `interactionWidth` of at least 20px for comfortable clicking. A selected edge gets a highlight colour. Only one edge can be selected at a time (separate from node selection). Backspace deletes the selected edge.
>
> **B.** Edges cannot be directly selected — they can only be interacted with via right-click (context menu) or double-click (edit label). Delete is available only via the context menu. Remove the "edge(s)" mention from the Backspace shortcut.
>
> **C.** Edges are selected by clicking, and the selection model is unified: clicking an edge deselects all nodes and selects that edge; clicking a node deselects all edges and selects that node. Shift-click can add edges to the selection set (revising line 61's "edges are never part of the selected set").

---

### C-7 · Node deletion cascade: what happens to edges, wiki links, and the unmentioned list? (line 25) — HIGH IMPACT

Line 25 says "Deleting a node requires no confirmation," but does not describe:
- Are all connected edges deleted? (Presumably yes, but unstated.)
- What happens to wiki links in other nodes that reference the deleted node? (Line 57 describes broken-link repair, suggesting links survive, but the connection to deletion isn't explicit.)
- Is the deleted node removed from the "unfinished" todo list?
- What happens if the deleted node is the CCN? Does the panel close?

> **Question — what should the deletion cascade look like?**
>
> **A.** Specify: (1) All connected edges are deleted. (2) Wiki links to the deleted node become "broken" per line 57's repair mechanism. (3) The node is removed from the todo list. (4) If the deleted node is the CCN, the editor panel closes and no CCN is selected.
>
> **B.** Same as A, but add: (5) A toast notification appears: "Deleted [node label] and N edges. Undo?" — even though undo is not yet implemented for graph ops, the toast serves as a confirmation receipt and can be wired up later.
>
> **C.** Same as A, but (2) is different: wiki links to the deleted node are automatically converted to plain text (the link text remains, but the hyperlink is removed), rather than leaving broken links that need repair.

---

### C-8 · Edge deletion effects on unmentioned list (line 54) — MEDIUM IMPACT

Line 54 specifies the "unmentioned list" — targets connected by edges but not mentioned via wiki links. The spec describes how items appear in and disappear from this list based on wiki-link creation/removal, but never addresses what happens when an **edge is deleted**. Since the edge *is* the relationship, deleting the edge should presumably remove the item from the unmentioned list — but should it also affect wiki links that reference the target?

> **Question — what happens to the unmentioned list and wiki links when an edge is deleted?**
>
> **A.** Deleting an edge removes its corresponding item from the unmentioned list. Existing wiki links to the target node are unaffected (they remain valid; the target node still exists).
>
> **B.** Deleting an edge removes the unmentioned-list item AND shows a notification: "Edge removed. Wiki link to [target] still exists in the text." This helps the user decide whether the wiki link is now orphaned.
>
> **C.** Deleting an edge removes the unmentioned-list item. If the source wiki text contains a link to the target and no other edge connects them, the wiki link gets a visual "⚠️ no relationship" indicator (not broken, but contextually orphaned).

---

### C-9 · No specification for "Change Type" (context menu, line 21) — MEDIUM IMPACT

The context menu offers "Change Type" for nodes, but the spec never describes the interaction. Does it show the TSM? What happens to the node's visual appearance, its schema-driven attributes, its wiki content? Changing type presumably changes the node's colour and required data fields.

> **Question — what should the "Change Type" flow be?**
>
> **A.** "Change Type" opens the TSM popover anchored to the node. Selecting a new type updates the node's `type_name`, visual colour, and schema-driven attributes immediately. Attributes that don't exist in the new type are hidden (but preserved in data in case of type-switch-back).
>
> **B.** "Change Type" opens TSM. On selection, a confirmation dialog appears: "Changing type from X to Y. Attributes [list] will be removed. Continue?" This prevents accidental data loss.
>
> **C.** "Change Type" opens TSM. On selection, the type changes immediately. Any attributes present in the old type but absent in the new type are moved to a "Custom Attributes" section at the bottom of the Data panel, rather than deleted.

---

### C-10 · No specification for "Flip Direction" (context menu, line 22) — MEDIUM IMPACT

"Flip Direction" for edges is listed but not described. Does the edge label stay the same? Is there a visual animation? What about edges whose semantics are directional (e.g., "parent of") — does the label need updating?

> **Question — what should "Flip Direction" do?**
>
> **A.** Swap source and target IDs. The label stays as-is. The arrowhead visually flips. No prompt or animation.
>
> **B.** Swap source and target IDs. Show a brief animation (the edge "rotates"). After flipping, the edge label enters edit mode so the user can update it if the direction changed the semantic meaning.
>
> **C.** Swap source and target IDs and show a toast: "Direction flipped. Does the label '[current label]' still make sense?" with an "Edit label" action button. The label does not auto-enter edit mode but the prompt nudges the user.

---

### C-11 · "Fit Map" and "Zoom to 100%" — no behaviour spec (line 20) — MEDIUM IMPACT

Both appear as context-menu options but are not described. "Fit Map" is presumably `fitView()` from React Flow. "Zoom to 100%" is `zoomTo(1)`. But: should "Fit Map" animate or snap? Should "Zoom to 100%" center on the CCN or the canvas center? What if the graph is empty?

> **Question — should zoom/fit behaviours be specified?**
>
> **A.** "Fit Map" calls `fitView()` with a smooth 500ms animation and 10% padding (matching the current implementation in [`FloatingButtonBar.jsx`](my-react-flow-app/src/components/FloatingButtonBar.jsx:28)). "Zoom to 100%" zooms to 1.0 centered on the CCN if one is selected, otherwise centered on the viewport center. Both animate.
>
> **B.** Specify both, and also add "Zoom to CCN" as a third option — separate from "Fit Map" — which zooms in/out to bring the CCN comfortably into view without fitting the entire graph.
>
> **C.** Keep the spec minimal: "Fit Map adjusts zoom and pan to show all nodes. Zoom to 100% resets zoom level to 1:1." Leave animation and centering as implementation details.

---

### C-12 · No canvas navigation specification (pan, zoom, scroll) — HIGH IMPACT

The spec never describes basic canvas navigation: How does the user pan? (Click-drag on empty canvas? Middle-mouse? Two-finger trackpad?) How does zooming work? (Scroll wheel? Pinch? Buttons?) React Flow has defaults, but these are often customised. Without specifying, the defaults might conflict with other interactions (e.g., click-drag on canvas for panning vs. Shift-drag for selection box — does plain drag pan or do nothing?).

> **Question — should canvas navigation be specified?**
>
> **A.** Add a section specifying: plain click-drag on empty canvas pans; scroll wheel zooms; pinch-to-zoom on trackpad; Shift+drag draws a selection box. This matches Figma/Miro conventions.
>
> **B.** Same as A, plus specify zoom limits (e.g., 10%–400%), a minimap toggle, and a "hand tool" mode (Space+drag for panning, like Figma). Also specify what happens when the user scrolls at the zoom limit.
>
> **C.** Rely on React Flow defaults and document only the deviations: "Canvas navigation uses React Flow defaults. Shift+drag overrides the default selection box to require Shift." No explicit zoom/pan spec needed.

---

### C-13 · No specification for multi-user conflict on edge creation (lines 5, 9) — MEDIUM IMPACT

Line 5 describes locking for node dragging via Y.js. Line 9: "Two nodes cannot have more than one edge between them." But what happens if two users simultaneously try to create the same edge? The locking mechanism covers dragging, but edge creation is a different operation. Y.js will merge the operations, potentially creating a duplicate edge that violates the constraint.

> **Question — how should concurrent edge creation be handled?**
>
> **A.** Edge creation is validated client-side before syncing: if an edge between source and target already exists, the creation is silently rejected with a brief toast: "An edge already exists between these nodes."
>
> **B.** Y.js-level deduplication: an `observe` handler on the edges map checks for duplicates after every remote update and removes the later-timestamped duplicate. The losing user sees their new edge disappear with a brief flash.
>
> **C.** Let the server (hocuspocus `onStoreDocument` or a Y.js `afterTransaction` hook) enforce uniqueness. If a duplicate is detected, it's removed from the Y.Doc before broadcast. Both clients receive the correction seamlessly.

---

### C-14 · No accessibility specification: keyboard, screen reader, ARIA (entire document) — HIGH IMPACT

The spec has no mention of:
- ARIA roles for nodes (`role="treeitem"`, `role="group"`?), edges, or the canvas
- Screen-reader announcements for state changes (node created, edge created, node deleted, CCN changed)
- Focus management beyond label editing (how does a keyboard-only user navigate between nodes?)
- Skip-to-content landmarks
- Colour-contrast requirements for node types, edge labels, or the "unplaced" yellow background

The existing code has a basic `aria-label` on nodes ([`CustomNode.jsx:85`](my-react-flow-app/src/components/CustomNode.jsx:85)), but no broader a11y strategy exists.

> **Question — what level of accessibility specification should be added?**
>
> **A.** Add a dedicated accessibility section covering: ARIA roles for the graph canvas (`role="application"`), nodes (`role="group"` with `aria-label`), and the editor panel; live-region announcements for graph mutations; keyboard navigation (arrow keys to move between nodes following edges, Enter to select as CCN, Tab to navigate UI panels); and colour-contrast targets (WCAG AA minimum).
>
> **B.** Defer full a11y specification but add "must-have" essentials inline: every interactive control needs a visible label or `aria-label`; all state changes (creation, deletion, selection) must be announced via `aria-live="polite"`; keyboard shortcuts must be operable without a mouse. A full a11y audit is planned separately.
>
> **C.** Create a separate `graph-editing-accessibility.md` spec that comprehensively addresses WCAG 2.2 AA compliance for the graph editor, and cross-reference it from the UX spec. This keeps the UX spec focused on visual/interaction design.

---

### C-15 · No touch/mobile input specification — MEDIUM IMPACT

The spec is entirely mouse-oriented: "hover," "double-click," "right-click," "drag from handle." None of these have mobile equivalents. Long-press for context menu? How do handles "appear on hover" when there's no hover? Is the graph editor intended to work on tablets?

> **Question — should touch/mobile be addressed?**
>
> **A.** Explicitly state the graph editor is **desktop-only** for now. Add a note: "Touch input is not supported in this version. Mobile users see a read-only view."
>
> **B.** Add touch equivalents inline: long-press = right-click; double-tap = double-click; handles are always visible on touch devices (no hover); two-finger drag = pan; pinch = zoom.
>
> **C.** Add a brief "responsive strategy" note: the editor is designed for ≥ 1024px viewports. Below that, the canvas is read-only and the editor panel becomes a full-screen overlay triggered by tapping a node.

---

### C-16 · No "unplaced" node lifecycle completion (line 50) — MEDIUM IMPACT

Line 50 says nodes created from `[[` wiki links are "unplaced" with a yellowish background and wobble animation, and they remain unplaced "as long as the user hasn't moved the node." But:
- Can another user move the unplaced node, and does that count?
- Is the unplaced visual state per-user or global (synced via Y.js)?
- What if the user uses "Fit Map" or a layout algorithm to rearrange — does that count as "moved"?

> **Question — how should the "unplaced" state be resolved?**
>
> **A.** "Unplaced" is a per-node boolean in the shared Y.js document. ANY user dragging the node clears it. Auto-layout algorithms also clear it. "Fit Map" does NOT clear it (it repositions but doesn't constitute intentional placement).
>
> **B.** "Unplaced" is a per-node flag. Only a **manual drag** by any user clears it. Auto-layout repositions the node but keeps it marked as unplaced (so the user still sees it needs intentional placement).
>
> **C.** "Unplaced" is a **per-user** visual flag (not synced). Each user sees newly created nodes as unplaced until they personally interact with them. This avoids one user's placement action clearing another user's visual cue.

---

### C-17 · No node sizing or auto-resize specification — MEDIUM IMPACT

The implementation in [`CustomNode.jsx:103`](my-react-flow-app/src/components/CustomNode.jsx:103) shows `min-w-[140px] max-w-[220px]`, but the spec says nothing about node dimensions. Can nodes resize based on label length? What happens with very long labels — truncation? Wrapping? Tooltip?

> **Question — how should node sizing behave?**
>
> **A.** Specify: nodes have a fixed width (e.g., 160px). Labels longer than the width are truncated with ellipsis. Full label is visible on hover (tooltip) and in the editor panel.
>
> **B.** Specify: nodes auto-size to fit their label text, with min-width 140px and max-width 220px. Labels exceeding max-width wrap to a second line (max 2 lines, then truncate with ellipsis).
>
> **C.** Specify: nodes have a fixed default size but can be manually resized by the user via drag-handles on the edges (similar to Miro sticky notes). The label wraps within the available space.

---

### C-18 · No edge label editing mechanics for existing edges (line 38 vs 7) — LOW IMPACT

Line 38 says "Double-click edge label → bring edge label in edit mode." But it doesn't specify:
- Where does the input appear? (Inline on the edge? A floating input at the edge midpoint?)
- What about very short edges where the label overlaps the nodes?
- Is there a minimum edge length required to show the label?
- What happens to the edge label during canvas pan/zoom while editing?

> **Question — should edge-label editing mechanics be detailed?**
>
> **A.** Specify: the edge label becomes an inline text input at the edge's midpoint. The input floats above the edge and does not move during pan/zoom (it's screen-anchored). Escape cancels; Enter commits. Clicking away commits.
>
> **B.** Specify: the edge label becomes an inline input that stays attached to the edge in world-space (moves with pan/zoom). For edges shorter than a threshold, the label appears in a floating popover instead.
>
> **C.** Consider this a low-priority implementation detail. Add only: "Edge labels are edited inline at the edge midpoint. Commit/cancel follows the same pattern as node labels."

---

### C-19 · No specification for "????" placeholder behaviour if not replaced — LOW IMPACT

"????" is used as the initial label for both new nodes and new edges. The spec never says what happens if the user commits "????" without changing it. Is "????" a valid label? Does it appear in the unfinished/todo list? Does it get flagged as incomplete?

> **Question — what should happen with uncommitted "????" labels?**
>
> **A.** "????" is treated as an empty/incomplete marker. Nodes or edges with "????" as their label appear in the "unfinished" todo list and display a visual "needs attention" indicator.
>
> **B.** "????" is a valid label (however unlikely). The node/edge validation logic does not care about the label content — it only tracks missing wiki articles and schema attributes. Leave "????" as-is.
>
> **C.** If the user presses Escape or clicks away without changing "????", the label reverts to empty/blank, which triggers a placeholder style (greyed-out "Untitled" text). Empty labels are flagged in the todo list.

---

### C-20 · No specification for what "Data" panel inputs are (line 39) — LOW IMPACT

Line 39 references "a input in the 'Data' panel" but the spec never defines what the Data panel is. The implementation has [`AttributeForm.jsx`](my-react-flow-app/src/components/AttributeForm.jsx:125) which shows schema-driven attribute fields inside the editor panel. This should be at least mentioned in the spec.

> **Question — should the Data panel be specified?**
>
> **A.** Add a section describing the Data panel as a collapsible section within the editor panel that displays schema-driven attributes (text fields, selects, checkboxes) for the current CCN. Changes auto-save on blur.
>
> **B.** Rename "Data panel" to "Attributes" or "Properties" in the spec (matching `AttributeForm`'s implementation naming) and add a one-liner describing it.
>
> **C.** Remove the "Data panel" reference from the Escape description — it's an implementation detail that doesn't need spec coverage. The Escape behaviour for panel inputs is already covered by the general panel-close rule.

---

## D. Paradigm Deviations

Deviations from conventional graph-editing paradigms that may confuse users familiar with Figma, Miro, draw.io, or similar tools.

---

### D-1 · No copy/paste for nodes or selections — NOTABLE DEVIATION

Every major graph-editing tool supports Ctrl+C / Ctrl+V for duplicating nodes. The spec has no mention of copy/paste. For a knowledge-graph tool, duplicating a "template" node is a common workflow.

> **Question — should copy/paste be addressed?**
>
> **A.** Add copy/paste to the spec: Ctrl+C copies selected nodes (without edges), Ctrl+V pastes them at an offset from the originals. Pasted nodes get new IDs, "????" labels, and empty wiki pages.
>
> **B.** Explicitly defer: "Copy/paste is not supported in this version" — listed alongside the undo/redo omission.
>
> **C.** Add a "Duplicate Node" option to the node context menu instead of full clipboard support. Duplicate creates a copy of the node at a slight offset with the same type and attributes but a new ID and empty wiki.

---

### D-2 · No keyboard-driven node navigation (arrow keys) — NOTABLE DEVIATION

In tools like draw.io or Lucidchart, arrow keys move selected nodes or navigate between them. The spec has no arrow-key behaviour. This severely limits keyboard-only usage.

> **Question — should arrow key behaviour be added?**
>
> **A.** Arrow keys move the selected node by a fixed increment (e.g., 10px; 1px with Shift held). This matches Figma/draw.io behaviour.
>
> **B.** Arrow keys navigate between nodes following edge connections (Up/Down = traverse edges, Left/Right = cycle siblings). This is more graph-semantics-aware than pixel-nudging.
>
> **C.** Defer arrow key behaviour. Focus on getting mouse-driven interactions right first. Add a note to the keyboard shortcuts section: "Arrow key support is planned for a future version."

---

*End of audit — 24 issues identified across 4 categories.*
