# Collaborative Editing Implementation Plan v2

## Overview

This plan reorganizes the original collaborative editing implementation into **smaller, incremental phases**. Each phase produces a **runnable application** with **specified acceptance tests**.

**Key Principles:**
1. Each phase builds on the previous phase's working state
2. No phase breaks existing functionality
3. All phases have explicit, testable acceptance criteria
4. Backend and frontend advance in lockstep

---

## Technology Stack (unchanged)

| Component | Technology | Purpose |
|-----------|------------|---------|
| CRDT Library | Y.js | Conflict-free replicated data types |
| Collaboration Server | Hocuspocus (Tiptap) | WebSocket server with auth, persistence hooks |
| State Management | Jotai (existing) | Fine-grained reactive atoms, ideal for Y.js sync |
| Graph Editor | @xyflow/react (existing) | Node/edge visualization and editing |
| Text Editor | Lexical (existing) | Rich text wiki editing |
| Lexical-Yjs Binding | @lexical/yjs | Sync Lexical state with Y.js |
| Database | TypeDB (existing) | Persistent graph storage |
| LLM Service | Self-hosted Nebius | Edge label generation |
| Containerization | Docker | Hocuspocus deployment |

---

## Phase 0: Local Y.js Integration (No Server) ✅ COMPLETE

### Goal
Integrate Y.js into the React app **without any server**. Y.js state syncs with Jotai atoms locally. This validates the Jotai↔Y.js binding architecture before adding network complexity.

### Changes
1. Install Y.js dependencies: `yjs`
2. Create `src/yjs/ydoc.js` - singleton Y.Doc instance
3. Create `src/hooks/useGraphYjsBinding.js` - bidirectional sync with Jotai
4. Export `jotaiStore` from `main.jsx` for Y.js observer access
5. Wire entity CRUD operations through Y.js instead of direct Jotai writes

### File Structure
```
src/
├── yjs/
│   └── ydoc.js                   # Y.Doc singleton + Y.Map/Y.Array getters
├── hooks/
│   └── useGraphYjsBinding.js     # Jotai ↔ Y.js sync
└── main.jsx                      # Export jotaiStore
```

### Y.Doc Structure
```javascript
const ydoc = new Y.Doc()
const entitiesMap = ydoc.getMap('entities')      // { [id]: entityData }
const entityIdsArray = ydoc.getArray('entityIds') // [id1, id2, ...]
const edgesMap = ydoc.getMap('edges')            // { [id]: edgeData }
```

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P0-1 | App starts without errors | Graph renders with existing data |
| P0-2 | Create a new entity via existing UI | Entity appears in graph, Y.js entitiesMap contains entity |
| P0-3 | Edit entity title in DetailPanel | Change persists, Y.js entitiesMap updated |
| P0-4 | Delete an entity | Entity removed from graph, Y.js entitiesMap and entityIdsArray updated |
| P0-5 | Drag a node to new position | Position persists, Y.js entitiesMap position field updated |
| P0-6 | Inspect Y.js state via console | `window.ydoc.getMap('entities').toJSON()` returns current entities |

### How to Test
```bash
npm run dev
# Open browser console
# Perform CRUD operations
# Run: window.ydoc.getMap('entities').toJSON()
# Verify Y.js state matches UI state
```

---

## Phase 1: Hocuspocus Server (Minimal)

### Goal
Deploy a **minimal Hocuspocus server** that accepts WebSocket connections and syncs Y.js documents. No authentication, no persistence (in-memory only). Frontend connects via `HocuspocusProvider`.

### Changes

**Backend:**
1. Create `hocuspocus-server/` directory
2. `package.json` with `@hocuspocus/server`
3. `src/index.js` - minimal server with CORS, no auth
4. `Dockerfile` for containerization

**Frontend:**
1. Install `@hocuspocus/provider`
2. Create `src/hooks/useYjsProvider.js` - manages HocuspocusProvider connection
3. Replace local Y.Doc with provider's document in `useGraphYjsBinding`

### File Structure
```
hocuspocus-server/
├── package.json
├── src/
│   └── index.js
└── Dockerfile

my-react-flow-app/src/
├── hooks/
│   ├── useYjsProvider.js         # NEW: Hocuspocus connection
│   └── useGraphYjsBinding.js     # MODIFIED: Use provider's ydoc
└── yjs/
    └── ydoc.js                   # DEPRECATED (provider manages doc)
```

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P1-1 | Hocuspocus server starts | `docker-compose up hocuspocus` succeeds, logs show "Listening on :1234" |
| P1-2 | Single client connects | Browser shows "connected" status, no console errors |
| P1-3 | Create entity in Client A | Entity appears in graph |
| P1-4 | Open second browser tab (Client B) | Client B sees same graph state as Client A |
| P1-5 | Create entity in Client A | Entity appears in Client B within 1 second |
| P1-6 | Drag node in Client B | Node moves in Client A within 1 second |
| P1-7 | Refresh both clients | All data lost (expected - no persistence yet) |

### How to Test
```bash
# Terminal 1
cd hocuspocus-server && npm start

# Terminal 2
cd my-react-flow-app && npm run dev

# Open http://localhost:5173 in two browser windows side-by-side
# Perform operations in one, observe sync in the other
```

---

## Phase 2: Persistence Layer (FastAPI + TypeDB)

### Goal
Add a **FastAPI backend** that handles TypeDB persistence. Hocuspocus calls FastAPI to load/save Y.Doc state. Data survives server restarts.

### Changes

**Backend:**
1. Create `backend/` FastAPI application
2. `app/main.py` - FastAPI entry point
3. `app/services/typedb.py` - TypeDB client wrapper
4. `app/routers/graph.py` - GET/PUT endpoints for Y.Doc binary

**Hocuspocus:**
1. Add `persistence.js` extension
2. `onLoadDocument`: Call `GET /graph/ydoc`
3. `onStoreDocument`: Call `PUT /graph/ydoc`

### Schema Migrations

The TypeDB schema will need the following additions during or after this phase. The `Arrow` model in `graph_base.py` already has `label_forward` and `label_backward`. The following are **new** attributes required by the graph-editing UX spec (`plans/graph-editing-UX.md`):

| Attribute | Type | Applied to | Purpose | UX spec reference |
|-----------|------|-----------|---------|-------------------|
| `flipped_direction` | boolean (default `false`) | Arrow | When `true`, arrowhead renders toward source and edge displays `label_backward` instead of `label_forward` | §3.4, §8.3 |
| `is_unplaced` | boolean (default `false`) | Concept | When `true`, node renders with "unplaced" visual treatment (yellowish bg, wobble). Cleared by manual drag. | §15 |

These attributes must be added to:
1. **TypeDB schema** — new attribute types, owned by `arrow` and `concept` respectively.
2. **TypeBridge model** (`graph_base.py`) — new fields on `Arrow` and `Concept`.
3. **Y.js document** — included in the entity/edge data maps so they sync across clients.
4. **API serialisation** — included in the graph read/write endpoints.

> **Note:** The exact timing of each migration depends on when the consuming feature is implemented (Phase 7 for `flipped_direction`, Phase 9 for `is_unplaced`). But the schema extension work should be scoped here so it can be done incrementally alongside persistence work.

### File Structure
```
backend/
├── Dockerfile
├── requirements.txt
├── app/
│   ├── main.py
│   ├── config.py
│   ├── routers/
│   │   └── graph.py              # GET/PUT /graph/ydoc
│   └── services/
│       └── typedb.py             # TypeDB client

hocuspocus-server/src/
├── index.js                      # MODIFIED: Add persistence extension
└── extensions/
    └── persistence.js            # NEW: FastAPI integration
```

### API Endpoints
```
GET  /graph/ydoc     → Returns Y.Doc binary (application/octet-stream)
PUT  /graph/ydoc     → Accepts Y.Doc binary, persists to TypeDB
```

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P2-1 | FastAPI server starts | `docker-compose up backend` succeeds, `/docs` shows Swagger UI |
| P2-2 | GET /graph/ydoc (empty) | Returns empty Y.Doc binary or 404 |
| P2-3 | Create entity, restart all containers | Entity persists after restart |
| P2-4 | Two clients sync via Hocuspocus | Real-time sync still works |
| P2-5 | Modify entity, restart Hocuspocus only | Data persists (FastAPI/TypeDB still running) |
| P2-6 | TypeDB Studio shows entity | Entity visible in TypeDB query |

### Docker Compose
```yaml
services:
  typedb:
    image: typedb/typedb:latest
    ports: ["1729:1729"]

  backend:
    build: ./backend
    ports: ["8000:8000"]
    depends_on: [typedb]

  hocuspocus:
    build: ./hocuspocus-server
    ports: ["1234:1234"]
    depends_on: [backend]
```

### How to Test
```bash
docker-compose up -d
# Create entities, edges in UI
docker-compose restart hocuspocus backend
# Refresh browser - data should persist
```

---

## Phase 3: Multi-Room Support (Team Isolation)

### Goal
Support **multiple Y.js rooms** (one per team). Each team has isolated graph data. Room name derived from URL path (`/team/:slug`).

### Changes

**Frontend:**
1. Add React Router with `/team/:slug` route
2. `useYjsProvider` uses `teamSlug` as room name
3. Update UI to show current team name

**Hocuspocus:**
1. Room name = `team-{slug}`
2. Persistence extension uses room name to determine TypeDB database

**Backend:**
1. TypeDB service creates database per team: `{slug}_kb`
2. Endpoints accept team slug: `GET /teams/{slug}/ydoc`

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P3-1 | Navigate to `/team/alpha` | Connects to room "team-alpha" |
| P3-2 | Create entity in Team Alpha | Entity visible only in Team Alpha |
| P3-3 | Open `/team/beta` in new tab | Empty graph (different team) |
| P3-4 | Create entity in Team Beta | Entity not visible in Team Alpha tab |
| P3-5 | Two users in Team Alpha see sync | Real-time sync within team |
| P3-6 | TypeDB has separate databases | `alpha_kb` and `beta_kb` exist |

### How to Test
```bash
# Open two browser windows:
# - http://localhost:5173/team/alpha
# - http://localhost:5173/team/beta
# Create entities in each, verify isolation
```

---

## Phase 4: Authentication (JWT)

### Goal
Add **simple authentication**. Users enter a display name and team, receive a JWT, and then enter the selected team graph. This phase is intentionally **lightweight identity**, not a hard security boundary yet. Hocuspocus validates JWTs before allowing connection so later presence and authorship features have a canonical user identity.

### Changes

**Backend:**
1. `app/routers/auth.py` - `POST /auth/login` (username + team → JWT)
2. `app/utils/auth.py` - JWT encode/decode helpers

**Hocuspocus:**
1. Add `auth.js` extension
2. `onAuthenticate`: Verify JWT with FastAPI

**Frontend:**
1. Create `AuthScreen.jsx` - name input + team selection
2. Store JWT in sessionStorage; remember last username + team in localStorage for form prefills
3. Pass token to `HocuspocusProvider`

### Discovery Refinements (2026-03-12)

**Scope / product intent**
- Phase 4 authentication is for **lightweight identity only**.
- The immediate goal is collaborator identification for presence and authorship, not strict team authorization.
- Hocuspocus should reject missing or invalid JWTs, but it does **not** need to enforce that the token's `team_slug` matches the requested room in this phase.

**User flow**
- If no JWT exists in sessionStorage, show a blocking login dialog before graph access.
- Login UI should stay minimal: one display-name field, one team field, one submit action.
- On successful submit, normalize the team to a URL-safe slug, navigate to `/team/{slug}`, then connect the collaborative provider.
- If a valid JWT already exists in sessionStorage for the current browser tab, skip the dialog and reconnect automatically on reload.

**Storage model**
- JWT lives in **sessionStorage** only.
- Remembered `username` and `team` live in **localStorage** so the login dialog can be prefilled later.
- Logout clears only the JWT/session state; remembered username and team stay available.

**Validation and error handling**
- Display name is required and trimmed.
- Team is required, trimmed, and normalized to a URL-safe slug before login and navigation.
- Invalid login input or failed login requests keep the user on the dialog with a clear inline error.
- Post-login Hocuspocus connection failures should also surface as inline errors while keeping graph access blocked.

**Token contents / verification**
- JWT should contain only the canonical `username` and normalized `team_slug` claims for this phase.
- JWT expiration should be long-lived enough for development convenience (for example 7 days), while sessionStorage naturally limits it to the current browser tab lifecycle.
- Hocuspocus should delegate JWT verification to FastAPI on each authentication attempt so token logic stays centralized.

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P4-1 | Visit app without JWT in sessionStorage | Blocking login dialog is shown before graph access |
| P4-2 | Login with name "Alice" and team "Alpha Team" | Receives JWT, stores JWT in sessionStorage, stores remembered name/team locally, normalizes team to `alpha-team`, redirects to `/team/alpha-team`, and enters the graph |
| P4-3 | Reload same browser tab with valid JWT in sessionStorage | Login dialog is skipped and the app reconnects automatically |
| P4-4 | Submit empty/invalid login input or login request fails | User stays on login dialog, sees inline error, and no Hocuspocus connection is attempted |
| P4-5 | Connect to Hocuspocus with valid token | Connection succeeds and graph becomes usable |
| P4-6 | Connect with invalid/missing token | Connection rejected and inline post-login error is shown with no graph access |
| P4-7 | Token includes identity claims | JWT payload contains canonical `username` and normalized `team_slug` claims |
| P4-8 | Logout after successful login | sessionStorage JWT removed, remembered username/team remain, and login dialog is shown prefilled |

### How to Test
```bash
# 1. Open app with empty sessionStorage - login dialog should block graph access
# 2. Enter display name and team, submit once, verify route normalizes to /team/{slug}
# 3. Open DevTools > Application > sessionStorage and localStorage
# 4. Verify JWT is in sessionStorage and remembered name/team are stored separately in localStorage
# 5. Reload the same tab - app should skip the dialog and reconnect automatically
# 6. Remove or corrupt the JWT and refresh - connection should fail or login should be required again
# 7. Logout - JWT should be cleared while remembered login fields stay prefilled
```

---

## Phase 5: User Presence (Awareness)

### Goal
Show **who is online** in each team. Display user avatars with colors. Each user gets a random color on connect.

### Changes

**Frontend:**
1. Create `UserPresence.jsx` - avatar bar component
2. Extend `useYjsProvider` to expose awareness state
3. Set local awareness: `{ user: { name, color } }`
4. Add presence bar to App header

### Discovery Refinements (2026-03-12)

**Color assignment**
- Colors are assigned randomly on connect from a curated palette of visually distinct colors.
- When assigning a color to a new user, the system should avoid colors already in use by other connected users in the same room to keep the palette distinctive.
- Colors are ephemeral awareness state — they do not persist across sessions and may change on reconnect.

**Awareness payload**
- The local awareness payload should be `{ user: { name, color } }` where `name` is the display name from auth and `color` is the randomly assigned hex color.
- No "self" marker or special treatment for the current user — all avatars look the same regardless of whether they represent the local or a remote user.

**Presence bar placement and visual design**
- The presence bar is a separate component (`UserPresence.jsx`) positioned at the top-left of the graph area, inside the overlay layer of `FlowContent()`.
- It is NOT integrated into `FloatingButtonBar` — it lives as its own floating element.
- Avatar style: initials circles showing the first two letters of the display name (e.g., "Al" for Alice), with the user's assigned color as the background.
- Tooltip on hover shows the full username (matching acceptance test P5-4).

**Overflow behavior**
- The presence bar displays a maximum of 8 avatar circles.
- When more than 8 users are connected, a "+N" overflow indicator is shown after the 8th avatar.

**Disconnection behavior**
- Use the Hocuspocus default awareness timeout (~30 seconds) — no custom timeout configuration needed.
- When a user disconnects, their avatar should have a subtle fade-out CSS animation before removal (not instant disappearance).

**Duplicate usernames**
- If two users have the same display name, they will show as two separate initials circles with different random colors. This is considered acceptable — no numeric suffix or other disambiguator is needed.

**Integration points (existing infrastructure)**
- `useYjsProvider()` already exposes a `users` array and `setLocalUser()` method via `YjsContext`.
- `YjsInitializer()` in `App.jsx` currently calls `setLocalUser({ name: userName })` — this needs to be extended to include `color`.
- The `UserPresence` component can consume the users array via `useYjs()` from `YjsContext`.
- A new collaborator color utility should be created (separate from the existing entity-type `colorUtils.js`).

**Edge cases and failure modes**
- If the Y.js provider is not connected, the presence bar should either be hidden or show only a "connecting" state.
- If awareness update fails silently, the presence bar may show stale data — this is acceptable for this phase.
- Rapid connect/disconnect cycles should not cause visual flicker (the fade-out animation helps here).

**Out of scope for Phase 5**
- Cursor/selection awareness (Phase 6 concern).
- User-chosen persistent colors.
- "Who is editing what" indicators on graph nodes.
- Connection status indicator (Phase 10 concern).

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P5-1 | Single user logged in | Own avatar (two-letter initials circle with color) appears in presence bar at top-left |
| P5-2 | Second user joins same team | Both avatars visible in presence bar with distinct colors |
| P5-3 | User disconnects (close tab) | Avatar fades out and disappears within ~30 seconds |
| P5-4 | Hover avatar | Tooltip displays full username (e.g., "Alice") |
| P5-5 | Each user has distinct color | Colors differ between simultaneously connected users |
| P5-6 | More than 8 users connected | First 8 avatars shown, "+N" overflow indicator for the rest |
| P5-7 | User reconnects after disconnect | New avatar appears (possibly with different color) |

### How to Test
```bash
# Login as Alice in Chrome, Bob in Firefox
# Both should see each other's avatars
# Close Firefox - Bob's avatar should disappear from Chrome
```

---

## Phase 6: Collaborative Wiki Editing (Lexical + Y.js)

### Goal
Enable **real-time collaborative editing** of wiki pages using `@lexical/yjs`. Users see each other's cursors.

### Changes

**Y.Doc Structure:**
```javascript
const wikisMap = ydoc.getMap('wikis')  // { [entityId]: Y.XmlFragment }
```

**Frontend:**
1. Install `@lexical/yjs`
2. Modify `MarkdownEditor.jsx` to use `CollaborationPlugin`
3. Create `useWikiYjsBinding.js` - manages wiki Y.XmlFragments
4. Add cursor styling (user color)

### Discovery Refinements (2026-03-17)

**Collaboration binding approach**
- Use Lexical's `CollaborationPlugin` from `@lexical/yjs` directly for the collaborative wiki editor path.
- Store each entity's wiki content as a `Y.XmlFragment` keyed by entity ID inside `wikisMap` on the shared Y.Doc.
- Let `CollaborationPlugin` take over editor state management in steady state, with no manual `$convertFromMarkdownString` hydration or markdown serialization loop after collaboration is active.
- Remove the existing `InitializeMarkdownPlugin` and `OnChangeMarkdownPlugin` from the collaborative editor path.

**Wiki content migration strategy**
- Use bulk seeding when a team room is first initialized and the Y.Doc's `wikisMap` is empty: seed all entity wiki content from the static markdown files into `Y.XmlFragment` entries in one batch.
- After that initial seeding pass, the Y.js document becomes the single source of truth for wiki content in that room, and the static markdown files are not consulted again for that room.
- Retain the existing `WikiLinkTransformer` and markdown-to-Lexical conversion only for the seeding step.

**Read-only coupling and link navigation**
- Keep the editor editable at all times and remove the `editable: !onLinkClick` coupling.
- Make wiki links navigable through a hover popup: hovering a `WikiLinkNode` shows a small popup with the linked entity name and an `Open` action.
- Treat clicks inside a wiki link as normal editing interactions that position the cursor.
- Replace or refactor the existing `LinkClickPlugin` into a `WikiLinkHoverPlugin` that provides the hover popup instead of click-to-navigate behavior.

**Editor lifecycle on entity switch**
- When the selected entity changes, remount the entire `LexicalComposer` using `key={entityId}`.
- Ensure each mount creates a fresh `CollaborationPlugin` instance bound to the correct `Y.XmlFragment` for that entity.
- Document this as the simple, reliable POC approach, with a future improvement to swap the Y.js binding without remounting for smoother UX.

**Provider and awareness exposure**
- Expose the raw Hocuspocus `provider` instance and its `awareness` object through `YjsContext`.
- Have the `CollaborationPlugin` `providerFactory` callback consume those values from context.
- Use the same awareness channel and identity for collaborative cursors and the presence bar, including the same display name and color, with no separate cursor identity model.

**Collaborative cursor visual design**
- Render remote cursors as colored vertical caret lines using each collaborator's assigned color.
- Show a small floating name label above or beside the cursor with the collaborator's display name.
- Fade the label after a few seconds of inactivity and show it again when activity resumes.
- Add cursor styling classes in `App.css` or a dedicated `collaborative-cursors.css` stylesheet.

**Preserved and removed editor features**
- Preserve `WikiLinkNode`, `WikiLinkColorPlugin`, `RichTextPlugin`, and `ClickableLinkPlugin` for non-wiki links.
- Remove `HistoryPlugin` from the collaborative path because undo/redo should be handled by `Y.UndoManager`.
- Remove `MarkdownShortcutPlugin` from the collaborative path for now, with the option to re-add it later.
- Remove `InitializeMarkdownPlugin` and `OnChangeMarkdownPlugin` from the collaborative path.
- Retain `WikiLinkTransformer` for the bulk seeding step only, and do not use it in the collaborative editor steady state.

**Integration points (existing infrastructure)**
- Extend `YjsContext`, which already provides `ydoc`, `users`, and `setLocalUser`, so it also exposes `provider` and `awareness`.
- Reuse the existing `wikisMap` declarations already present in both `ydoc.js` and `useYjsProvider.js`'s `getYjsTypes()`.
- Add a new `useWikiYjsBinding.js` hook to manage wiki `Y.XmlFragment` access and the bulk seeding flow.
- Update `DetailPanel` to pass `entityId` into `MarkdownEditor` instead of passing a markdown string.

**Out of scope for Phase 6**
- Wiki→Graph bidirectional sync remains a Phase 9 concern.
- Broken link detection remains a Phase 9 concern.
- A connection status indicator inside the editor remains a Phase 10 concern.
- Offline editing and conflict resolution remain Phase 10 concerns.

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P6-1 | Open entity wiki in Client A | Wiki loads, editable |
| P6-2 | Open same entity wiki in Client B | Same content visible |
| P6-3 | Type in Client A | Text appears in Client B in real-time |
| P6-4 | Client B sees Client A's cursor | Colored cursor with name label |
| P6-5 | Both type simultaneously | No conflicts, both changes merge |
| P6-6 | Formatting (bold, headers) syncs | Styles appear in both clients |

### How to Test
```bash
# Login as two users in same team
# Both select same node to open DetailPanel
# Type in wiki editor - observe real-time sync
```

---

## Phase 7: Graph Editing UI

> **Authoritative UX specification:** `plans/graph-editing-UX.md` — this phase implements §§3–8, §§13–16 of that document. In any conflict, the UX spec takes precedence.

### Goal
Implement the full graph-editing interaction model: inline title/label editing, Type Selector Menu (TSM), context menu, keyboard shortcuts, edge creation flows, selection model, node deletion cascade, edge direction, collaborative locking, and the "????" placeholder rules.

### Changes

**Frontend — new components:**

| Component | Purpose | UX spec ref |
|-----------|---------|-------------|
| `GraphContextMenu.jsx` | Radix-based right-click context menu with target-dependent options | §8 |
| `TypeSelectorMenu.jsx` | Popover with type-coloured list, arrow-key nav, type-ahead filtering | §6 |
| `InlineEdgeLabelInput.jsx` | Text input overlaid on edge midpoint; moves with pan/zoom | §3.3 |

**Frontend — modifications:**

| File | Changes | UX spec ref |
|------|---------|-------------|
| `CustomNode.jsx` | Enable connectable handles (appear on hover); add tooltip for truncated titles; inline title editing via double-click (no dialog) | §3.1, §3.2, §7.1 |
| `App.jsx` | Keyboard shortcuts (§4); selection model with Shift-drag box and Shift-click (§14); edge creation flows (§7); CCN click logic (§5.1); TSM on double-click canvas | §4–§7, §14 |
| `FloatingButtonBar.jsx` | "Zoom to 100%" centres on CCN (§8.7) | §8.6, §8.7 |
| `useGraphYjsBinding.js` | Node deletion cascade: delete connected edges, mark wiki links broken (§8.4). Edge deletion: mark wiki links broken, remove from unmentioned list (§8.5). Concurrent edge dedup via `observe` handler (§16.2). | §8.4, §8.5, §16.2 |
| `graph_base.py` (backend) | Add `flipped_direction` boolean to `Arrow` model | §3.4 |

### General Editing Model (§1)

All inline edits (node titles, edge labels) persist to Y.js **immediately** as the user types. There is no commit action. Enter/Tab stop editing and keep current value. Escape reverts to the value the field had when it received focus. Click-away keeps current value. See UX spec §1 for full rules.

### Type Selector Menu (TSM) (§6)

- Popover anchored to trigger point (click position / handle drop position).
- Vertical list of concept types with coloured dots, plus "UFC."
- Supports arrow-key navigation and type-ahead filtering.
- **Escape selects UFC** (except when invoked via "Change Type," where Escape cancels — §8.2).
- Used in: double-click canvas, "Add Node" context menu, edge-drop-on-empty-canvas, wiki "create new..." (Phase 9).

### Edge Creation Flows (§7)

| Trigger | Behaviour |
|---------|-----------|
| Drag handle → drop on existing node | New edge created with "????" label in inline edit mode (focus on edge label) |
| Drag handle → drop on empty canvas | TSM appears → type selected → new node ("????") + edge ("????") created → focus on edge label → Tab moves to node title |
| Context menu "Add Node" | TSM → new node ("????") → focus on node title (no edge) |
| Double-click canvas | TSM → new node ("????") → focus on node title (no edge) |

**Focus rules (§7.4):** When both a node and edge are created together, focus goes to the **edge label** first; Tab moves to the **node title**. When only a node is created, focus goes to the **node title**. When only an edge is created, focus goes to the **edge label**.

### Context Menu (§8)

| Right-click target | Options |
|--------------------|---------|
| Canvas (empty area) | "Add Node", "Fit Map", "Zoom to 100%" |
| Node | "Edit Title", "Change Type", "Delete Node" |
| Edge | "Edit Label", "Flip Direction", "Delete Edge" |

- **Edit Title / Edit Label**: enters inline edit mode on the element (no dialog).
- **Change Type**: opens TSM anchored to node. Escape/click-away **cancels** (does not select UFC). §8.2.
- **Flip Direction**: toggles `flipped_direction` boolean. Arrowhead flips, label switches between `label_forward` and `label_backward`. If `label_backward` is empty, edge label enters edit mode. §8.3.
- **Delete Node**: no confirmation. Cascade: delete connected edges, break wiki links, remove from todo, close panel if CCN. §8.4.
- **Delete Edge**: remove from unmentioned list, break wiki links to target. Repair menu gains "Recreate relation." §8.5.
- **Fit Map**: smooth animated `fitView()`. §8.6.
- **Zoom to 100%**: zoom to 1:1 centred on CCN. Smooth animation. §8.7.

### Selection Model (§14)

- **Shift-drag** on empty canvas → selection box. Overlapping nodes become selected (not CCN).
- **Shift-click** on a node → adds to selection (does not set CCN). If set was empty, CCN + clicked node form the set.
- **Backspace/Delete** → deletes selected nodes and their attached edges.
- Dragging one selected node moves all selected nodes.
- **Edges cannot be selected.** Interaction only via right-click or double-click. §14.3.
- Deselect: click node, click canvas background, or Escape.

### Collaborative Features (§16)

- **Node drag locking (§16.1):** optimistic lock via Y.js. If lock lost, node reverts position.
- **Concurrent edge dedup (§16.2):** `observe` handler on `edgesMap` removes later-timestamped duplicate after remote update. Losing user sees edge disappear with brief flash.

### "????" Placeholder Rules (§13)

- "????" is the initial title/label for new nodes and edges.
- Only title/label allowed to appear more than once in the graph.
- Nodes titled "????" are excluded from wiki-link autocomplete.
- Empty or "????" titles/labels are flagged in the todo list.

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P7-1 | Right-click canvas | Context menu with "Add Node", "Fit Map", "Zoom to 100%" appears |
| P7-2 | Select "Add Node" from context menu | TSM popover appears with all concept types + UFC |
| P7-3 | Select type in TSM | Node created with "????" title in inline edit mode (focused, selected) |
| P7-4 | Press Escape in TSM (non-Change-Type context) | UFC node is created (Escape = select UFC) |
| P7-5 | Double-click canvas | TSM appears at click position; selecting a type creates a node there |
| P7-6 | Drag from handle to existing node | Edge created, "????" label in inline edit mode on the edge |
| P7-7 | Drag from handle to empty canvas | TSM appears; after type selection, node + edge created; focus on edge label; Tab moves to node title |
| P7-8 | Double-click node title | Title enters inline edit mode (not a dialog) |
| P7-9 | Edit title, press Escape | Title reverts to value before edit started |
| P7-10 | Edit title, press Enter | Title keeps current value, edit mode exits |
| P7-11 | Right-click node → Delete Node | Node, connected edges deleted; wiki links broken; if CCN, panel closes |
| P7-12 | Press Delete with nodes selected | All selected nodes + attached edges deleted |
| P7-13 | Right-click edge → Flip Direction | Arrowhead flips; label switches to inverse. If no inverse label, enters edit mode |
| P7-14 | Right-click edge → Delete Edge | Edge deleted; unmentioned list updated; wiki links to target become broken |
| P7-15 | Shift-drag on canvas | Selection box appears; overlapping nodes become selected |
| P7-16 | Shift-click nodes, then drag one | All selected nodes move together |
| P7-17 | Right-click node → Change Type | TSM anchored to node; Escape cancels (does not create UFC) |
| P7-18 | Two users drag same node simultaneously | Lock mechanism prevents conflict; loser's node reverts |
| P7-19 | Two users create same edge simultaneously | Dedup removes duplicate; losing user sees edge disappear |
| P7-20 | All operations sync to Client B | Remote user sees all changes in real-time |

### How to Test
```bash
# Two-user setup in same team
# Test each context menu option, inline editing, TSM, selection, and keyboard shortcuts
# Verify all operations sync between clients
# Test edge drag-to-empty-canvas flow end-to-end
# Test deletion cascades by checking wiki links in editor panel
```

---

## Phase 8: Edge Labels with LLM Suggestions

> **Authoritative UX specification:** `plans/graph-editing-UX.md` §3.3, §3.4, §8.3.

### Goal
When creating edges, show **label suggestions** via an inline autocomplete popover (not a dialog). LLM provides both forward and inverse labels. Store `label_forward`, `label_backward`, and `flipped_direction` on the edge.

### Changes

**Backend:**
1. `app/services/nebius.py` — LLM client
2. `POST /edges/suggest-labels` endpoint — accepts source/target type+title, returns suggested label pairs

**Frontend:**
1. Create `EdgeLabelAutocomplete.jsx` — inline popover that appears below the edge label input during edge creation. Shows common suggestions immediately and LLM suggestions when they arrive (non-blocking).
2. Common labels based on source/target entity types (pre-defined per schema).
3. Async LLM suggestions load in background; appear in a separate "AI suggestions" section of the popover.
4. Selecting a suggestion fills both `label_forward` and `label_backward` on the edge in Y.js. Typing a custom label sets `label_forward`; `label_backward` remains empty until the user provides it (e.g., via Flip Direction — §8.3).

### Edge Direction Model (§3.4)

Edges have three label-related attributes in Y.js and TypeDB:
- `label_forward` (string) — the label shown when `flipped_direction` is `false`.
- `label_backward` (string) — the label shown when `flipped_direction` is `true`. This is the "inverse label."
- `flipped_direction` (boolean, default `false`) — when toggled via "Flip Direction" context menu (§8.3), the arrowhead visually reverses and the displayed label switches.

If the user flips direction but `label_backward` is empty, the edge label enters inline edit mode so the user can provide the inverse label. See §8.3.

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P8-1 | Create edge between musician and band | Inline label input has autocomplete popover with common suggestions like "member of", "founded" |
| P8-2 | Wait for LLM suggestions | AI suggestions appear in popover after ~2 seconds, non-blocking |
| P8-3 | Select a suggestion from popover | Edge label set to forward label; `label_backward` also stored on edge |
| P8-4 | Type custom label | Edge created with custom `label_forward`; `label_backward` empty |
| P8-5 | Flip Direction on edge with both labels | Arrowhead reverses; displayed label switches from `label_forward` to `label_backward` |
| P8-6 | Flip Direction on edge with empty `label_backward` | Arrowhead flips; edge label enters edit mode for user to type the inverse label |
| P8-7 | Flip Direction again | Toggles back to original direction and `label_forward` |

---

## Phase 9: Wiki ↔ Graph Bidirectional Sync

> **Authoritative UX specification:** `plans/graph-editing-UX.md` §§9–12, §15.

### Goal
Wiki links create graph edges. Graph edges show as "unmentioned relations" that can be dragged into wiki. Broken links (from deleted entities **and** deleted edges) are detected and repairable. Nodes created from the wiki get "unplaced" visual treatment.

### Changes

**Frontend — new components:**

| Component | Purpose | UX spec ref |
|-----------|---------|-------------|
| `WikiLinkAutocomplete.jsx` | Fuzzy-match autocomplete popover triggered by `[[` in wiki editor. Bottom option: "create new..." | §9 |
| `UnmentionedList.jsx` | Horizontal wrapping list below concept title in editor panel. Items are draggable into wiki. | §11 |
| `BrokenLinkRepair.jsx` | Popover shown when clicking a broken wiki link. Options: "Create new entity", "Link to existing concept", "Recreate relation", "Remove link" | §10 |

**Frontend — modifications:**

| File | Changes | UX spec ref |
|------|---------|-------------|
| `WikiLinkNode.js` | Add broken-link styling (strikethrough + ⚠️). Non-functional when broken. Click shows repair menu. | §10 |
| `WikiLinkColorPlugin.js` | Detect broken state: target entity deleted OR edge between source and target deleted | §10 |
| `MarkdownEditor.jsx` | Integrate `WikiLinkAutocomplete` for `[[` trigger. Filter out "????" nodes from autocomplete results. | §9, §13 |
| `DetailPanel.jsx` | Add `UnmentionedList` below concept title. Show broken-link count in unfinished reasons. | §11, §12 |
| `CustomNode.jsx` | Implement "unplaced" visual state: yellowish background, elevated box-shadow, wobble animation | §15 |
| `useGraphYjsBinding.js` | Support `is_unplaced` boolean on entities. Clear flag on manual drag (not pan/zoom/fitMap/auto-layout). | §15 |
| `nodeValidation.js` | Add "has broken wiki links" as an unfinished criterion | §12 |
| `graph_base.py` (backend) | Add `is_unplaced` boolean to `Concept` model | §15 |

### Wiki Link Creation Flow (§9)

When the user types `[[` in the wiki editor:

1. An **autocomplete popover** appears, fuzzy-matching concept titles. Nodes titled "????" are excluded (§13).
2. Selecting a match creates a `[[wiki link]]`. The link text (initially the concept title) is selected so the user can change it.
3. The bottom option is always **"create new..."**, which becomes the only option when the user has typed `]]`.
4. **"Create new..."** shows the TSM (§6). After type selection:
   - A new node is created on the canvas with the typed text as initial title.
   - An edge with "????" label is created between the CCN and the new node.
   - The new node is placed SE of the CCN (or SW/NE if near viewport edges).
   - The new node is marked `is_unplaced = true` in Y.js.
   - The new node gets an empty wiki page and appears in the todo list.
   - The new node does **not** become the CCN.

### Unmentioned List (§11)

- Displayed below the concept title in the editor panel.
- Shows edges whose targets are not mentioned via wiki links in the source's wiki text.
- Items formatted as: `<edge label> <target concept title>`, colour-coded by target type.
- **Drag** an item into the wiki editor to insert a `[[wiki link]]`.
- **Click** an item to navigate to the target (same as clicking a wiki link).
- Items are added/removed automatically when wiki links are created or removed.

### Broken Wiki Links (§10)

A wiki link becomes "broken" (strikethrough + ⚠️, non-functional) when:
- The target entity has been **deleted**, OR
- The **edge** between the source and target has been **deleted** (the target still exists, but the relationship is gone).

Clicking a broken link shows a repair menu:

| Option | Behaviour |
|--------|-----------|
| "Create new entity" | Creates a new node and edge |
| "Link to existing concept" | Search field to select an existing node |
| "Recreate relation" | Recreates the deleted edge (only when target still exists) |
| "Remove link" | Removes hyperlink markup; the link text stays as plain text |

### Unplaced Nodes (§15)

- `is_unplaced` is a per-node boolean in the Y.js entity data.
- Visual treatment: yellowish background, elevated box-shadow, subtle wobble CSS animation.
- Flag cleared when **any user** manually drags the node.
- **NOT** cleared by: panning, zooming, Fit Map, or auto-layout algorithms.

### Unfinished Criteria Update (§12)

A node is now also "unfinished" if its wiki text contains broken links. This must be reflected in both the todo panel and beneath the concept title in the editor panel.

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P9-1 | Type `[[` in wiki editor | Autocomplete popover appears, fuzzy-matching concept titles |
| P9-2 | Type partial title, select match | Wiki link created; link text selected for optional editing |
| P9-3 | Nodes titled "????" | Do not appear in autocomplete results |
| P9-4 | Type `[[New Concept]]`, select "create new..." | TSM appears; after type selection, new node + edge created; node is unplaced |
| P9-5 | New node from wiki link | Has yellowish bg, wobble animation, appears in todo list, is NOT the CCN |
| P9-6 | Drag unplaced node | `is_unplaced` cleared; visual treatment returns to normal |
| P9-7 | Use Fit Map or auto-layout with unplaced node | Node repositions but stays marked as unplaced |
| P9-8 | Create edge in graph (no wiki link to target) | Target appears in unmentioned list below concept title |
| P9-9 | Drag item from unmentioned list into wiki | `[[wiki link]]` inserted at cursor position; item removed from unmentioned list |
| P9-10 | Click item in unmentioned list | Navigates to target node (same as wiki link click) |
| P9-11 | Delete a node that is wiki-linked from another | Wiki link shows strikethrough + ⚠️; repair menu available on click |
| P9-12 | Delete an edge between two wiki-linked nodes | Wiki link to target becomes broken; repair menu shows "Recreate relation" |
| P9-13 | Click broken link → "Recreate relation" | Edge recreated; wiki link becomes functional again |
| P9-14 | Click broken link → "Remove link" | Hyperlink removed; plain text remains |
| P9-15 | Node with broken wiki links | Appears in todo list with "has broken links" reason |
| P9-16 | All operations sync to Client B | Remote user sees broken links, unmentioned list updates, unplaced visuals |

---

## Phase 10: Polish & Error Handling

### Goal
Add **robustness**: offline detection, reconnection UI, loading states, error boundaries.

### Changes
1. Connection status indicator (connected/reconnecting/offline)
2. Optimistic UI with conflict resolution
3. Error boundaries around collaborative components
4. Debounced persistence (not every keystroke)

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P10-1 | Kill Hocuspocus server | UI shows "Reconnecting..." status |
| P10-2 | Restart Hocuspocus | Auto-reconnects, syncs pending changes |
| P10-3 | Edit while offline | Changes queued, synced on reconnect |
| P10-4 | Network error in LLM call | Graceful fallback to common suggestions |
| P10-5 | Concurrent same-field edits | Last-write-wins or merge (no crash) |

---

## Implementation Order Summary

| Phase | Name | Deliverable | Key Dependencies |
|-------|------|-------------|------------------|
| 0 | Local Y.js | Y.js ↔ Jotai sync working locally | None |
| 1 | Hocuspocus | Multi-client real-time sync | Phase 0 |
| 2 | Persistence | Data survives restarts | Phase 1 |
| 3 | Multi-Room | Team isolation | Phase 2 |
| 4 | Authentication | JWT-based access control | Phase 3 |
| 5 | Presence | User avatars + awareness | Phase 4 |
| 6 | Wiki Collab | Real-time wiki editing | Phase 5 |
| 7 | Graph UI | Context menu, toolbar, shortcuts | Phase 1 |
| 8 | Edge Labels | LLM suggestions | Phase 7, Phase 2 |
| 9 | Wiki↔Graph | Bidirectional sync | Phase 6, Phase 7 |
| 10 | Polish | Error handling, offline support | Phase 9 |

### Parallel Tracks

```
Track A (Infrastructure):  P0 → P1 → P2 → P3 → P4 → P5
Track B (Graph Editing):              P7 → P8
Track C (Wiki Editing):                    P6 → P9 → P10

Merge points:
- P6 requires P5 (needs awareness for cursors)
- P8 requires P2 (needs backend for LLM)
- P9 requires P6 + P7
- P10 requires P9
```

---

## Environment Variables

**Frontend (.env):**
```
VITE_BACKEND_URL=http://localhost:8000
VITE_HOCUSPOCUS_URL=ws://localhost:1234
```

**Backend (.env):**
```
TYPEDB_HOST=localhost
TYPEDB_PORT=1729
JWT_SECRET=your-secret-key
NEBIUS_URL=http://localhost:8080
```

**Hocuspocus Server (.env):**
```
PORT=1234
BACKEND_URL=http://localhost:8000
```

---

## Testing Checklist Template

For each phase, run through:

```markdown
## Phase X Testing Checklist

### Environment Setup
- [ ] All services running (docker-compose up)
- [ ] No console errors on load
- [ ] Previous phase functionality still works

### New Feature Tests
- [ ] P{X}-1: [description]
- [ ] P{X}-2: [description]
- [ ] ...

### Regression Tests
- [ ] Entity CRUD still works
- [ ] Node dragging still works
- [ ] Wiki editing still works
- [ ] Layout algorithms still work

### Multi-Client Tests (if applicable)
- [ ] Changes sync between clients
- [ ] No duplicate entities created
- [ ] Concurrent edits don't corrupt state
```

