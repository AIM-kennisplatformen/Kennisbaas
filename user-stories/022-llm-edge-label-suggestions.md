# 022: LLM Edge Label Suggestions

## User Story

**As a** graph editor user,
**I want** AI-generated label suggestions to appear alongside common suggestions when I'm naming an edge,
**so that** I get creative and contextually relevant relationship names based on the specific entities involved.

## Description

This story adds LLM-powered suggestions to the edge label autocomplete popover (story 021). When the inline edge label input activates, an asynchronous request is sent to the backend `POST /edges/suggest-labels` endpoint. The endpoint calls the Nebius LLM with the source and target entity types and titles, returning 3 `{ label_forward, label_backward }` suggestion pairs.

LLM suggestions appear in a separate "AI suggestions" section of the popover below the common suggestions. They load asynchronously and non-blockingly — the user can type or select common suggestions while AI suggestions are loading.

**Source references:**
- Technical design §8.4 (Nebius LLM Integration)
- Execution plan §Phase 8 tasks (LLM suggestions)

## Acceptance Criteria

### AC-1: LLM request sent on edge label activation

```gherkin
Given I create or edit an edge between "Miles Davis" (musician) and "Kind of Blue" (song)
When the inline edge label input activates
Then a POST request is sent to /edges/suggest-labels with source type, source label, target type, target label
```

### AC-2: AI suggestions appear asynchronously

```gherkin
Given the edge label autocomplete popover is open
And common suggestions are already visible
When the LLM response arrives after approximately 2 seconds
Then AI suggestions appear in a separate "AI suggestions" section below common suggestions
And the popover does not flicker or reposition
```

### AC-3: Loading state shown while waiting

```gherkin
Given the LLM request has been sent but not yet returned
Then the "AI suggestions" section shows a loading indicator (e.g., spinner or "Loading AI suggestions...")
And common suggestions are fully usable during this time
```

### AC-4: Selecting AI suggestion fills both labels

```gherkin
Given an AI suggestion "composed" / "composed by" is shown
When I click on it
Then label_forward is set to "composed" and label_backward is set to "composed by"
Both are written to Y.js
And edit mode exits
```

### AC-5: Non-blocking — user can type freely

```gherkin
Given the LLM request is in progress
When I type "performed" in the edge label input and press Enter
Then the custom label "performed" is saved
And the pending LLM request is cancelled or its results are discarded
```

### AC-6: Backend endpoint returns suggestions

```gherkin
Given the backend /edges/suggest-labels endpoint receives a valid request
When the Nebius LLM returns results
Then the endpoint responds with an array of 3 label pair objects: [{label_forward, label_backward}]
```

### AC-7: LLM unavailable — graceful fallback

```gherkin
Given the LLM service is unreachable or returns an error
When the autocomplete requests AI suggestions
Then the "AI suggestions" section shows "AI suggestions unavailable" or is hidden
And common suggestions remain fully functional
And no crash or error modal appears
```

### AC-8: Collaborative sync

```gherkin
Given two clients A and B connected to the same team room
When client A selects an AI suggestion for an edge
Then client B sees both label_forward and label_backward update within 2 seconds
```

### AC-9: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Backend endpoint**: Create `POST /edges/suggest-labels` in `backend/app/routers/graph_v2.py` or a new `edges.py` router. Request body: `{ source_type, source_label, target_type, target_label }`. Response: `[{ label_forward, label_backward }, ...]`.
- **LLM client**: Create `backend/app/services/nebius.py` with an `async def suggest_edge_labels(source_type, source_label, target_type, target_label)` function. Use `httpx` to call the Nebius LLM API. Prompt: ask for 3 relationship label pairs given the entity types and titles.
- **Frontend utility**: Create `edgeLabelSuggestions.js` function `fetchEdgeLabelSuggestions(source, target)` that calls the backend endpoint.
- **AbortController**: Use `AbortController` to cancel the fetch if the user commits a custom label or closes the autocomplete before the response arrives.
- **Popover update**: Extend `EdgeLabelAutocomplete.jsx` to have two sections: static common suggestions (immediate) and async AI suggestions (loaded via useEffect).
- **Timeout**: Set a reasonable timeout (5 seconds) on the LLM request. Show fallback if exceeded.

## Dependencies

- [021-edge-label-autocomplete-common-suggestions.md](021-edge-label-autocomplete-common-suggestions.md) — autocomplete popover that AI suggestions extend
