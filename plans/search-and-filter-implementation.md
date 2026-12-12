# Search and filter on the map: implementation plan

Status: plan, 10 Dec 2026. Nothing below is built. Branch `search-and-filter`.
Source of truth: [search-and-filter-design.md](search-and-filter-design.md). When a step shows the design to be wrong, change the design first and say so in the PR.

## Rules for every step

- Test first at the lowest layer that proves the behaviour ([my-react-flow-app/CLAUDE.md](../my-react-flow-app/CLAUDE.md#mandatory-test-first-at-the-lowest-proving-layer)). Write the owning test, see it fail, then implement.
- Business-readable behaviour is Gherkin. Pure rules and value tables are native Vitest.
- One PR per step where the step leaves the editor working. Steps 1 to 4 add modules nothing calls yet and may share a PR.
- Review category: graph UI, tests and docs. No authentication, security or data-model file is touched, so automated review applies (AGENTS.md, "Branches and review").
- No new dependency. No change to `hocuspocus-server`, `backend` or the Y.Doc format.

## Shape of the code

```mermaid
flowchart TD
    schema[schema + team subset] --> catalogue[fieldCatalogue]
    text[query text] --> language[queryLanguage]
    catalogue --> matcher
    language --> matcher
    entities[concepts in the team subset] --> matcher
    matcher --> view[filterView: shown and held]
    url[URL ?filter=] --> hook[useMapFilter]
    hook --> view
    view --> projection[graphProjection.prepare]
    projection --> canvas[cards and relations]
    catalogue --> suggestions
    entities --> suggestions
    suggestions --> box[SearchBox]
    box --> hook
```

New folder `my-react-flow-app/src/search/`. The four modules on the left are plain functions of concepts and a schema, with no React and no Yjs, so the public view can reuse them later.

Two choices that shape the rest:

- **Hidden concepts are left out of the node list** (they are not passed to React Flow with `hidden: true`). Selection, `Mod+A`, the clipboard, **Fit map**, the bounds and the distance fading all read the node list, so they follow the filter without separate changes.
- **The team subset and the filter stay two sets.** The projection snapshot exposes `subsetEntityIds` (what the team may see) and `shownEntityIds` (what the canvas draws). The wiki, the link suggestions, the Changes links and undo keep using the subset.

## Steps

| Step | Deliverable | Depends on | Owning test |
| --- | --- | --- | --- |
| 1 | Query language | | Vitest unit |
| 2 | Field catalogue and key spelling | | Vitest unit |
| 3 | Matcher | 1, 2 | Vitest unit |
| 4 | Suggestions with counts | 2, 3 | Vitest unit |
| 5 | Shown and held rule | | Vitest unit |
| 6 | Filter in the URL | 1 | Vitest unit, then Playwright in step 13 |
| 7 | Search box: highlight, select, go to | 3, 4 | Component Gherkin |
| 8 | Filter: hide, filter row, clear | 5, 6, 7 | Component Gherkin |
| 9 | Holding, opening hidden concepts, Refresh | 8 | Component Gherkin |
| 10 | Prefill of type and domain | 8 | Component Gherkin |
| 11 | `+N` hidden related concepts | 8 | Component Gherkin |
| 12 | Duplicate-title message | 8 | Component Gherkin |
| 13 | Cross-service scenarios | 8 | Playwright Gherkin |
| 14 | Manual, shortcut, figures, release note | 7 to 12 | `help-content.test.js` |

### 1. Query language

`src/search/queryLanguage.js`: `parseQuery(text)` returns terms `{ key, values, operator, negated, raw }`; `formatQuery(terms)` writes them back.

- Covers section 3 of the design: bare words, quotes, `key:value`, `-`, `*`, comparisons, ranges, comma lists, a quoted key.
- `formatQuery(parseQuery(x))` is stable: formatting twice gives the same text.
- Test: `tests/unit/queryLanguage.test.js`, one table per form, plus malformed input (an unclosed quote, a lone `-`, `key:`).

### 2. Field catalogue and key spelling

`src/search/fieldCatalogue.js`: `buildFieldCatalogue(schema, graphSubset)` and `resolveKey(catalogue, rawKey)`.

- Keys from `base_attributes` and every concept type's `attributes[]`, each with its types, `value_type`, `multi_valued`, `options` and `label`.
- Reserved keys `title`, `description`, `type`, `domain`, `is`, `has`, `wiki`.
- `normalizeKey`: lowercase, letters and digits only. Aliases are the field name and the label.
- `resolveKey` returns one field, several fields (short key), a reserved key, or unknown.
- `mergeSpacedKeys(terms, catalogue)`: joins the words before a colon into a known key, longest first.
- `catalogue.collisions`: schema fields whose normalized name equals a reserved key or another field. Log once per schema in development.
- Test: `tests/unit/fieldCatalogue.test.js` against `tests/fixtures/musicSchema.json`.
- Check here, before relying on it: run the catalogue over the demand and culinary schemas and read `collisions`. The design assumes none.

### 3. Matcher

`src/search/matcher.js`: `compileQuery(terms, catalogue, schema)` returns `{ matches(entity), problems }`.

- Typed comparison per `value_type`; partial dates; case and accent folding with `Intl.Collator` or `normalize('NFD')`; multi-valued rules; the "type has no such field" rule; `is:unfinished` through `isNodeUnfinished` (`utils/nodeValidation.js`).
- A problem term is reported and ignored.
- Test: `tests/unit/queryMatcher.test.js`, value tables.
- Measure once here: 10,000 generated concepts (the document limit), a three-term query. Record the time in the PR. Target: one pass under 16 ms on the development machine. Issue #119 asks for a measurement.

### 4. Suggestions

`src/search/suggestions.js`: `suggestKeys`, `suggestValues(field, draftTerms, entities)`, `suggestConcepts(word, entities)` (typo-tolerant, through `utils/fuzzyMatch.js`), `fieldsHolding(value)`.

- Counts are computed against the rest of the draft. Values with a count of zero are dropped.
- Number and date fields add decade or year ranges when the values span more than one.
- Test: `tests/unit/searchSuggestions.test.js`.

### 5. Shown and held rule

`src/search/filterView.js`: `advanceFilterView(previous, { filterKey, subsetIds, matchIds, openId, holdIds })` returns `{ shownIds, heldIds }`.

- Same filter: `held = held ∪ (previously shown − matches) ∪ holdIds`, minus concepts that no longer exist or left the subset.
- New filter key or Refresh: `held = {openId}` when the open concept does not match, else empty.
- No filter: shown is the subset, held is empty.
- Returns the previous sets when nothing changed, so the projection keeps its references.
- Test: `tests/unit/filterView.test.js`, every arrow of the state diagram in section 6 of the design.

### 6. Filter in the URL

`src/search/filterUrl.js`: `readFilter(searchParams)`, `withFilter(searchParams, text)`, and `conceptLocation(slug, conceptId, search)`.

- Replace the three hand-built paths in `App.jsx` (`clearCcn`, the open-concept-to-URL effect, the missing-concept fallback) with `conceptLocation`, which keeps the query string. Switching knowledge base keeps building a bare path.
- A filter change calls `setSearchParams` without `replace`, so it is a history entry.
- Test: `tests/unit/filterUrl.test.js`. The browser history behaviour is proved in step 13.

### 7. Search box

`src/components/SearchBox.jsx` on `ui/command.jsx` and `ui/popover.jsx`, with `shouldFilter={false}`; state in `src/store/searchAtoms.js` (draft terms, hit ids).

- `src/hooks/useMapSearch.js` is the wiring both `App.jsx` and `tests/component/renderers/render-graph-workspace.jsx` mount. The renderer must not get its own copy of the logic.
- A card reads "am I a hit" through a per-card derived atom, so only cards whose answer flips re-render (see "Card subscriptions" in `CLAUDE.md`). Do not put the hit flag in the node's `data`.
- `Enter` selects through `setNodes`; the map moves with the rule `useRevealAffectedNodes` already has (only when not entirely in view).
- `/`: new command `search.focus` in `src/commands/`, with a guard next to `shouldOpenHelp` in `help/helpShortcut.js` and `preventDefault`. Update the id list in `tests/unit/apiEntryCommands.test.js`.
- Feature: `tests/component/features/search-box.feature`. Scenarios: suggestions for keys, values with counts, a value found without its key, key spellings, short key, highlight, Enter selects and Backspace then edits text, go to a concept, no match, `/` from the map and not from the wiki.
- Confirm on screen: the box does not collide with the detail panel, the drawer handles or the identity panel at 1280 px and at the narrowest supported width.

### 8. Filter

`src/hooks/useMapFilter.js` (URL, compiled filter, `advanceFilterView`), `src/components/FilterRow.jsx`.

- `graphProjection.prepare` takes `shownEntityIds` and builds cards and relations from it. Rename the snapshot's `visibleEntityIds` to `subsetEntityIds` and add `shownEntityIds`; move every reader to the one it means (the list in design finding 1). Run `lsp references` on the snapshot fields first.
- Compute the view during render with React's adjust-state-on-changed-input pattern, not in an effect. An effect would draw one frame in which an edited concept is gone.
- Do not apply the filter while the automatic first layout of a seeded knowledge base is pending (`isSeededWorkspace` and no complete layout claim).
- `Mod+A`, **Fit map**, the clipboard and the alignment guides need no change; each gets one scenario that proves it.
- Feature: `tests/component/features/map-filter.feature`. Scenarios: Shift+Enter hides the rest, relations to hidden concepts are not drawn, the count, remove a chip, Clear, a flagged chip for an unknown key, empty result message, hiding a selected concept deselects it, `Mod+A` selects shown concepts only, Fit map keeps the filter, a wiki link to a hidden concept is not marked as outside the team's domains.
- Update `tests/unit/graphProjection.test.js` for the two sets.

### 9. Holding and opening

- One `holdConcepts(ids)` on `useMapFilter`.
- Creation paths call it: `createImmediateUfcNode`, `handleCreateEntityFromWiki`, paste and duplicate in `useCanvasClipboard`.
- Opening paths: `handleWikiLinkClick`, `handleTodoSelect`, `handleChangeSelect` and the route effect look the concept up in the node list today and do nothing when it is absent. Each must hold first and open once the card exists. Give them one shared "open when present" path. This is the step most likely to break existing behaviour; run `back-navigation.feature` and `wiki-broken-links.feature` after it.
- `useRevealAffectedNodes` gets the subset and calls `holdConcepts` before it selects. It already waits for the card to appear.
- Held cards: dashed outline through a per-card derived atom, tooltip through `Hint` with `pointerOnly`.
- Feature: `tests/component/features/map-filter-held.feature`. Scenarios: a new concept stays, an edit that stops matching keeps the card, a collaborator's edit that stops matching keeps the card, a collaborator's edit that starts matching shows the card, a collaborator's new non-matching concept stays hidden, Refresh hides held concepts and deselects them, the open concept survives Refresh, a wiki link opens a hidden concept, undo of a delete shows the concept, reload releases held concepts.

### 10. Prefill

- `TypeSelectorMenu` gets a `suggestedTypeName` prop that sets the highlighted item when the menu opens in creation mode.
- `selectEntityType` adds the filter's single domain to its `initialValues`, after the existing single-team-domain rule.
- Feature: scenarios in `map-filter-held.feature`: one type preselects, two types do not, a negated type does not, one assigned domain is written, an unassigned domain is not, a range is never prefilled.

### 11. `+N`

- Count per shown concept in `prepare`, from the relations inside the subset. Expose it through a per-card derived atom.
- Draw it outside the card's measured box, so heights and handles do not change. Check `node-measurement.browser.test.jsx` still passes.
- Feature: `tests/component/features/map-filter-neighbours.feature`: the count, concepts outside the team subset are not counted, clicking shows them with their relations, no control without a filter.

### 12. Duplicate title

- At the two commit points (`CustomNode`, `DetailPanel`) read the hidden set with `useStore().get(...)` at commit time, so cards do not subscribe to it.
- The message lives in the filter row. **Show it** calls `holdConcepts`, selects and reveals.
- Feature: scenarios in `map-filter.feature`: message on the card, message in the panel with the "(2)" title, Show it, no message for a concept outside the team subset, no message without a filter.

### 13. Cross-service scenarios

`e2e/features/search-and-filter.feature`, one worker, small on purpose:

- A filter survives reload.
- Back returns to the previous filter, then to the previous concept.
- A shared link opens with the filter applied.
- A filter combined with a team subset never shows a concept outside the subset, and search does not offer it (issues #119 and #120 both ask for this scenario).
- A second user's map is unchanged while the first user filters.

### 14. Help

- `help/manual.js`: a "Find and filter" section (search box, key and value suggestions, query forms, select, show only, held concepts, Refresh, `+N`, duplicate message, the link). Update the `select-all` and `fit-map` rows. Document `search.focus`.
- `help/shortcuts.js`: `search: ['/']`, plus `Shift+Enter` where the manual shows it.
- `help/figures.jsx`: the search box with a chip and a value list; a held card.
- `help/releases.js`: one entry at merge time, after syncing with `development`.
- Check: `npm run test:unit -- tests/unit/help-content.test.js`.

## Runs

Each step runs its own single test file. These wider runs are yours:

```bash
cd my-react-flow-app
# after step 6: all search units
npm run test:unit -- tests/unit/queryLanguage.test.js tests/unit/fieldCatalogue.test.js tests/unit/queryMatcher.test.js tests/unit/searchSuggestions.test.js tests/unit/filterView.test.js tests/unit/filterUrl.test.js
# after step 9: the component lane
npm run test:component
# after step 13
npm run test:e2e -- -- e2e/features/search-and-filter.feature --project=chromium-serial --no-deps --workers=1
npm run test:e2e -- -- e2e/features/back-navigation.feature --project=chromium --no-deps
# before merge
npm run test:all
```

## Open points to settle during the work

| Point | Settled in |
| --- | --- |
| Reserved-key collisions in the demand and culinary schemas | Step 2 |
| Match time on 10,000 concepts | Step 3 |
| Where the box sits next to the panel, drawer handles and identity panel | Step 7 |
| Whether `chromium-serial` is the right Playwright project for the subset scenario | Step 13 |
