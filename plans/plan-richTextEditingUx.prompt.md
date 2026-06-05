# Plan: Rich Text Editing UX Implementation

Implement the full rich-text editing UX specified in `plans/rich-text-editing-UX.md` for the Lexical 0.45 wiki editor. The design doc has already resolved every decision (D-1 … D-10), so this plan executes those decisions across **7 independently testable phases**, each ordered to build on the previous. The riskiest, highest-leverage change (UUID-based `WikiLinkNode` with mandatory client/server schema parity) is sequenced early (Phase 3) before the link-creation flows that depend on it.

**Approach:** new features are added as Lexical plugins following the existing `WikiLinkColorPlugin` / `WikiLinkHoverPlugin` pattern, mounted in the plugin tree inside `MarkdownEditor.jsx`. New interactive UI gets `data-testid` hooks (the editor currently has none) so E2E can drive it via the existing `getByTestId('detail-panel').locator('[contenteditable="true"]')` pattern.

---

### Phase 1 — Foundation: keyboard & markdown shortcuts (no UI)

**Library decision — keyboard shortcuts.** Editor formatting shortcuts stay inside Lexical's command system (`KEY_DOWN_COMMAND` / `registerCommand`), NOT a `window`-level hotkey library — Lexical owns focus scoping, selection access, and `preventDefault`; a global hotkey lib would double-fire and can't read the Lexical selection. Cross-platform Ctrl↔Cmd is handled by a tiny in-repo util (one place for OS detection), and `react-hotkeys-hook` is *reserved for future app-level shortcuts only* (it is not added in this phase). `cmdk` is already installed (`^1.1.1`, used by the shadcn `Command` / Type Selector Menu) and is the basis for any future command-palette UX — not used for inline formatting.

1. New `src/utils/platform.js` — `IS_MAC` (via `navigator.platform`/`userAgent`), `MOD_KEY` (`'⌘'` | `'Ctrl'`), `isMod(event)` (true when the platform command modifier is held: `metaKey` on Mac, `ctrlKey` else), and `formatShortcut(...keys)` (`'⌘B'` on Mac, `'Ctrl+B'` on Windows/Linux). Single source of truth for platform-correct keys + labels; consumed by the plugin (this phase) and the floating-toolbar tooltips (Phase 2).
2. New `src/plugins/KeyboardShortcutPlugin.js` — register `KEY_DOWN_COMMAND` at `COMMAND_PRIORITY_BEFORE_NORMAL`, gating on `isMod(event)` so one binding works on both OSes: Mod+B (bold), Mod+I (italic), Ctrl/⌘+Shift+7/8 (numbered/bullet list). **No underline, no strikethrough** (D-2). Reserve Mod+K / Mod+Shift+K (wired later). Undo/redo stays on Y.js `UndoManager`.
	- **Implemented deviation:** Ctrl/⌘+Shift+9 is **not** implemented as a blockquote shortcut. It is not a strong cross-app convention (Notion often uses it for toggle lists), so it was removed after manual review. Blockquote remains a Phase 2 toolbar control unless a later UX decision adds a different shortcut (for example markdown `> `).
	- **Implemented deviation:** Ctrl/⌘+Shift+7 and Ctrl/⌘+Shift+8 are true toggles, not one-way commands. Plain selected paragraphs become ordered/bullet lists; selected items already in the matching list type are unwrapped back to paragraphs.
	- **Implemented deviation:** list toggling is implemented directly via Lexical list transforms rather than relying on `INSERT_ORDERED_LIST_COMMAND` / `INSERT_UNORDERED_LIST_COMMAND`, because this editor does not mount `ListPlugin` and those command handlers were not registered.
	- **Implemented deviation:** when selected list items are toggled off, only the selected matching list items are unwrapped. Adjacent list items keep their list styling; multi-paragraph selections remain selected after the toggle-off operation.
	- **Implemented deviation:** pressing Enter/Return on an empty ordered or unordered list item exits the list MS Word-style: only the current empty item becomes a paragraph, no extra empty item is created, previous/following list items preserve list styling, and the cursor stays in the new paragraph.
3. Enable `MarkdownShortcutPlugin` with a **lists-and-wikilinks-only** transformer subset (D-4), not full `TRANSFORMERS`.
	- **Implemented deviation:** persisted/seeded markdown import still uses the full markdown transformer set plus `WIKI_LINK`. Only the live `MarkdownShortcutPlugin` uses the restricted lists+wikilinks subset. This preserves existing rendered headings (for example `## Early Career`) while keeping live markdown shortcuts narrow.
4. Mount both in `MarkdownEditor.jsx`.

**Verify (e2e):** new `e2e/features/wiki-formatting-shortcuts.feature` — select text, press Mod+B (`FORMAT_MODIFIER_KEY` = darwin?Meta:Control), assert bold rendering; assert seeded markdown headings import as real headings; type `- ` → bullet list; type `1. ` → numbered list; assert Mod+Shift+7/8 create lists and toggle matching lists back to paragraphs; assert Mod+Shift+9 does not create a blockquote; assert Enter on empty list items exits the list without stripping neighboring list styling; assert multi-paragraph selections stay selected after list toggle-off. Run `npx bddgen && npx playwright test e2e/features/wiki-formatting-shortcuts.feature`.
**Verify (manual):** Open a node's wiki, select a word, press Ctrl/Cmd+B → bold (test on both OSes if possible). Type `- item` at line start → bullet. Type `1. item` → numbered. Select paragraphs and press Ctrl/Cmd+Shift+7 or 8 → list; press the same shortcut again → paragraphs remain selected. Press Enter on an empty list item → exit list while neighboring items remain lists. Confirm Ctrl+U and Ctrl/Cmd+Shift+9 do nothing.

### Phase 2 — Floating toolbar (bubble menu)
1. New `src/plugins/FloatingToolbarPlugin.jsx` — portal to `document.body`; show on non-collapsed selection, hide on collapse/blur/Escape/click-outside; position above with collision flip-below and 8px horizontal clamp; recalc on `selectionchange`/scroll/resize via `requestAnimationFrame`. `data-testid="wiki-floating-toolbar"`.
2. Buttons: Bold, Italic, Inline Code | Heading dropdown H1/H2/H3/Paragraph (D-1, `data-testid="wiki-heading-dropdown"`) | Bullet, Numbered, Blockquote | external-link 🔗 + wiki-link `[[` placeholders (wired in Phases 4–5). Active-state via `selection.hasFormat` / anchor-node ancestry; toggle-off reverts block to paragraph.
3. Suppress `WikiLinkHoverPlugin` popup while toolbar open / selection spans a link (§2.7).

**Verify (e2e):** `wiki-floating-toolbar.feature` — select text → toolbar visible; click Bold → `<strong>`; pick H2 → `<h2>`; collapse selection → toolbar hidden.
**Verify (manual):** Select text → toolbar fades in above; click each button and confirm formatting + active highlight; scroll panel and confirm repositioning; press Escape → toolbar closes.

### Phase 3 — `WikiLinkNode` v2: UUID targeting (hybrid, D-7 Option C) — *blocks Phases 4–6*
1. `src/nodes/WikiLinkNode.js` — add optional `__targetId` (store `concept_uuid`), keep `__target` as title; resolution prefers `targetId` then label fallback; self-heal title; render current title when `__displayText` is null.
2. `src/transformers/WikiLinkTransformer.js` — keep human-readable `[[display|targetTitle]]`; on import resolve title → `concept_uuid` via entities (lossy on dup titles, accepted).
3. **Mirror exactly** in `hocuspocus-server/src/lexical/wiki-link-node.js`, `wiki-link-transformer.js`, `wiki-serializer.js` — `exportJSON`/`importJSON` schema must match or collab desyncs.
4. Update `WikiLinkColorPlugin.js` to resolve by `targetId` first.

**Verify (e2e):** `wiki-link-uuid.feature` — create a link, rename the target node, assert the link still resolves/navigates and display text follows the new title. Plus the AGENTS.md serializer round-trip check in `hocuspocus-server`.
**Verify (manual):** Create `[[Jazz]]`, rename "Jazz" → "Jazz Music"; link text updates and still opens. Reload page; link persists.

### Phase 4 — Internal link autocomplete (`[[`, Ctrl+Shift+K, toolbar)
1. New `src/plugins/WikiLinkAutocompletePlugin.jsx` — floating portal menu, auto-focused search, client-side fuzzy match on entity `label` (D-9), exclude `"????"`, prefix-first ordering, type-color dot + title + type, arrow-nav, Enter/click. Testids: `wiki-link-autocomplete`, `-input`, `-item`.
2. On select: insert `WikiLinkNode` (`targetId`+`target`+`displayText`) atomically with child text (avoid empty-wrapper pruning in 0.45); select display text for instant retype. Coexist with raw-`]]` transformer path.
3. "Create new…" → open TSM (creation mode) via plumbed callback; `createEntityAndEdge` (edge CCN→new, `label_forward:'????'`, `is_unplaced:true`, SE of CCN); insert link to new concept; new node does **not** become CCN.

**Verify (e2e):** `wiki-link-autocomplete.feature` — type `[[ja`, assert filtered items; Enter → `WikiLinkNode`; "Create new…" → new node + edge in Y.js + link inserted.
**Verify (manual):** Type `[[`, search, pick a concept → colored link, text selected. Try Ctrl+Shift+K and the toolbar `[[` button. Use "Create new…" → node appears SE, edge created, link inserted.

### Phase 5 — External links (Ctrl+K) + link editing popover
1. Ctrl+K opens the Phase-4 picker which includes a **"Link to URL"** option (D-5 Option C); choosing it shows an inline URL input → wraps selection in `LinkNode`. URL validation: http(s)/mailto/bare-domain auto-`https`. Toolbar 🔗 uses the same URL flow.
2. New `src/plugins/LinkEditPlugin.jsx` — separate popover (D-6 Option B) when cursor rests inside a `LinkNode` or `WikiLinkNode`. External: editable URL, Open, Unlink. Internal: target chip (type color), Open (→ CCN), Change target (reopen autocomplete), Unlink. Suppressed when selection spans a link. `data-testid="wiki-link-edit-popover"`.

**Verify (e2e):** `wiki-external-link.feature` — Ctrl+K → URL option → input → `<a href>`; click into link → popover with Open/Unlink; Unlink removes link keeps text.
**Verify (manual):** Select text, Ctrl+K, choose URL, paste `example.com` → `https://example.com` link. Click an internal link → chip popover; click external → editable URL popover.

### Phase 6 — Broken / orphaned link detection + repair menu
1. New `src/plugins/WikiLinkStatusPlugin.js` — node transform sets `__linkStatus`: `broken` (target unresolved), `orphaned` (target exists but no CCN→target edge in `edgesDataAtom`), else `healthy`.
2. Visual via `data-link-status` on `.wiki-link` (extend `createDOM`/`updateDOM`): orphaned = colored strikethrough + ⚠️; broken = grey strikethrough + ⚠️ (status is runtime-only → **no hocuspocus change**).
3. Repair menu replaces navigation on click: broken → Create new entity (TSM) / Link to existing (autocomplete) / Remove link; orphaned → + Recreate relation (`createEdge` CCN→target `'????'`). `data-testid="wiki-link-repair-menu"`.

**Verify (e2e):** `wiki-broken-links.feature` — delete target node → link shows broken; delete connecting edge → orphaned; "Recreate relation" restores edge in Y.js.
**Verify (manual):** Create a link, delete its target → strikethrough+⚠️; click → repair menu; delete only the edge → orphaned; "Recreate relation" fixes it.

### Phase 7 — Unmentioned list ("Overige relaties") + click-to-insert
1. New `src/components/UnmentionedRelations.jsx` — compute edges touching CCN whose other concept has no `WikiLinkNode` in current text; render below the editor as a wrapping list of read-only link-styled chips (label = relation + target). Testids: `unmentioned-relations`, `unmentioned-relation-item`.
2. Click chip → popup "Insert in text" (insert `WikiLinkNode` at cursor) / "Go to …" (navigate→CCN) — D-8 click-to-insert (drag deferred). List updates as links are added/removed.

**Verify (e2e):** `wiki-unmentioned.feature` — node with an edge but no matching link shows the item; "Insert in text" adds the link and removes the item.
**Verify (manual):** Open a node with relations not mentioned in text → see "Overige relaties"; click an item → Insert in text / Go to. Confirm item disappears once linked.

---

**Relevant files**
- `my-react-flow-app/src/components/MarkdownEditor.jsx` — mount all new plugins; pass `entities`, CCN id, Y.js mutators, TSM-open callback; transformer subset.
- `my-react-flow-app/src/nodes/WikiLinkNode.js` — `__targetId`, `__linkStatus`, `data-link-status` DOM.
- `my-react-flow-app/src/transformers/WikiLinkTransformer.js` — UUID-aware import/export.
- `my-react-flow-app/src/plugins/WikiLinkColorPlugin.js` / `WikiLinkHoverPlugin.js` — resolve by id; suppress/route to repair menu.
- New plugins: `KeyboardShortcutPlugin.js`, `FloatingToolbarPlugin.jsx`, `WikiLinkAutocompletePlugin.jsx`, `LinkEditPlugin.jsx`, `WikiLinkStatusPlugin.js`; new component `UnmentionedRelations.jsx`.
- `my-react-flow-app/src/components/DetailPanel.jsx` / `App.jsx` — plumb TSM open + `createEntityAndEdge`/`createEdge` (from `useGraphYjsBinding`), render unmentioned list.
- `hocuspocus-server/src/lexical/{wiki-link-node,wiki-link-transformer,wiki-serializer}.js` — Phase 3 schema parity (mandatory).
- `my-react-flow-app/src/App.css` — toolbar, autocomplete, popover, broken-link, unmentioned styles.
- `my-react-flow-app/e2e/features/*.feature` + `e2e/steps/*.ts` — one feature per phase; reuse `common.steps.ts` helpers (`waitForWikiEditor`, `selectTextInWikiEditor`, `getEditorHtml`).

**Decisions** (from the design doc, already resolved)
- D-1 heading dropdown · D-2 no underline/strikethrough · D-4 markdown shortcuts limited to lists + wikilinks · D-5 Ctrl+K → internal picker with URL option · D-6 separate link popover · D-7 hybrid UUID targeting (title in markdown) · D-8 click-to-insert (drag deferred) · D-9 local client-side search.
- **Excluded:** images, tables, drag-to-insert, paste handling of `[[ ]]`/URLs, ARIA/accessibility polish, backlinks/analytics, mobile/touch.

**Further Considerations**
1. **E2E selector hooks** — the editor has no `data-testid` today. I've planned to add testids to all new UI (toolbar/autocomplete/popovers/repair/unmentioned). Confirm that adding testids is acceptable (Option A: add testids — recommended / Option B: rely on CSS classes + roles only).
2. **Single combined feature file vs. per-phase** — I planned one `.feature` per phase for incremental testability. Alternative: one consolidated `wiki-rich-text.feature`. Recommend per-phase.
3. **`@serial` routing** — `@serial` alone doesn't route to a serial project, but `workers: 1` already serializes everything, so default `chromium` project is fine for these features (no new Playwright project needed).
