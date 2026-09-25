# 038: My Own Arrangement, Remembered for the Next Visit

## User Story

**As a** data professional who comes back to the same knowledge base more than once,
**I want** to move nuggets and domains where they make sense to me and find that arrangement again on my next visit,
**so that** the view stays mine and I do not have to rebuild my bearings every time I open it.

## Description

A reader who returns to a knowledge base builds a mental map of it. If the picture is reshuffled by the physics on every visit, that map is thrown away each time. This story makes the arrangement personal and durable, without a login and without touching anyone else's view.

Behaviour:

- **Moving is allowed and sticks.** Dragging a nugget pins it where it is dropped, shown by a dashed ring. Dragging a collapsed domain moves that whole domain, and its nuggets open in the new place. Dragging a selection moves and pins the whole group.
- **The arrangement is remembered in the browser, per knowledge base.** Pinned nuggets, moved domains, which domains are open, the layout, the label setting, the theme and the zoom are stored locally when they change, and restored on the next visit to the same address. Nothing is sent to the server; this is one reader's own view, not a shared state.
- **Restoring is visible and reversible.** On a restored visit the line under the logo says the view was restored, with one control to return to the standard view. Recenter already releases pins and puts domains back; it also clears what was stored.
- **Sharing stays separate.** A link copied with "Copy link" carries the arrangement in the address so a colleague opens the same picture. Opening someone else's link does not overwrite the reader's own stored arrangement unless they save it.
- **Stale data is handled.** If the knowledge base has changed and a stored nugget no longer exists, that entry is dropped silently and the rest is restored.

## Acceptance Criteria

### AC-1: A move is kept within the session

```gherkin
Given the exploration view is open
When I drag a nugget 200 px to the left and release it
Then it stays there with a dashed ring
And the physics does not pull it back
```

### AC-2: The arrangement returns on the next visit

```gherkin
Given I have pinned three nuggets and moved one domain
When I close the page and open the same address again
Then those three nuggets sit where I left them
And that domain sits where I moved it
And the line under the logo says the view was restored
```

### AC-3: Back to the standard view

```gherkin
Given a restored arrangement is shown
When I choose Home (until release 0.23: Recenter)
Then every pin is released, the domains are back in the ring, and the standard view is shown
When I open the page again
Then the standard view is shown, not the old arrangement
```

### AC-4: Separate per knowledge base

```gherkin
Given I have an arrangement for knowledge base A
When I open knowledge base B
Then B opens in its standard view
And returning to A shows A's arrangement
```

### AC-5: Sharing does not overwrite

```gherkin
Given I have my own arrangement
When I open a link from a colleague that carries a different arrangement
Then I see their picture
And after returning to the plain address my own arrangement is still there
```

### AC-6: Nuggets that no longer exist

```gherkin
Given my stored arrangement contains a nugget that has since been removed
When I open the page
Then the rest of the arrangement is restored and no error is shown
```

## Notes

Moving, pinning and group moves already work in the exploration view; what is open is the storing and restoring, the "view restored" notice, and the separation between a shared link and a personal arrangement. Related: [036](036-multi-select-with-selection-summary.md) for group moves, [037](037-data-professional-finding-knowledge.md) for the persona, and step 4 of `knowledge-cloud/ROADMAP.md` for the shared-link half.
