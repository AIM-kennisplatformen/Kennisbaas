# 036: Multi-Select with Selection Summary

> **Superseded.** This story describes the DEMAND Knowledge Cloud at `/cloud.html`, which is retired and answers `404`. The [published site](../plans/published-site-spec.md) replaces it, and the published site has no multi-select, selection summary, or group move. The text below is the prototype's history.

## User Story

**As a** domain representative preparing a cross-domain conversation,
**I want** to select a group of nuggets with a selection box or Shift-click and see how that group spreads over domains, how the nuggets relate to each other and to which other domains they connect,
**so that** I can frame a topic for federated collaboration from a chosen set of problems and solutions instead of one nugget at a time.

## Description

The exploration view follows Miro's canvas conventions. With the **Select** tool (arrow in the zoom bar, key `V`, the default) dragging on empty space draws a selection box; `Shift` + drag adds to the selection; `Shift` + click adds or removes a single nugget. With the **Hand** tool (key `H`) dragging on empty space pans instead; `Space` + drag always pans, and scrolling pans in both tools. Collapsed domains are never part of a selection.

Selected nuggets get a ring in the text colour. When a selection exists and no nugget is in focus, the selected nuggets and the relations among them stay bright and everything else dims.

The detail panel switches to a **selection summary**:

- title: `<n> nuggets selected`, with problems and solutions counted;
- summary: number of domains and number of relations among the selected nuggets;
- one chip per domain in the selection with its count; clicking a chip keeps only that domain in the selection;
- "Relations to nuggets outside the selection", grouped by domain with counts;
- the list of selected nuggets grouped by domain; clicking one opens it in focus.

Dragging a selected nugget moves the whole selection; all moved nuggets are pinned. `Esc` clears the selection before it clears the focus. The line under the logo shows `<n> selected`.

## Acceptance Criteria

### AC-1: Selection box

```gherkin
Given the Select tool is active and the cloud shows expanded nuggets
When I drag on empty space around six nuggets and release
Then those six nuggets are selected and marked with a ring
And the panel title reads "6 nuggets selected"
```

### AC-2: Shift adds and removes

```gherkin
Given six nuggets are selected
When I Shift-click a seventh nugget
Then seven nuggets are selected
When I Shift-click one of them again
Then six nuggets are selected
```

### AC-3: Summary content

```gherkin
Given 17 problems of Data Governance are selected
Then the summary reads "1 domain · 0 relations among them"
And the domain chip reads "Data Governance 17"
And "Relations to nuggets outside the selection" lists the connected domains with counts, largest first
```

### AC-4: Group move

```gherkin
Given three nuggets are selected
When I drag one of them 80 px to the right
Then all three move 80 px to the right and stay pinned there
```

### AC-5: Tools and panning

```gherkin
Given the Hand tool is active
When I drag on empty space
Then the view pans and nothing is selected
Given the Select tool is active
When I hold Space and drag on empty space
Then the view pans and nothing is selected
```

### AC-6: Clearing

```gherkin
Given a selection exists
When I press Esc
Then the selection is cleared and the panel returns to the focused nugget, or closes if none is in focus
```
