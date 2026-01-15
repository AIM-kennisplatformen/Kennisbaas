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
// Each entry syncs to entityAtomFamily(id) atom
const entitiesMap = ydoc.getMap('entities')
// entitiesMap structure:
// {
//   [entityId]: { id, type, title, position, attributes, ... }
// }

// Entity index - mirrors entityIdsAtom in Jotai
// Array of entity IDs, only changes when entities added/removed
const entityIdsArray = ydoc.getArray('entityIds')

// Edges/relationships - mirrors edgesDataAtom in Jotai
const edgesMap = ydoc.getMap('edges')
// edgesMap structure:
// {
//   [edgeId]: { id, source, target, label_forward, label_backward }
// }

// Wiki pages - one Y.Text per entity
const wikisMap = ydoc.getMap('wikis')
// wikisMap structure:
// {
//   [entityId]: Y.Text  // Lexical-compatible rich text
// }

// Awareness (ephemeral user state)
// Managed by Hocuspocus - cursors, selections, colors
```

### Jotai ↔ Y.js Mapping

| Jotai Atom | Y.js Structure | Sync Direction |
|------------|----------------|----------------|
| `entityIdsAtom` | `entityIdsArray` | Bidirectional |
| `entityAtomFamily(id)` | `entitiesMap.get(id)` | Bidirectional |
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

## Phase 4: Graph Editing Features

### 4.1 Connection Handles (Edge Creation)

**Modify CustomNode.jsx:**
- Enable `connectable` handles
- Style handles to appear on hover
- Use `onConnect` callback in App.jsx to create edge via Y.js

### 4.2 Context Menu

**Create GraphContextMenu.jsx:**

| Right-click target | Menu options |
|--------------------|--------------|
| Canvas (empty area) | Add Node → (type selector) |
| Node | Edit Title, Change Type, Delete Node |
| Edge | Edit Label, Flip Direction, Delete Edge |

### 4.3 Toolbar

**Add to FloatingButtonBar.jsx:**

```javascript
// New buttons:
<Button onClick={addNode}>Add Node</Button>
<Button onClick={deleteSelected} disabled={!hasSelection}>Delete</Button>
<Button onClick={connectSelected} disabled={selectedCount !== 2}>Connect</Button>
```

### 4.4 Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| Delete / Backspace | Delete selected node(s) or edge(s) |
| Ctrl+N | Add new node at center of viewport |
| Double-click canvas | Add node at click position |
| Double-click node | Open edit title dialog |
| Double-click edge | Edit edge label |

---

## Phase 5: Bidirectional Wiki-Graph Sync

### 5.1 Wiki Link Creation → Graph

**Scenario: User types `[[New Entity]]` in wiki editor**

```mermaid
sequenceDiagram
    participant User
    participant Lexical
    participant Sync as SyncManager
    participant Graph as Y.js Graph
    participant Dialog
    
    User->>Lexical: Types [[New Entity]]
    Lexical->>Sync: WikiLinkCreated event
    Sync->>Graph: Check if entity exists
    
    alt Entity exists - single match
        Sync->>Graph: Create edge to existing node
    else Entity exists - multiple matches
        Sync->>Dialog: Show disambiguation UI
        Dialog->>User: Select which entity
        User->>Dialog: Selects one
        Dialog->>Graph: Create edge to selected node
    else Entity does not exist
        Sync->>Dialog: Show create/link UI
        Dialog->>User: Create new or link existing?
        User->>Dialog: Create new
        Dialog->>Graph: Create node + edge
    end
```

### 5.2 Graph Node Creation → Wiki

**When node is created in graph editor:**
1. Create empty Y.Text in wikisMap
2. Node appears in "unfinished" todo list (empty description)
3. Wiki page shows placeholder "Click to add content"

### 5.3 Graph Edge Creation → Wiki

**When edge is created in graph editor:**
1. Edge added to graph with labels (user-selected + LLM inverse)
2. Add to "not-mentioned relations" list in source node's DetailPanel
3. User can drag relation into wiki text to create link

### 5.4 Broken Link Detection

**Create useBrokenLinkDetection.js:**

```javascript
export function useBrokenLinkDetection(ydoc, nodeId) {
  const [brokenLinks, setBrokenLinks] = useState([])
  
  useEffect(() => {
    const wikiText = ydoc.getMap('wikis').get(nodeId)
    const nodesMap = ydoc.getMap('graph').get('nodes')
    
    // Parse wiki for [[links]] and check if targets exist
    const checkLinks = () => {
      const links = extractWikiLinks(wikiText.toString())
      const broken = links.filter(link => !nodesMap.has(link.target))
      setBrokenLinks(broken)
    }
    
    wikiText.observe(checkLinks)
    nodesMap.observe(checkLinks)
    
    return () => { /* cleanup */ }
  }, [ydoc, nodeId])
  
  return brokenLinks
}
```

### 5.5 WikiLinkNode Styling for Broken Links

**Modify WikiLinkNode.js:**

```javascript
createDOM(config) {
  const span = document.createElement('span')
  span.className = this.__isBroken 
    ? 'wiki-link wiki-link--broken' 
    : 'wiki-link'
  
  if (this.__isBroken) {
    span.setAttribute('data-broken', 'true')
    // Add repair button/tooltip
  }
  
  return span
}
```

**CSS for broken links:**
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

### 5.6 Repair UI

**Create BrokenLinkRepair.jsx:**

Shows when clicking broken link:
- "This link points to a deleted entity"
- Options:
  - "Create new entity with this name"
  - "Link to existing entity" (with search)
  - "Remove link"

### 5.7 Not-Mentioned Relations Panel

**Add to DetailPanel.jsx:**

```javascript
<div className="not-mentioned-relations">
  <h3>Unlinked Relations</h3>
  {unlinkedEdges.map(edge => (
    <div 
      key={edge.id}
      draggable
      onDragStart={(e) => e.dataTransfer.setData('wiki-link', edge.target)}
    >
      {edge.label}: {edge.targetTitle}
    </div>
  ))}
</div>
```

**Wiki editor drop zone:**
```javascript
onDrop={(e) => {
  const linkTarget = e.dataTransfer.getData('wiki-link')
  if (linkTarget) {
    insertWikiLink(linkTarget)
  }
}}
```

---

## Phase 6: Edge Label Suggestions

### 6.1 Common Relation Types

Pre-defined labels based on entity types:

| Source Type | Target Type | Common Labels |
|-------------|-------------|---------------|
| musician | band | "member of", "founded" |
| musician | song | "performed", "wrote", "composed" |
| song | genre | "is a", "belongs to" |
| musician | instrument | "plays", "mastered" |
| band | song | "released", "performed" |

### 6.2 Edge Label Dialog

**Create EdgeLabelDialog.jsx:**

```javascript
export function EdgeLabelDialog({ source, target, onConfirm }) {
  const [label, setLabel] = useState('')
  const [inverseLabel, setInverseLabel] = useState('')
  const [llmSuggestions, setLlmSuggestions] = useState([])
  const [loading, setLoading] = useState(true)
  
  const commonSuggestions = getCommonLabels(source.type, target.type)
  
  // Fetch LLM suggestions async
  useEffect(() => {
    fetchLLMSuggestions(source, target)
      .then(suggestions => {
        setLlmSuggestions(suggestions)
        setLoading(false)
      })
  }, [])
  
  return (
    <Dialog>
      <DialogContent>
        <h3>How is "{source.title}" related to "{target.title}"?</h3>
        
        {/* Common suggestions - immediate */}
        <div className="suggestions">
          {commonSuggestions.map(s => (
            <Button 
              key={s.label}
              variant="outline"
              onClick={() => {
                setLabel(s.label)
                setInverseLabel(s.inverse)
              }}
            >
              {s.label}
            </Button>
          ))}
        </div>
        
        {/* LLM suggestions - appear when ready */}
        {loading ? (
          <Spinner />
        ) : (
          <div className="llm-suggestions">
            <span className="text-muted">AI suggestions:</span>
            {llmSuggestions.map(s => (
              <Button key={s.label} variant="ghost" onClick={() => ...}>
                {s.label} / {s.inverse}
              </Button>
            ))}
          </div>
        )}
        
        {/* Manual input */}
        <Input 
          placeholder="Or type custom label..."
          value={label}
          onChange={e => setLabel(e.target.value)}
        />
        <Input 
          placeholder="Inverse label (optional)"
          value={inverseLabel}
          onChange={e => setInverseLabel(e.target.value)}
        />
        
        <Button onClick={() => onConfirm(label, inverseLabel)}>
          Create Relation
        </Button>
      </DialogContent>
    </Dialog>
  )
}
```

### 6.3 Nebius LLM Integration

**Create nebius-client.js:**

```javascript
const NEBIUS_URL = import.meta.env.VITE_NEBIUS_URL || 'http://localhost:8080'

export async function fetchEdgeLabelSuggestions(source, target) {
  const prompt = `Given two entities in a knowledge graph:
  
Entity 1: "${source.title}" (type: ${source.type})
Entity 2: "${target.title}" (type: ${target.type})

Suggest 3 relationship labels that could connect Entity 1 → Entity 2.
For each label, also provide the inverse (Entity 2 → Entity 1).

Format as JSON array: [{"label": "...", "inverse": "..."}]`

  const response = await fetch(`${NEBIUS_URL}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'default',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7,
    })
  })
  
  const data = await response.json()
  return JSON.parse(data.choices[0].message.content)
}
```

### 6.4 Edge Direction Toggle

**Double-click edge behavior:**
1. Flip `source` and `target` in Y.js
2. Swap `label` and `inverseLabel`
3. Animate edge reversal
4. Update any wiki links that reference this edge

---

## Phase 7: File Structure Changes

### New Files

```
my-react-flow-app/src/
├── store/
│   └── knowledgeGraphAtoms.js    # (existing) Jotai atoms - Y.js will sync to these
├── hooks/
│   ├── useYjsProvider.js         # Y.js connection + awareness
│   ├── useGraphYjsBinding.js     # Sync Jotai atoms ↔ Y.js
│   ├── useWikiYjsBinding.js      # Sync Lexical ↔ Y.js
│   └── useBrokenLinkDetection.js # Detect broken wiki links
├── components/
│   ├── AuthScreen.jsx            # Login & Team selection
│   ├── UserPresence.jsx          # Avatar bar of connected users
│   ├── GraphContextMenu.jsx      # Right-click menu
│   ├── EdgeLabelDialog.jsx       # Label editor with suggestions
│   ├── BrokenLinkRepair.jsx      # Fix broken links UI
│   └── UnlinkedRelations.jsx     # Drag-to-wiki panel
├── utils/
│   ├── api-client.js             # FastAPI client
│   └── sync-rules.js             # Bidirectional sync logic
└── ...

backend/
├── app/
│   ├── main.py
│   ├── routers/
│   │   ├── auth.py
│   │   └── graph.py
│   └── services/
│       └── typedb.py
└── ...

hocuspocus-server/
├── src/
│   ├── index.js
│   └── extensions/
│       ├── auth.js
│       └── persistence.js
└── ...
```

### Modified Files

| File | Changes |
|------|---------|
| `App.jsx` | Add AuthScreen, Y.js provider, export jotaiStore for Y.js observers, context menu handlers |
| `store/knowledgeGraphAtoms.js` | No changes needed - Y.js syncs to existing atoms |
| `MarkdownEditor.jsx` | Add CollaborationPlugin, cursor awareness |
| `DetailPanel.jsx` | Add unlinked relations panel, broken link indicators |
| `CustomNode.jsx` | Enable connection handles, add user editing indicator |
| `WikiLinkNode.js` | Add broken link styling, repair affordance |
| `database.js` | **DEPRECATED** - Replaced by backend API calls |
| `docker-compose.yml` | Add Backend and Hocuspocus services |

### Removed Files

| File | Reason |
|------|--------|
| `contexts/KnowledgeGraphContext.jsx` | Replaced by Jotai atoms in `store/knowledgeGraphAtoms.js` |

---

## Phase 8: Implementation Order

### Sprint 1: Backend Foundation
- [ ] Create FastAPI backend structure
- [ ] Implement TypeDB multi-database management
- [ ] Implement Auth router (JWT generation)
- [ ] Implement Graph router (Y.Doc persistence)
- [ ] Dockerize backend service

### Sprint 2: Collaboration Infrastructure
- [ ] Set up Hocuspocus server
- [ ] Implement Hocuspocus auth webhook (call FastAPI)
- [ ] Implement Hocuspocus persistence webhook (call FastAPI)
- [ ] Dockerize Hocuspocus service
- [ ] Update docker-compose.yml

### Sprint 3: Frontend Integration
- [ ] Create AuthScreen component (Login/Team selection)
- [ ] Implement useYjsProvider hook with JWT support
- [ ] Export jotaiStore from App.jsx for Y.js observer access
- [ ] Connect React app to Hocuspocus
- [ ] Verify multi-team isolation

### Sprint 4: Graph Sync (Jotai Integration)
- [ ] Implement useGraphYjsBinding with Jotai atom sync
- [ ] Wire Y.js entitiesMap observers to entityAtomFamily updates
- [ ] Wire Y.js entityIdsArray observer to entityIdsAtom
- [ ] Wire Y.js edgesMap observer to edgesDataAtom
- [ ] Enable node repositioning via Y.js → Jotai sync
- [ ] Add node creation (context menu + toolbar) via Jotai → Y.js
- [ ] Add node deletion
- [ ] Add edge creation with connection handles

### Sprint 5: Wiki Sync
- [ ] Integrate @lexical/yjs
- [ ] Implement cursor awareness in editor
- [ ] Enable real-time collaborative editing
- [ ] Add wiki content to Y.Doc structure

### Sprint 6: Bidirectional Sync & Polish
- [ ] Wiki link → graph edge creation
- [ ] Graph edge → wiki "not mentioned" list
- [ ] Edge label dialog with LLM suggestions (via Backend)
- [ ] User presence bar
- [ ] Broken link detection

---

## Testing Strategy

### Manual Testing Scenarios

1. **Multi-Team Isolation**:
   - User A logs into "Team Alpha", creates Node X
   - User B logs into "Team Beta", should NOT see Node X
   - User C logs into "Team Alpha", SHOULD see Node X
2. **Persistence**:
   - Restart Docker containers
   - Verify data persists in TypeDB per team
3. **Real-time Sync**:
   - Two users in same team see live updates
4. **Auth Flow**:
   - Invalid token rejects WebSocket connection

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
