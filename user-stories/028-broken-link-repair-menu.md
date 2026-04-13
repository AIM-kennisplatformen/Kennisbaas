# 028: Broken Link Repair Menu

## User Story

**As a** wiki editor user,
**I want** to click on a broken wiki link and see a repair menu with options to fix it,
**so that** I can quickly resolve broken references without manual editing.

## Description

When the user clicks on a broken wiki link (detected by story 027), a popover repair menu appears with context-dependent options:

| Option | Shown when | Behaviour |
|--------|-----------|-----------|
| "Create new entity" | Always | Shows TSM → creates new node + edge; link becomes functional |
| "Link to existing concept" | Always | Shows a search field to select an existing node; creates edge if needed |
| "Recreate relation" | Target entity exists but edge was deleted | Recreates the deleted edge with `label_forward: '????'` |
| "Remove link" | Always | Removes hyperlink markup; link text stays as plain text |

All repair actions write to Y.js and sync to all collaborators.

**Source references:**
- UX spec §10 (Broken Wiki Links — repair menu)
- Technical design §9.4 (Broken Link Repair Menu)

## Acceptance Criteria

### AC-1: Click broken link shows repair popover

```gherkin
Given a broken wiki link to "Deleted Node" in the wiki editor
When I click on it
Then a repair popover appears near the link
And it shows available repair options
```

### AC-2: "Create new entity" option

```gherkin
Given the repair popover is showing for a broken link
When I click "Create new entity"
Then the TSM appears
After selecting a type:
  - A new node is created with the link text as label
  - An edge is created from the CCN to the new node
  - The wiki link updates to reference the new node (becomes functional)
  - The broken styling is removed
```

### AC-3: "Link to existing concept" option

```gherkin
Given the repair popover is showing for a broken link
When I click "Link to existing concept"
Then a search field appears within the popover
When I type and select "Miles Davis"
Then the wiki link updates to reference Miles Davis
And an edge is created from the CCN to Miles Davis if one does not exist
And the broken styling is removed
```

### AC-4: "Recreate relation" option when target exists

```gherkin
Given a broken link to node B where B still exists but the edge A→B was deleted
Then the repair popover shows "Recreate relation" as an option
When I click "Recreate relation"
Then edge A→B is recreated with label_forward "????"
And the wiki link becomes functional again
And the broken styling is removed
```

### AC-5: "Recreate relation" NOT shown when target deleted

```gherkin
Given a broken link to a deleted node (target does not exist in entitiesMap)
Then the repair popover does NOT show "Recreate relation"
Only "Create new entity", "Link to existing concept", and "Remove link" are shown
```

### AC-6: "Remove link" option

```gherkin
Given a broken link with text "Old Reference"
When I click "Remove link"
Then the WikiLinkNode is replaced with plain text "Old Reference"
And the broken styling disappears (the text is now just plain text)
```

### AC-7: Popover closes on action completion

```gherkin
Given the repair popover is open
When I complete any repair action
Then the popover closes
And the wiki editor remains active
```

### AC-8: Click-away closes popover

```gherkin
Given the repair popover is open
When I click outside the popover
Then the popover closes without any repair action
```

### AC-9: Collaborative sync of repairs

```gherkin
Given two clients A and B viewing the same wiki page
When client A clicks a broken link and selects "Recreate relation"
Then client B sees:
  - The edge reappear on the graph canvas
  - The wiki link styling change from broken to functional
  All within 2 seconds
```

### AC-10: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Component**: Create `BrokenLinkRepair.jsx` in `my-react-flow-app/src/components/`. Renders as a Radix `Popover` or shadcn `Popover`.
- **Trigger**: `WikiLinkNode`'s click handler (in `WikiLinkColorPlugin` or a new plugin) checks if the link is broken. If broken → show `BrokenLinkRepair`. If not broken → existing hover/navigate behaviour.
- **"Create new entity"**: Reuses the same creation flow as story 024 ("create new from wiki"). Creates node, edge, and updates the `WikiLinkNode` reference.
- **"Link to existing concept"**: A mini search/autocomplete within the popover. Filters `entitiesMap` entries (excluding "????" labels). On selection, update the `WikiLinkNode`'s `concept_uuid` attribute. Create edge if needed.
- **"Recreate relation"**: Determine the original node pair from the `WikiLinkNode`'s stored `concept_uuid`. Create a new edge: `edgesMap.set(uuid, { source_concept_uuid: ccnId, target_concept_uuid: linkTargetId, label_forward: '????', ... })`.
- **"Remove link"**: In Lexical, replace the `WikiLinkNode` with a `TextNode` containing the same text content.
- **Broken state detection**: Use the `useBrokenLinkDetection` hook from story 027 to determine which options to show.

## Dependencies

- [003-type-selector-menu.md](003-type-selector-menu.md) — TSM for "Create new entity" option
- [027-broken-link-detection-and-styling.md](027-broken-link-detection-and-styling.md) — broken link detection that triggers the repair menu
