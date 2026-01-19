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
Add **simple authentication**. Users enter name, receive JWT. Hocuspocus validates JWT before allowing connection. No password - just user identification for presence.

### Changes

**Backend:**
1. `app/routers/auth.py` - `POST /auth/login` (username + team → JWT)
2. `app/utils/auth.py` - JWT encode/decode helpers

**Hocuspocus:**
1. Add `auth.js` extension
2. `onAuthenticate`: Verify JWT with FastAPI

**Frontend:**
1. Create `AuthScreen.jsx` - name input + team selection
2. Store token in localStorage
3. Pass token to `HocuspocusProvider`

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P4-1 | Login with name "Alice", team "alpha" | Receives JWT, redirects to `/team/alpha` |
| P4-2 | Connect to Hocuspocus with valid token | Connection succeeds |
| P4-3 | Connect with invalid/missing token | Connection rejected |
| P4-4 | Token includes username claim | JWT payload contains `username: "Alice"` |
| P4-5 | Logout clears token | localStorage token removed, redirects to login |

### How to Test
```bash
# 1. Open app, should redirect to login
# 2. Enter name, select team
# 3. Verify connection succeeds
# 4. Open DevTools > Application > localStorage
# 5. Delete token, refresh - should redirect to login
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

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P5-1 | Single user logged in | Own avatar appears in presence bar |
| P5-2 | Second user joins team | Both avatars visible |
| P5-3 | User disconnects | Avatar disappears within 30 seconds |
| P5-4 | Hover avatar shows username | Tooltip displays "Alice" |
| P5-5 | Each user has distinct color | Colors differ between users |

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

## Phase 7: Graph Editing UI (Context Menu + Toolbar)

### Goal
Add **UI for graph manipulation**: context menu (right-click), toolbar buttons, keyboard shortcuts for creating/deleting nodes and edges.

### Changes

**Frontend:**
1. Create `GraphContextMenu.jsx` - Radix context menu
2. Add toolbar buttons to `FloatingButtonBar.jsx`
3. Implement keyboard shortcuts in App.jsx
4. Enable connection handles on `CustomNode.jsx`

### Context Menu Items
| Target | Options |
|--------|---------|
| Canvas | Add Node → [entity types] |
| Node | Edit Title, Change Type, Delete |
| Edge | Edit Label, Flip Direction, Delete |

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P7-1 | Right-click canvas | Context menu with "Add Node" appears |
| P7-2 | Select "Add Node > Person" | New Person node created at click position |
| P7-3 | Right-click node, select Delete | Node and connected edges removed |
| P7-4 | Press Delete with node selected | Same as P7-3 |
| P7-5 | Drag from handle to another node | Edge created, label dialog appears |
| P7-6 | Double-click node | Title edit dialog opens |
| P7-7 | All operations sync to Client B | Remote user sees changes |

### How to Test
```bash
# Two-user setup
# Right-click to create nodes
# Drag handles to create edges
# Verify sync between clients
```

---

## Phase 8: Edge Labels with LLM Suggestions

### Goal
When creating edges, show **label suggestions** from both predefined lists and LLM. LLM provides inverse labels.

### Changes

**Backend:**
1. `app/services/nebius.py` - LLM client
2. `POST /edges/suggest-labels` endpoint

**Frontend:**
1. Create `EdgeLabelDialog.jsx`
2. Common labels based on entity types
3. Async LLM suggestions (non-blocking)
4. Store forward + inverse labels on edge

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P8-1 | Connect musician → band | Dialog shows "member of", "founded" |
| P8-2 | LLM suggestions load | AI suggestions appear after ~2 seconds |
| P8-3 | Select suggestion | Edge created with forward + inverse labels |
| P8-4 | Type custom label | Edge created with custom label |
| P8-5 | Double-click edge | Can flip direction (swap labels) |

---

## Phase 9: Wiki ↔ Graph Bidirectional Sync

### Goal
**Wiki links create graph edges**. Graph edges show as "unlinked relations" that can be dragged into wiki. Broken links are detected.

### Changes

**Frontend:**
1. Enhance WikiLinkNode to emit creation events
2. Create `UnlinkedRelationsPanel.jsx` for DetailPanel
3. Create `useBrokenLinkDetection.js` hook
4. Style broken links with strikethrough + warning icon
5. Create `BrokenLinkRepair.jsx` dialog

### Sync Rules
| Action | Result |
|--------|--------|
| Type `[[New Entity]]` | Dialog: Create new entity or link existing |
| Create edge in graph | Appears in "Unlinked Relations" panel |
| Drag relation to wiki | `[[Target]]` link inserted |
| Delete linked entity | Wiki link shows broken styling |

### Acceptance Tests

| Test ID | Test Description | Expected Result |
|---------|------------------|-----------------|
| P9-1 | Type `[[New Person]]` in wiki | Dialog offers create/link options |
| P9-2 | Select "Create New" | Node created, edge created, link active |
| P9-3 | Select existing entity | Edge created to existing node |
| P9-4 | Create edge in graph | Edge appears in Unlinked Relations panel |
| P9-5 | Drag relation to wiki | WikiLink inserted at cursor |
| P9-6 | Delete linked entity | Wiki link shows ⚠️ broken indicator |
| P9-7 | Click broken link | Repair dialog offers options |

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
