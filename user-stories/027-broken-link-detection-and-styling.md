# 027: Broken Link Detection and Styling

## User Story

**As a** wiki editor user,
**I want** wiki links to visually show as "broken" when their target entity or the connecting edge has been deleted,
**so that** I can immediately see which references in my wiki text are no longer valid.

## Description

A wiki link becomes "broken" when either:
1. The **target entity** has been deleted (no entry in `entitiesMap`), OR
2. The **edge** between the source entity (CCN) and the target entity has been deleted (the target still exists, but the relationship is gone).

Broken links display with strikethrough text, a red colour, and a ⚠️ indicator. They stop functioning as hyperlinks (clicking does not navigate). Instead, clicking shows the broken link repair menu (story 028).

Detection must be reactive — when a remote collaborator deletes a node or edge, the broken state updates automatically for all clients viewing affected wiki pages.

**Source references:**
- UX spec §10 (Broken Wiki Links)
- Technical design §9.3 (Broken Wiki Links), §9.8 (WikiLinkNode.js and WikiLinkColorPlugin.js modifications)

## Acceptance Criteria

### AC-1: Broken link on entity deletion

```gherkin
Given node A's wiki contains [[link to B]]
When node B is deleted (by any collaborator)
Then the [[link to B]] in node A's wiki shows strikethrough + red text + ⚠️
And the link no longer functions as a hyperlink
```

### AC-2: Broken link on edge deletion

```gherkin
Given node A's wiki contains [[link to B]] and an edge A→B exists
When the edge A→B is deleted (by any collaborator) but node B still exists
Then the [[link to B]] shows broken styling (strikethrough + red + ⚠️)
And the link no longer navigates
```

### AC-3: Link repairs when conditions are restored

```gherkin
Given [[link to B]] is currently broken because the edge A→B was deleted
When the edge A→B is recreated (by any collaborator)
Then the broken styling is removed
And the link becomes functional again
```

### AC-4: Visual styling of broken links

```gherkin
Given a broken wiki link
When it is rendered in the wiki editor
Then it has:
  - Red text colour (#dc2626 or similar)
  - Strikethrough text decoration
  - A ⚠️ indicator after the link text
  - Cursor: pointer (for repair menu click)
```

### AC-5: Broken link click does not navigate

```gherkin
Given a broken wiki link to node B
When I click on it
Then it does NOT navigate to node B or change the CCN
Instead it opens the repair menu (story 028)
```

### AC-6: Multiple broken links detected

```gherkin
Given node A's wiki contains [[link to B]], [[link to C]], and [[link to D]]
And node B is deleted and edge A→C is deleted
Then [[link to B]] and [[link to C]] both show broken styling
And [[link to D]] remains functional
```

### AC-7: Detection reacts to Y.js changes

```gherkin
Given the wiki page for node A is open
When a remote collaborator deletes node B
Then within 2 seconds, [[link to B]] in node A's wiki shows broken styling
Without the local user needing to refresh or re-open the page
```

### AC-8: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Hook**: Create `useBrokenLinkDetection.js` in `my-react-flow-app/src/hooks/`. It observes both `entitiesMap` and `edgesMap` for changes and computes which wiki links in the current entity's wiki are broken.
- **Detection logic**: For each wiki link in the current entity's wiki:
  1. Check if the target `concept_uuid` exists in `entitiesMap`. If not → broken (case 1).
  2. Check if any edge in `edgesMap` connects the source (CCN) and target (in either direction). If not → broken (case 2).
- **WikiLinkNode.js modification**: Add a `broken` property to the `WikiLinkNode` class. When `broken === true`, apply the CSS class `wiki-link--broken` which renders the strikethrough + red + ⚠️ styling.
- **WikiLinkColorPlugin.js modification**: Extend to check broken state alongside the existing colour logic. When a link is broken, override the colour with the broken styling.
- **CSS** (in `App.css`):
  ```css
  .wiki-link--broken {
    color: #dc2626;
    text-decoration: line-through;
    cursor: pointer;
  }
  .wiki-link--broken::after {
    content: ' ⚠️';
    font-size: 0.8em;
  }
  ```
- **Reactivity**: The hook runs observers on `entitiesMap` and `edgesMap`. When either changes, re-evaluate all links in the current wiki. Use Lexical's `editor.update()` to apply/remove the broken class on `WikiLinkNode` instances.

## Dependencies

None — builds on existing WikiLinkNode and WikiLinkColorPlugin infrastructure from Phase 6. Benefits from node deletion (story 012) and edge deletion (story 016) already being implemented but can be developed in parallel since it's purely reactive.
