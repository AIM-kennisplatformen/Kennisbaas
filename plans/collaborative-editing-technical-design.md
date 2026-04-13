# Collaborative Editing Implementation Plan

## Overview

This plan outlines the implementation of real-time collaborative editing for the Knowledge Graph application. Users will be able to:
- Collaboratively edit wiki pages with live cursors
- Create, modify, and delete nodes and edges in the graph
- See each other's selections and edits in real-time
- Have changes automatically persisted to TypeDB

## Technology Stack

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

### Why Jotai + Y.js Works Well

The existing Jotai architecture is particularly well-suited for Y.js integration:

1. **Fine-grained atom families map to Y.Map entries**: Each `entityAtomFamily(id)` atom corresponds to a single entry in `entitiesMap.get(id)`, enabling surgical updates without re-rendering unrelated components.

2. **No global re-renders**: When a remote user updates Entity #5, only components subscribed to `entityAtomFamily(5)` re-render - not the entire graph.

3. **Store-level access for observers**: Jotai's `createStore()` allows Y.js observers (which run outside React's render cycle) to update atoms directly via `jotaiStore.set()`.

4. **Derived atoms remain reactive**: `allEntitiesAtom` and `unfinishedNodesAtom` automatically recompute when individual entity atoms change, whether the change came from local edits or Y.js sync.

5. **No migration needed**: The existing atom structure (`entityIdsAtom`, `entityAtomFamily`, `edgesDataAtom`) maps directly to the Y.js document structure.

## Architecture

```mermaid
graph TB
    subgraph Browser Clients
        C1[Client 1<br/>React App]
        C2[Client 2<br/>React App]
        C3[Client N<br/>React App]
    end
    
    subgraph Docker Compose
        HP[Hocuspocus Server<br/>:1234]
        TDB[TypeDB<br/>:1729]
        NEB[Nebius LLM<br/>:8080]
    end
    
    C1 <-->|WebSocket| HP
    C2 <-->|WebSocket| HP
    C3 <-->|WebSocket| HP
    
    HP -->|Persistence| TDB
    HP -->|Edge Labels| NEB
    
    style HP fill:#e1f5ff
    style TDB fill:#fff4e1
    style NEB fill:#f5e1ff
```

## Y.js Document Structure

The Y.js document structure maps directly to our Jotai atom architecture. Each Y.Map entry corresponds to a Jotai atom, enabling fine-grained reactivity.

```javascript
// Single Y.Doc per knowledge graph
const ydoc = new Y.Doc()

// Entity data - mirrors entityAtomFamily in Jotai
// Each entry syncs to entityAtomFamily(concept_uuid) atom
const entitiesMap = ydoc.getMap('entities')
// entitiesMap structure:
// {
//   [concept_uuid]: {
//     concept_uuid,        // UUIDv7 string — canonical identity
//     type_name,           // e.g. 'musician', 'unidentified_flying_concept'
//     label,               // display title (initially '????' for new nodes)
//     position_x,          // canvas X coordinate (Double)
//     position_y,          // canvas Y coordinate (Double)
//     has_wiki,            // boolean — server-maintained projection
//     is_unplaced,         // boolean (default false) — §15: wiki-created nodes
//     ...domain_attributes // schema-driven attributes per type
//   }
// }

// Entity index - mirrors entityIdsAtom in Jotai
// Array of concept_uuid strings, only changes when entities added/removed
const entityIdsArray = ydoc.getArray('entityIds')

// Edges/relationships - mirrors edgesDataAtom in Jotai
const edgesMap = ydoc.getMap('edges')
// edgesMap structure:
// {
//   [arrow_uuid]: {
//     arrow_uuid,              // UUIDv7 string — canonical identity
//     source_concept_uuid,     // concept_uuid of source node
//     target_concept_uuid,     // concept_uuid of target node
//     label_forward,           // label when flipped_direction is false
//     label_backward,          // label when flipped_direction is true (inverse)
//     flipped_direction,       // boolean (default false) — §3.4: visual direction toggle
//   }
// }

// Wiki pages - one Y.XmlFragment per entity (used by Lexical CollaborationPlugin)
const wikisMap = ydoc.getMap('wikis')
// wikisMap structure:
// {
//   [concept_uuid]: Y.XmlFragment  // Lexical-compatible rich text
// }

// Awareness (ephemeral user state)
// Managed by Hocuspocus - cursors, selections, user colors
```

### Jotai ↔ Y.js Mapping

| Jotai Atom | Y.js Structure | Sync Direction |
|------------|----------------|----------------|
| `entityIdsAtom` | `entityIdsArray` | Bidirectional |
| `entityAtomFamily(concept_uuid)` | `entitiesMap.get(concept_uuid)` | Bidirectional |
| `edgesDataAtom` | `edgesMap` | Bidirectional |
| `relationshipsAtom` | `edgesMap` | Bidirectional |
| `allEntitiesAtom` | (derived) | Y.js → Jotai only |
| `unfinishedNodesAtom` | (derived) | Y.js → Jotai only |

---

## Phase 1: Infrastructure Setup

### 1.1 FastAPI Backend Service

**Create new directory structure:**
```
backend/
├── Dockerfile
├── requirements.txt
├── app/
│   ├── main.py           # FastAPI entry point
│   ├── config.py         # Environment variables
│   ├── models/           # Pydantic models
│   │   ├── auth.py
│   │   └── graph.py
│   ├── routers/
│   │   ├── auth.py       # Login/Team selection
│   │   ├── teams.py      # Team management
│   │   └── graph.py      # Graph operations
│   ├── services/
│   │   ├── typedb.py     # TypeDB client wrapper
│   │   └── nebius.py     # LLM client
│   └── utils/
│       └── auth.py       # JWT handling
└── .env.example
```

**requirements.txt:**
```
fastapi>=0.109.0
uvicorn>=0.27.0
typedb-driver>=2.27.0
python-jose[cryptography]>=3.3.0
pydantic>=2.6.0
httpx>=0.26.0
python-multipart>=0.0.9
```

**Key implementation points:**
- **Auth Router**:
  - `POST /auth/login`: Accepts username + team_slug, returns JWT
  - `POST /auth/verify`: Verifies JWT for Hocuspocus
- **Graph Router**:
  - `GET /teams/{team_slug}/ydoc`: Fetches current state from TypeDB
  - `PUT /teams/{team_slug}/ydoc`: Persists Y.Doc binary state
- **TypeDB Service**:
  - Manages connections to multiple databases (`{team_slug}_kb`)
  - Handles schema creation for new teams

### 1.2 Hocuspocus Server

**Updated directory structure:**
```
hocuspocus-server/
├── Dockerfile
├── package.json
├── src/
│   ├── index.js          # Main server entry
│   └── extensions/
│       ├── auth.js       # Auth via FastAPI
│       └── persistence.js # Persistence via FastAPI
└── .env.example
```

**Key implementation points:**
- **Authentication**: Calls `POST /auth/verify` on FastAPI backend
- **Persistence**:
  - `onLoadDocument`: Calls `GET /teams/{team_slug}/ydoc`
  - `onStoreDocument`: Calls `PUT /teams/{team_slug}/ydoc`
- **No direct TypeDB access**: All data goes through FastAPI

### 1.3 Docker Configuration

**Update docker-compose.yml:**
```yaml
services:
  typedb:
    image: typedb/typedb:latest
    ports:
      - "1729:1729"
    volumes:
      - typedb-data:/opt/typedb-all-linux-x86_64/server/data
  
  backend:
    build: ./backend
    ports:
      - "8000:8000"
    environment:
      - TYPEDB_HOST=typedb
      - TYPEDB_PORT=1729
      - NEBIUS_URL=http://nebius:8080
      - JWT_SECRET=dev-secret-key
    depends_on:
      - typedb
      - nebius

  hocuspocus:
    build: ./hocuspocus-server
    ports:
      - "1234:1234"
    environment:
      - BACKEND_URL=http://backend:8000
    depends_on:
      - backend
  
  nebius:
    # Nebius LLM container configuration
    ports:
      - "8080:8080"

volumes:
  typedb-data:
```

---

## Phase 2: Client-Side Y.js Integration

### 2.1 Y.js Provider Setup

**Create new hook: useYjsProvider.js**

This hook manages the Hocuspocus connection and exposes the Y.Doc for use by other hooks.

```javascript
import { useState, useEffect } from 'react'
import { HocuspocusProvider } from '@hocuspocus/provider'
import * as Y from 'yjs'

export function useYjsProvider(teamSlug, token) {
  const [provider, setProvider] = useState(null)
  const [ydoc, setYdoc] = useState(null)
  const [connected, setConnected] = useState(false)
  const [users, setUsers] = useState([])

  useEffect(() => {
    if (!teamSlug || !token) return

    const doc = new Y.Doc()
    const prov = new HocuspocusProvider({
      url: 'ws://localhost:1234',
      name: `team-${teamSlug}`, // Room name includes team
      document: doc,
      token: token, // JWT from backend
      onAuthenticated: () => setConnected(true),
      onAwarenessUpdate: ({ states }) => setUsers(states),
    })

    setYdoc(doc)
    setProvider(prov)

    return () => prov.destroy()
  }, [teamSlug, token])

  return { provider, ydoc, connected, users }
}
```

### 2.2 Graph-Yjs Binding (Jotai Integration)

**Create new hook: useGraphYjsBinding.js**

This hook synchronizes Y.js state with Jotai atoms. It uses fine-grained updates via `entityAtomFamily` to minimize re-renders.

```javascript
import { useEffect, useCallback } from 'react'
import { useSetAtom, useAtomValue } from 'jotai'
import {
  entityIdsAtom,
  entityAtomFamily,
  edgesDataAtom,
  initializeEntitiesAtom
} from '../store/knowledgeGraphAtoms'

export function useGraphYjsBinding(ydoc) {
  const setEntityIds = useSetAtom(entityIdsAtom)
  const setEdgesData = useSetAtom(edgesDataAtom)
  const entityIds = useAtomValue(entityIdsAtom)

  useEffect(() => {
    if (!ydoc) return

    const entitiesMap = ydoc.getMap('entities')
    const entityIdsArray = ydoc.getArray('entityIds')
    const edgesMap = ydoc.getMap('edges')

    // ========================================
    // Y.js -> Jotai sync (remote changes)
    // ========================================

    // Observe entity ID list changes (additions/removals)
    const observeEntityIds = () => {
      const ids = entityIdsArray.toArray()
      setEntityIds(ids)
    }

    // Observe individual entity changes
    const observeEntities = (event) => {
      event.changes.keys.forEach((change, key) => {
        const entityId = parseInt(key)
        if (change.action === 'add' || change.action === 'update') {
          const entityData = entitiesMap.get(key)
          // Update the specific entity atom (fine-grained)
          // Note: We need to use store.set() here - see implementation note below
          updateEntityAtom(entityId, entityData)
        }
        // Deletions are handled via entityIdsArray observer
      })
    }

    // Observe edge changes
    const observeEdges = () => {
      const edges = Array.from(edgesMap.values())
      setEdgesData(edges)
    }

    // Subscribe to Y.js changes
    entityIdsArray.observe(observeEntityIds)
    entitiesMap.observe(observeEntities)
    edgesMap.observe(observeEdges)

    // Initial sync
    observeEntityIds()
    observeEdges()

    return () => {
      entityIdsArray.unobserve(observeEntityIds)
      entitiesMap.unobserve(observeEntities)
      edgesMap.unobserve(observeEdges)
    }
  }, [ydoc, setEntityIds, setEdgesData])

  // ========================================
  // Jotai -> Y.js sync (local changes)
  // ========================================

  const updateEntityInYjs = useCallback((entityId, entityData) => {
    if (!ydoc) return
    const entitiesMap = ydoc.getMap('entities')
    entitiesMap.set(String(entityId), entityData)
  }, [ydoc])

  const updateEntityPosition = useCallback((entityId, position) => {
    if (!ydoc) return
    const entitiesMap = ydoc.getMap('entities')
    const entity = entitiesMap.get(String(entityId))
    if (entity) {
      entitiesMap.set(String(entityId), { ...entity, position })
    }
  }, [ydoc])

  const createEntity = useCallback((entityData) => {
    if (!ydoc) return
    const entitiesMap = ydoc.getMap('entities')
    const entityIdsArray = ydoc.getArray('entityIds')

    ydoc.transact(() => {
      entitiesMap.set(String(entityData.id), entityData)
      entityIdsArray.push([entityData.id])
    })
  }, [ydoc])

  const deleteEntity = useCallback((entityId) => {
    if (!ydoc) return
    const entitiesMap = ydoc.getMap('entities')
    const entityIdsArray = ydoc.getArray('entityIds')

    ydoc.transact(() => {
      entitiesMap.delete(String(entityId))
      // Remove from ID array
      const idx = entityIdsArray.toArray().indexOf(entityId)
      if (idx !== -1) {
        entityIdsArray.delete(idx, 1)
      }
    })
  }, [ydoc])

  const createEdge = useCallback((edgeData) => {
    if (!ydoc) return
    const edgesMap = ydoc.getMap('edges')
    edgesMap.set(String(edgeData.id), edgeData)
  }, [ydoc])

  const deleteEdge = useCallback((edgeId) => {
    if (!ydoc) return
    const edgesMap = ydoc.getMap('edges')
    edgesMap.delete(String(edgeId))
  }, [ydoc])

  return {
    updateEntityInYjs,
    updateEntityPosition,
    createEntity,
    deleteEntity,
    createEdge,
    deleteEdge
  }
}
```

**Implementation Note: Updating entityAtomFamily from Y.js observers**

Since Y.js observers run outside React's render cycle, we need access to Jotai's store directly. Create a store reference:

```javascript
// In App.jsx or a dedicated provider
import { createStore, Provider } from 'jotai'

export const jotaiStore = createStore()

// In App component:
<Provider store={jotaiStore}>
  {/* ... */}
</Provider>

// In useGraphYjsBinding, import and use:
import { jotaiStore } from '../App'
import { entityAtomFamily } from '../store/knowledgeGraphAtoms'

const updateEntityAtom = (entityId, entityData) => {
  jotaiStore.set(entityAtomFamily(entityId), entityData)
}
```

### 2.3 Lexical-Yjs Integration

**Modify MarkdownEditor.jsx:**

```javascript
import { CollaborationPlugin } from '@lexical/react/LexicalCollaborationPlugin'
import { Provider } from '@lexical/yjs'

function MarkdownEditor({ nodeId, ydoc, provider, awareness }) {
  return (
    <LexicalComposer initialConfig={config}>
      <CollaborationPlugin
        id={nodeId}
        providerFactory={(id, yjsDocMap) => {
          const ytext = ydoc.getMap('wikis').get(id)
          return new Provider(ytext, awareness)
        }}
        cursorColor={userColor}
        username={userName}
      />
      {/* ... other plugins */}
    </LexicalComposer>
  )
}
```

---

## Phase 3: Authentication & Team Selection

### 3.1 Login & Team Selection UI

**Create AuthScreen.jsx:**

```javascript
export function AuthScreen({ onLogin }) {
  const [name, setName] = useState('')
  const [team, setTeam] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  
  const handleLogin = async () => {
    // POST /auth/login
    const res = await fetch('http://localhost:8000/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: name, team_slug: team })
    })
    const data = await res.json()
    onLogin(data.token, data.team_slug)
  }

  return (
    <div className="auth-container">
      <Card>
        <CardHeader>
          <CardTitle>Knowledge Graph Login</CardTitle>
        </CardHeader>
        <CardContent>
          <Input placeholder="Your Name" value={name} onChange={...} />
          <Input placeholder="Team Name" value={team} onChange={...} />
          <Button onClick={handleLogin}>
            {isCreating ? 'Create & Join Team' : 'Join Team'}
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
```

### 3.2 User Presence Display

**Create UserPresence.jsx:**

```javascript
export function UserPresence({ users }) {
  return (
    <div className="user-presence-bar">
      {users.map(user => (
        <Tooltip key={user.clientId} content={user.name}>
          <Avatar
            style={{ borderColor: user.color }}
            fallback={user.name[0]}
          />
        </Tooltip>
      ))}
    </div>
  )
}
```

---

## Phase 7: Graph Editing UI

> **Authoritative UX specification:** `plans/graph-editing-UX.md` — this phase implements §§1–8, §§13–16 of that document. In any conflict, the UX spec takes precedence.

### General Editing Model (UX spec §1)

All inline edits (node titles, edge labels) persist to Y.js **immediately** as the user types. There is no commit action.

- **Enter / Tab**: stop editing, keep current value (already persisted). Tab returns focus to canvas.
- **Escape**: revert to the value the field had when it received focus. Exit edit mode.
- **Click away**: stop editing, keep current value.

Inline edit controls must not accidentally drag nodes or pan the canvas.

### 7.1 New Components

| Component | File | Purpose | UX spec ref |
|-----------|------|---------|-------------|
| Context menu | `GraphContextMenu.jsx` | Radix-based right-click menu with target-dependent options | §8 |
| Type Selector Menu | `TypeSelectorMenu.jsx` | Popover with type-coloured list, arrow-key nav, type-ahead filtering | §6 |
| Inline edge label | `InlineEdgeLabelInput.jsx` | Text input overlaid on edge midpoint; moves with pan/zoom | §3.3 |

#### TypeSelectorMenu.jsx (§6)

Popover anchored to trigger point (click position or handle drop position). Displays all concept types from the schema as a vertical list with icons and type-coloured dots, plus "UFC" (Unidentified Flying Concept).

- Supports keyboard arrow-key navigation and type-ahead filtering.
- **Escape** dismisses the TSM and selects **UFC** (the node is created as UFC). Exception: when invoked via "Change Type" context menu, Escape cancels the type change entirely (§8.2).
- Used in four contexts: double-click canvas (§4), "Add Node" context menu (§8.1), edge-drop-on-empty-canvas (§7.3), and "Create new..." from wiki autocomplete (Phase 9, §9).

**Props:**
```javascript
// anchorPosition: {x, y} — screen coordinates for popover placement
// mode: 'creation' | 'change-type' — controls Escape behaviour
// onSelect: (typeName) => void — called when a type is chosen
// onCancel: () => void — called when cancelled (change-type mode only)
```

#### InlineEdgeLabelInput.jsx (§3.3)

Text input positioned at the edge midpoint. Moves with canvas pan and zoom.

- Appears on double-click edge label or during edge creation with "????" selected.
- Follows the General Editing Model: immediate Y.js writes, Enter/Tab keep, Escape reverts.
- Writes to `label_forward` (or `label_backward` when edge is flipped and label is being provided — see Phase 8).

### 7.2 Context Menu (§8)

| Right-click target | Options |
|--------------------|---------|
| Canvas (empty area) | "Add Node", "Fit Map", "Zoom to 100%" |
| Node | "Edit Title", "Change Type", "Delete Node" |
| Edge | "Edit Label", "Flip Direction", "Delete Edge" |

**Behaviour per option:**

- **Add Node (§8.1):** Shows TSM at click position → type selected → new node created with `label: '????'` → focus on node title in inline edit mode (with "????" selected).
- **Edit Title:** Enters inline edit mode on the node title (not a dialog). Same as double-click node title.
- **Change Type (§8.2):** Opens TSM anchored to node. Selecting a type updates `type_name`, visual colour, and schema attributes immediately. **Escape or click-away cancels** (does not select UFC — unlike other TSM invocations).
- **Flip Direction (§8.3):** Toggles `flipped_direction` boolean on the edge. Arrowhead flips visually, label switches between `label_forward` and `label_backward`. If `label_backward` is empty, edge label enters inline edit mode. See Phase 8 for details.
- **Delete Node (§8.4):** No confirmation. Cascade:
  1. Delete all connected edges from `edgesMap`.
  2. Wiki links in other nodes targeting the deleted node become "broken" (Phase 9 §10).
  3. Node removed from todo list.
  4. If node was CCN, editor panel closes and CCN is cleared.
- **Delete Edge (§8.5):** Remove edge from `edgesMap`. Cascade:
  1. Remove from unmentioned list (Phase 9 §11).
  2. Wiki links in the source's wiki that target the edge's target become "broken" (Phase 9 §10). Repair menu gains "Recreate relation" option.
- **Fit Map (§8.6):** Smooth animated `fitView()`. Already implemented.
- **Zoom to 100% (§8.7):** Reset zoom to 1:1, centred on CCN. Smooth animation.

### 7.3 Edge Creation Flows (§7)

#### Connectable Handles (§7.1)

Nodes have connectable handles that appear on hover. Edge creation is initiated by dragging from a handle. Handles are styled as small circles that fade in on `group-hover`.

#### Drop on Existing Node (§7.2)

If the drag is stopped over another node (or its handle), AND no edge already exists between the pair (§3.5 constraint), a new edge is created:
- `label_forward: '????'`, `label_backward: ''`, `flipped_direction: false`
- Edge label enters inline edit mode with "????" selected → user types the label.
- Focus goes to the **edge label**.

#### Drop on Empty Canvas (§7.3)

If the drag is stopped on empty canvas:
1. TSM appears at drop position (§6).
2. User selects a type.
3. New node created with `label: '????'`, `type_name: selectedType`, `is_unplaced: false` (since the user chose the position).
4. New edge created between source and new node with `label_forward: '????'`.
5. Focus goes to the **edge label** (in edit mode, "????" selected).
6. **Tab** moves focus to the new node's title (also in edit mode, "????" selected).

#### Focus Rules (§7.4)

| Creation flow | Focus target |
|---------------|-------------|
| Node + edge created together | Edge label first; Tab → node title |
| Node only (Add Node, double-click canvas) | Node title |
| Edge only (drop on existing node) | Edge label |

### 7.4 Keyboard Shortcuts (§4)

| Shortcut | Action |
|----------|--------|
| Delete / Backspace | Delete selected node(s) and their attached edges (cascade per §8.4) |
| Double-click canvas | Show TSM at click position; create node of chosen type (§6) |
| Double-click node title | Enter inline edit mode on node title (not a dialog) |
| Double-click edge label | Enter inline edit mode on edge label |
| Escape | Context-dependent — see §4.1 below |

#### Escape Behaviour (§4.1)

| Context | Escape action |
|---------|---------------|
| Node title in edit mode (on canvas) | Revert to value before editing; exit edit mode |
| Edge label in edit mode | Revert to value before editing; exit edit mode |
| Wiki text editor (in editor panel) | **Commit** current content and close editor panel |
| Concept title (in editor panel) | **Revert** to value before editing; close editor panel |
| Selected nodes (no edit active) | Deselect all nodes |

### 7.5 Currently Central Node (CCN) (§5)

A node becomes CCN only via **click**. The following do NOT set CCN:
- Double-clicking the title (starts inline edit)
- Clicking UI affordances (buttons, icons on hover)
- Shift-clicking (adds to selection set instead)
- Selection via selection box

CCN visual treatment: `scale(1.1)`, warm background (`#ebe4da`), type-coloured box-shadow. Neighbours at 30% de-emphasis; distant nodes at 30% opacity.

### 7.6 Selection Model (§14)

- **Shift-drag** on empty canvas → selection box. All overlapping nodes become "selected" (not CCN).
- **Shift-click** a node → adds to selection set (does not set CCN). If set was empty, CCN + clicked node form the initial set.
- **Backspace / Delete** → deletes all selected nodes and their attached edges (cascade per §8.4).
- Dragging one selected node moves all selected nodes.
- **Edges cannot be selected.** Edges are interacted with only via right-click (context menu) or double-click (edit label). §14.3.
- Deselect: click a node (sets it as CCN), click canvas background, or Escape.

### 7.7 The "????" Placeholder (§13)

- "????" is the initial label for both new nodes and new edges.
- Only label value allowed to appear more than once in the graph.
- Nodes with label "????" are **excluded** from wiki-link autocomplete (Phase 9).
- Empty or "????" labels are flagged in the todo list via `nodeValidation.js`.

### 7.8 Node Sizing (§3.2)

Nodes have a fixed width (160px currently). Titles auto-wrap to a second line. If the title exceeds two lines, it is truncated with an ellipsis. Full title visible on hover (tooltip) and always visible in the editor panel.

### 7.9 Constraints (§3.5)

- No self-edges: a node cannot have an edge pointing to itself.
- No duplicate edges: two nodes cannot have more than one edge between them (in either direction).

### 7.10 Collaborative Features (§16)

#### Node Drag Locking (§16.1)

When a user starts dragging a node, the client acquires an optimistic lock via Y.js awareness:
- Set `awareness.setLocalStateField('dragging', { nodeId })` on drag start.
- Other clients check awareness before allowing drag on the same node.
- If lock is lost (another user's drag wins by Y.js consensus), the node reverts position.
- Lock expires when drag stops (clear awareness field).

#### Concurrent Edge Dedup (§16.2)

Two users may simultaneously create an edge between the same pair of nodes. Since only one edge is allowed (§3.5), an `observe` handler on `edgesMap` checks for duplicates after every remote update:
- Detect edges sharing the same `source_concept_uuid`/`target_concept_uuid` pair (in either direction).
- Remove the later-timestamped duplicate (compare `created_at` or Y.js clock).
- The losing user sees their edge disappear with a brief flash animation.

### 7.11 Modifications to Existing Files

| File | Changes | UX spec ref |
|------|---------|-------------|
| `CustomNode.jsx` | Enable connectable handles (appear on hover); tooltip for truncated titles; inline title editing via double-click (no dialog); "unplaced" visual state (Phase 9 §15) | §3.1, §3.2, §7.1, §15 |
| `App.jsx` | Keyboard shortcuts (§4); selection model with Shift-drag and Shift-click (§14); edge creation flows (§7); CCN click logic (§5.1); double-click canvas → TSM (§4) | §4–§7, §14 |
| `FloatingButtonBar.jsx` | "Zoom to 100%" centres on CCN (§8.7). No Add/Delete/Connect buttons — these operations are via context menu and keyboard shortcuts only. | §8.7 |
| `useGraphYjsBinding.js` | Node deletion cascade: delete connected edges, mark wiki links broken (§8.4). Edge deletion cascade: mark wiki links broken, remove from unmentioned list (§8.5). Concurrent edge dedup via `observe` handler (§16.2). Add `is_unplaced` clearing on manual drag. | §8.4, §8.5, §15, §16.2 |
| `graph_base.py` (backend) | Add `flipped_direction` boolean to `Arrow` model. Add `is_unplaced` boolean to `Concept` model. | §3.4, §15 |

---

## Phase 8: Edge Labels with LLM Suggestions

> **Authoritative UX specification:** `plans/graph-editing-UX.md` §3.3, §3.4, §8.3.

### Edge Direction Model (§3.4)

Edges have three label-related attributes in Y.js and TypeDB:

| Attribute | Type | Default | Description |
|-----------|------|---------|-------------|
| `label_forward` | string | `'????'` | Label shown when `flipped_direction` is `false` |
| `label_backward` | string | `''` | Label shown when `flipped_direction` is `true` (the inverse label) |
| `flipped_direction` | boolean | `false` | When toggled via "Flip Direction" (§8.3), arrowhead visually reverses and displayed label switches |

**Rendering logic in `App.jsx`:**
```javascript
// In the edges useMemo:
const displayLabel = edge.flipped_direction ? edge.label_backward : edge.label_forward;
const markerEnd = edge.flipped_direction ? undefined : { type: 'arrowclosed', ... };
const markerStart = edge.flipped_direction ? { type: 'arrowclosed', ... } : undefined;
```

### 8.1 Inline Edge Label Autocomplete

**Create `EdgeLabelAutocomplete.jsx`** — an inline popover (not a dialog) that appears below the `InlineEdgeLabelInput` during edge creation.

- Shows **common label suggestions** immediately based on source/target entity types.
- Shows **LLM suggestions** asynchronously (non-blocking) in a separate "AI suggestions" section.
- Selecting a suggestion fills both `label_forward` and `label_backward` on the edge in Y.js.
- Typing a custom label sets `label_forward` only; `label_backward` remains empty until the user provides it (e.g., via Flip Direction — §8.3).

### 8.2 Common Relation Types

Pre-defined labels based on entity types (loaded from schema or static config):

| Source Type | Target Type | Common Labels (forward / backward) |
|-------------|-------------|-------------------------------------|
| musician | band | "member of" / "has member", "founded" / "founded by" |
| musician | song | "performed" / "performed by", "wrote" / "written by" |
| song | genre | "belongs to" / "includes", "is a" / "contains" |
| musician | instrument | "plays" / "played by", "mastered" / "mastered by" |
| band | song | "released" / "released by", "performed" / "performed by" |

### 8.3 Flip Direction (§8.3)

Triggered via context menu → "Flip Direction":

1. Toggle `flipped_direction` boolean on the edge in Y.js.
2. Arrowhead visually reverses (marker moves from target end to source end).
3. Displayed label switches from `label_forward` to `label_backward` (or vice versa).
4. If the now-displayed label field is empty (e.g., `label_backward` was never set), the edge label enters inline edit mode so the user can provide the inverse label.

**Note:** This does NOT swap `source_concept_uuid` and `target_concept_uuid`. The underlying edge direction stays the same; only the visual direction and displayed label change.

### 8.4 Nebius LLM Integration

**Backend endpoint:** `POST /edges/suggest-labels`

Accepts source/target type + title, returns suggested label pairs:

```javascript
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8000'

export async function fetchEdgeLabelSuggestions(source, target) {
  const response = await fetch(
    `${BACKEND_URL}/edges/suggest-labels`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source_type: source.type_name,
        source_label: source.label,
        target_type: target.type_name,
        target_label: target.label,
      })
    }
  )
  // Returns: [{ label_forward: "...", label_backward: "..." }, ...]
  return await response.json()
}
```

The backend `POST /edges/suggest-labels` endpoint calls the Nebius LLM with a prompt and returns 3 `{ label_forward, label_backward }` suggestions.

---

## Phase 9: Wiki↔Graph Bidirectional Sync

> **Authoritative UX specification:** `plans/graph-editing-UX.md` §§9–12, §15.

### 9.1 New Components

| Component | File | Purpose | UX spec ref |
|-----------|------|---------|-------------|
| Wiki link autocomplete | `WikiLinkAutocomplete.jsx` | Fuzzy-match popover triggered by `[[` in wiki editor. Bottom option: "create new..." | §9 |
| Unmentioned list | `UnmentionedList.jsx` | Horizontal wrapping list below concept title in editor panel. Items are draggable into wiki. | §11 |
| Broken link repair | `BrokenLinkRepair.jsx` | Popover shown when clicking a broken wiki link. Options: create, link, recreate, remove. | §10 |

### 9.2 Wiki Link Creation Flow (§9)

When the user types `[[` in the wiki editor:

```mermaid
sequenceDiagram
    participant User
    participant Editor as Wiki Editor
    participant AC as WikiLinkAutocomplete
    participant TSM as TypeSelectorMenu
    participant YJS as Y.js

    User->>Editor: Types [[
    Editor->>AC: Show autocomplete popover
    AC->>AC: Fuzzy-match concept labels from entitiesMap
    Note over AC: Nodes with label == '????' are excluded

    alt User selects existing concept
        AC->>Editor: Insert [[wiki link]]
        Editor->>Editor: Link text selected for optional editing
        AC->>YJS: Create edge between CCN and target if none exists
    else User selects create new...
        AC->>TSM: Show Type Selector Menu
        TSM->>YJS: Create new node + edge
        Note over YJS: New node: label = typed text, is_unplaced = true
        Note over YJS: Edge: label_forward = '????'
        TSM->>Editor: Insert [[wiki link]] to new node
    end
```

**"Create new..." details:**
- New node placed SE of CCN (or SW/NE if near viewport edges).
- New node marked `is_unplaced = true` in Y.js.
- New node gets empty wiki page (`wikisMap.set(concept_uuid, new Y.XmlFragment())`).
- New node appears in todo list (missing wiki content + possibly placeholder label).
- New node does **not** become the CCN.

### 9.3 Broken Wiki Links (§10)

A wiki link becomes "broken" (strikethrough + ⚠️, non-functional) when **either**:

1. The **target entity** has been **deleted** (no entry in `entitiesMap`), OR
2. The **edge** between the source entity (CCN) and the target entity has been **deleted** (target still exists, but the relationship is gone — checked in `edgesMap`).

**Detection logic in `useBrokenLinkDetection.js`:**

```javascript
export function useBrokenLinkDetection(ydoc, sourceConceptUuid) {
  const [brokenLinks, setBrokenLinks] = useState([])

  useEffect(() => {
    if (!ydoc || !sourceConceptUuid) return

    const entitiesMap = ydoc.getMap('entities')
    const edgesMap = ydoc.getMap('edges')

    const checkLinks = () => {
      // Parse wiki content for [[links]] and check each target
      const wikiFragment = ydoc.getMap('wikis').get(sourceConceptUuid)
      if (!wikiFragment) return

      const links = extractWikiLinksFromXmlFragment(wikiFragment)
      const broken = links.filter(link => {
        const targetExists = entitiesMap.has(link.targetConceptUuid)
        if (!targetExists) return true // Case 1: target entity deleted

        // Case 2: edge between source and target deleted
        const hasEdge = Array.from(edgesMap.values()).some(edge =>
          (edge.source_concept_uuid === sourceConceptUuid &&
           edge.target_concept_uuid === link.targetConceptUuid) ||
          (edge.source_concept_uuid === link.targetConceptUuid &&
           edge.target_concept_uuid === sourceConceptUuid)
        )
        return !hasEdge
      })
      setBrokenLinks(broken)
    }

    entitiesMap.observe(checkLinks)
    edgesMap.observe(checkLinks)
    checkLinks() // initial check

    return () => {
      entitiesMap.unobserve(checkLinks)
      edgesMap.unobserve(checkLinks)
    }
  }, [ydoc, sourceConceptUuid])

  return brokenLinks
}
```

**WikiLinkNode styling for broken links:**
```css
.wiki-link--broken {
  color: #dc2626;
  text-decoration: line-through;
  cursor: pointer;
}

.wiki-link--broken::after {
  content: '⚠️';
  margin-left: 4px;
}
```

### 9.4 Broken Link Repair Menu (§10)

Clicking a broken link shows a `BrokenLinkRepair` popover with context-dependent options:

| Option | Shown when | Behaviour |
|--------|-----------|-----------|
| "Create new entity" | Always | Shows TSM → creates new node + edge; link becomes functional |
| "Link to existing concept" | Always | Search field to select an existing node; creates edge if needed |
| "Recreate relation" | Target entity still exists but edge was deleted | Recreates the deleted edge with the original labels |
| "Remove link" | Always | Removes hyperlink markup; link text stays as plain text |

### 9.5 Unmentioned List (§11)

Displayed below the concept title in `DetailPanel.jsx`. Shows edges whose targets are not mentioned via wiki links in the source's wiki text.

**Layout:** Horizontal, wrapping. Items formatted as: `<edge label> <target concept title>`, colour-coded by target type.

**Interactions:**
- **Drag** an item into the wiki editor → inserts a `[[wiki link]]` at cursor position; item removed from unmentioned list.
- **Click** an item → navigates to the target node (same as clicking a wiki link).
- Items are added/removed automatically as wiki links are created or removed.

### 9.6 Unplaced Nodes (§15)

Nodes created via the wiki editor's "create new..." flow receive an initial position but are considered "unplaced."

**Y.js entity data:** `is_unplaced: true` (boolean, default `false`).

**Visual treatment in `CustomNode.jsx`:**
- Yellowish background colour
- Elevated box-shadow suggesting the node is floating
- Subtle wobble CSS animation

**Clearing the flag:** `is_unplaced` is set to `false` when **any user** manually drags the node. The following do **NOT** clear the flag:
- Panning the canvas
- Zooming
- "Fit Map"
- Auto-layout algorithms (they reposition the node but keep it marked as unplaced)

**Implementation in `useGraphYjsBinding.js`:**
```javascript
const updateEntityPosition = useCallback((entityId, position, isManualDrag = false) => {
  if (!entitiesMap) return;
  const normalizedId = String(entityId);
  const existing = normalizeEntityRecord(normalizedId, entitiesMap.get(normalizedId));
  if (existing) {
    const updates = {
      ...existing,
      position_x: Number(position?.x ?? 0),
      position_y: Number(position?.y ?? 0),
    };
    // Only clear is_unplaced on manual drag
    if (isManualDrag && existing.is_unplaced) {
      updates.is_unplaced = false;
    }
    entitiesMap.set(normalizedId, updates);
  }
}, [entitiesMap]);
```

### 9.7 Unfinished Nodes Update (§12)

A node is "unfinished" if any of the following are true:
- Label is "????" or empty
- Type is UFC (Unidentified Flying Concept)
- Schema-needed attributes are not filled in
- Has no wiki article (has_wiki = false)
- **Wiki text contains broken links** (to deleted entities or deleted edges)

The "has broken links" criterion must be added to `nodeValidation.js` and reflected in both the todo panel and beneath the concept title in the editor panel.

### 9.8 Modifications to Existing Files

| File | Changes | UX spec ref |
|------|---------|-------------|
| `WikiLinkNode.js` | Add broken-link styling (strikethrough + ⚠️). Non-functional when broken. Click shows repair menu. | §10 |
| `WikiLinkColorPlugin.js` | Detect broken state: target entity deleted OR edge between source and target deleted. | §10 |
| `MarkdownEditor.jsx` | Integrate `WikiLinkAutocomplete` for `[[` trigger. Filter out "????" nodes from results. | §9, §13 |
| `DetailPanel.jsx` | Add `UnmentionedList` below concept title. Show broken-link count in unfinished reasons. | §11, §12 |
| `CustomNode.jsx` | Implement "unplaced" visual state: yellowish bg, elevated shadow, wobble animation. | §15 |
| `useGraphYjsBinding.js` | Support `is_unplaced` boolean. Clear on manual drag only (not pan/zoom/fitMap/auto-layout). | §15 |
| `nodeValidation.js` | Add "has broken wiki links" as an unfinished criterion. | §12 |
| `graph_base.py` (backend) | Add `is_unplaced` boolean to `Concept` model. | §15 |

---

## Phase 10: Polish & Error Handling

### Goal
Add **robustness**: offline detection, reconnection UI, loading states, error boundaries.

### Changes
1. Connection status indicator (connected/reconnecting/offline) in graph area
2. Optimistic UI with conflict resolution for concurrent edits
3. Error boundaries around collaborative components (graph, wiki editor, presence)
4. Debounced persistence in Hocuspocus (not every keystroke triggers TypeDB write)
5. Graceful fallback when LLM is unavailable (show only common suggestions)

---

## File Structure (Phases 7–10)

### New Files

```
my-react-flow-app/src/
├── store/
│   └── knowledgeGraphAtoms.js       # (existing) Jotai atoms — Y.js syncs to these
├── hooks/
│   ├── useYjsProvider.js            # (existing) Y.js connection + awareness
│   ├── useGraphYjsBinding.js        # (existing, modified) Jotai ↔ Y.js sync + cascades
│   ├── useWikiYjsBinding.js         # (existing) Lexical ↔ Y.js
│   ├── useSchemaDiscovery.js        # (existing) Schema fetch from backend
│   └── useBrokenLinkDetection.js    # NEW: Detect broken wiki links (entity + edge deletion)
├── components/
│   ├── AuthScreen.jsx               # (existing) Login & Team selection
│   ├── UserPresence.jsx             # (existing) Avatar bar of connected users
│   ├── GraphContextMenu.jsx         # NEW: Radix right-click menu
│   ├── TypeSelectorMenu.jsx         # NEW: Type selection popover with keyboard nav
│   ├── InlineEdgeLabelInput.jsx     # NEW: Edge label input at edge midpoint
│   ├── EdgeLabelAutocomplete.jsx    # NEW: Inline popover with suggestions
│   ├── WikiLinkAutocomplete.jsx     # NEW: [[ trigger autocomplete in wiki editor
│   ├── UnmentionedList.jsx          # NEW: Draggable unmentioned relations panel
│   └── BrokenLinkRepair.jsx         # NEW: Broken link repair popover
├── contexts/
│   └── YjsContext.js                # (existing) Y.js context provider
├── utils/
│   ├── colorUtils.js                # (existing) Entity type colours
│   ├── collaboratorColors.js        # (existing) User presence colours
│   ├── nodeValidation.js            # (existing, modified) Add broken-links criterion
│   ├── graphTraversal.js            # (existing) BFS distance calculation
│   └── edgeLabelSuggestions.js      # NEW: LLM + common label fetching
└── ...

backend/app/
├── models/
│   └── graph_base.py                # (existing, modified) Add flipped_direction + is_unplaced
├── routers/
│   ├── auth.py                      # (existing) JWT login
│   ├── graph_v2.py                  # (existing) Graph CRUD + Y.Doc persistence
│   └── schema.py                    # (existing) Schema discovery
└── services/
    ├── typedb.py                    # (existing) TypeDB client
    └── nebius.py                    # NEW: LLM client for label suggestions
```

### Modified Files (Phases 7–10)

| File | Changes | Phase |
|------|---------|-------|
| `App.jsx` | Context menu handlers, selection model (Shift-drag/Shift-click), edge creation flows, CCN click logic, double-click canvas → TSM, keyboard shortcuts | 7 |
| `CustomNode.jsx` | Connectable handles on hover, tooltip for truncated titles, inline title editing via double-click (no dialog), unplaced visual state | 7, 9 |
| `FloatingButtonBar.jsx` | "Zoom to 100%" centres on CCN (no Add/Delete/Connect buttons) | 7 |
| `useGraphYjsBinding.js` | Delete cascade (edges + wiki links), edge dedup, `is_unplaced` clearing on manual drag, `flipped_direction` support | 7, 9 |
| `MarkdownEditor.jsx` | Integrate `WikiLinkAutocomplete` for `[[` trigger, filter out "????" nodes | 9 |
| `DetailPanel.jsx` | Add `UnmentionedList` below concept title, broken-link count in reasons | 9 |
| `WikiLinkNode.js` | Broken-link styling (strikethrough + ⚠️), click → repair popover | 9 |
| `WikiLinkColorPlugin.js` | Detect broken state (entity deleted OR edge deleted) | 9 |
| `nodeValidation.js` | Add "has broken wiki links" unfinished criterion | 9 |
| `graph_base.py` | Add `flipped_direction` to `Arrow`, `is_unplaced` to `Concept` | 7, 9 |

---

## Implementation Order (Phases 7–10)

> **Note:** Phases 0–6 are already implemented. The order below covers only the remaining phases. See `plans/collaborative-editing-execution-plan.md` for the full phase dependency graph.

### Parallel Tracks

```
Track A - Infrastructure:  P0 → P1 → P2 → P3 → P4 → P5  (COMPLETE)
Track B - Graph Editing:              P7 → P8
Track C - Wiki Editing:                    P6 → P9 → P10  (P6 COMPLETE)

Merge points:
- P7 requires P2 (needs persistence + schema migrations for flipped_direction, is_unplaced)
- P8 requires P7 (needs inline edge label input) + P2 (needs backend for LLM)
- P9 requires P6 (needs wiki collaboration) + P7 (needs graph editing UI)
- P10 requires P9
```

### Phase 7 Tasks
- [ ] Create `GraphContextMenu.jsx` with Radix context menu
- [ ] Create `TypeSelectorMenu.jsx` with keyboard nav and type-ahead
- [ ] Create `InlineEdgeLabelInput.jsx` positioned at edge midpoint
- [ ] Implement edge creation flows (handle drop on node, handle drop on canvas)
- [ ] Implement selection model (Shift-drag box, Shift-click)
- [ ] Add keyboard shortcuts (Delete, double-click canvas/node/edge, Escape)
- [ ] Implement node deletion cascade in `useGraphYjsBinding.js`
- [ ] Implement edge deletion cascade in `useGraphYjsBinding.js`
- [ ] Add concurrent edge dedup handler in `observeEdges`
- [ ] Add node drag locking via Y.js awareness
- [ ] Add `flipped_direction` to `Arrow` model in `graph_base.py`
- [ ] Add `is_unplaced` to `Concept` model in `graph_base.py`
- [ ] Update `normalizeEdgeRecord()` for `flipped_direction`
- [ ] Update `normalizeEntityRecord()` for `is_unplaced`

### Phase 8 Tasks
- [ ] Create `EdgeLabelAutocomplete.jsx` (inline popover, NOT a dialog)
- [ ] Create `edgeLabelSuggestions.js` utility
- [ ] Create `POST /edges/suggest-labels` backend endpoint
- [ ] Create `nebius.py` LLM client service
- [ ] Implement common label suggestions per entity type pair
- [ ] Implement async LLM suggestions (non-blocking)
- [ ] Implement "Flip Direction" context menu action with `flipped_direction` toggle
- [ ] Update edge rendering in `App.jsx` to respect `flipped_direction`

### Phase 9 Tasks
- [ ] Create `WikiLinkAutocomplete.jsx` with `[[` trigger
- [ ] Create `UnmentionedList.jsx` with drag-to-wiki
- [ ] Create `BrokenLinkRepair.jsx` with all four repair options
- [ ] Create `useBrokenLinkDetection.js` (checks both entity deletion AND edge deletion)
- [ ] Implement unplaced node visual state in `CustomNode.jsx`
- [ ] Add `is_unplaced` clearing on manual drag in `useGraphYjsBinding.js`
- [ ] Add "has broken wiki links" to `nodeValidation.js`
- [ ] Update `DetailPanel.jsx` with unmentioned list and broken-link reasons
- [ ] Update `WikiLinkNode.js` with broken-link styling
- [ ] Update `WikiLinkColorPlugin.js` with broken-state detection

### Phase 10 Tasks
- [ ] Add connection status indicator (connected/reconnecting/offline)
- [ ] Add error boundaries around collaborative components
- [ ] Implement debounced persistence in Hocuspocus
- [ ] Graceful LLM fallback (common suggestions only)
- [ ] Optimistic UI with conflict resolution

---

## Testing Strategy

### Manual Testing Scenarios

**Phases 0–6 (Infrastructure & Collaboration):**

1. **Multi-Team Isolation**: User in Team Alpha creates a node; User in Team Beta does not see it; another User in Team Alpha does.
2. **Persistence**: Restart Docker containers → data survives.
3. **Real-time Sync**: Two users in same team see live updates to graph and wiki.
4. **Auth Flow**: Invalid/missing token rejects WebSocket connection.
5. **Presence**: Connected users see each other's avatars; disconnected users fade out.
6. **Wiki Collaboration**: Two users edit same entity's wiki → both see cursors and merged changes.

**Phase 7 (Graph Editing UI):**

7. **Context Menu**: Right-click canvas/node/edge shows correct options per target.
8. **TSM**: Double-click canvas → TSM appears; type selected → node created with "????" in edit mode.
9. **Edge Creation (drop on node)**: Drag handle to existing node → edge created, "????" label in edit mode.
10. **Edge Creation (drop on canvas)**: Drag handle to empty canvas → TSM → node + edge created; focus on edge label; Tab → node title.
11. **Inline Editing**: Double-click node title/edge label → inline edit mode, not a dialog. Escape reverts; Enter keeps.
12. **Selection**: Shift-drag → selection box; Shift-click → add to selection; Delete → cascade delete.
13. **Node Deletion Cascade**: Delete node → connected edges deleted, wiki links broken, CCN panel closes if was CCN.
14. **Collaborative Drag Lock**: Two users drag same node → only one wins; loser's node reverts.
15. **Edge Dedup**: Two users create same edge → dedup removes duplicate.

**Phase 8 (Edge Labels + Direction):**

16. **Common Suggestions**: Create edge between musician and band → autocomplete shows "member of", "founded", etc.
17. **LLM Suggestions**: After ~2s, AI suggestions appear non-blocking in popover.
18. **Flip Direction**: Right-click edge → Flip Direction → arrowhead reverses, label switches. If no inverse label, edit mode activates.

**Phase 9 (Wiki↔Graph Sync):**

19. **Wiki Autocomplete**: Type `[[` in wiki → autocomplete popover with concept titles; "????" nodes excluded.
20. **Create New from Wiki**: Select "create new..." → TSM → new node (unplaced) + edge created.
21. **Unplaced Node Visuals**: Wiki-created node has yellowish bg, wobble; drag clears flag.
22. **Unmentioned List**: Create edge in graph → target appears in unmentioned list; drag to wiki → link created.
23. **Broken Links (entity deleted)**: Delete a node → wiki links to it show strikethrough + ⚠️.
24. **Broken Links (edge deleted)**: Delete an edge → wiki links from source to target become broken with "Recreate relation" option.
25. **Broken Link Repair**: Click broken link → repair popover with correct options.

**Phase 10 (Polish):**

26. **Connection Loss**: Kill Hocuspocus → UI shows "Reconnecting..."; restart → auto-reconnects.
27. **LLM Unavailable**: LLM down → only common suggestions shown (no crash).

> **Note**: For detailed per-test acceptance criteria, see `plans/collaborative-editing-execution-plan.md` (Phases 7–10 acceptance test tables).

---

## Environment Variables

**Frontend (.env):**
```
VITE_BACKEND_URL=http://localhost:8000
VITE_HOCUSPOCUS_URL=ws://localhost:1234
```

**Backend (.env):**
```
TYPEDB_HOST=typedb
TYPEDB_PORT=1729
JWT_SECRET=your-secret-key
NEBIUS_URL=http://nebius:8080
```

**Hocuspocus Server (.env):**
```
PORT=1234
BACKEND_URL=http://backend:8000
```

---

## Success Criteria

1. ✅ Multiple teams can operate in isolated knowledge bases
2. ✅ Data persists to separate TypeDB databases per team
3. ✅ All client access to TypeDB is mediated by FastAPI backend
4. ✅ Real-time collaboration works within a team
5. ✅ Authentication secures team access
6. ✅ Existing graph/wiki editing features are preserved and collaborative
7. ⬜ Full graph editing interaction model works per UX spec (inline editing, TSM, context menu, selection, deletion cascades)
8. ⬜ Edge labels support forward/backward with flip-direction toggle
9. ⬜ Wiki↔graph bidirectional sync: `[[` autocomplete, unmentioned list, broken link detection + repair
10. ⬜ Unplaced nodes have distinct visual treatment, cleared on manual drag
11. ⬜ Application is robust against network failures and concurrent edits
