# Migration Plan: Wiki Content from Filesystem to TypeDB

## 1. Current State Analysis

### 1.1 File-Based Wiki Inventory

There are **34 static markdown files** stored in two locations:

| Location | Purpose | Used By |
|----------|---------|---------|
| [`knowledge-graph/wiki/*.md`](knowledge-graph/wiki/) | Canonical seed files | Hocuspocus Dockerfile, Vite dev server |
| [`my-react-flow-app/public/knowledge-graph/wiki/*.md`](my-react-flow-app/public/knowledge-graph/wiki/) | Duplicate for Vite static serving | Vite production build |

Each file follows the naming convention `{id} - {Title}.md` (e.g., `1 - Luna Rivers.md`) and contains rich markdown with `[[wiki-link]]` syntax.

### 1.2 Every Code Location Touching Wiki Files

#### A. Filesystem I/O — Server-Side

| File | Lines | What It Does |
|------|-------|-------------|
| [`vite.config.js`](my-react-flow-app/vite.config.js:12) | 12–41 | `serveKnowledgeGraph()` Vite plugin reads `.md` files from `knowledge-graph/` via `fs.readFileSync` and serves them as `text/markdown` at `/knowledge-graph/wiki/*` |
| [`hocuspocus-server/src/index.js`](hocuspocus-server/src/index.js:118) | 118–139 | `loadSeedData()` reads `knowledge-graph/example-data.json` via `fs.readFileSync` for graph seeding (does NOT read wiki `.md` files directly) |
| [`hocuspocus-server/Dockerfile`](hocuspocus-server/Dockerfile:19) | 19 | `COPY knowledge-graph/ /knowledge-graph/` copies the entire directory including wiki files into the container image |

#### B. HTTP Fetch — Client-Side

| File | Lines | What It Does |
|------|-------|-------------|
| [`wikiLoader.js`](my-react-flow-app/src/utils/wikiLoader.js:6) | 6–67 | `loadWikiContent(node)` constructs path `/knowledge-graph/wiki/{id} - {title}.md` and `fetch()`es the markdown content |
| [`useWikiYjsBinding.js`](my-react-flow-app/src/hooks/useWikiYjsBinding.js:141) | 141–160 | `getInitialMarkdown()` calls `loadWikiContent()` to seed initial content into the collaborative editor |
| [`useWikiYjsBinding.js`](my-react-flow-app/src/hooks/useWikiYjsBinding.js:162) | 162–225 | `seedWikisIfEmpty()` bulk-registers wiki entries in `wikisMap` (registry only — does NOT load content) |

#### C. Editor Consumption

| File | Lines | What It Does |
|------|-------|-------------|
| [`MarkdownEditor.jsx`](my-react-flow-app/src/components/MarkdownEditor.jsx:564) | 564–611 | `CollaborativeMarkdownEditor` checks if `Y.XmlElement` wiki root has content; if empty, resolves initial markdown from `getInitialMarkdown()` |
| [`MarkdownEditor.jsx`](my-react-flow-app/src/components/MarkdownEditor.jsx:585) | 585–604 | `resolveInitialMarkdown()` — the async fallback path that calls `getInitialMarkdown()` then hydrates Lexical |
| [`App.jsx`](my-react-flow-app/src/App.jsx:387) | 387–422 | Legacy fallback: when collaborative wiki is unavailable, calls `loadWikiContent()` directly and puts it in `wikiContent` state |
| [`App.jsx`](my-react-flow-app/src/App.jsx:1229) | 1229–1259 | Wiki seed effect: once Y.js is synced, calls `seedWikisIfEmpty()` to register all entity wikis |

#### D. Static File Dependencies

| File/Dir | What It Is |
|----------|-----------|
| [`knowledge-graph/wiki/`](knowledge-graph/wiki/) | 34 `.md` files — canonical seed content |
| [`my-react-flow-app/public/knowledge-graph/wiki/`](my-react-flow-app/public/knowledge-graph/wiki/) | Duplicate copy for Vite static serving |

---

## 2. Full Wiki Data Flow — Current vs Target

### 2.1 Current Flow

```mermaid
flowchart TD
    A[34 static .md files on disk] -->|Vite dev server plugin| B[HTTP /knowledge-graph/wiki/*.md]
    A -->|Vite prod build copies to dist/| B
    B -->|fetch in loadWikiContent| C[wikiLoader.js]
    C -->|called by| D[useWikiYjsBinding.getInitialMarkdown]
    D -->|called by| E[CollaborativeMarkdownEditor.resolveInitialMarkdown]
    E -->|seeds| F[Y.XmlElement wiki-root-entityId]
    F -->|Lexical CollaborationPlugin| G[Live collaborative editing]
    G -->|Y.js CRDT sync| H[Hocuspocus server]
    H -->|blob persistence only| I[Y.Doc opaque blob]

    C -->|legacy fallback when no collab| J[App.jsx wikiContent state]
    J --> K[LegacyMarkdownEditor]

    style A fill:#FDD,stroke:#C00
    style B fill:#FDD,stroke:#C00
    style C fill:#FDD,stroke:#C00
    style I fill:#FFD,stroke:#AA0
```

### 2.2 Target Flow

```mermaid
flowchart TD
    subgraph Persistence
        DB[(TypeDB concept_wiki_content)]
        API[Backend API]
        DB <-->|read/write| API
    end

    subgraph Hocuspocus
        HP[Hocuspocus server]
        XML[Y.XmlElement wiki-root-entityId]
        HP <-->|Y.js CRDT sync| XML
        HP -->|onStoreDocument: serialize dirty wiki roots| SER[Serialize XmlElement to markdown]
        SER -->|PUT wiki_content| API
    end

    subgraph Frontend
        SEL[User selects concept] -->|lazy| FETCH[GET /concepts/uuid/wiki]
        FETCH -->|wiki_content markdown| API
        API -->|markdown string| SEED[Seed Y.XmlElement if empty]
        SEED --> XML
        XML -->|Lexical CollaborationPlugin| EDIT[Live collaborative editing]
        EDIT --> XML
    end

    subgraph Seeding
        JSON[example-data.json with wiki_content] -->|loadSeedData| HP2[Hocuspocus seed]
        HP2 -->|POST concepts with wiki_content| API
    end

    style DB fill:#DFD,stroke:#0A0
    style API fill:#DFD,stroke:#0A0
```

**Key architectural decisions:**
- **No wiki content in `entitiesMap`** — the Y.js graph structure stays lean
- **Lazy loading** — Y.XmlElement is created and seeded from TypeDB only when user opens a wiki
- **Separate wiki persistence** — wiki content is serialized from Y.XmlElement → markdown → TypeDB independently from graph sync
- **TypeDB is the durable store** — replaces filesystem `.md` files entirely

---

## 3. Data Model Changes

### 3.1 New Attribute Class — Backend

Add to [`backend/app/models/graph_base.py`](backend/app/models/graph_base.py:47):

```python
class ConceptWikiContent(String):
    """Full wiki-page markdown content for a concept entity.
    Supports [[wiki-link]] syntax. May be empty for newly created entities."""
    pass
```

Add optional field to [`Concept`](backend/app/models/graph_base.py:100) entity:

```python
class Concept(Entity):
    # ... existing fields ...
    wiki_content: ConceptWikiContent | None = None  # New optional field
```

### 3.2 TypeDB Schema Change

```typeql
attribute concept_wiki_content, value string;

entity concept @abstract,
    owns concept_wiki_content;
```

TypeDB `string` values have no explicit length limit, so markdown blobs of any size are supported.

### 3.3 Existing `description` Field — Unchanged

The existing [`ConceptDescription`](backend/app/models/graph_base.py:47) attribute keeps its current role as a short display summary. It is NOT repurposed for wiki content.

---

## 4. New API Endpoints

### 4.1 Wiki Content CRUD

These endpoints handle wiki content separately from the graph entity lifecycle:

```
GET    /teams/{team_slug}/concepts/{concept_uuid}/wiki
  -> Returns: { "wiki_content": "## Early Career\n\nLuna Rivers emerged..." }
  -> Returns 404 if concept not found
  -> Returns { "wiki_content": "" } if concept has no wiki content

PUT    /teams/{team_slug}/concepts/{concept_uuid}/wiki
  Body: { "wiki_content": "## Early Career\n\n..." }
  -> Updates wiki_content on the concept
  -> Returns: { "status": "ok", "concept_uuid": "..." }
```

### 4.2 Bulk Wiki Persistence (for Hocuspocus sync)

```
POST   /teams/{team_slug}/wiki/bulk
  Body: {
    "wikis": [
      { "concept_uuid": "019471a8-...", "wiki_content": "## ..." },
      { "concept_uuid": "019471a9-...", "wiki_content": "## ..." }
    ]
  }
  -> Bulk-updates wiki_content for multiple concepts
  -> Returns: { "status": "ok", "updated": 5 }
```

This is used by the Hocuspocus `onStoreDocument` handler to persist all dirty wiki roots in a single request.

### 4.3 Changes to Existing Endpoints

| Endpoint | Change |
|----------|--------|
| `GET /teams/{slug}/graph` | **No change** — does NOT include `wiki_content` (lazy loading) |
| `GET /teams/{slug}/concepts` | **No change** — does NOT include `wiki_content` by default |
| `GET /teams/{slug}/concepts/{uuid}` | **No change** — does NOT include `wiki_content` (use `/wiki` sub-resource) |
| `POST /teams/{slug}/concepts` | **Optional** — accepts `wiki_content` for seed/import scenarios |
| `POST /teams/{slug}/graph` | **Accepts** `wiki_content` in concept payloads for seeding but does NOT include it in graph read responses |

---

## 5. Component-by-Component Migration

### 5.1 Backend: GraphService + Router

#### A. New wiki methods in [`graph_service.py`](backend/app/services/graph_service.py)

```python
def get_wiki_content(self, concept_uuid: str) -> str | None:
    """Get wiki_content for a concept. Returns None if concept not found."""
    concept = self._get_concept_entity(concept_uuid)
    if concept is None:
        return None
    return getattr(concept.wiki_content, 'value', '') if concept.wiki_content else ''

def update_wiki_content(self, concept_uuid: str, wiki_content: str) -> bool:
    """Update wiki_content on a concept. Returns False if concept not found."""
    concept = self._get_concept_entity(concept_uuid)
    if concept is None:
        return False
    concept.wiki_content = ConceptWikiContent(wiki_content)
    concept.updated_at = UpdatedAt(_utc_now())
    type(concept).manager(self.db).update(concept)
    return True

def bulk_update_wiki_content(self, wikis: list[dict]) -> int:
    """Bulk update wiki_content for multiple concepts."""
    updated = 0
    for entry in wikis:
        if self.update_wiki_content(entry['concept_uuid'], entry['wiki_content']):
            updated += 1
    return updated
```

#### B. New routes in [`graph_v2.py`](backend/app/routers/graph_v2.py)

```python
@router.get("/teams/{team_slug}/concepts/{concept_uuid}/wiki")
async def get_wiki(team_slug, concept_uuid, service):
    ...

@router.put("/teams/{team_slug}/concepts/{concept_uuid}/wiki")
async def update_wiki(team_slug, concept_uuid, body, service):
    ...

@router.post("/teams/{team_slug}/wiki/bulk")
async def bulk_update_wiki(team_slug, body, service):
    ...
```

#### C. Update `upsert_full_graph()` to handle `wiki_content` in seed payloads

The [`upsert_full_graph()`](backend/app/services/graph_service.py:541) method needs to pass `wiki_content` through when present in concept payloads.

### 5.2 Hocuspocus: Wiki Persistence Extension

#### A. New wiki sync in [`typedb-sync.js`](hocuspocus-server/src/extensions/typedb-sync.js)

Add wiki extraction and persistence alongside graph sync:

```javascript
function extractWikiContentFromYDoc(document) {
  const wikisMap = document.getMap('wikis');
  const wikis = [];

  for (const [entityId, registration] of wikisMap.entries()) {
    if (registration !== 'registered') continue;

    const rootName = `wiki-root-${entityId}`;
    const xmlRoot = document.get(rootName, Y.XmlElement);

    if (xmlRoot._length === 0) continue; // Not yet loaded, skip

    // Serialize Y.XmlElement to markdown
    const markdown = serializeXmlElementToMarkdown(xmlRoot);
    wikis.push({ concept_uuid: entityId, wiki_content: markdown });
  }

  return wikis;
}
```

**Important**: The `serializeXmlElementToMarkdown()` function needs to convert Lexical's Y.XmlElement structure back to markdown with `[[wiki-link]]` syntax preserved. This likely requires running a headless Lexical serialization or using a simpler XML-to-markdown converter.

#### B. Add to `onStoreDocument` handler

```javascript
async onStoreDocument({ document, documentName }) {
  const teamSlug = getTeamSlug(documentName);

  // Existing: persist graph entities and edges
  const graph = extractGraphFromYDoc(document);
  await persistGraphToBackend(teamSlug, graph);

  // New: persist dirty wiki content
  const wikis = extractWikiContentFromYDoc(document);
  if (wikis.length > 0) {
    await persistWikiToBackend(teamSlug, wikis);
  }
}
```

### 5.3 Hocuspocus: Seeding with Wiki Content

#### A. Embed wiki content in [`example-data.json`](knowledge-graph/example-data.json)

Add `wiki_content` field to each seed entity:

```json
{
  "id": 1,
  "type": "musician",
  "title": "Luna Rivers",
  "description": "Guitarist and founding member of The Neon Collective...",
  "wiki_content": "## Early Career\n\nLuna Rivers emerged on the music scene...",
  "birth_year": 1992,
  ...
}
```

#### B. Update [`transformSeedData()`](hocuspocus-server/src/index.js:48)

Include `wiki_content` in the transformed entity:

```javascript
return {
  concept_uuid: oldIdToUuid.get(id),
  type_name: normalizeConceptType(type),
  label: title ?? '',
  description,
  wiki_content: wiki_content ?? '',  // New
  ...domainAttributes,
};
```

**Note**: The `wiki_content` will flow through `populateYDocFromGraph()` into `entitiesMap` during seeding. The separate wiki `onStoreDocument` handler then extracts it and sends it to the backend wiki bulk endpoint. After seeding, the `wiki_content` field can be removed from `entitiesMap` entries since it is not needed at runtime in Y.js.

**Alternative simpler approach**: During seed, call the backend wiki bulk endpoint directly with the seed wiki content, bypassing Y.js entirely for wiki seeding.

### 5.4 Frontend: Replace File-Based Loading with API

#### A. Replace [`wikiLoader.js`](my-react-flow-app/src/utils/wikiLoader.js) with API-based loader

```javascript
export async function loadWikiContent(conceptUuid, teamSlug) {
  const backendUrl = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8000';
  const response = await fetch(
    `${backendUrl}/teams/${encodeURIComponent(teamSlug)}/concepts/${encodeURIComponent(conceptUuid)}/wiki`
  );

  if (!response.ok) return '';

  const data = await response.json();
  return data.wiki_content ?? '';
}
```

#### B. Update [`useWikiYjsBinding.js`](my-react-flow-app/src/hooks/useWikiYjsBinding.js:141)

Change `getInitialMarkdown()` to fetch from the backend API instead of the filesystem:

```javascript
const getInitialMarkdown = useCallback(async (entityId) => {
  const normalizedId = normalizeEntityId(entityId);
  if (!normalizedId) return '';

  // Fetch wiki content from TypeDB via backend API
  return loadWikiContent(normalizedId, teamSlug);
}, [teamSlug]);
```

The `teamSlug` needs to be passed into this hook. It can come from the YjsContext.

#### C. [`CollaborativeMarkdownEditor`](my-react-flow-app/src/components/MarkdownEditor.jsx:564) — minimal changes

The existing flow already works with this pattern:
1. Check if `Y.XmlElement` is empty → if so, call `getInitialMarkdown()` (now hits API)
2. Seed Lexical with returned markdown
3. Subsequent edits go through Y.js collaboration

The only change is that `getInitialMarkdown()` now fetches from the backend API instead of the Vite static file server. The async nature is preserved.

#### D. Update [`App.jsx`](my-react-flow-app/src/App.jsx:387) legacy fallback

The legacy path needs `teamSlug` passed to `loadWikiContent()`.

#### E. Remove [`serveKnowledgeGraph()`](my-react-flow-app/vite.config.js:12) Vite plugin

No more filesystem serving needed.

#### F. Simplify wiki seed effect in [`App.jsx`](my-react-flow-app/src/App.jsx:1229)

The `seedWikisIfEmpty()` call can be simplified since wiki content is no longer needed at seed time — the registry-only approach in `wikisMap` remains the same. Wiki content is loaded lazily when the user actually opens a wiki panel.

---

## 6. Serialization: Y.XmlElement → Markdown

### 6.1 The Challenge

Lexical stores its collaborative state as a `Y.XmlElement` tree (an XML-like structure of elements and text nodes). To persist wiki content to TypeDB, this needs to be serialized back to markdown with `[[wiki-link]]` syntax.

### 6.2 Approaches

| Approach | Pros | Cons |
|----------|------|------|
| **A. Headless Lexical serialization** (run Lexical in Node.js on Hocuspocus) | Exact fidelity with the editor's own conversion; uses existing `WikiLinkTransformer` | Requires Lexical + JSDOM/happy-dom on the server; adds dependency weight |
| **B. Direct Y.XmlElement → markdown converter** | Lightweight; no Lexical dependency on server | Must replicate Lexical's serialization logic; fragile if Lexical format changes |
| **C. Client-side serialization** | No server-side Lexical needed; frontend serializes on save | Doesn't work when all clients disconnect — Hocuspocus needs to persist on its own |

**Recommendation: Approach A** (headless Lexical). Lexical already has `$convertToMarkdownString()` and the project already has `WikiLinkTransformer`. Running Lexical headless in Node.js is well-supported with `@lexical/headless`.

### 6.3 Server-Side Serialization Implementation

```javascript
import { createHeadlessEditor } from '@lexical/headless';
import { $convertToMarkdownString } from '@lexical/markdown';
import { createBinding } from '@lexical/yjs';
// ... import transformers including WikiLinkTransformer

function serializeXmlElementToMarkdown(xmlRoot) {
  const editor = createHeadlessEditor({ nodes: EDITOR_NODES });

  // Bind Y.XmlElement to Lexical editor
  // Read state and serialize to markdown
  editor.update(() => {
    const markdown = $convertToMarkdownString(TRANSFORMERS_WITH_WIKI);
    return markdown;
  });
}
```

The exact implementation details will need prototyping, as binding a `Y.XmlElement` to a headless Lexical editor requires careful initialization.

---

## 7. Performance Considerations

### 7.1 Lazy Loading Benefits

By NOT including `wiki_content` in the graph response:
- The initial `GET /teams/{slug}/graph` response stays small (entity metadata only)
- Y.js `entitiesMap` stays lean (no large text blobs)
- Wiki content is only fetched when the user actually needs it

### 7.2 TypeDB String Storage

TypeDB `string` attributes have no explicit size limit. Wiki content ranges from 0.5–3 KB per entity. Even at scale with thousands of entities, individual wiki reads are fast key lookups.

### 7.3 Wiki Persistence Overhead

The `onStoreDocument` debounce now includes wiki serialization. Since wiki Y.XmlElement roots only exist for entities whose wiki has been opened during the session, the number of dirty roots is typically small (1–5 at a time). The serialization cost is proportional to the number of opened wikis, not the total number of entities.

### 7.4 No Additional Caching Needed

- During a live session, the Y.XmlElement is the cache — subsequent reads of the same wiki are instant
- TypeDB is only consulted on first open of a wiki in a session
- Multiple users in the same Hocuspocus room share the Y.XmlElement, so only the first user triggers the TypeDB fetch

---

## 8. Migration Strategy: Existing Content Transfer

### 8.1 One-Time Migration Script

Create a script (Node.js or Python) that:

1. Reads all 34 `.md` files from `knowledge-graph/wiki/`
2. Parses the filename to extract `{id}` and `{title}`
3. Strips the `# Title` heading (matching the logic in [`wikiLoader.js`](my-react-flow-app/src/utils/wikiLoader.js:52))
4. Maps the old numeric `{id}` to the UUIDv7 `concept_uuid` using the same deterministic `uuidv5()` derivation used in [`hocuspocus-server/src/index.js`](hocuspocus-server/src/index.js:63)
5. Writes the content into `example-data.json` as the `wiki_content` field
6. Optionally: directly calls `PUT /teams/{slug}/concepts/{uuid}/wiki` to update existing TypeDB data

### 8.2 Edge Cases

| Edge Case | Handling |
|-----------|----------|
| **Orphaned wiki files** (file exists but no matching entity in `example-data.json`) | Log a warning; do not migrate. These are dead content. |
| **Missing wiki files** (entity exists but no `.md` file) | Set `wiki_content` to empty string. Entity functions normally with no wiki. |
| **Encoding issues** | All files are UTF-8. The migration script validates encoding and rejects files with invalid byte sequences. |
| **Wiki files with ID-title mismatch** | Match by numeric ID prefix only, not title. |
| **Entities created at runtime** (not from seed data) | These never had `.md` files. They will have `wiki_content: ''` or whatever was entered through the collaborative editor. |
| **Multiple TypeDB team databases** | Run the migration per team database. |
| **Live Y.XmlElement roots in active sessions** | These are NOT overwritten by the migration. The TypeDB wiki_content is only consulted when a Y.XmlElement is empty. Active session content takes precedence. |

### 8.3 Seeding Strategy for Fresh Databases

```mermaid
flowchart TD
    A[example-data.json with wiki_content] -->|loadSeedData| B[transformSeedData]
    B -->|seedDocument| C[Y.Doc entitiesMap + edgesMap]
    C -->|onStoreDocument| D[extractGraphFromYDoc]
    D -->|POST /teams/slug/graph| E[TypeDB: entities + edges]

    B -->|extract wiki_content fields| F[Collect wiki payloads]
    F -->|POST /teams/slug/wiki/bulk| G[TypeDB: concept_wiki_content]

    style G fill:#DFD,stroke:#0A0
```

1. Hocuspocus reads `example-data.json` including `wiki_content`
2. Graph entities and edges are seeded as today via `populateYDocFromGraph()`
3. Additionally, wiki content is extracted from seed data and sent to the backend wiki bulk endpoint
4. Y.XmlElement roots are NOT created at seed time (lazy loading)

---

## 9. API Contract Changes Summary

### 9.1 New Endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/teams/{slug}/concepts/{uuid}/wiki` | GET | Fetch wiki content for a single concept |
| `/teams/{slug}/concepts/{uuid}/wiki` | PUT | Update wiki content for a single concept |
| `/teams/{slug}/wiki/bulk` | POST | Bulk-update wiki content (Hocuspocus sync) |

### 9.2 Breaking Changes

| Change | Impact | Who Adapts |
|--------|--------|------------|
| `loadWikiContent()` signature changes (adds `teamSlug` param, removes filesystem path) | **Breaking** for any import of `wikiLoader.js` | [`useWikiYjsBinding.js`](my-react-flow-app/src/hooks/useWikiYjsBinding.js:4) |
| `getInitialMarkdown()` now needs `teamSlug` | **Breaking** for callers | [`MarkdownEditor.jsx`](my-react-flow-app/src/components/MarkdownEditor.jsx:590), [`App.jsx`](my-react-flow-app/src/App.jsx:387) |
| Vite `serveKnowledgeGraph()` plugin removed | **Breaking** — `/knowledge-graph/wiki/*` URLs stop working | Only `wikiLoader.js` uses these |
| E2E test expectations around wiki seeding timing | **May break** — fetching from API vs Vite static server | [`phase6.steps.ts`](my-react-flow-app/e2e/steps/phase6.steps.ts) |

### 9.3 Non-Breaking Changes

- New `wiki_content` field on Concept entity — additive, optional
- New API endpoints — additive
- `GET /teams/{slug}/graph` unchanged — no wiki content in response
- Existing `description` field unchanged

---

## 10. Files to Delete After Migration

| File/Directory | Reason |
|----------------|--------|
| `knowledge-graph/wiki/*.md` (34 files) | Content migrated into `example-data.json` and TypeDB |
| `my-react-flow-app/public/knowledge-graph/wiki/*.md` (34 files) | Duplicate copy, no longer needed |

Files to modify heavily:
| File | Change |
|------|--------|
| [`my-react-flow-app/src/utils/wikiLoader.js`](my-react-flow-app/src/utils/wikiLoader.js) | Rewrite: filesystem fetch → backend API fetch |
| [`my-react-flow-app/vite.config.js`](my-react-flow-app/vite.config.js) | Remove `serveKnowledgeGraph()` plugin and `fs`/`path` imports |

---

## 11. Implementation Order

### Phase 1: Backend Schema + API (deploy independently)

- [ ] Add `ConceptWikiContent` attribute class to [`graph_base.py`](backend/app/models/graph_base.py)
- [ ] Add `wiki_content` optional field to `Concept` entity
- [ ] Add `get_wiki_content()`, `update_wiki_content()`, `bulk_update_wiki_content()` to [`graph_service.py`](backend/app/services/graph_service.py)
- [ ] Add wiki GET/PUT/bulk-POST routes to [`graph_v2.py`](backend/app/routers/graph_v2.py)
- [ ] Update `upsert_full_graph()` to pass through `wiki_content` when present
- [ ] Verify TypeDB schema sync creates the new `concept_wiki_content` attribute
- [ ] Add tests for new wiki CRUD endpoints

> **Rollback**: Remove attribute class, field, and routes. All changes are additive.

### Phase 2: Seed Data Migration (deploy independently)

- [ ] Write migration script to read 34 `.md` files and inject `wiki_content` into `example-data.json`
- [ ] Update [`transformSeedData()`](hocuspocus-server/src/index.js:48) to include `wiki_content`
- [ ] Add wiki seeding logic to Hocuspocus seed flow (call wiki bulk endpoint after graph seed)
- [ ] Verify fresh team seeding includes wiki content in TypeDB
- [ ] Update Hocuspocus Dockerfile to only copy `example-data.json` (not entire `knowledge-graph/wiki/` directory)

> **Rollback**: Revert `example-data.json`. Seed data does not affect live databases.

### Phase 3: Hocuspocus Wiki Persistence (requires Phase 1)

- [ ] Add `@lexical/headless` dependency to hocuspocus-server
- [ ] Implement `serializeXmlElementToMarkdown()` for Y.XmlElement → markdown conversion
- [ ] Implement `extractWikiContentFromYDoc()` to collect dirty wiki roots
- [ ] Implement `persistWikiToBackend()` to call wiki bulk endpoint
- [ ] Add wiki persistence to `onStoreDocument` handler in [`typedb-sync.js`](hocuspocus-server/src/extensions/typedb-sync.js:214)
- [ ] Test: edit wiki → verify content appears in TypeDB

> **Rollback**: Remove wiki persistence from `onStoreDocument`. Wiki content falls back to Y.Doc blob.

### Phase 4: Frontend Replacement (requires Phase 1, coordinated deploy)

- [ ] Rewrite [`wikiLoader.js`](my-react-flow-app/src/utils/wikiLoader.js) to fetch from backend API instead of filesystem
- [ ] Update [`useWikiYjsBinding.js`](my-react-flow-app/src/hooks/useWikiYjsBinding.js:141) `getInitialMarkdown()` to use new `loadWikiContent()` with teamSlug
- [ ] Pass `teamSlug` through to wiki loading chain (via YjsContext or prop)
- [ ] Update [`App.jsx`](my-react-flow-app/src/App.jsx:387) legacy fallback path
- [ ] Remove [`serveKnowledgeGraph()`](my-react-flow-app/vite.config.js:12) Vite plugin
- [ ] Remove `fs` and `path` imports from `vite.config.js`
- [ ] Update E2E tests in [`phase6.steps.ts`](my-react-flow-app/e2e/steps/phase6.steps.ts)
- [ ] Verify: new concept → open wiki → edit → close → reopen → content persists from TypeDB

> **Rollback**: Revert frontend to use old filesystem-based `wikiLoader.js`. Static files still exist on disk until Phase 5.

### Phase 5: Existing Data Migration (requires Phase 1, per-team)

- [ ] Write one-time migration script to `PUT` wiki content onto existing concepts in TypeDB for each active team
- [ ] Run migration per team database
- [ ] Verify wiki content appears in `GET /teams/{slug}/concepts/{uuid}/wiki` responses
- [ ] For active Hocuspocus sessions: Y.XmlElement roots already in memory take precedence; TypeDB content is only used for cold-start

> **Rollback**: `wiki_content` defaults to empty string. Old wiki content remains in Y.Doc XML roots.

### Phase 6: Cleanup (after Phase 4+5 are stable)

- [ ] Delete `knowledge-graph/wiki/*.md` (34 files)
- [ ] Delete `my-react-flow-app/public/knowledge-graph/wiki/*.md` (34 files)
- [ ] Update ARCHITECTURE.md to reflect new wiki persistence via TypeDB
- [ ] Update `knowledge-graph/schema.md` to document `wiki_content` attribute
- [ ] Update `plans/typedb-structured-graph-migration.md` Section 8 (wiki persistence is no longer out of scope)

> **Rollback**: Restore files from git history.

---

## 12. Rollback Strategy

| Phase | Rollback Impact | Data Loss Risk |
|-------|----------------|----------------|
| Phase 1 (schema + API) | None — additive changes only | None |
| Phase 2 (seed data) | None — only affects new databases | None |
| Phase 3 (Hocuspocus wiki sync) | Wiki edits stop persisting to TypeDB; Y.Doc blob still has them | None — blob persistence is the fallback |
| Phase 4 (frontend swap) | **Critical cutover** — revert frontend, ensure static files still exist | None if static files are present |
| Phase 5 (data migration) | wiki_content reverts to empty; old Y.XmlElement content still in Y.Doc blobs | None |
| Phase 6 (cleanup) | Restore deleted files from git | None |

**Key safety property**: At no point during the migration is wiki content lost. The Y.Doc blob (which includes Y.XmlElement roots) continues to be the fallback persistence mechanism until Phase 3+4 are proven stable.
