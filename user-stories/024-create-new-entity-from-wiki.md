# 024: Create New Entity from Wiki Editor

## User Story

**As a** wiki editor user,
**I want** to select "create new..." from the wiki link autocomplete to create a brand new concept and link to it,
**so that** I can expand the knowledge graph directly from the wiki without switching to the canvas.

## Description

When the user types `[[Some Name]]` and selects "create new..." from the wiki link autocomplete, the Type Selector Menu (TSM) appears. After type selection:

1. A new node is created on the canvas with the typed text as initial label and the chosen type.
2. The node is placed south-east of the CCN (or SW/NE if near viewport edges).
3. The node is marked `is_unplaced = true` in Y.js.
4. A new edge is created between the CCN and the new node with `label_forward: '????'`.
5. A `[[wiki link]]` to the new node is inserted in the wiki text.
6. The new node gets an empty wiki page (`wikisMap.set(concept_uuid, new Y.XmlFragment())`).
7. The new node appears in the todo list (missing wiki content + possibly placeholder label).
8. The new node does NOT become the CCN.

All changes (node, edge, wiki link, wiki page) sync to all collaborators via Y.js.

**Source references:**
- UX spec §9 ("create new..." flow)
- Technical design §9.2 (Wiki Link Creation Flow), §9.6 (Unplaced Nodes)
- Execution plan §Phase 9 tasks

## Acceptance Criteria

### AC-1: Create new triggers TSM

```gherkin
Given I typed "[[New Concept" in the wiki editor
And I select "create new..." from the autocomplete
Then the TSM appears in creation mode
```

### AC-2: Type selection creates node with typed text

```gherkin
Given I typed "[[Jazz Fusion" and selected "create new..."
When I select type "genre" from the TSM
Then a new node is created with label "Jazz Fusion" and type_name "genre"
```

### AC-3: Node placed near CCN

```gherkin
Given the CCN is at position x=400, y=300
When the new node is created via "create new..."
Then the new node is placed approximately south-east of the CCN
(e.g., x=560, y=460 — offset by approximately 160px right and 160px down)
```

### AC-4: Node marked as unplaced

```gherkin
Given a new node was created via "create new..."
Then the node has is_unplaced=true in Y.js
And it receives the unplaced visual treatment (story 025)
```

### AC-5: Edge created between CCN and new node

```gherkin
Given the CCN is "Miles Davis" and I created "Jazz Fusion" via "create new..."
Then a new edge exists from "Miles Davis" to "Jazz Fusion"
And the edge has label_forward "????"
```

### AC-6: Wiki link inserted

```gherkin
Given I selected "create new..." after typing "[[Jazz Fusion"
When the creation completes
Then "[[Jazz Fusion]]" is inserted in the wiki text as a functional WikiLinkNode
```

### AC-7: Empty wiki page created

```gherkin
Given a new node "Jazz Fusion" was created via "create new..."
Then wikisMap in Y.js contains an entry for Jazz Fusion's concept_uuid
And it is an empty Y.XmlFragment
```

### AC-8: Node appears in todo list

```gherkin
Given the new node "Jazz Fusion" was just created
Then it appears in the unfinished todo list
With reasons including "Does not have a wiki article yet"
```

### AC-9: New node does not become CCN

```gherkin
Given "Miles Davis" is the CCN
When I create "Jazz Fusion" via "create new..."
Then "Miles Davis" remains the CCN
And the editor panel still shows "Miles Davis"
```

### AC-10: Escape in TSM creates UFC node

```gherkin
Given I selected "create new..." and the TSM is showing
When I press Escape
Then a UFC node is created with the typed text as label
And is_unplaced=true and the edge and wiki link are still created
```

### AC-11: Collaborative sync

```gherkin
Given two clients A and B connected to the same team room
When client A creates a node via "create new..." in the wiki
Then client B sees the new node appear on the canvas (unplaced visual)
And client B sees the new edge
And client B sees the wiki text update with the link
All within 2 seconds
```

### AC-12: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Placement algorithm**: Calculate position SE of CCN with offset (~160px each axis). Check viewport bounds — if too close to bottom or right, use SW or NE instead. Use `useReactFlow().getViewport()` and window dimensions.
- **Y.js transaction**: Wrap all writes (entity, entityId, edge, wikisMap entry) in a single `ydoc.transact()`.
- **Wiki page**: `ydoc.getMap('wikis').set(conceptUuid, new Y.XmlFragment())`.
- **`has_wiki` flag**: The new entity starts with `has_wiki: false`. The `has_wiki` flag gets set to `true` via the Hocuspocus persistence layer when the wiki page has content. For a freshly created empty wiki, it stays `false` until the user adds content.
- **No CCN change**: After creation, do not call the CCN selection handler. The current CCN and panel remain unchanged.

## Dependencies

- [001-schema-migrations-for-graph-editing.md](001-schema-migrations-for-graph-editing.md) — `is_unplaced` field
- [003-type-selector-menu.md](003-type-selector-menu.md) — TSM for type selection
- [023-wiki-link-autocomplete.md](023-wiki-link-autocomplete.md) — wiki autocomplete popover with "create new..." option
