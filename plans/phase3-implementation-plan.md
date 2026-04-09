# Phase 3: Multi-Room Team Isolation — Implementation Plan

## Current State Assessment

### Phases 0-2: ✅ COMPLETE

| Component | File | Status |
|-----------|------|--------|
| Y.Doc singleton | `src/yjs/ydoc.js` | ✅ Phase 0 |
| Jotai ↔ Y.js binding | `src/hooks/useGraphYjsBinding.js` | ✅ Phase 0 |
| Jotai store export | `src/main.jsx` | ✅ Phase 0 |
| Y.js context | `src/contexts/YjsContext.js` | ✅ Phase 0 |
| HocuspocusProvider hook | `src/hooks/useYjsProvider.js` | ✅ Phase 1 |
| Hocuspocus server w/ seed data | `hocuspocus-server/src/index.js` | ✅ Phase 1 |
| FastAPI backend | `backend/app/main.py` | ✅ Phase 2 |
| Graph router `GET/PUT /teams/{slug}/ydoc` | `backend/app/routers/graph.py` | ✅ Phase 2 |
| TypeDB multi-database service | `backend/app/services/typedb.py` | ✅ Phase 2 |
| Persistence extension | `hocuspocus-server/src/extensions/persistence.js` | ✅ Phase 2 |
| Docker Compose | `docker-compose.yml` | ✅ Phase 2 |

### Phase 3 Infrastructure Already Done

These Phase 3 pieces are **already working** from Phase 1-2 implementation:

- ✅ `useYjsProvider({ teamSlug })` → room name `team-${teamSlug}`
- ✅ Persistence extension maps `documentName` → `teamSlug` → separate TypeDB database
- ✅ Backend `GET/PUT /teams/{slug}/ydoc` already accepts team slug
- ✅ TypeDB service creates `{slug}_kb` database per team
- ✅ Test fixtures support `createUserSession(userName, teamSlug)` for separate teams
- ✅ `main.jsx` reads team from `?team=` query param

### Phase 3 Still Needed

- ❌ **React Router** with `/team/:slug` route (no `react-router-dom` dependency exists)
- ❌ **Team selector / landing page** at root URL `/`
- ❌ **UI showing current team name** in the app header
- ❌ **Team switching capability** from within the app
- ❌ **E2E tests for team isolation** (existing scenario tagged `@skip`)

---

## Architecture: Routing Change

### Before (Phase 2)
```
URL: http://localhost:5173/?team=default
     ┌─────────────────┐
     │   main.jsx       │ ← reads ?team= query param
     │   → App          │
     │     → YjsInit    │ ← uses teamSlug='default'
     │       → FlowApp  │
     └─────────────────┘
```

### After (Phase 3)
```mermaid
flowchart TD
    ROOT["/ - Root URL"] -->|redirect| TS["TeamSelector Page"]
    TS -->|user picks team| TEAM["/team/:slug"]
    TEAM --> APP["App Component"]
    APP --> YJS["YjsInitializer - teamSlug from useParams"]
    YJS --> FLOW["FlowContent"]
    FLOW --> HEADER["Header with team name badge"]
```

---

## BDD Feature File

Create file: `my-react-flow-app/e2e/features/phase3-team-isolation.feature`

```gherkin
@phase3 @team-isolation @e2e
Feature: Phase 3 - Multi-Room Team Isolation

  As a collaborative editor
  I want teams to have isolated knowledge graphs
  So that each team works independently without interference

  # ─────────────────────────────────────────────────
  # Routing & Navigation
  # ─────────────────────────────────────────────────

  @p3-1 @routing @smoke
  Scenario: Navigate to a team URL connects to the correct room
    Given "Alice" is viewing team "alpha" knowledge graph
    Then the Y.js room name should be "team-alpha" for "Alice"
    And the UI should display team name "alpha"

  @p3-1b @routing
  Scenario: Root URL shows team selector
    When a user navigates to the root URL
    Then they should see the team selector page
    And the page should contain a team name input

  @p3-1c @routing
  Scenario: Team selector navigates to the correct team
    Given a user is on the team selector page
    When they enter team name "gamma" and submit
    Then the URL should contain "/team/gamma"
    And the Y.js provider should connect to room "team-gamma"

  # ─────────────────────────────────────────────────
  # Data Isolation (Critical)
  # ─────────────────────────────────────────────────

  @p3-2 @isolation @critical
  Scenario: Entity created in Team Alpha is only visible in Team Alpha
    Given "Alice" is viewing team "alpha" knowledge graph
    When "Alice" creates an entity titled "Alpha Exclusive Node"
    And "Alice" waits for the Y.js sync
    Then "Alice" should see node "Alpha Exclusive Node" in the graph

  @p3-3 @isolation @critical
  Scenario: Different team shows independent graph state
    Given "Alice" is viewing team "alpha" knowledge graph
    And "Bob" is viewing team "beta" knowledge graph
    Then "Alice" and "Bob" should both see the seed data nodes
    And "Alice" and "Bob" are on different Y.js rooms

  @p3-4 @isolation @critical
  Scenario: Entity created in Team Beta is not visible in Team Alpha
    Given "Alice" is viewing team "alpha" knowledge graph
    And "Bob" is viewing team "beta" knowledge graph
    When "Bob" creates an entity titled "Beta Secret Node"
    And "Bob" waits for the Y.js sync
    Then "Bob" should see node "Beta Secret Node" in the graph
    But "Alice" should not see node "Beta Secret Node" in the graph

  @p3-4b @isolation
  Scenario: Title change in one team does not affect another team
    Given "Alice" is viewing team "alpha" knowledge graph
    And "Bob" is viewing team "beta" knowledge graph
    When "Alice" changes the title for node "Luna Rivers" to "Luna Alpha Version"
    And "Alice" waits for the Y.js sync
    Then "Alice" should see node "Luna Rivers" with title "Luna Alpha Version"
    But "Bob" should still see node "Luna Rivers" with original title "Luna Rivers"

  # ─────────────────────────────────────────────────
  # Intra-Team Sync
  # ─────────────────────────────────────────────────

  @p3-5 @sync @critical
  Scenario: Two users in the same team see real-time sync
    Given "Alice" is viewing team "alpha" knowledge graph
    And "Charlie" is viewing team "alpha" knowledge graph
    When "Alice" creates an entity titled "Shared Alpha Node"
    And "Alice" waits for the Y.js sync
    Then "Charlie" should see node "Shared Alpha Node" in the graph within 5 seconds

  @p3-5b @sync
  Scenario: Attribute edits sync within the same team
    Given "Alice" is viewing team "alpha" knowledge graph
    And "Charlie" is viewing team "alpha" knowledge graph
    When "Alice" changes the birth year to "1990" for node "Luna Rivers"
    And "Alice" waits for the Y.js sync
    Then "Charlie" should see birth year "1990" for node "Luna Rivers" within 5 seconds

  # ─────────────────────────────────────────────────
  # Backend / TypeDB Isolation
  # ─────────────────────────────────────────────────

  @p3-6 @backend @persistence
  Scenario: TypeDB has separate Y.Doc per team
    Given "Alice" is viewing team "db-test-alpha" knowledge graph
    And "Bob" is viewing team "db-test-beta" knowledge graph
    When "Alice" creates an entity titled "DB Alpha Entity"
    And "Alice" waits for the Y.js sync
    And "Bob" creates an entity titled "DB Beta Entity"
    And "Bob" waits for the Y.js sync
    Then the backend should have a Y.Doc for team "db-test-alpha"
    And the backend should have a Y.Doc for team "db-test-beta"
    And the backend Y.Doc for team "db-test-alpha" should contain "DB Alpha Entity"
    And the backend Y.Doc for team "db-test-alpha" should not contain "DB Beta Entity"
    And the backend Y.Doc for team "db-test-beta" should contain "DB Beta Entity"
    And the backend Y.Doc for team "db-test-beta" should not contain "DB Alpha Entity"

  # ─────────────────────────────────────────────────
  # UI Elements
  # ─────────────────────────────────────────────────

  @p3-ui @ui
  Scenario: Team name is displayed in the application header
    Given "Alice" is viewing team "alpha" knowledge graph
    Then the UI should display team name "alpha"

  @p3-ui-switch @ui
  Scenario: User can switch teams
    Given "Alice" is viewing team "alpha" knowledge graph
    When "Alice" navigates to the team selector
    And "Alice" enters team name "delta" and joins
    Then the URL should contain "/team/delta"
    And the UI should display team name "delta"

  # ─────────────────────────────────────────────────
  # Edge Cases & Regression
  # ─────────────────────────────────────────────────

  @p3-edge @edge-case
  Scenario: Hyphenated team slug is handled
    Given "Alice" is viewing team "my-team-123" knowledge graph
    Then the Y.js room name should be "team-my-team-123" for "Alice"
    And the UI should display team name "my-team-123"

  @p3-regression @regression
  Scenario: Previous phases still work - entity CRUD in a team
    Given "Alice" is viewing team "regression" knowledge graph
    When "Alice" creates an entity titled "Regression Test Entity"
    And "Alice" waits for the Y.js sync
    Then "Alice" should see node "Regression Test Entity" in the graph
    When "Alice" changes the title for node "Regression Test Entity" to "Regression Updated"
    And "Alice" waits for the Y.js sync
    Then "Alice" should see node "Regression Test Entity" with title "Regression Updated"
```

---

## Implementation Tasks

### Task 1: Install react-router-dom

**File:** `my-react-flow-app/package.json`

```bash
cd my-react-flow-app && npm install react-router-dom
```

### Task 2: Create TeamSelector Component

**File:** `my-react-flow-app/src/components/TeamSelector.jsx`

A simple page that:
- Shows an input for the team name/slug
- Has a "Join Team" button
- Navigates to `/team/{slug}` on submit
- Uses existing shadcn UI components (Card, Input, Button)

### Task 3: Refactor main.jsx to Use React Router

**File:** `my-react-flow-app/src/main.jsx`

Changes:
- Import `BrowserRouter` from `react-router-dom`
- Wrap `App` in `BrowserRouter`
- Remove `getTeamSlugFromUrl()` function (team slug now comes from route params)
- Keep backward compat: if `?team=` query param exists, redirect to `/team/{slug}`

### Task 4: Add Route Definitions

**File:** `my-react-flow-app/src/App.jsx`

Changes:
- Import `Routes, Route, useParams, Navigate` from `react-router-dom`
- Add route structure:
  - `/` → `<TeamSelector />`
  - `/team/:slug` → `<YjsInitializer>` + `<FlowContent />`
  - `*` → redirect to `/`
- Extract `teamSlug` from `useParams()` in the team route
- Remove `teamSlug` prop from `App` export

### Task 5: Add Team Name Badge to UI

**File:** `my-react-flow-app/src/components/FloatingButtonBar.jsx` (or new header component)

Changes:
- Display current team name as a badge in the toolbar/header
- Add a "Switch Team" button/link that navigates back to `/`
- Use existing shadcn Button component

### Task 6: Update Test Fixtures for Path-Based Routing

**File:** `my-react-flow-app/e2e/fixtures/test.ts`

Changes:
- Update URL construction: `/?team=${slug}` → `/team/${slug}`
- Keep backward compat for query param redirect
- Add helper for navigating to team selector

### Task 7: Create Phase 3 BDD Test Feature & Steps

**Files:**
- `my-react-flow-app/e2e/features/phase3-team-isolation.feature` (from BDD section above)
- `my-react-flow-app/e2e/steps/phase3.steps.ts` (new step definitions)

New step definitions needed:
- `Given {string} is viewing team {string} knowledge graph` — creates session with specific team slug, navigates to `/team/{slug}`
- `Then the Y.js room name should be {string} for {string}` — evaluates `window.yjsProvider` room name
- `Then the UI should display team name {string}` — checks for team name badge in DOM
- `When a user navigates to the root URL` — goes to `/`
- `Then they should see the team selector page` — checks for team selector UI
- `When they enter team name {string} and submit` — fills input and clicks join
- `Then the URL should contain {string}` — checks `page.url()`
- `Then {string} and {string} should both see the seed data nodes` — verification
- `Then {string} and {string} are on different Y.js rooms` — compare room names
- `But {string} should not see node {string} in the graph` — negative assertion
- `But {string} should still see node {string} with original title {string}` — assertion
- `Then the backend should have a Y.Doc for team {string}` — HTTP GET check
- `And the backend Y.Doc for team {string} should contain {string}` — decode + verify
- `And the backend Y.Doc for team {string} should not contain {string}` — negative

### Task 8: Update Playwright Config

**File:** `my-react-flow-app/playwright.config.ts`

Changes:
- Add Phase 3 serial test project matching `**/phase3-team-isolation.feature.spec.js`
- Ensure it depends on chromium project (same pattern as collaboration tests)

### Task 9: Remove Skipped Team Isolation Test

**File:** `my-react-flow-app/e2e/features/collaboration.feature`

Changes:
- Remove or update the `@skip @phase2` tagged "Different teams have isolated data" scenario
  (it's now properly implemented in the Phase 3 feature file)

---

## File Change Summary

| File | Action | Description |
|------|--------|-------------|
| `package.json` | MODIFY | Add `react-router-dom` dependency |
| `src/main.jsx` | MODIFY | Add BrowserRouter, remove query param reader, add redirect compat |
| `src/App.jsx` | MODIFY | Add Routes/Route definitions, useParams for teamSlug |
| `src/components/TeamSelector.jsx` | CREATE | Team selection landing page |
| `src/components/TeamBadge.jsx` | CREATE | Team name display + switch button |
| `e2e/features/phase3-team-isolation.feature` | CREATE | Complete BDD test scenarios |
| `e2e/steps/phase3.steps.ts` | CREATE | Step definitions for Phase 3 |
| `e2e/fixtures/test.ts` | MODIFY | Update URL construction for path routing |
| `playwright.config.ts` | MODIFY | Add Phase 3 serial test project |
| `e2e/features/collaboration.feature` | MODIFY | Remove `@skip` isolation scenario |

---

## Execution Order

1. **Write BDD tests first** (feature file + step definitions)
2. Install `react-router-dom`
3. Create `TeamSelector.jsx`
4. Create `TeamBadge.jsx`
5. Refactor `main.jsx` with BrowserRouter
6. Refactor `App.jsx` with route definitions
7. Update test fixtures for path-based routing
8. Update playwright config
9. Clean up skipped test
10. Run BDD tests to verify

---

## Key Design Decisions

1. **React Router over query params**: Follows the execution plan specification. Clean URLs `/team/alpha` are more user-friendly than `?team=alpha`. We add backward compat redirect for any existing `?team=` links.

2. **Team selector at root**: Simple landing page rather than auto-routing. Makes team selection explicit and visible to users.

3. **No authentication yet**: Phase 3 is about team isolation without auth. Phase 4 adds JWT-based authentication.

4. **Seed data per team**: Every new team gets seed data via the Hocuspocus `onLoadDocument` + `seedDocument()` flow. This is correct — each team starts with the same base knowledge graph.

5. **Test isolation**: Test fixtures already generate UUID-based team slugs per test run. Updating URL construction from `?team=UUID` to `/team/UUID` maintains this isolation.
