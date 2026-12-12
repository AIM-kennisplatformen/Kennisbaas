# Search and filter on the map: design

Status: design for review, 10 Dec 2026. Branch `search-and-filter`.
Scope: the editor's map, concepts only. Frontend (`my-react-flow-app`). No server, schema or WebSocket-contract change, no new dependency.
Covers the editor part of [#119](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/119) (search) and [#120](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/120) (filters). Section 12 lists the acceptance criteria of those issues that this design does not meet.
Implementation steps: [search-and-filter-implementation.md](search-and-filter-implementation.md).

## 0. Decisions at a glance

| Topic | Decision |
| --- | --- |
| Model | One search box. Its query can be used three ways: go to one concept, select all matches, or show only the matches. |
| Search | Selects. Never hides anything. |
| Filter | Hides concepts that do not match. Relations to a hidden concept are not drawn. |
| Subject | Concepts only. Relations are not searched or filtered. |
| Query | Bare words match the title. `key:value` terms match fields. Keys and existing values are offered while typing. |
| Key spelling | `birth_year`, `birthYear`, `birth-year`, `"birth year"` and the field's label all name the same field. |
| New and edited concepts | A concept you create, paste, open or edit stays on the map when it does not match. It leaves on **Refresh**, on a filter change or on reload. |
| Prefill | A filter on exactly one type preselects that type for a new concept. A filter on exactly one domain fills in that domain. Nothing else is prefilled. |
| Persistence | The filter is in the URL (`?filter=`). It survives reload and can be shared. Each filter change is a browser history entry. |
| Shortcut | `/` on the map puts the cursor in the search box. |
| Layout | The **Layout** menu already acts on the selection only, and hidden concepts are never selected. Nothing changes. |
| Hidden relations | A card shows `+N` when N of its related concepts are hidden by the filter. Clicking it shows them. |
| Duplicate titles | Naming a concept like one the filter hides gives a message with **Show it**. |
| Wiki text | Not searched in this version. The `wiki:` key is reserved for it. |

## 1. Vocabulary

| Term | Meaning |
| --- | --- |
| Open concept | The concept whose page is open in the detail panel (CCN in the code). |
| Selection | The cards selected with Shift-click, a box or `Mod+A`. |
| Team subset | The domains an administrator assigned to the team. It decides which concepts a team may see. |
| Query | The text in the search box: terms separated by spaces. |
| Draft | The query being typed. It selects or highlights, and hides nothing. |
| Filter | The applied query. It hides. It is the only part stored in the URL. |
| Match | A concept for which the query is true. |
| Shown | Inside the team subset, and a match of the filter or held. With no filter, every concept in the team subset is shown. |
| Hidden | Inside the team subset, not shown. |
| Held | Shown although it does not match the filter. |

"Visible" keeps its existing meaning in the manual: inside the viewport.

## 2. Findings that drive the design

1. **One visibility set serves two purposes today.** `getVisibleGraphEntities` (`utils/graphProjection.js`) applies the team subset. Its result, `visibleEntityIds`, feeds the canvas and also `WikiLinkStatusPlugin` (a link to a concept outside the set reads "This concept is outside your team's domains"), `UnmentionedRelations`, the Changes links (`navigationTargets`) and `useRevealAffectedNodes`. A filter that reuses this set would mislabel wiki links and stop undo from revealing concepts.
2. **A concept with no domain is already kept visible** by the subset rule, and `selectEntityType` (`App.jsx`) already fills in the domain when the team has exactly one. Holding and prefill follow existing behaviour.
3. **A new concept is `unidentified_flying_concept` titled `????`.** It fails any type or field filter at the moment it is created. So does a concept created from a wiki link.
4. **Fields belong to types.** The schema payload lists `base_attributes` and, per concept type, `attributes[]` with `name`, `label`, `value_type` (`string`, `integer`, `double`, `boolean`, `datetime`), `multi_valued` and sometimes `options`. There is no field `year`; the music schema has `birth_year`, `formed_year` and `release_year`.
5. **The URL already carries the open concept** as `/kb/:slug/node/:id`. Three `navigate()` calls in `App.jsx` build that path by hand and drop the query string: `clearCcn`, the open-concept-to-URL effect, and the fallback for a concept that does not exist.
6. **The parts exist.** `components/ui/command.jsx` (cmdk 1.1), `components/ui/popover.jsx`, `utils/fuzzyMatch.js` (fuzzysort), `components/Hint.jsx`, and the `?` key guard in `help/helpShortcut.js`.
7. **Selection is destructive.** `Backspace` deletes the selection without asking, and `Mod+A` selects every card including those off screen.
8. **The detail panel renames a duplicate title to "Title (2)" without saying so** (`ensureUniqueLabel`); renaming on the card does not check at all.
9. **The automatic first layout of a seeded knowledge base waits until every concept has a measured card** (`nodes.length === entities.length`). A filter that removes cards would block it forever.
10. **All concepts and wiki pages are in the browser's shared document** once the map has loaded (`hydrateWikiRoots` writes every wiki root at load; read in the code, not run). Search can therefore run in the browser.

## 3. The query language

### Terms

| Form | Meaning |
| --- | --- |
| `miles` | The title contains "miles". |
| `"miles davis"` | The title contains that phrase. |
| `birth_year:1924` | The field equals the value. |
| `birth_place:new*` | `*` stands for any text, at either end or both. |
| `birth_year:>1900`, `>=`, `<`, `<=` | Comparison, for numbers and dates. |
| `birth_year:1920..1929` | Range, both ends included. |
| `birth_year:*` | The field has a value. |
| `-birth_year:*` | The field has no value, or the concept's type does not have the field. |
| `-is a:band` | Negation of any term, including a bare word. |
| `is a:band,musician` | Several values for one key: any of them. |

Rules:

- Different keys must all match. The same key given twice means either value, and is written back as one comma list. Negated terms must all hold.
- Text compares without regard to case or accents. A value with a space or a comma takes quotes: `birth_place:"New Orleans"`.
- A multi-valued field matches when any of its values matches. Negated, none may match.
- A date value may be a year, a year and month, or a full date; it matches every moment inside that period.
- Booleans accept `true`, `false`, `yes` and `no`.
- A concept whose type does not have the field never matches a positive term on it.

### Keys

| Key | Matches |
| --- | --- |
| Any field name of the schema | That field, on the types that have it. |
| `title`, `description` | The two fields every concept has. A bare word is short for `title:*word*`. |
| `is a` | The concept type. `is a:untyped` finds concepts without a type. |
| `finished` | `finished:yes` and `finished:no`, by the rule the To-do tab uses. |
| `has` | `has:wiki` or any searchable field name: the concept holds a value for it. |
| `has empty` | Any name `has` takes: the concept's type has the field, but it holds no value. |
| `wiki` | Reserved. In this version it is reported as "not available yet". |

Reserved keys win over a schema field of the same name. The music schema has no such field; the demand and culinary schemas were not checked, and the catalogue reports a collision when it finds one (implementation step 2). The knowledge base's subset field (its domains) has no key of its own: it is searched under its own name and label, like any other field.

### Spelling of keys

A key is compared after lowercasing it and removing everything except letters and digits. `birth_year`, `birthYear`, `birth-year`, `Birth Year` (the label) and `birthyear` are the same key. Type names in `is a:` compare the same way.

A key with a space needs help, because a space ends a term. The reserved keys `is a` and `has empty` are recognised with their space; for a field:

- In the search box, choosing the key from the suggestions writes it for you.
- In typed or pasted text, quote it: `"birth year":1924`.
- Without quotes, the words directly before the colon are joined to the key when that makes a known field, longest first. `miles birth year:1924` is the title word `miles` and the field `birth_year`.

The filter is always written back in one form, the schema's field name: `birth_year:1924`.

### Short keys

When a key is not a field but is one whole word of several field names, it stands for all of them. `year:1924` matches a concept whose `birth_year`, `formed_year` or `release_year` is 1924. The chip reads "year (3 fields)". This makes the example in the original request work without knowing the schema.

### Terms that cannot be used

An unknown key, or a value that does not fit the field's type (`birth_year:abc`), becomes a chip marked as a problem. It takes no part in matching and can be removed. A link saved before a field was renamed therefore shows a flagged chip, never an empty map without explanation.

## 4. The search box

Search is the third tab of the left-edge drawer, after To-do and Changes. Only one tab can be open. Search leaves the map usable without a backdrop. Opening a concept closes Search so its page is visible; reopening Search restores the draft. Suggestions open directly below the focused search box and cover the match controls and results while open.

### Suggestions while typing

| You type | The list offers |
| --- | --- |
| Nothing | Keys: `is a`, `finished`, `has`, `has empty`, then the fields. |
| A word | Fields whose name or label resembles it, and fields that hold it as a value, each with a count. |
| A key and a colon | The values that field has on the map, each with the number of concepts, most frequent first. Numbers and dates also offer ranges. |
| A key, a colon and some text | Those values narrowed to the text. |

- A count is the number of matches on the map with that value added. `has`, `has empty` and `finished` also offer supported values with zero matches.
- The count, for example **5 matches:**, covers all results, including matches hidden by the filter. Titles use the To-do type colors. If a single title term finds nothing, **Similar titles** can help.
- A completed `key:value` becomes a chip with a colon between the field label and value, for example **Birth Year: 1926**. Click a chip to edit it again. Use `Left` and `Right` to move between chips. `Backspace` just after a chip clears its value, then clears the key on a second press. `Delete` just before a chip removes it in one step.
- Typed and pasted text follow the same language; nobody has to use the list.

### What a query does

| Action | Trigger | Result |
| --- | --- | --- |
| Highlight | Typing while Search is open | Matches on the map get a ring. Nothing is selected. |
| Select | **Select** or `Enter` in the input | Every shown match is selected. If several are selected, the current concept clears and its wiki closes. The map moves only when the matches are not all in view. |
| Go to | Activate a concept row | That concept opens and comes into view. |
| Filter | **Filter** or `Shift+Enter` in the input | If the draft has matches, its terms are added to the filter and the draft is emptied. |

- `Enter` leaves the cursor in the input, so a following `Backspace` edits the text rather than deleting the selection. If you highlighted a suggestion with the arrow keys, `Enter` chooses it instead.
- `Esc` in the box moves focus out of it. A second `Esc` closes the panel and focuses the Search handle. Neither clears the draft, filter or selection.
- `Tab` completes the highlighted key or value.
- With a filter applied, **Select** and **Highlight** act on shown concepts. The panel reports how many matches are hidden and offers **Show them**, which holds and selects them. A hidden result is marked "hidden by the filter"; choosing it opens and holds it.
- If nothing matches, the heading reads "No matches:". For a word without a colon or trailing space, the message waits because the word may still become a key (`bir` → `birth_year:`).

### The `/` key

- It acts on the typed character, so it works where `/` needs Shift (German: Shift+7).
- It is ignored in text fields, in the wiki, inside dialogs, menus and popovers, while a modal is open, during IME composition and with Ctrl or ⌘ held. This is the guard `?` already uses.
- It cancels the browser's default, or Firefox opens Quick Find.

## 5. The filter

### The filter row

Applied filters appear inside Search. When the panel is closed, its handle shows the number shown out of the team subset.

`is a: musician ×` `Birth Year: 1920..1929 ×` · 42 of 310 shown · 3 outside filter · **Refresh** · **Clear**

- "310" is the number of concepts in the team subset.
- Removing a chip, changing its value, **Clear** and **Filter** each apply at once.
- "outside filter" and **Refresh** appear only while concepts are held.
- A filter that matches nothing shows a message in the middle of the map: "No concept matches this filter" with **Clear filter**.

### What a filter changes

| Area | Behaviour |
| --- | --- |
| Cards | Concepts hidden by the filter have faint previews under the pointer’s soft spotlight. They brighten from 10% to 80% opacity when hovered, then dim to 10% on exit. Clicking a preview opens its wiki and holds the concept. Concepts outside the team subset never appear. |
| Relations | A relation with a filtered-out end has a faint, noninteractive preview under the spotlight. Cards occlude the preview. Relations to concepts outside the team subset never appear. |
| Selection | A hidden concept is never selected. Hiding a selected concept deselects it. |
| `Mod+A` | Selects shown concepts. |
| Delete, copy, cut, duplicate | Act on the selection, so on shown concepts only. |
| **Fit map** | Fits the shown concepts. It does not clear the filter. |
| **Layout** menu | Unchanged: it arranges the selection. |
| Alignment guides | Come from shown cards only. |
| Fading by distance from the open concept | Counted over shown concepts and drawn relations. |
| To-do tab | Unchanged: lists every unfinished concept in the team subset. |
| Wiki links, link suggestions, relations not mentioned in the text | Unchanged: they follow the team subset, never the filter. |
| Changes tab | Unchanged. |
| Undo history | A filter change is not an undo step. |
| Collaborators | See nothing of it. The filter writes nothing to the shared document. |
| Editing paused | Search and filter keep working. |

A filter can only reduce what the team subset allows.

## 6. Concepts that do not match

```mermaid
stateDiagram-v2
    [*] --> Matching: matches the filter
    [*] --> Hidden: does not match
    [*] --> Held: you create, paste or duplicate it
    Hidden --> Matching: an edit makes it match
    Hidden --> Held: you open it or show it
    Matching --> Held: an edit makes it stop matching
    Held --> Matching: an edit makes it match
    Held --> Hidden: Refresh, filter change, reload
```

- **Entering is live, leaving is not.** A hidden concept that starts to match appears at once, whoever edited it. A shown concept that stops matching stays, whoever edited it, until **Refresh**.
- **What holds a concept:** creating it (double-click, context menu, from the wiki), pasting or duplicating it, opening it by any route (wiki link, To-do, Changes, a link, Back), an undo or redo that restores or changes it, **Show them**, **Show it** and the `+N` control.
- **What does not:** a concept a collaborator creates that does not match stays hidden.
- **The open concept is never hidden.** It stays held through **Refresh** and filter changes until another concept is opened or the panel is closed.
- **Appearance:** a held card has a dashed outline and, on hover, the text "Does not match the filter. Stays until you refresh."
- **Refresh** hides the held concepts that still do not match and deselects them.

### Prefill

| The filter contains | A new concept gets |
| --- | --- |
| Exactly one `is a:` value, not negated | The type menu opens with that type highlighted, so `Enter` chooses it. |
| Exactly one value of the subset field, not negated, that the team is assigned | That domain, written when a type with domains is chosen. |
| Anything else | Nothing. The concept is held. |

The domain is a real edit that collaborators see. Ranges and other fields are never prefilled, because the value would be invented.

## 7. Hidden related concepts

While a filter is applied, a shown card with hidden neighbours has a `reveal N` badge at its top right. Clicking it reveals those neighbours and their relations. The badge then reads `hide N`. Clicking again hides concepts that remain on the map only because of that reveal. The open concept and concepts held for another reason stay visible. Concepts outside the team subset are never counted.

- Changing or refreshing the filter resets the badges.
- It does not change the card's measured size.

## 8. Duplicate titles

When a title is committed, on the card or in the panel, and a concept hidden by the filter has the same title (ignoring case and surrounding spaces), a notice at the top of the map shows:

"“Miles Davis” already exists but is hidden by the filter" · **Show it**

- **Show it** holds that concept, selects it and brings it into view.
- The notice goes away when dismissed, when the filter changes or when the concept is shown.
- A concept outside the team subset never triggers it.
- The panel's existing "Title (2)" renaming is unchanged; the message then names the original title.

## 9. The URL

- The filter is the `filter` query parameter in its written-back form: `/kb/music/node/<id>?filter=is a:musician birth_year:1920..1929` (encoded).
- The draft, the selection and the held set are not in the URL.
- Every filter change adds a browser history entry. Back returns to the previous filter; opening a concept is also an entry, as today. **Refresh** adds none.
- Opening, closing or switching the open concept keeps the filter.
- Switching knowledge base drops it, because keys belong to a schema.
- A link that names a concept the filter hides opens it held.
- While the automatic first layout of a newly seeded knowledge base has not finished, the filter is not applied. It applies when that layout completes.
- Reload keeps the filter and releases every held concept except the open one.

## 10. Accessibility

- The search box is a combobox with a listbox of suggestions. All actions work from the keyboard.
- The match heading, filter count and duplicate-title notice are announced through polite live regions.
- Chips are buttons named by field label and value; removal is a separate button named "Remove filter Birth Year: 1924".
- The ring, the dashed outline and the problem chip are not conveyed by colour alone: the count, the tooltip text and a chip label carry the same information.
- Icon-only controls use `components/Hint.jsx`.

## 11. Decisions taken without you

These follow from the agreed design but were not asked. Each can be reversed without touching the rest.

1. **Short keys** (`year:` for three fields), section 3.
2. **The cursor stays in the box after Enter**, to keep `Backspace` away from the selection, section 4.
3. **Filter adds to the applied filter** and does not replace it, section 4.
4. **Query parameter, not fragment.** `?filter=` reaches the Nginx access log on reload; `#filter=` would not. The query parameter matches `?help=` and works with the router as it is.
5. **Typo tolerance applies to the concept rows only.** Select and Filter use plain "contains", so the result of a filter is predictable.
6. **A filter change releases held concepts**, as Refresh does.

## 12. Not in this version

| Item | Reason |
| --- | --- |
| Wiki text search | Out of scope by decision. `wiki:` is reserved, and each concept row has room for a second line. |
| Relations | Out of scope by decision. |
| "Results are enforced server-side" (#119) | Not met. Search runs in the browser on the shared document. Server-side limits belong to #84. |
| "Concept and everything within N steps" | Possible later as a key; `utils/graphTraversal.js` already computes distances. |
| Remembering a filter for a next visit | Only the URL keeps it. |
| The public site (#50, #109) | The query language, catalogue and matcher are plain modules that take concepts and a schema, so the public view can reuse them. Not wired here. |
| Hidden cards and new positions | A concept created on an empty spot may sit on top of a hidden card. Visible after **Clear**. Accepted. |
