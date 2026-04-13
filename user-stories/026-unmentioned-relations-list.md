# 026: Unmentioned Relations List

## User Story

**As a** wiki editor user,
**I want** to see a list of graph edges whose targets are not mentioned in my wiki text,
**so that** I can drag them into the wiki or notice relationships I haven't written about yet.

## Description

The "unmentioned list" is displayed below the concept title in the editor panel (`DetailPanel.jsx`). It shows edges connected to the currently viewed entity (CCN) whose targets are NOT mentioned via `[[wiki link]]` in the entity's wiki text.

Items display as: `<edge label> <target concept title>`, colour-coded by target type. They are laid out horizontally and wrap.

Users can:
- **Drag** an item into the wiki editor to insert a `[[wiki link]]` at the cursor position. The item disappears from the unmentioned list.
- **Click** an item to navigate to the target node (same as clicking a wiki link).

The list updates automatically when wiki links are added or removed, or when edges are created or deleted.

**Source references:**
- UX spec §11 (Unmentioned List)
- Technical design §9.5 (Unmentioned List)

## Acceptance Criteria

### AC-1: Unmentioned items shown for edges without wiki links

```gherkin
Given node A (CCN) has edges to B, C, and D
And the wiki text of A contains [[link to B]] but not to C or D
Then the unmentioned list shows two items: one for the A→C edge and one for the A→D edge
```

### AC-2: Item format

```gherkin
Given an unmentioned edge from A to C with label "inspired"
And C has type "musician" with colour #4CAF50
Then the unmentioned list item shows "inspired C's Title"
And it is colour-coded with the musician colour
```

### AC-3: Drag item into wiki inserts link

```gherkin
Given the unmentioned list contains an item for node C
When I drag the item into the wiki editor at the cursor position
Then a [[wiki link]] to C is inserted at that position
And the item disappears from the unmentioned list
```

### AC-4: Click item navigates to target

```gherkin
Given the unmentioned list contains an item for node C
When I click on the item
Then the CCN changes to node C
And the editor panel shows node C's details
```

### AC-5: Adding wiki link removes from list

```gherkin
Given node C appears in the unmentioned list
When I type [[C's Title]] in the wiki editor (creating a link to C by any means)
Then node C disappears from the unmentioned list
```

### AC-6: Removing wiki link adds to list

```gherkin
Given the wiki text contains [[link to C]] and C is not in the unmentioned list
When I delete the [[link to C]] from the wiki text
And no other links to C remain in the wiki
Then an item for node C appears in the unmentioned list
```

### AC-7: Edge deletion removes from list

```gherkin
Given the unmentioned list shows an item for edge A→C
When the edge A→C is deleted (by any user)
Then the item for C disappears from the unmentioned list
(Since the edge no longer exists, there is nothing to be "unmentioned")
```

### AC-8: New edge appears in list if not wiki-linked

```gherkin
Given node A has no edge to node D
When a new edge A→D is created (by any user)
And A's wiki text does not contain a link to D
Then an item for D appears in the unmentioned list
```

### AC-9: Collaborative sync

```gherkin
Given two clients A and B connected to the same team room
When client A creates an edge from the CCN to a new node
Then client B's unmentioned list updates to include the new edge within 2 seconds

When client A drags an unmentioned item into the wiki
Then client B sees the wiki link appear and the unmentioned item disappear within 2 seconds
```

### AC-10: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Component**: Create `UnmentionedList.jsx` in `my-react-flow-app/src/components/`.
- **Data derivation**: Compute the unmentioned list by:
  1. Get all edges where `source_concept_uuid === ccnId || target_concept_uuid === ccnId`.
  2. Get the "other" node ID for each edge.
  3. Extract all wiki link target IDs from the CCN's wiki content (parse `Y.XmlFragment` for `WikiLinkNode`s).
  4. Filter: edges whose "other" node is NOT in the wiki link target set.
- **Wiki content parsing**: Use Lexical's `$getRoot().getAllTextNodes()` or traverse the `Y.XmlFragment` to find wiki link node references. WikiLinkNode stores `concept_uuid` as a data attribute.
- **Drag-and-drop**: Use HTML5 drag API or React DnD. The drag payload contains the target concept UUID. The Lexical editor needs a drop handler that inserts a `WikiLinkNode`.
- **Reactivity**: The list must re-derive when `edgesMap` changes (Y.js observer) or when the wiki `Y.XmlFragment` changes (Lexical collaboration sync). Use `useEffect` with appropriate dependencies.
- **Placement**: Render in `DetailPanel.jsx` between the concept title and the wiki editor.

## Dependencies

- [023-wiki-link-autocomplete.md](023-wiki-link-autocomplete.md) — wiki link infrastructure that determines what's "mentioned"
