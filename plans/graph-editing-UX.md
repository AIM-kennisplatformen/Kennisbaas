# Graph Editing UX Specification

---

## 1. General Editing Model

All editable text fields (node titles, edge labels, the concept title in the editor panel, wiki text) persist changes to the Y.js document **immediately** as the user types. There is no explicit "commit" or "save" action. To support revert-on-Escape, the client stores the field's value locally **at the moment the field receives keyboard focus**; this stored value is the revert target. Editing then propagates each keystroke to Y.js immediately. Consequently:

- **Enter / Return**: stops editing and keeps the current value (which is already persisted). The field exits edit mode. (Exception: in the concept title in the editor panel, Enter moves keyboard focus to the **start of the wiki page editor** instead of returning focus to the canvas — see §4.)
- **Tab**: stops editing, keeps the current value, and returns keyboard focus to the canvas. (Exception: during the initial edge-and-node creation flow, Tab moves focus from the edge label to the new node title — see §7.3.)
- **Escape**: reverts the field to the value stored when the field received keyboard focus, even if other users changed the value in the meantime. The field exits edit mode. This revert behaviour applies identically to node titles, edge labels, and the concept title. (Exception: see §4 for Escape behaviour inside the wiki text editor.)
- **Click away** (clicking outside the field): stops editing and keeps the current value.

Inline edit controls must not accidentally drag nodes or pan the canvas.

---

## 2. Terminology

- **Title**: the text displayed on a node. Used in the editor panel heading ("Concept Title") and the context menu ("Edit Title"). Referred to as "title" throughout this spec when discussing nodes.
- **Label**: the text displayed on an edge. Referred to as "label" throughout this spec when discussing edges.
- **"????"**: the initial placeholder for both new node titles and new edge labels. See §13 for special rules about "????" values.

---

## 3. Nodes & Edges

### 3.1 Node Titles

Both nodes and edges display editable text. Double-clicking on a node title turns it into a text input ("edit mode"), allowing the user to edit the title. Editing follows the General Editing Model (§1).

The concept title in the editor panel is also editable, and changes the node title. Changes are reflected immediately in the node title, and vice versa.

### 3.2 Node Sizing

Nodes have a fixed width. Titles auto-wrap to a second line. If the title exceeds two lines, it is truncated with an ellipsis. The full title is visible on hover (tooltip) and always visible in the editor panel.

### 3.3 Edge Labels

Double-clicking on an edge label turns it into a text input at the same position as the edge label. The input moves with pan and zoom. Editing follows the General Editing Model (§1).

### 3.4 Edge Direction

All edges are directed. They are rendered with an arrowhead at the target end. The arrowhead style is determined by the edge's type (if edge types exist in the schema) or uses a default style.

Edges have a `flipped_direction` boolean attribute (must be added to the database schema). When `flipped_direction` is `false` (default), the arrowhead points from source to target and the edge label reads in the normal direction. When `flipped_direction` is `true`, the arrowhead points from target to source and the edge label displays the **inverse label** (stored as a separate attribute in the database schema).

### 3.5 Constraints

- A node cannot have an edge pointing to itself.
- Two nodes cannot have more than one edge between them.

---

## 4. Keyboard Shortcuts


| Shortcut                | Action                                                          |
| ----------------------- | --------------------------------------------------------------- |
| Delete / Backspace      | Delete selected node(s) and their attached edges                |
| Double-click canvas     | Identical to right-click → "Add Node": create a UFC node at the click position, then show the TSM (see §8.1) |
| Double-click node title | Bring node title into edit mode                                 |
| Double-click edge label | Bring edge label into edit mode                                 |
| Escape                  | Context-dependent — see below                                   |


### 4.1 Escape Behaviour

Escape behaviour depends on the current focus context:


| Context                             | Escape action                                                         |
| ----------------------------------- | --------------------------------------------------------------------- |
| Node title in edit mode (on canvas) | Revert to value before editing started; exit edit mode                |
| Edge label in edit mode             | Revert to value before editing started; exit edit mode                |
| Wiki text editor (in editor panel)  | **Commit** current content and close the editor panel                 |
| Concept title (in editor panel)     | **Revert** to value before editing started and close the editor panel |
| Selected nodes (no edit active)     | Deselect all nodes                                                    |


> **Design note**: The wiki editor commits on Escape while the concept title reverts on Escape. This inconsistency was considered during the UX audit. The alternatives were judged to be worse, so this behaviour is kept intentionally and need not be revisited.

In the concept title field, **Enter** moves keyboard focus to the **start of the wiki page editor** (rather than returning focus to the canvas as it does for inline canvas edits). The revert-on-Escape behaviour of the concept title is identical to that of inline node-title and edge-label editing: on focus the value is stored locally, edits propagate to Y.js immediately, and Escape restores the stored value.

---

## 5. Currently Central Node (CCN)

### 5.1 How a Node Becomes CCN

A node becomes the CCN only when it is **clicked** with the mouse. The following do NOT make a node the CCN:

- Double-clicking the title (to edit it)
- Clicking on any UI affordance (buttons, icons) that appears when hovering over the node
- Shift-clicking the node (which adds it to the selection set instead)
- Selection via the selection box

### 5.2 CCN Visual Treatment

The CCN receives `scale(1.1)`, a warm background colour (`#ebe4da`), and a coloured box-shadow derived from its entity type. Neighbour nodes (distance = 1 edge from CCN) are slightly de-emphasised. Distant nodes (distance > 1) are rendered at 30% opacity (increasing to full opacity on hover).

---

## 6. Type Selector Menu (TSM)

The TSM is a **popover** anchored to the trigger point (click position or handle drop position). It displays all available concept types as a vertical list with icons and type-coloured dots, plus "UFC" (Unidentified Flying Concept) as an option.

- Supports keyboard arrow-key navigation and type-ahead filtering.
- **Escape** dismisses the TSM and selects **UFC** (the node is created as an Unidentified Flying Concept). Exception: when TSM is invoked via "Change Type" from the context menu, Escape cancels the type change entirely (see §8.2).
- The TSM is used in multiple contexts: edge-drop-to-empty-canvas (§7.2), "Add Node" context menu (§8.1), "Create new..." from wiki autocomplete (§9), and double-click canvas (§4).

---

## 7. Edge Creation

### 7.1 Connectable Handles

Nodes have connectable handles that appear on hover. Edge creation is initiated by dragging from a handle.

### 7.2 Drop on Existing Node

If the drag is stopped over another node (or a handle of another node), AND there is no edge between the source and target nodes already, a new edge is created. The edge label initially becomes "????", goes into edit mode, receives focus, and the entire "????" is selected so the user can type a new label.

### 7.3 Drop on Empty Canvas

If the drag is stopped on an empty area of the canvas, the TSM appears (§6). The user selects a concept type. A new node is created of the chosen type with title "????". An edge is created between the source and new target node with label "????".

Focus goes to the **edge label** (in edit mode, with "????" selected). During only this state (initial edge-and-node creation), pressing Tab moves keyboard focus to the "????" title of the new node, selecting the "????".

### 7.4 Focus Rules for Creation Flows

When a node and an edge are created at the same time, focus moves first to the **edge label**, and Tab moves it to the **node title**. When a node is created without an edge (e.g., "Add Node" from context menu, double-click canvas), focus goes directly to the **node title**. When an edge is created without a new node (drop on existing node), focus goes to the **edge label**.

---

## 8. Context Menu

A right-click context menu with target-dependent options:


| Right-click target  | Options                                       |
| ------------------- | --------------------------------------------- |
| Canvas (empty area) | "Add Node", "Fit Map", "Zoom to 100%"         |
| Node                | "Edit Title", "Change Type", "Delete Node"    |
| Edge                | "Edit Label", "Flip Direction", "Delete Edge" |


### 8.1 Add Node

Creates a node immediately as a **UFC** (Unidentified Flying Concept) at the click position, then shows the TSM anchored to that position so the user can optionally refine the type. Selecting a type in the TSM updates the new node's type; dismissing the TSM (Escape / click-away) leaves it as a UFC (per §6 and C-4). After the TSM resolves, keyboard focus goes to the node title ("????") in edit mode. (No edge is created in this flow, so focus goes directly to the node title per §7.4.)

A UFC is a valid, untyped node in the graph. There is no requirement that every node have a domain type; UFC nodes simply appear in the "unfinished" todo list (see §12).

Double-clicking on empty canvas (§4) is identical to this flow.

### 8.2 Change Type

Opens the TSM popover anchored to the node. Selecting a new type updates the node's `type_name`, visual colour, and schema-driven attributes immediately. Attributes that do not exist in the new type are hidden but preserved in data in case of a type-switch-back.

**Escape or click-away cancels the type change** — unlike other TSM invocations where Escape selects UFC, here it truly cancels.

### 8.3 Flip Direction

Toggles the `flipped_direction` attribute on the edge (see §3.4). When flipped, the arrowhead points to the source, and the edge displays the inverse label.

If the edge does not already have a value for the inverse label, the edge label enters edit mode so the user can provide the inverse label text.

### 8.4 Delete Node

Deleting a node requires no confirmation. The following cascade occurs:

1. All connected edges are deleted.
2. Wiki links in other nodes that reference the deleted node become "broken" per the repair mechanism in §10.
3. The node is removed from the "unfinished" todo list.
4. If the deleted node is the CCN, the editor panel closes and no CCN is selected.
5. A concept with broken wiki links is considered "unfinished" (see §12). Each broken link is itself added to the todo list.
6. A toast notification appears: "Deleted *[node title]* and N edges. Undo?". Undo for graph operations is not yet implemented (§17), so the toast initially serves as a confirmation receipt; the "Undo" action can be wired up later.

### 8.5 Delete Edge

Deleting an edge:

1. Removes the corresponding item from the unmentioned list (§11).
2. Wiki links (hyperlinks) in the source's wiki text that target the edge's target node become "broken" and stop working. The repair menu (§10) gains an additional option: **"Recreate relation"**, which recreates the deleted edge.

### 8.6 Fit Map

Adjusts zoom and pan to show all nodes, with a smooth animation. (Already implemented.)

### 8.7 Zoom to 100%

Resets zoom level to 1:1, centred on the CCN in the middle of the available graph area. Uses a smooth animation similar to Fit Map.

---

## 9. Wiki Editor & Links

When a user types `[[` in the wiki editor, the system:

- Shows an autocomplete menu that fuzzy-matches concept titles.
- If the user selects an autocomplete option, the wiki link is created, but its text (initially the concept title) gets selected, allowing the user to quickly change the link text.
- The bottom autocomplete option is "create new...", which becomes the only option left when the user has typed `]]`.
- The "create new..." option shows TSM, then creates a new concept node on the canvas (with the entered text as initial title) and an edge with "????" as initial label. The new node is placed some distance from the CCN, to the south-east of the CCN (unless the CCN is close to the bottom or right edge of the viewport, in which case SW or NE positions are chosen).

When a new node is created, it gets an empty wiki page, and the node appears in the "unfinished" todo list. The new node **does not** become the CCN.

---

## 10. Broken Wiki Links

When a wiki link targets a deleted entity, or when an edge between the source and target has been deleted, the link shows **strikethrough + ⚠️** and stops functioning as a hyperlink.

Clicking a broken link shows a repair menu:

- **"Create new entity"** — creates a new node and edge
- **"Link to existing concept"** — shows a search field to select an existing node
- **"Recreate relation"** — recreates the deleted edge (only shown when the target node still exists but the edge was deleted)
- **"Remove link"** — removes the hyperlink markup only; the link text remains as plain text

A concept that has broken wiki links in its wiki text is considered **unfinished** (see §12).

---

## 11. Unmentioned List

When an edge is created but the source wiki text does not contain a hyperlink to the target, the target appears in a colour-coded (horizontal, wrapping) list underneath the concept title in the editor panel — the "unmentioned list."

Items display: `<edge label> <target concept title>`.

- Users can **drag** a relation from this list into the wiki text to create a `[[wiki link]]`.
- A click on one of these list items acts the same as a click on a hyperlink in the wiki text.
- If the user creates a hyperlink to the target in the wiki text by other means, the corresponding item in the unmentioned list is removed.
- If the user removes a hyperlink from the wiki text, and the text contains no other hyperlinks to the same target, the target gets added to the unmentioned list.

---

## 12. Unfinished Nodes & Todo List

A node is considered "unfinished" if any of the following are true:

- Its title is "????" or empty
- Its type is UFC (Unidentified Flying Concept)
- Schema-needed attributes are not filled in
- It has no wiki article yet
- Its wiki text contains **broken links** (to deleted entities or deleted edges)

Unfinished nodes appear in the "unfinished" todo list panel. The specific reasons a node is unfinished are shown both in the todo panel and beneath the concept title in the editor panel.

---

## 13. The "????" Placeholder

- "????" is used as the initial placeholder for both new node titles and new edge labels.
- "????" is the **only** title/label value that can appear more than once in the graph. All other titles/labels are expected to be unique (though not enforced at the database level).
- Nodes with the title "????" **cannot** be selected when creating a wiki hyperlink (they are excluded from the autocomplete menu).
- Empty titles/labels and "????" titles/labels are flagged in the todo list as requiring attention.

---

## 14. Selection

### 14.1 Selection Box

If the user starts a mouse drag with the **Shift key** pressed on an empty spot on the canvas, a selection box is drawn. All nodes that overlap this box become "selected." Selected nodes do not become the CCN, but the CCN may or may not be among the selected nodes.

- **Backspace / Delete** removes all selected nodes and their attached edges.
- Dragging one of the selected nodes moves them all.
- Selected nodes become deselected if: a node (selected or not) is clicked, or the canvas background is clicked, or Escape is pressed.

### 14.2 Shift-Click

Holding Shift while clicking a node does not make it the CCN but adds it to the set of selected nodes. If the selection set was empty, the CCN and the newly Shift-clicked node become the selected set.

### 14.3 Edges and Selection

Edges cannot be selected. Edges can only be interacted with via right-click (context menu) or double-click (edit label). Editing an edge label does not change the node selection set.

---

## 15. Unplaced Nodes

Nodes created via the wiki editor's "create new..." flow (§9) receive an initial position but are considered "unplaced" as long as no user has **manually dragged** the node.

Unplaced nodes get:

- A yellowish background colour
- A box shadow suggesting they are floating higher than other nodes
- A subtle wobble animation

The "unplaced" flag is a per-node boolean stored in the shared Y.js document. It is cleared when **any user** manually drags the node. The following do **not** clear the unplaced flag:

- Panning the canvas
- Zooming
- "Fit Map"
- Auto-layout algorithms (they reposition the node but keep it marked as unplaced)

---

## 16. Collaborative Editing

### 16.1 Node Drag Locking

If a user starts dragging a node, the client tries to acquire a lock on the node, disallowing other users from dragging it. The lock expires when the drag stops. If multiple users try to acquire a lock at the same time, Y.js creates and broadcasts consensus. Dragging can start optimistically (assuming the lock is granted) and gets interrupted (with the node reverting position) when the lock is lost to another user.

### 16.2 Concurrent Edge Creation

Two users may simultaneously try to create an edge between the same pair of nodes. Since only one edge is allowed between any two nodes (§3.5), uniqueness is enforced **server-side**: the hocuspocus server (e.g. in an `onStoreDocument` handler or a Y.js `afterTransaction` hook) detects duplicate edges between the same source/target pair and removes the later-timestamped duplicate from the Y.Doc before broadcasting. Both clients then receive the correction seamlessly. The losing user sees their new edge disappear with a brief visual indication.

---

## 17. Deferred Items

The following features and specifications are acknowledged as needed but are deferred to a later design and implementation phase:

- **Undo/redo for graph operations** — Y.js has `Y.UndoManager` and Lexical uses it for text, but graph-level undo is not yet designed.
- **Accessibility** — ARIA roles, screen reader announcements, keyboard-only node navigation, colour-contrast compliance (WCAG), and focus management beyond label editing.
- **Touch / mobile input** — Long-press for context menu, handle visibility without hover, mobile-responsive layout, and read-only mobile views.
- **Copy / paste** — Ctrl+C / Ctrl+V for duplicating nodes, selections, or graph fragments.
- **Keyboard-driven node navigation** — Arrow keys for moving or navigating between nodes.
- **Canvas navigation specification** — Pan, zoom, scroll behaviour, zoom limits, minimap. (Currently relying on React Flow defaults.)