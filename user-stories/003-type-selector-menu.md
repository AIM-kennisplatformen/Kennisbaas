# 003: Type Selector Menu

## User Story

**As a** graph editor user,
**I want** a popover menu that lets me choose a concept type from the schema,
**so that** I can assign a type when creating new nodes or changing an existing node's type.

## Description

The Type Selector Menu (TSM) is a reusable popover component anchored to a trigger point (click position, handle drop position, or a node). It displays all available concept types from the discovered schema as a vertical list with type-coloured dots and icons, plus "UFC" (Unidentified Flying Concept) as a permanent option.

The TSM supports two behavioural modes:
- **Creation mode** (`mode: 'creation'`): Escape dismisses the TSM and selects UFC — the node is created as an Unidentified Flying Concept.
- **Change-type mode** (`mode: 'change-type'`): Escape or click-away cancels the operation entirely — no type change occurs.

The TSM is used in multiple contexts across subsequent stories: double-click canvas, "Add Node" context menu, edge-drop-on-empty-canvas, "Change Type" context menu, and "Create new..." from wiki autocomplete.

When a user picks a type, the resulting entity data (including `type_name`) is written to Y.js, which propagates to all connected collaborators.

**Source references:**
- UX spec §6 (Type Selector Menu)
- UX spec §8.1 (Add Node), §8.2 (Change Type)
- Technical design §7.1 (TypeSelectorMenu.jsx)

## Acceptance Criteria

### AC-1: Popover displays all schema types

```gherkin
Given a team with a discovered schema containing types musician, band, song, genre, instrument, and unidentified_flying_concept
When the TSM is triggered at screen position x=400, y=300
Then a popover appears anchored near that position
And it lists all concrete concept types with their coloured dots and icons
And UFC appears as an option in the list
```

### AC-2: Keyboard arrow-key navigation

```gherkin
Given the TSM popover is open
When I press the Down arrow key
Then the highlight moves to the next type in the list
When I press the Up arrow key
Then the highlight moves to the previous type
When I press Enter on a highlighted type
Then that type is selected and onSelect is called with the type name
```

### AC-3: Type-ahead filtering

```gherkin
Given the TSM popover is open with types musician, band, song, genre, instrument
When I type "mu"
Then only "musician" is visible in the filtered list
When I clear the filter
Then all types are visible again
```

### AC-4: Escape in creation mode selects UFC

```gherkin
Given the TSM is open in creation mode
When I press Escape
Then the TSM closes
And onSelect is called with "unidentified_flying_concept"
```

### AC-5: Escape in change-type mode cancels

```gherkin
Given the TSM is open in change-type mode
When I press Escape
Then the TSM closes
And onCancel is called
And no type change occurs
```

### AC-6: Click-away in change-type mode cancels

```gherkin
Given the TSM is open in change-type mode
When I click outside the popover
Then the TSM closes
And onCancel is called
And no type change occurs
```

### AC-7: Selection propagates via Y.js

```gherkin
Given two clients A and B connected to the same team
When client A uses the TSM to create a node of type "musician"
Then client B sees the new node appear with type "musician" and the correct colour within 2 seconds
```

### AC-8: BDD end-to-end tests

```gherkin
Given the developer is about to implement this story
When they begin work
Then BDD-style end-to-end tests for all acceptance criteria above are authored first
And those tests are used as the primary verification mechanism for the story's completion
```

## Technical Notes

- **Component**: Create `TypeSelectorMenu.jsx` in `my-react-flow-app/src/components/`.
- **Props**: `anchorPosition: {x, y}`, `mode: 'creation' | 'change-type'`, `onSelect: (typeName) => void`, `onCancel: () => void`.
- **Schema source**: Use `useSchemaDiscovery()` hook to get available types. The schema already provides type metadata including `display_meta` (icon, color, bg_color).
- **Styling**: Use Radix `Popover` or shadcn `Popover` for the container. Type-coloured dots use colours from the schema's `display_meta`.
- **Focus management**: The popover should auto-focus an input field (for type-ahead) or the first list item on open. Focus returns to the canvas on close.

## Dependencies

None — this is a standalone reusable component.
