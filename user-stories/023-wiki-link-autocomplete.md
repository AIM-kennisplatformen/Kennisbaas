# 023: Wiki Link Autocomplete

## User Story

**As a** wiki editor user,
**I want** an autocomplete popover to appear when I type `[[` in the wiki editor,
**so that** I can quickly link to existing concepts without remembering exact names.

## Description

When the user types `[[` in the Lexical wiki editor, a fuzzy-matching autocomplete popover appears showing concept titles from `entitiesMap`. The user types to filter, arrow-keys to navigate, and Enter to select. Selecting a match inserts a `[[wiki link]]` with the concept title as link text (selected so the user can change it). The bottom option is always "create new..." which becomes the sole option when the user has typed `]]`.

Nodes with `label === '????'` are excluded from the autocomplete results per UX spec §13.

When a wiki link is created to an existing concept that has no edge connecting it to the current CCN, an edge is automatically created between them.

**Source references:**
- UX spec §9 (Wiki Editor & Links), §13 ("????" placeholder exclusion)
- Technical design §9.2 (Wiki Link Creation Flow)

## Acceptance Criteria

### AC-1: Autocomplete triggers on [[

```gherkin
Given I am editing a wiki article in the editor panel
When I type "[["
Then an autocomplete popover appears near the cursor position
And it shows concept titles fuzzy-matching what I type after [[
```

### AC-2: Fuzzy matching filters results

```gherkin
Given the autocomplete popover is showing
When I type "mil" after [[
Then the list filters to concepts matching "mil" (e.g., "Miles Davis")
```

### AC-3: Nodes with "????" label excluded

```gherkin
Given a node exists with label "????"
When the autocomplete popover shows matching results
Then the "????" node does not appear in the list
```

### AC-4: Selecting a match inserts wiki link

```gherkin
Given I type "[[Mil" and the autocomplete shows "Miles Davis"
When I select "Miles Davis" from the list
Then "[[Miles Davis]]" is inserted in the wiki text as a WikiLinkNode
And the link text "Miles Davis" is selected so I can optionally change it
```

### AC-5: Edge auto-created if none exists

```gherkin
Given the CCN is "John Coltrane" and no edge exists to "Miles Davis"
When I create a wiki link to "Miles Davis" via autocomplete
Then a new edge is created from "John Coltrane" to "Miles Davis" with label_forward "????"
And the edge appears on the graph canvas
```

### AC-6: No duplicate edge created

```gherkin
Given the CCN already has an edge to "Miles Davis"
When I create a wiki link to "Miles Davis"
Then no new edge is created
And only the wiki link is inserted
```

### AC-7: "Create new..." option always present

```gherkin
Given the autocomplete is showing results for "[[New Con"
Then "create new..." is shown as the bottom option in the list
(its implementation is in story 024)
```

### AC-8: Keyboard navigation

```gherkin
Given the autocomplete popover is showing results
When I press Down arrow to highlight "Miles Davis" and press Enter
Then "Miles Davis" is selected and the wiki link is created
```

### AC-9: Click-away closes autocomplete

```gherkin
Given the autocomplete popover is open
When I click outside the popover
Then the popover closes
And the partial [[ text remains in the editor
```

### AC-10: Collaborative sync of wiki link and auto-edge

```gherkin
Given two clients A and B connected to the same team room
When client A creates a wiki link to "Miles Davis" which auto-creates an edge
Then client B sees the wiki text update with the link within 2 seconds (via Y.js Lexical collab)
And client B sees the new edge appear on the graph within 2 seconds
```

### AC-11: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Component**: Create `WikiLinkAutocomplete.jsx` in `my-react-flow-app/src/components/`.
- **Lexical plugin**: Create a Lexical plugin that detects `[[` input and triggers the autocomplete. Use Lexical's `TextNode` transform or a `$textContent` listener. Consider using `MenuPlugin` or `TypeaheadPlugin` patterns from Lexical examples.
- **Data source**: Read concept titles from `entitiesMap` in Y.js (or from the Jotai `allEntitiesAtom`). Filter out entries where `label === '????'`.
- **Fuzzy matching**: Use a simple substring or fuzzy match (e.g., `includes` on lowercased strings). For better UX, sort by match quality.
- **WikiLinkNode insertion**: Use the existing `WikiLinkNode` class from `my-react-flow-app/src/nodes/WikiLinkNode.js`. Insert via Lexical's `$insertNodes()` API.
- **Auto-edge creation**: After inserting the link, check `edgesMap` for an existing edge between CCN and the target. If none exists, create one via `edgesMap.set(uuid, { ... label_forward: '????' })`.
- **Selection of link text**: After insertion, programmatically select the link text node so the user can optionally retype it.

## Dependencies

None — builds on existing Lexical wiki editor and WikiLinkNode infrastructure from Phase 6.
