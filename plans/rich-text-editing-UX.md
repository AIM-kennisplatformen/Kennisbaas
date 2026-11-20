# Rich Text Editing UX — Design Proposal

> **Status:** Design exploration — not a final spec  
> **Date:** 2026-04-12  
> **Scope:** Wiki text editor formatting, floating toolbar, internal linking, keyboard shortcuts  
> **Out of scope:** Images, tables, collaborative conflict resolution UI, mobile/touch

---

## Table of Contents

1. [Current State Analysis](#1-current-state-analysis)
2. [Floating Toolbar — Bubble Menu](#2-floating-toolbar--bubble-menu)
3. [Formatting Controls](#3-formatting-controls)
4. [Keyboard Shortcuts](#4-keyboard-shortcuts)
5. [Markdown Input Shortcuts](#5-markdown-input-shortcuts)
6. [Internal Linking — Deep Design](#6-internal-linking--deep-design)
7. [External Links](#7-external-links)
8. [Link Information Model](#8-link-information-model)
9. [Broken & Ambiguous Links](#9-broken--ambiguous-links)
10. [Unmentioned List Integration](#10-unmentioned-list-integration)
11. [Architecture & Extensibility](#11-architecture--extensibility)
12. [Decision Log](#12-decision-log)

---

## 1. Current State Analysis

### 1.1 What Exists Today

The wiki editor is a Lexical 0.45 `RichTextPlugin` with Y.js V2 collaboration, embedded inside `DetailPanel` in the editor panel. The registered node types are:

| Node                        | Source               | Purpose                     |
| --------------------------- | -------------------- | --------------------------- |
| `HeadingNode`               | `@lexical/rich-text` | H1–H3 headings              |
| `ListNode` / `ListItemNode` | `@lexical/list`      | Bulleted and numbered lists |
| `QuoteNode`                 | `@lexical/rich-text` | Blockquotes                 |
| `CodeNode`                  | `@lexical/code`      | Code blocks / inline code   |
| `LinkNode`                  | `@lexical/link`      | External hyperlinks         |
| `WikiLinkNode`              | Custom `ElementNode` | Internal graph links        |

The editor theme in `MarkdownEditor.jsx` provides Tailwind classes for bold, italic, inline code, headings, lists, links, and code blocks. The `TRANSFORMERS_WITH_WIKI` array combines standard Lexical markdown transformers with the custom `WIKI_LINK` transformer.

### 1.2 What Does NOT Exist Yet

The following features are specified in `graph-editing-UX.md` but **not yet implemented**:

- **No floating toolbar / bubble menu** — there is no formatting UI. Users have no visual affordance for bold, italic, headings, etc.
- **No keyboard shortcuts for formatting** — Ctrl+B, Ctrl+I, etc. are not registered.
- **No autocomplete menu for `[[**` — the `WikiLinkTransformer` creates a `WikiLinkNode` only after the user types `]]`, with no fuzzy search or picker. The §9 autocomplete specification is unimplemented.
- **No broken link detection UI** — the §10 repair menu (strikethrough + ⚠️, create/relink/remove options) is unimplemented.
- **No Ctrl+K link insertion flow** — there is no UI for creating or editing hyperlinks via a keyboard shortcut or toolbar button.
- **No unmentioned list drag-to-insert** — §11 describes dragging from the unmentioned list into the wiki text, which is unimplemented.
- **No visual distinction between link types** — `WikiLinkNode` and `LinkNode` both exist in the node registry, but there is no toolbar UI that lets users create either one, and no UI that distinguishes them visually beyond the entity-type colouring applied by `WikiLinkColorPlugin`.

### 1.3 What the `WikiLinkNode` Currently Stores

From `WikiLinkNode.js`:

- `__target` — the concept title string (what to navigate to)
- `__displayText` — optional custom display text (if null, uses target)
- `__entityType` — resolved at runtime by `WikiLinkColorPlugin`
- `__color` — resolved hex colour for the entity type

**Critical observation:** Links reference nodes **by title**, not by UUID. This creates a fragility problem when nodes are renamed (see §9.4).

### 1.4 Gap Summary

| graph-editing-UX.md section    | Status            | Notes                              |
| ------------------------------ | ----------------- | ---------------------------------- |
| §9 `[[` autocomplete           | ❌ Not implemented | Only the raw transformer exists    |
| §9 "create new..." flow        | ❌ Not implemented | TSM + node creation from wiki      |
| §10 Broken link repair menu    | ❌ Not implemented | No strikethrough/⚠️ UI             |
| §10 "Recreate relation" option | ❌ Not implemented | Depends on edge deletion detection |
| §11 Unmentioned list           | ❌ Not implemented | No drag-to-insert                  |
| Formatting toolbar             | ❌ Not implemented | No UI for any formatting           |
| Keyboard shortcuts             | ❌ Not implemented | No Ctrl+B/I/K etc.                 |

---

## 2. Floating Toolbar — Bubble Menu

### 2.1 Design Philosophy

The editor surface should be **clean and distraction-free**. Rather than a persistent toolbar that consumes vertical space, a floating toolbar (bubble menu) appears **only when the user has selected text**. This follows the pattern used by Notion, Medium, and ProseMirror-based editors like Tiptap.

### 2.2 When It Appears

The bubble menu appears when **all** of the following are true:

- The editor has focus
- There is a non-collapsed text selection (at least one character selected)
- The selection is within a single editor instance (not spanning outside the editor DOM)

The bubble menu **disappears** when any of the following occur:

- The selection is collapsed (cursor with no selection)
- The editor loses focus
- The user presses Escape
- The user clicks outside the toolbar

### 2.3 Positioning Logic

The toolbar is positioned **above** the selection by default, horizontally centred on the selection midpoint.

**Collision handling:**

1. If the toolbar would overflow the **top** of the editor's scroll container, position it **below** the selection instead.
2. If the toolbar would overflow the **left or right** edge, clamp it horizontally so it stays within the editor panel bounds, with a minimum 8px margin from each edge.
3. The toolbar is rendered in a `React.createPortal` to `document.body` (matching the existing pattern in `WikiLinkHoverPlugin`) to avoid clipping by `overflow: hidden` ancestors.

**Position updates:**

- Recalculate on every `selectionchange` event, `scroll` event, and `resize` event.
- Use `requestAnimationFrame` for smooth repositioning during scroll.

### 2.4 Animation

- **Appear:** Fade in (opacity 0→1) + slight translate up (4px) over 120ms, using `ease-out`.
- **Disappear:** Immediate removal (no fade-out delay), to avoid stale positioning artefacts.
- Match the existing `wiki-link-hover-fade-in` keyframe aesthetic from `App.css`.

### 2.5 Visual Design

- Dark, semi-transparent background (`rgba(26, 26, 46, 0.96)`) — matching the existing `wiki-link-hover-popup` style for visual consistency.
- Rounded corners (6px), subtle box-shadow.
- Icon-only buttons with tooltips showing the label and keyboard shortcut.
- Active formatting states shown with a lighter background highlight on the button.
- Dividers between logical button groups (inline formatting | block formatting | links).

### 2.6 Toolbar Layout

```
┌──────────────────────────────────────────────────────────┐
│  B   I   S   </>  │  H▾  │  •   1.   "   │  🔗   [[      │
└──────────────────────────────────────────────────────────┘
 ─── inline ────────  head   ── blocks ────   ── links ───
```

Button groups, left to right:

1. **Inline formatting:** Bold, Italic, Strikethrough, Inline Code
2. **Heading selector:** Dropdown or toggle cycle (H1 / H2 / H3 / paragraph)
3. **Block formatting:** Bullet List, Numbered List, Blockquote, Indent/Dedent
4. **Links:** External Link (🔗), Internal Wiki Link (`[[`)

> **Decision D-1:** Should the heading control be a dropdown or a cycle toggle?  
> See [Decision Log §12](#d-1-heading-control-dropdown-vs-cycle-toggle).

### 2.7 Interaction with Existing Hover Popup

The `WikiLinkHoverPlugin` already shows a popup when hovering over a wiki link. The bubble menu and the hover popup must not conflict:

- If the user selects text that includes a wiki link, the **bubble menu** takes priority and the hover popup is suppressed.
- If the user hovers over a wiki link without selecting text, the **hover popup** appears as it does today.
- If the bubble menu is open and the user hovers over a wiki link in the selection, the hover popup does not appear.

---

## 3. Formatting Controls

### 3.1 Inline Formatting

| Control           | Lexical Command                        | Active State Detection                 | Notes                                               |
| ----------------- | -------------------------------------- | -------------------------------------- | --------------------------------------------------- |
| **Bold**          | `FORMAT_TEXT_COMMAND, 'bold'`          | `selection.hasFormat('bold')`          |                                                     |
| **Italic**        | `FORMAT_TEXT_COMMAND, 'italic'`        | `selection.hasFormat('italic')`        |                                                     |
| **Strikethrough** | `FORMAT_TEXT_COMMAND, 'strikethrough'` | `selection.hasFormat('strikethrough')` | Requires adding `strikethrough` to the editor theme |
| **Inline Code**   | `FORMAT_TEXT_COMMAND, 'code'`          | `selection.hasFormat('code')`          | Already themed in `createEditorTheme`               |
| **Text Color**    |                                        |                                        |                                                     |
|                   |                                        |                                        |                                                     |

**Strikethrough theme addition needed:** The current `createEditorTheme` function in `MarkdownEditor.jsx` does not include a `strikethrough` key under `text`. This must be added (e.g., `strikethrough: 'line-through text-gray-500'`).

### 3.2 Block Formatting

| Control                        | Method                                 | Active State Detection                                            |
| ------------------------------ | -------------------------------------- | ----------------------------------------------------------------- |
| **Heading (H1/H2/H3)**         | `$wrapNodes` with `$createHeadingNode` | Check if anchor node is inside a `HeadingNode` and read level     |
| **Bullet List**                | `INSERT_UNORDERED_LIST_COMMAND`        | Check if anchor is inside `ListNode` with `listType === 'bullet'` |
| **Numbered List**              | `INSERT_ORDERED_LIST_COMMAND`          | Check if anchor is inside `ListNode` with `listType === 'number'` |
| **Blockquote**                 | `$wrapNodes` with `$createQuoteNode`   | Check if anchor is inside `QuoteNode`                             |
| **Check List**                 |                                        |                                                                   |
| I**ndent / Dedent List items** |                                        |                                                                   |

**Toggle-off behaviour:** Clicking an already-active block format should revert the block to a plain paragraph. Clicking a different block format should convert from the current type to the new type (e.g., bullet list → numbered list, or heading → blockquote).

### 3.3 Disabled States

Formatting buttons should appear **disabled** (greyed out, non-interactive) when:

- The selection spans across incompatible node boundaries (e.g., across a code block)
- The cursor is inside a code block (where inline formatting is meaningless)

---

## 4. Keyboard Shortcuts

### 4.1 Shortcut Table

All shortcuts follow Microsoft Word / Microsoft Teams conventions. On macOS, `Ctrl` is replaced with `Cmd` (`⌘`).

| Shortcut                  | Action                    | Notes                                                                                         |
| ------------------------- | ------------------------- | --------------------------------------------------------------------------------------------- |
| `Ctrl+B`                  | Toggle bold               |                                                                                               |
| `Ctrl+I`                  | Toggle italic             |                                                                                               |
| `Ctrl+U`                  | Toggle underline          | **See Decision D-2** — underline is not in the toolbar but the shortcut may still be expected |
| `Ctrl+Shift+X`            | Toggle strikethrough      | Teams convention                                                                              |
| `Ctrl+E`                  | Toggle inline code        | VS Code / Slack convention; Teams uses `Ctrl+Shift+M`                                         |
| `Ctrl+Shift+7`            | Toggle numbered list      | Google Docs convention                                                                        |
| `Ctrl+Shift+8`            | Toggle bullet list        | Google Docs convention                                                                        |
| `Ctrl+Shift+9`            | Toggle blockquote         | Google Docs convention                                                                        |
| `Ctrl+K`                  | Insert/edit link          | See §6 and §7 for the link flow                                                               |
| `Ctrl+Shift+K`            | Insert internal wiki link | Dedicated shortcut for `[[` flow                                                              |
| `Ctrl+Z`                  | Undo                      | Provided by Lexical `HistoryPlugin` or Y.js `UndoManager`                                     |
| `Ctrl+Shift+Z` / `Ctrl+Y` | Redo                      | Same                                                                                          |

### 4.2 Implementation Approach

Register keyboard shortcuts via Lexical's command system:

```javascript
editor.registerCommand(
  KEY_DOWN_COMMAND,
  (event) => {
    if (isCtrlOrMeta(event) && event.key === 'b') {
      event.preventDefault();
      editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'bold');
      return true;
    }
    // ... other shortcuts
    return false;
  },
  COMMAND_PRIORITY_BEFORE_NORMAL,
);
```

Alternatively, use `FORMAT_TEXT_COMMAND` and `KEY_DOWN_COMMAND` listeners per-shortcut for better modularity.

> **0.45 note:** Prefer the `COMMAND_PRIORITY_BEFORE_*` family (added in Lexical
> v0.44.0, [#8375](https://github.com/facebook/lexical/pull/8375)) over the
> legacy `COMMAND_PRIORITY_HIGH` for new shortcut handlers. `BEFORE_*` listeners
> run most-recently-registered-first, ahead of the existing first-registered-first
> listeners at the same priority, which is almost always the desired behaviour
> when a shortcut must win over built-in command handlers.

### 4.3 Conflict Avoidance

The wiki editor lives inside a React Flow canvas app. Ensure that:

- When the Lexical editor has focus, keyboard shortcuts go to Lexical, not React Flow.
- When the editor does not have focus, Ctrl+B etc. do not accidentally format text.
- The existing canvas keyboard shortcuts (Delete, Escape, etc. from `graph-editing-UX.md` §4) are not intercepted by the editor when the editor has focus.

> **Decision D-3:** How to handle Escape inside the wiki editor when the bubble menu is open?  
> See [Decision Log §12](#d-3-escape-behaviour-with-bubble-menu).

---

## 5. Markdown Input Shortcuts

### 5.1 Overview

Lexical's `@lexical/markdown` package already provides markdown shortcut transformers. The current `TRANSFORMERS_WITH_WIKI` array includes the standard `TRANSFORMERS` plus the custom `WIKI_LINK` transformer. The standard transformers already support:

| Markdown syntax            | Result        | Trigger                |
| -------------------------- | ------------- | ---------------------- |
| `- ` or `* ` at line start | Bullet list   | Space after `-` or `*` |
| `1. ` at line start        | Numbered list | Space after `1.`       |
| `[[` text `]]`             | Wiki link     | Second `]]` (custom)   |

### 5.2 Evaluation

These transformers are already included in the `TRANSFORMERS` constant from `@lexical/markdown`. Enabling them requires importing `MarkdownShortcutPlugin`:

```jsx
import { MarkdownShortcutPlugin } from '@lexical/react/LexicalMarkdownShortcutPlugin';

// Inside the LexicalComposer:
<MarkdownShortcutPlugin transformers={TRANSFORMERS_WITH_WIKI} />
```

> **Decision D-4:** Should `MarkdownShortcutPlugin` be enabled?  
> See [Decision Log §12](#d-4-markdown-shortcuts-plugin).

### 5.3 Interaction Between `[[` Markdown Trigger and Autocomplete

Currently, the `WIKI_LINK` transformer converts `[[target]]` into a `WikiLinkNode` when the user types the closing `]]`. With the autocomplete menu (§6), the `[[` trigger should instead **open the autocomplete menu** rather than waiting for `]]`. This creates a conflict with the transformer:

- **With autocomplete enabled:** `[[` opens the menu. Selecting an item from the menu inserts a `WikiLinkNode` directly. The `]]` closure is unnecessary.
- **With raw `[[...]]` typing:** The transformer still works for users who type the full `[[target]]` without using the autocomplete.

These two paths must coexist. The recommended approach is:

1. `[[` triggers the autocomplete menu.
2. If the user selects an item from the menu, the `WikiLinkNode` is inserted and the autocomplete closes.
3. If the user dismisses the autocomplete (Escape) and continues typing `target]]`, the markdown transformer converts it to a `WikiLinkNode` as it does today.

> **0.45 note:** `registerRichText` now registers `NormalizeInlineElementsExtension`
> ([#8497](https://github.com/facebook/lexical/pull/8497)), which removes empty
> inline elements (e.g. a `LinkNode` or formatted `TextNode` wrapper with no
> children) from the tree. `WikiLinkNode` is an inline `ElementNode` with
> `canBeEmpty() { return false; }`, so this is aligned with our intent — but the
> autocomplete insertion sequence (§6.2.4: insert node, then select its display
> text) must never leave a transient *empty* wiki-link wrapper, or it will be
> pruned. Add an E2E assertion covering this insertion path. Also note that
> markdown shortcuts now fire on IME composition-committed triggers
> ([#8503](https://github.com/facebook/lexical/pull/8503)), so the `[[…]]`
> transformer path works correctly under non-Latin input methods.

---

## 6. Internal Linking — Deep Design

This is the highest-complexity area in the specification. Internal links connect the wiki text to the knowledge graph and create a bidirectional relationship between content and structure.

### 6.1 Entry Points for Creating an Internal Link

There are three ways a user should be able to create an internal wiki link:

| Entry Point             | Trigger                                       | When Available                |
| ----------------------- | --------------------------------------------- | ----------------------------- |
| `**[[` typing**         | Type `[[` in the editor                       | Always, in any text context   |
| **Ctrl+Shift+K**        | Keyboard shortcut                             | Always, when editor has focus |
| **Toolbar `[[` button** | Click the wiki link button in the bubble menu | When text is selected         |

All three entry points converge on the same **autocomplete menu** interaction, described below.

> **Decision D-5:** Should Ctrl+K create an internal link, an external link, or show a unified link picker?  
> See [Decision Log §12](#d-5-ctrlk-link-type).

### 6.2 Autocomplete Menu Behaviour

#### 6.2.1 Trigger and Appearance

When the autocomplete is triggered (via `[[`, Ctrl+Shift+K, or toolbar button):

1. A floating menu appears anchored below the cursor position (or below the selection, if text is selected).
2. The menu contains a search/filter input at the top (auto-focused).
3. Below the input, a scrollable list of matching concept titles appears.
4. At the bottom, a persistent "Create new..." option is always visible.

#### 6.2.2 Search Behaviour

- **Fuzzy matching** on concept titles, case-insensitive.
- Results are ordered by relevance (fuzzy score), with exact prefix matches ranked first.
- Concepts with the title `"????"` are **excluded** from results (per `graph-editing-UX.md` §13).
- The search runs against the local entity list available via the `entities` prop (from `allEntitiesAtom`), not a backend API call, to keep the interaction instantaneous.
- Each result item shows: entity type colour dot, entity title, entity type name in muted text.
- Maximum ~8 visible results before scrolling.

#### 6.2.3 Selection

- **Click** on a result item, or **Enter** when a result is highlighted, inserts a `WikiLinkNode`.
- **Arrow keys** navigate the result list (wrapping at top/bottom).
- The search input supports **type-ahead** — every keystroke refines the filter.

#### 6.2.4 Resulting Node

When a concept is selected from the autocomplete:

- A `WikiLinkNode` is inserted at the cursor position (or replaces the selected text).
- The node's `__target` is set to the concept's **title**.
- The node's `__displayText` is set to the concept's **title** (initially the same as target).
- The display text is **selected** after insertion, allowing the user to immediately type a different display text without affecting the link target.

This matches the behaviour specified in `graph-editing-UX.md` §9: "the wiki link is created, but its text (initially the concept title) gets selected, allowing the user to quickly change the link text."

#### 6.2.5 "Create new..." Flow

When the user selects "Create new..." from the autocomplete:

1. The TSM (Type Selector Menu) appears.
2. The user selects a concept type (or Escape selects UFC).
3. A new concept node is created on the canvas with the search text as its initial title.
4. An edge is created between the CCN (the concept whose wiki is being edited) and the new node, with label `"????"`.
5. A `WikiLinkNode` is inserted into the wiki text, targeting the new concept.
6. The new node is positioned near the CCN, to the south-east (per §9 placement rules).
7. The new node is marked as "unplaced" (per §15).
8. The new node does **not** become the CCN.

#### 6.2.6 Dismissal

- **Escape** dismisses the autocomplete without inserting a link. If triggered by `[[`, the typed `[[` characters remain in the text as plain text (the user can continue typing `target]]` to use the transformer path).
- **Click outside** the menu also dismisses it.
- **Backspace** through the `[[` trigger characters collapses and dismisses the menu.

### 6.3 Editing an Existing Internal Link

When the cursor is placed inside an existing `WikiLinkNode` (by clicking on it or arrowing into it):

1. The bubble menu transforms to show a **link editing bar** instead of the standard formatting buttons.
2. The link editing bar shows:
  - The target concept title (read-only, displayed as a chip/tag with type colour)
  - An "Open" button (navigates to the linked concept — makes it the CCN)
  - A "Change target" button (re-opens the autocomplete menu to pick a different target)
  - An "Unlink" button (removes the `WikiLinkNode`, leaving the display text as plain text)

This pattern is similar to how Google Docs and Notion handle link editing: when the cursor enters a link, a mini-popover shows the link details and edit/remove actions.

> **Decision D-6:** Should the link editing bar replace the bubble menu or appear as a separate popover?  
> See [Decision Log §12](#d-6-link-editing-bar-placement).

### 6.4 The Title-vs-UUID Problem

**Current situation:** `WikiLinkNode.__target` stores the concept **title** (a string like "Jazz" or "Miles Davis"). The `WikiLinkColorPlugin` resolves the title to an entity type using a case-insensitive lookup on `entities`. The `LinkClickPlugin` navigates by matching the title against node labels.

**Problem:** When a concept is renamed, all wiki links that target it by title will break — they will no longer match any concept. The schema document (`schema.md`) notes that wiki links "can reference entities by title (case-sensitive match) or by ID", but the current implementation only uses title.

**Proposed solution:** Use a **dual-reference model**: store both the UUID and the display-title in the `WikiLinkNode`.

```
WikiLinkNode v2:
  __targetId    : string (concept_uuid — stable, survives renames)
  __targetTitle : string (concept title at the time of link creation — for display fallback)
  __displayText : string | null (custom display text, if different from title)
  __entityType  : string | null (resolved at runtime)
  __color       : string | null (resolved at runtime)
```

Link resolution priority:

1. Look up `__targetId` in the entities map. If found, the link is healthy.
2. If `__targetId` resolves but the concept's current title differs from `__targetTitle`, update `__targetTitle` silently (the link self-heals on rename).
3. If `__targetId` does not resolve (concept was deleted), the link is broken.

**Display text behaviour:**

- If `__displayText` is null, the link renders the concept's **current title** (looked up from `__targetId` at render time). This means if the concept is renamed, wiki links with no custom display text automatically show the new name.
- If `__displayText` is non-null, the link renders the custom text regardless of the concept's current title.

> **Decision D-7:** Should we migrate WikiLinkNode to UUID-based targeting?  
> See [Decision Log §12](#d-7-title-vs-uuid-targeting).

### 6.5 Collaborative Considerations

Multiple users may be editing the same wiki article simultaneously via Y.js. When User A inserts a wiki link:

- The `WikiLinkNode` is synced to all connected clients via the Y.js binding.
- `WikiLinkColorPlugin` on each client independently resolves the entity type and colour.
- If User A creates a new concept via "Create new...", the new node and edge are created on the Y.js graph map and propagated to all clients.

**Potential conflict:** Two users simultaneously create wiki links via "Create new..." with the same title. This would create two separate concept nodes with identical titles. However, per §13, duplicate titles (other than `"????"`) are "expected to be unique (though not enforced at the database level)." This is acceptable as a rare edge case — the user can merge or rename later. **Decision: **This should be detectable in either clients or hocuspocus. Then the concepts should be renamed: "Concept (username)".

---

## 7. External Links

### 7.1 Entry Points

| Entry Point           | Trigger                                  | When Available                           |
| --------------------- | ---------------------------------------- | ---------------------------------------- |
| **Ctrl+K**            | Keyboard shortcut                        | When editor has focus (see Decision D-5) |
| **Toolbar 🔗 button** | Click the link button in the bubble menu | When text is selected                    |

### 7.2 Link Insertion Flow

When creating an external link:

1. A small inline input appears (anchored to the selection, similar to Notion's link popover).
2. The input is labelled "Paste or type a URL".
3. The user types or pastes a URL and presses Enter.
4. A `LinkNode` (from `@lexical/link`) wraps the selected text with the URL.
5. If no text was selected, the URL itself is used as the display text.

**URL validation:** Accept any string starting with `http://`, `https://`, `mailto:`, or a bare domain pattern (e.g., `example.com` — auto-prefix with `https://`). Do not validate beyond basic pattern matching.

### 7.3 Editing an Existing External Link

When the cursor is inside a `LinkNode`:

1. The link editing bar shows:
  - The URL as an editable input (user can modify it)
  - An "Open" button (opens the URL in a new browser tab)
  - An "Unlink" button (removes the `LinkNode`, keeping the text)

### 7.4 Visual Distinction Between Link Types

| Link Type                               | Visual Treatment                                                                                      |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Internal wiki link** (`WikiLinkNode`) | Entity-type colour text + subtle coloured background (current behaviour). Underline in entity colour. |
| **External link** (`LinkNode`)          | Standard blue text (`text-blue-600`) with underline on hover (current theme).                         |
| **Broken internal link**                | Strikethrough text + ⚠️ icon (per §10 of `graph-editing-UX.md`). Muted/grey colour.                   |

---

## 8. Link Information Model

### 8.1 Link Type Taxonomy

```
Link
├── InternalLink (WikiLinkNode)
│   ├── Healthy — target concept exists and edge exists
│   ├── Orphaned — target concept exists but edge was deleted
│   └── Broken — target concept was deleted
└── ExternalLink (LinkNode)
    └── Always rendered as-is (no validation of URL reachability)
```

### 8.2 Relationship Between Wiki Links and Graph Edges

Per `graph-editing-UX.md`, wiki links and graph edges have a **coupled but not identical** lifecycle:

- Creating a wiki link **does** automatically create a graph edge.
- Creating a graph edge does **not** automatically create a wiki link (but the target appears in the unmentioned list).
- Deleting a graph edge **breaks** wiki links that target the edge's target node (they show strikethrough + ⚠️).
- Deleting a concept node **breaks** all wiki links that target it.

This means a wiki link can't exist without an edge, but an edge can exist without a wiki link. The unmentioned list (§11) bridges this gap by showing edges that lack corresponding wiki links.

### 8.3 Edge Cases

| Scenario                                            | Behaviour                                                                                                                                                                                           |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Link to not-yet-created node**                    | Possible via "Create new..." — creates the node simultaneously. Users can create a dangling link to a nonexistent title. This results in a broken link that can be repaired.                        |
| **Circular references**                             | Node A links to Node B, and Node B links to Node A. Not possible (yet): this would mean two arrows between the same two nodes.                                                                      |
| **Self-reference**                                  | Node A's wiki text contains a link to Node A itself: Not possible (yet).                                                                                                                            |
| **Disambiguation (multiple nodes with same title)** | Currently not a problem because the autocomplete resolves to a specific entity by UUID (if Decision D-7 is adopted).                                                                                |
| **Link to a "????" node**                           | Prevented at link creation time — `"????"` nodes are excluded from the autocomplete. If a node is later renamed to `"????"`, existing links to its UUID remain healthy (with UUID-based targeting). |
| **Renamed concept**                                 | With UUID-based targeting: link self-heals; display text updates automatically if no custom display text was set. With title-based targeting: link breaks silently.                                 |
| **Concept type change**                             | The `WikiLinkColorPlugin` automatically updates the colour on the next transform cycle. No user action needed.                                                                                      |
| **Very long concept titles in autocomplete**        | Truncate with ellipsis after ~40 characters. Show full title on hover tooltip.                                                                                                                      |

---

## 9. Broken & Ambiguous Links

### 9.1 Detection

A wiki link is "broken" when:

1. **Target concept deleted:** The `__targetId` (or `__target` in title-based mode) cannot be resolved to any existing concept in the entities list.
2. **Edge deleted:** The target concept exists, but no edge connects the source concept (whose wiki this is) to the target concept. Per §10 of `graph-editing-UX.md`, this is a distinct kind of "broken."

Detection runs as a Lexical node transform (similar to `WikiLinkColorPlugin`): iterate all `WikiLinkNode` instances, check resolution status, and set a `__linkStatus` property (`'healthy'` | `'orphaned'` | `'broken'`).

### 9.2 Visual Treatment

| Status                       | Visual                                        | Behaviour on Click                         |
| ---------------------------- | --------------------------------------------- | ------------------------------------------ |
| **Healthy**                  | Entity-coloured text, subtle background       | Navigates to target concept (makes it CCN) |
| **Orphaned** (edge deleted)  | Entity-coloured strikethrough text + ⚠️ badge | Shows repair menu                          |
| **Broken** (concept deleted) | Grey/muted strikethrough text + ⚠️ badge      | Shows repair menu                          |

### 9.3 Repair Menu

When clicking a broken or orphaned link, instead of navigating, a popover menu appears with:

**For broken links (concept deleted):**

- **"Create new entity"** — create a new node (via TSM) with the link's display text as initial title, plus an edge to the CCN.
- **"Link to existing concept"** — re-open the autocomplete to pick a different target.
- **"Remove link"** — convert the `WikiLinkNode` to plain text.

**For orphaned links (edge deleted):**

- All the above options, plus:
- **"Recreate relation"** — recreate the deleted edge between the CCN and the target concept, with label `"????"`.

### 9.4 Rename Propagation

If UUID-based targeting is adopted (Decision D-7):

- When a concept is renamed, **no wiki links break**. Links with no custom display text automatically display the new title. Links with custom display text keep their display text unchanged.
- The `WikiLinkColorPlugin` (or a new `WikiLinkStatusPlugin`) detects the title change and updates `__targetTitle` on the node.

---

## 10. Unmentioned List Integration

### 10.1 Current Design (per graph-editing-UX.md §11)

The unmentioned list shows edge targets that have no corresponding wiki link in the source's wiki text. Items display as regular wiki links (not editable, display text = relationlabel + target name) in a horizontal, wrapping layout below a heading "Overige relaties" at the end of the wiki page.

### 10.2 Interaction with Links

- When the user creates a wiki link to a target that appears in the unmentioned list, that item is removed from the list.
- When the user removes a wiki link, and no other wiki links in the text target the same concept, that concept's edge item reappears in the unmentioned list.
- Clicking an unmentioned-list item shows a popup menu with options "Insert in text", "Go to ...".

---

## 11. Architecture & Extensibility

### 11.1 Plugin Structure

The bubble menu and all formatting features should be implemented as Lexical plugins, following the existing pattern (`WikiLinkColorPlugin`, `WikiLinkHoverPlugin`):

| Plugin                       | Responsibility                                                                                 |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| `FloatingToolbarPlugin`      | Detects text selection, renders and positions the bubble menu, handles button clicks           |
| `KeyboardShortcutPlugin`     | Registers Ctrl+B/I/K etc. via Lexical commands                                                 |
| `WikiLinkAutocompletePlugin` | Handles `[[` trigger detection, renders autocomplete menu, creates `WikiLinkNode` on selection |
| `LinkEditPlugin`             | Handles Ctrl+K external link flow, renders URL input popover                                   |
| `WikiLinkStatusPlugin`       | Detects broken/orphaned links, sets visual status, renders repair menu                         |
| `MarkdownShortcutPlugin`     | (Lexical built-in) Enables markdown input shortcuts                                            |

### 11.2 Node Registry Changes

| Change                                      | Details                                                                                                                |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `WikiLinkNode` v2                           | Add `__targetId`, `__targetTitle`, `__linkStatus` fields. Update `exportJSON` / `importJSON`. Update server-side copy. |
| No new node types needed for this iteration | Strikethrough is a format flag, not a node                                                                             |

### 11.3 Server-Side Parity

The `hocuspocus-server/src/lexical/wiki-link-node.js` must be updated in lockstep with the client-side `WikiLinkNode`. The `exportJSON` / `importJSON` schemas must match exactly, or collaboration will break.

### 11.4 Images and Tables — Future Extensibility

The current `EDITOR_NODES` array and plugin architecture make it straightforward to add:

- `ImageNode` (custom `DecoratorNode`) with an insert-image command
- `TableNode` / `TableRowNode` / `TableCellNode` from `@lexical/table`

No architectural decisions in this proposal preclude these additions. The bubble menu can be extended with additional button groups. The toolbar plugin should accept a configurable list of toolbar items to support this.

---

## 12. Decision Log

Each decision is framed with concrete options, arguments for and against, and a recommended direction.

---

### D-1: Heading Control — Dropdown vs Cycle Toggle

**Context:** The floating toolbar needs a heading control. Should it be a dropdown showing H1/H2/H3/Paragraph, or a cycle toggle that advances through the levels on each click?

**Option A: Dropdown**

- ✅ Clear — the user sees all options at once and picks the one they want.
- ✅ Follows Notion and Google Docs patterns.
- ✅ Can show the current level clearly (e.g., "H2" displayed on the button face).
- ❌ Adds a sub-menu to the toolbar, increasing interaction cost (two clicks: open dropdown + select level).
- ❌ More complex to implement — needs a popover anchored to a toolbar item within a popover.

**Option B: Cycle toggle**

- ✅ Single-click to change heading level. Very fast.
- ✅ Simpler implementation — one button, no nested popover.
- ❌ Non-discoverable — the user must click repeatedly to find the right level.
- ❌ How to return to paragraph? Would require cycling through H1 → H2 → H3 → Paragraph → H1.
- ❌ No precedent in mainstream editors.

**Option C: Segmented buttons (H1 | H2 | H3) with toggle-off**

- ✅ All levels visible at a glance. Clicking the active level toggles it off (back to paragraph).
- ✅ Fast — single click.
- ❌ Takes more horizontal space in the toolbar (three buttons instead of one).
- ❌ Unusual pattern — most editors use a dropdown.

**Decision:** Option A (dropdown). The horizontal space saving is worth the extra click, and the pattern is well-established.

---

### D-2: Underline Support

**Context:** Ctrl+U is a deeply ingrained shortcut that users expect to work. However, underline is generally considered bad practice in web content because it conflicts with the visual convention for hyperlinks.

**Option A: Support underline (Ctrl+U works, but no toolbar button)**

- ✅ Meets user expectations for the keyboard shortcut.
- ✅ Power users who want underline can access it.
- ❌ Underlined text next to wiki links may cause confusion.

**Option B: Ignore Ctrl+U entirely (no underline support)**

- ✅ Cleaner content model — no ambiguity with links.
- ❌ Users who press Ctrl+U and get nothing will be confused.

**Option C: Intercept Ctrl+U and show a brief tooltip explaining why underline is not supported**

- ✅ Educates the user without being disruptive.
- ❌ Over-engineering for a rare interaction.

**Decision:** Option B. Also remove support for strikethrough as a styling option (conflicts with broken links)

---

### D-3: Escape Behaviour With Bubble Menu

**Context:** Per `graph-editing-UX.md` §4.1, Escape in the wiki editor commits content and closes the editor panel. But if the bubble menu is open, Escape should probably close the bubble menu first, not the entire panel.

**Option A: Escape closes bubble menu first, then panel on second press**

- ✅ Progressive — Escape peels back one layer of UI at a time.
- ✅ Consistent with how modal dismissal works in most apps.
- ❌ Requires tracking bubble menu state to intercept Escape.

**Option B: Escape always closes the panel, ignoring the bubble menu**

- ✅ Simple — one Escape, one result.
- ❌ Unexpected — user may lose track of the bubble menu state.

**Option C: Bubble menu has no Escape handler — it dismisses on selection collapse only**

- ✅ Avoids the Escape routing problem entirely.
- ❌ Users expect Escape to dismiss floating UI.

**Decision:** Option A. Escape priority chain: autocomplete menu → bubble menu → editor panel. Each press closes the innermost open UI layer.

---

### D-4: Markdown Shortcuts Plugin

**Context:** Should the `MarkdownShortcutPlugin` from `@lexical/react` be enabled to allow typing `# `, `**text**`, etc.?

**Option A: Enable it**

- ✅ Provides the markdown input shortcuts table in §5 for free.
- ✅ Power users (developers, Markdown-familiar users) can format without touching the toolbar.
- ✅ Already part of the Lexical ecosystem — no custom code needed.
- ❌ May surprise non-technical users who type `#` or `*` for literal purposes.
- ❌ Interacts with the `[[` transformer — need to ensure no conflicts.

**Option B: Don't enable it — rely on toolbar and keyboard shortcuts only**

- ✅ No accidental formatting from literal characters.
- ❌ Loses a fast, keyboard-centric input method that many knowledge workers expect.

**Option C: Enable it but provide a user preference toggle**

- ✅ Best of both worlds.
- ❌ Adds UI complexity for a settings panel that doesn't exist yet.

**Decision:** Option B. Only lists (ordered & unordered) and wikilinks get such support.

---

### D-5: Ctrl+K Link Type

**Context:** Ctrl+K is the universal "insert link" shortcut. In this editor, there are two kinds of links: internal (wiki) and external (URL). What should Ctrl+K do?

**Option A: Ctrl+K opens a unified link picker (search bar that handles both types)**

- ✅ One shortcut for all links — simple mental model.
- ✅ The search input can disambiguate: if the user types a URL, create an external link; if they type a concept name, show internal link autocomplete results.
- ✅ Notion uses this exact pattern.
- ❌ More complex to implement — must detect URL vs. concept name in the same input.
- ❌ Ambiguity: what if a concept is named "[https://example.com](https://example.com)"?

**Option B: Ctrl+K for external links only, Ctrl+Shift+K for internal links**

- ✅ Unambiguous — each shortcut has one purpose.
- ✅ Simpler implementation — two separate flows.
- ❌ Less discoverable — users must learn two shortcuts.
- ❌ Users coming from Notion or Confluence will expect Ctrl+K to handle internal links too.

**Option C: Ctrl+K for internal links (since they are the primary use case), separate flow for external links**

- ✅ Optimises for the common case — this is a knowledge graph tool, so internal linking is the primary need.
- ❌ Breaks the universal convention that Ctrl+K = URL.
- ❌ External link creation becomes harder to discover.

**Decision:** Option C. But popop-menu for target selection can offer an URL option.

---

### D-6: Link Editing Bar Placement

**Context:** When the cursor is inside an existing link, how should the editing UI appear?

**Option A: Replace the bubble menu with a link-specific bar**

- ✅ Clean — only one floating element at a time.
- ✅ Avoids visual clutter.
- ❌ If the user selects a range that starts inside a link and extends beyond it, which bar should show?

**Option B: Show the link editing bar as a separate, smaller popover below the link**

- ✅ Independent of the bubble menu — both can coexist.
- ✅ Matches Google Docs and Notion patterns (cursor in link → mini popover appears).
- ❌ Two floating elements may overlap if the link is near the selection.

**Option C: Integrate link editing into the bubble menu as a secondary mode**

- ✅ One component with two visual modes — keeps the DOM simple.
- ✅ The bubble menu already handles positioning logic.
- ❌ Selecting text within a link now shows two competing states (formatting bar vs. link bar).

**Decision:** Option B. Show a small link popover whenever the cursor (collapsed or not) rests inside a link node. This popover is independent of the bubble menu. When text is selected across a link, the bubble menu appears (for formatting), and the link popover is suppressed. When the cursor is collapsed inside a link, only the link popover appears (since there is no selection, the bubble menu is hidden anyway). This avoids all conflict.

---

### D-7: Title-Based vs UUID-Based Targeting

**Context:** `WikiLinkNode` currently stores the target concept's title. Should it store the UUID instead?

**Option A: Migrate to UUID-based targeting**

- ✅ Links survive concept renames without breaking.
- ✅ Unambiguous — UUIDs are unique by definition.
- ✅ Links with no custom display text automatically reflect the current title.
- ✅ Aligns with the UUID-based identity model described in `ARCHITECTURE.md`.
- ❌ Breaking change to `WikiLinkNode` — requires migration of existing data.
- ❌ The markdown serialization (`[[text|target]]`) would need to encode UUIDs, making raw markdown less human-readable (e.g., `[[Jazz|a1b2c3d4-...]]`).
- ❌ The `WikiLinkTransformer` and its server-side copy must both be updated.
- ❌ The "Create new..." flow must generate the UUID before the node is persisted to TypeDB — this is already the case (UUIDv7 is client-generated).

**Option B: Keep title-based targeting**

- ✅ Human-readable markdown serialization.
- ✅ No migration needed.
- ✅ Simpler data model.
- ❌ Renames break links (the core problem).
- ❌ Ambiguous if two concepts share a title.
- ❌ Requires a separate "rename propagation" system to scan and update wiki texts — complex and error-prone in a collaborative environment.

**Option C: Hybrid — store UUID internally but serialize title in markdown**

- ✅ Best of both worlds: UUID for resolution, title for human-readability of persisted markdown.
- ✅ When importing markdown (e.g., loading from TypeDB), resolve title to UUID via lookup.
- ❌ Import is lossy if two concepts share a title. (very unlikely)
- ❌ Requires a resolution step on every markdown import (Hocuspocus `markdownToYDoc`).
- ❌ If the title changes between export and import, the import resolves to the new title, which is correct — but if the concept was deleted and a new one created with the old title, the import links to the wrong concept.

**Recommendation:** Option C (hybrid). Store UUID in the Lexical node for runtime resolution, but serialize as title in markdown for human readability and backwards compatibility. The `WikiLinkTransformer` export writes `[[displayText|targetTitle]]` (unchanged), and the import step resolves `targetTitle` to a UUID via the entities list. Add `__targetId` as an optional field — if present, it takes priority; if absent (legacy data), fall back to title matching.

**Decision: **Option C.

---

### D-8: Drag-to-Insert Scope

**Context:** `graph-editing-UX.md` §11 specifies dragging items from the unmentioned list into the wiki text. Should this be in scope for this iteration?

**Option A: Include drag-to-insert**

- ✅ Matches the spec exactly.
- ✅ A natural, discoverable interaction.
- ❌ Technically complex — requires Lexical drop handling, custom `DragEvent` processing, and position-to-node resolution.
- ❌ Cross-component drag (from the unmentioned list React component into the Lexical editor DOM) needs careful implementation.

**Option B: Defer drag-to-insert, implement click-to-insert**

- ✅ Much simpler to implement.
- ✅ Same functional outcome (wiki link is created for the unmentioned concept).
- ❌ Requires the editor cursor to be at the right position before clicking.

**Option C: Defer both — just show the unmentioned list as read-only for now**

- ✅ Simplest implementation.
- ❌ The unmentioned list has no interactive purpose beyond navigation.

**Decision:** Option B. Click-to-insert is a good compromise. When the user clicks an unmentioned-list item while the wiki editor has focus, insert a `WikiLinkNode` at the cursor position. Add a tooltip explaining this behaviour. Drag-to-insert can be added in a future iteration.

---

### D-9: Autocomplete Data Source — Local vs. Backend

**Context:** The autocomplete for `[[` needs to search concept titles. Should it search the local Jotai/Y.js entity list or make a backend API call?

**Option A: Local search only (entities from `allEntitiesAtom`)**

- ✅ Instant — no network latency.
- ✅ Works offline / when backend is slow.
- ✅ All concepts for the current team are already in the Y.js document.
- ❌ If the entity list is very large (thousands of concepts), fuzzy search on every keystroke could be slow. **Option B: Backend search (API call with debounce)**

- ✅ Can handle very large datasets with server-side indexing.
- ✅ Could search across teams or provide relevance ranking.
- ❌ Network latency makes the autocomplete feel sluggish.
- ❌ Requires a new API endpoint.
- ❌ Doesn't work offline.

**Decision:** Option A. The entity list is already fully available in the client. For the expected dataset size (tens to low hundreds of concepts per team), client-side fuzzy search is instantaneous. If the dataset grows to thousands, a simple client-side index (e.g., pre-computed trigrams) can be added without changing the architecture.

---

### D-10: Toolbar Visibility in Unfinished States

**Context:** The wiki editor uses a handwritten font for "unfinished" concepts. Should the toolbar appear in all states?

**Option A: Toolbar appears whenever the editor is editable**

- ✅ Simple rule — if you can edit, you can format.
- ✅ Works for both finished and unfinished concepts.

**Option B: No toolbar for unfinished concepts (just show plain text editing)**

- ✅ Reinforces that unfinished concepts should be completed before polishing.
- ❌ Arbitrary — users may want to format while drafting.

**Decision:** Option A. The toolbar should appear for any editable content. The "unfinished" visual treatment (handwritten font) is independent of the formatting capabilities.

---

## Appendix A: Prior Art Survey

| Editor                   | Floating Toolbar                                       | Internal Links                                               | Link Editing                                                  |
| ------------------------ | ------------------------------------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------- |
| **Notion**               | Bubble menu on selection; slash commands for blocks    | `@` for mentions, `[[` for page links, Ctrl+K unified picker | Click link → mini popover with URL/page + edit/remove         |
| **Confluence**           | Fixed toolbar (not floating)                           | `[[` or Ctrl+K → page search autocomplete                    | Click link → inline edit popover                              |
| **Google Docs**          | Fixed toolbar                                          | No internal links                                            | Click link → mini popover with URL display + edit/remove/open |
| **Obsidian**             | No floating toolbar (keyboard/markdown only)           | `[[` → autocomplete with fuzzy search                        | No inline editing — must edit raw markdown                    |
| **Tiptap (ProseMirror)** | `BubbleMenu` component with selection-based visibility | Custom implementation via extensions                         | Custom node view with edit popover                            |
| **Lexical Playground**   | Fixed toolbar above editor                             | Not built-in                                                 | Link toolbar button → URL input                               |

**Key takeaway:** The Notion pattern (bubble menu + `[[` autocomplete + Ctrl+K unified picker + click-to-edit link popover) is the closest match to our requirements and is well-understood by knowledge workers.

---

## Appendix B: Files to Modify

| File                                                           | Changes                                                                                       |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `my-react-flow-app/src/components/MarkdownEditor.jsx`          | Add new plugins, update `EDITOR_NODES`, add `MarkdownShortcutPlugin`, add strikethrough theme |
| `my-react-flow-app/src/nodes/WikiLinkNode.js`                  | Add `__targetId`, `__targetTitle`, `__linkStatus` fields; update serialization                |
| `hocuspocus-server/src/lexical/wiki-link-node.js`              | Mirror `WikiLinkNode` changes                                                                 |
| `hocuspocus-server/src/lexical/wiki-link-transformer.js`       | Update transformer for UUID-aware serialization                                               |
| `my-react-flow-app/src/transformers/WikiLinkTransformer.js`    | Update transformer for UUID-aware serialization                                               |
| `my-react-flow-app/src/plugins/WikiLinkColorPlugin.js`         | Extend to also resolve link status (or create new `WikiLinkStatusPlugin`)                     |
| `my-react-flow-app/src/plugins/WikiLinkHoverPlugin.js`         | Coordinate with bubble menu visibility                                                        |
| `my-react-flow-app/src/App.css`                                | Add floating toolbar styles, broken link styles, autocomplete styles                          |
| **New files:**                                                 |                                                                                               |
| `my-react-flow-app/src/plugins/FloatingToolbarPlugin.jsx`      | Bubble menu component and positioning logic                                                   |
| `my-react-flow-app/src/plugins/KeyboardShortcutPlugin.js`      | Ctrl+B/I/K etc. registration                                                                  |
| `my-react-flow-app/src/plugins/WikiLinkAutocompletePlugin.jsx` | `[[` trigger, autocomplete menu, entity search                                                |
| `my-react-flow-app/src/plugins/LinkEditPlugin.jsx`             | Ctrl+K flow, URL input, link editing popover                                                  |
| `my-react-flow-app/src/plugins/WikiLinkStatusPlugin.js`        | Broken/orphaned link detection and status                                                     |

---

## Appendix C: Open Questions Not Covered

These items are acknowledged but not addressed in this proposal:

1. **Undo/redo for link operations** *(resolved by [ADR-0007](../docs/adr/0007-collaborative-undo.md): no. Wiki Ctrl+Z removes the whole link, because link completion joins the step that typed `[[`; the new concept and arrow are a separate graph step, undone from the canvas. The two histories are not linked.)* — Creating a wiki link via "Create new..." creates both a link node and a graph node+edge. Should Ctrl+Z undo both? This touches the Y.js UndoManager scope question deferred in `graph-editing-UX.md` §17. *(0.45 note: undo/redo here is delegated to the Y.js `UndoManager`, not Lexical's history. If undo/redo buttons are ever added to the bubble menu via Lexical's `HistoryExtension`, it now exposes `canUndo`/`canRedo` as `ReadonlySignal`s ([#8465](https://github.com/facebook/lexical/pull/8465)) and a `maxDepth` option ([#8537](https://github.com/facebook/lexical/pull/8537)), so buttons can subscribe directly rather than polling `historyState`.)*
2. **Paste handling** — When pasting text containing `[[wiki links]]`, should the transformer convert them to `WikiLinkNode` instances? When pasting a URL, should it auto-create a `LinkNode`?
3. **Accessibility** — ARIA roles for the floating toolbar, keyboard navigation within the toolbar, screen reader announcements for formatting changes. Deferred per `graph-editing-UX.md` §17.
4. **Performance with many links** — If a wiki article contains dozens of wiki links, how does `WikiLinkColorPlugin` + `WikiLinkStatusPlugin` perform? Node transforms run per-node on every edit — may need batching. *(0.45 note: Lexical now ships an infinite-recursion guard for update listeners and transforms ([#8542](https://github.com/facebook/lexical/pull/8542)) that throws a descriptive error after a configurable number of nested updates, instead of hanging the tab. This de-risks the transform-heavy `WikiLinkColorPlugin`/`WikiLinkStatusPlugin` design — a self-retriggering transform now fails loudly rather than silently freezing the editor. The hand-rolled recursive `getChildren()` walk can also use `$createChildrenArray` / `$isLexicalNode`, now exported from core `lexical`.)*
5. **Link analytics / backlinks** — Showing "which other concepts link to this one" as a feature in the editor panel. Not in scope but the UUID-based link model enables this.
