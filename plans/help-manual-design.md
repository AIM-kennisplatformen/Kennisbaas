# In-app manual, Releases and tooltips: design

Status: approved; implemented on this branch (Phase 1 and 2). Deviations found
while building are recorded in place (§4 Teams tab, §10, §11.2, §11.2a).
Branch: `feature/help-manual`, from `development` at `4eca81c` (5 Nov 2026).
Code references are relative to `my-react-flow-app/` unless they start with
`backend/`.

## 0. Summary of decisions

| Topic | Decision |
| --- | --- |
| Entry point | A 36 px "?" button in the bottom-right cluster, beside **Fit Map**. The `?` key opens the manual when you are not typing. |
| Surface | A centred Radix dialog in the warm-paper `.kb-paper` scope. It has a fixed height, a header with search and close, a tab strip and one scroll region. It follows the cloud's structure in the editor's visual language. |
| Tabs | **Basics** · **Advanced** · **Teams & access** · **Keyboard**, plus the **Releases 0.17** pill on the right. There is no About tab. |
| Content | Data, not JSX, kept in `src/help/`. Releases go in `releases.js`, the manual in `manual.js`, key combos in `shortcuts.js` and figures in `figures.jsx`. A release means editing one file. |
| Version | `CURRENT_VERSION = RELEASES[0].version`. Nothing reads `package.json`, so no Docker rebuild is needed. |
| Release history | 17 releases are reconstructed from git, 0.1 (24 Oct 2025) to 0.17 (this branch). |
| New-release cue | A small pending-tone dot on "?" and on the Releases pill until this browser has opened the Releases tab. |
| Deep link | `?help=<tab>` is read once when the editor loads and then removed. The URL never changes while the manual is open. |
| Tooltips | One app-level `TooltipProvider` with a 500 ms hover delay; keyboard focus opens a tooltip at once. Tooltips sit above the wiki popovers. The inventory below lists 37 tooltips (36 new or changed, 1 kept). Native `title=` is removed from React controls. |
| App.jsx footprint | **None.** The button mounts inside `FloatingButtonBar.jsx` and the provider goes in `main.jsx`. `GraphContextMenu.jsx` is untouched. |
| Keeping it honest | Unit tests check the release invariants and a jargon denylist, and check that every registered command is documented in the manual. Maintenance rules go in `AGENTS.md` and the frontend `CLAUDE.md`. |

## 1. Constraints and coordination

- **Copy-paste branch** (`.worktrees/copy-paste`) owns `GraphContextMenu.jsx` and the canvas keyboard handlers in `App.jsx`. This branch changes neither.
- **Leaving room for copy-paste:**
  - The Keyboard tab and the Basics "Concepts" section are built so an **Edit** group (Copy, Cut, Paste, Duplicate) can be added as data.
  - The command-coverage test (§13) forces whoever merges second to document any new commands.
  - Releases follow one rule: one user-visible merge makes one release. Whoever merges second adds the next release (0.18), or adds lines to the top release if both merge on the same day.
- **Dev container:** only `src/`, `public/`, `index.html` and `vite.config.js` are bind-mounted. Everything here lives in `src/`, so no image rebuild is needed.
- **Design scope:**
  - PRODUCT.md fixes the canvas and wiki styling and puts the account and workspace surfaces in scope. The manual is a reading surface for the workspace, so it joins `.kb-paper`.
  - Tooltips portal to `<body>` and therefore use the `:root` tokens. They look the same everywhere, which is acceptable.
- **Language:** the UI is English only. The manual is English. The Dutch `docs/handleiding-beheer` draft was used only as a source of claims to verify (§4.6).

## 2. Entry point

**Where.** The button goes in `FloatingButtonBar.jsx`, in the bottom-right cluster (`absolute bottom-6 right-6 z-50 flex gap-2`), to the right of **Fit Map** in the outer corner.
- Help sits in that corner in most canvas tools.
- The top-right identity cluster stays a single, calm object.
- The bottom-right corner is never covered. The detail panel is on the left and can grow to 75vw underneath the top-right cluster. The status line and the connection card are bottom-left. The to-do tab is on the left edge.
- `FloatingButtonBar` is already mounted by App.jsx, so App.jsx does not change.

**Look.**
- An outline icon button the same height as Fit Map (`h-9 w-9`, 8 px radius, `bg-white/95 border-gray-200 shadow-lg`).
- The glyph is a typographic **?** in Overpass 15 px/600, stone-600, instead of a circled lucide icon. That keeps it subtle and matches the one-word Fit Map.
- When a release is unseen it shows a dot (§8).

**Accessible name and ARIA.**
- `aria-label="Help and manual"`, or `"Help and manual, new release 0.17"` when the dot shows.
- `aria-keyshortcuts="?"` and `aria-haspopup="dialog"`.

**Tooltip.** "Help and manual" with a `?` key chip. While the dot shows, a muted second line reads "New: release 0.17".

**Keyboard shortcut `?`.**
- A `window` keydown listener lives in the help component, not in App.jsx. It opens the manual on the last tab used in this session (the default is Basics).
- It ignores the key when:
  - the event target is an input, textarea, select or contenteditable element (wiki, renames, label input, type filter, link picker);
  - ⌘ is held, or Ctrl is held without Alt (AltGr layouts still produce `?`);
  - `e.repeat` is set or `e.defaultPrevented` is true;
  - a modal is already open (an open `[role="dialog"]` such as the management drawer, delete confirmation, session expired or the switch wait dialog);
  - the manual is already open.
- **Conflict check:**
  - App.jsx listens for Shift (tracking only), Escape, Backspace/Delete and Space (pan); React Flow uses no `?`.
  - The cloud uses `?` for the same purpose, so users of both get one habit.
  - Expected copy-paste keys (⌘C/X/V/D) do not collide.

**Focus and closing.**
- Radix Dialog traps focus. When the manual opens, focus lands in the search field.
- Escape closes it, except that the first Escape clears a non-empty search (`onEscapeKeyDown` with `preventDefault`).
- Closing returns focus:
  - to the "?" button if it was opened by click;
  - to the element that had focus before, if opened with `?`. This uses an `onCloseAutoFocus` override that falls back to the button.
- The close X is a ghost icon button with the tooltip "Close" plus an Esc chip.

**Deep link.**
- On mount the component reads `?help=basics|advanced|teams|keyboard|releases`, opens on that tab, and strips the parameter with `setSearchParams(..., { replace: true })`.
- It never writes `help` to the URL. The back-navigation history (concept by concept) stays clean, and opening the manual never adds a Back step.
- Use cases: a release announcement linking to `…?help=releases`, and support pointing at a tab.

**Only in the editor.** Sign-in, chooser and public-site screens get no button (§16, §17).

## 3. Dialog anatomy and visual language

The structure mirrors `knowledge-cloud/cloud.template.html` `#help`: a title, a lead, tabs with a Releases pill, definition-list rows with small drawings, and dated releases with older ones folded. The look follows DESIGN.md, not the cloud's dark theme.

- **Container.**
  - `DialogContent` with `kb-paper` on it (Radix portals sit outside any scope).
  - Size: `w-[min(46rem,calc(100vw-2rem))] h-[min(46rem,calc(100dvh-3rem))]`. The height is fixed so switching tabs does not make the dialog jump.
  - Warm Paper 100 surface, 12 px radius, the Dialog shadow from DESIGN.md, `showCloseButton={false}` (the dialog provides its own close X).
- **Header** (fixed):
  - Title "How Kennisbaas works": Headline 18 px/600, stone-800, the dialog's `DialogTitle`.
  - On the right, the search field (input-field token, 14rem wide, placeholder "Search the manual") and the close X.
  - Under the title, the lead (body 14 px, stone-600, max 64ch): "Kennisbaas is a wiki and a knowledge graph in one: every concept is a card on the map and a page of text. Everything you change is saved and shared with your team as you go."
- **Tab strip** (fixed):
  - Same pattern and classes as `ManagementDrawer`: pill tabs, stone-800 active pill, roving tabindex, ←/→/Home/End, `aria-label="Manual sections"`.
  - The Releases tab is pushed right (`ml-auto`). It is a pill-radius button with a 1 px stone-300 edge reading `Releases ` plus the version in **bold**, with a hover state. Active, it takes the same stone-800 fill.
- **Content** (the only scroll region):
  - Sections are numbered across tabs, as in the cloud ("1 · The screen" … "16 · Users"). The numbers are computed from data order and never typed by hand.
  - Section headings use the Title style (16 px/600, sentence case). The cloud's tracked uppercase headings do not apply: DESIGN.md allows uppercase once per panel.
  - Sections are separated by a 1 px `warm-paper-rule`.
- **Rows** are a `dl` grid: a 160 px term column (`dt`, 14 px/600 stone-800) and a body column (`dd`, 14 px/400 stone-700, line-height 1.5). Below 640 px the grid becomes a single column.
- **Inline markup:**
  - **UI names** are bold (600), e.g. **Fit Map**.
  - **Keys** are `kbd` chips: Overpass 12 px/500, 1 px warm-paper-edge, white fill, 6 px radius, platform-mapped (§7).
- **Role pills:** a row or section only some people can use carries an affirm pill, "Admins" or "Team owners", the same pill the management screens use for Admin and Owner. Everyone sees every row, so members know whom to ask.
- **Figures:** 132×64 inline SVG floated right inside the `dd`, with a 1 px warm-paper-edge border, 8 px radius and Warm Paper 50 ground (§5).
- **No serif:** the manual is interface text, so Source Serif 4 never appears in it (The Serif Is Content Rule). Figures that show wiki text may use serif for the page itself, because they depict user content.
- **Motion:** the dialog fades in only, with `motion-reduce:animate-none`. The DESIGN.md flaw (zoom plus fade plus slide) is not copied.

## 4. Information architecture and verified content inventory

The facts below were checked against code, Gherkin and user stories on this branch; the evidence is in the right-hand column.
- The "Says" column is the gist of the row. The final copy is written during implementation in the same voice as the cloud help: direct, second person, short.
- Every row is something that ships today. Behaviour that differs from a story's intent is either left out or described as it actually is (§15).

### Tab 1: Basics (first hour of a maker)

**1 · The screen**

| Row | Says | Evidence |
| --- | --- | --- |
| The map | Concepts are cards and relations are arrows. | `CustomNode.jsx`, `graphProjection.js` |
| The panel | Clicking a card opens its page on the left: the type as a coloured tab, the title, domain tags (if any), the wiki text and **Data** at the bottom. Drag the right edge to widen it; double-click the edge to reset. | `DetailPanel.jsx` L261-389 |
| Top right | The knowledge base, your team, your avatar and the avatars of others who are here. | `IdentityPanel.jsx` |
| Bottom left | The save status line. | `CollaborationStatus.jsx` |
| Bottom right | **Fit Map** and **?**. | `FloatingButtonBar.jsx` |
| Left edge | The to-do tab, which appears only when something is unfinished. | `TodoDrawer.jsx` L118-121 |

Figure `screen`: a schematic of these zones.

**2 · Move around**

| Row | Says | Evidence |
| --- | --- | --- |
| Pan | Scroll, or use two fingers on a trackpad. You can also hold `Space` and drag, or drag with the middle mouse button. | App.jsx L2524-2527 |
| Zoom | Pinch, or `Mod` + scroll. Zooming out stops once the whole map fits, and panning always keeps part of the map in view. | React Flow default zoom key; `zoom-bounds.feature` |
| Fit Map | Shows every concept. It also closes the open concept and clears the selection. | `navigationCommands.js` fitMap |
| Zoom to 100% | Right-click empty canvas, then **Zoom to 100%**. | `GraphContextMenu.jsx` L86 (read only) |
| Back and Forward | Every concept you open has its own address (`/kb/<name>/node/…`). The browser's Back and Forward move between the concepts you opened and never undo an edit. Links to a concept open it. | `back-navigation.feature` |

**3 · Concepts**

| Row | Says | Evidence |
| --- | --- | --- |
| Open | Click a card. It grows, its neighbours stay clear, and cards further away fade. Labels on distant arrows hide. | CustomNode L249-296; graphProjection L326-356 |
| Add | Double-click empty canvas (or right-click, then **Add Concept**) and pick a type. Then type its name. `Esc` in the type list keeps it untyped for now: a **UFC**, an Unidentified Flying Concept. | App.jsx L1072, L1100-1175; TypeSelectorMenu L213-229 |
| Types | The coloured tab names the type. Some types show details under the title, such as a song's year and album. | CustomNode L311-372; `subtitle_attributes` in backend/app/models/schemas.py |
| Rename | Double-click the card, or click the title in the panel. `Enter`, `Tab` or clicking away keeps it; `Esc` puts the old title back. Everyone sees the change as you type. | `title-editing.feature` (both layers) |
| Change type | Right-click the card, then **Change Type**. | GraphContextMenu L110 |
| Move | Drag the card. Others see it move. | `node-dragging.feature` |
| Delete | `Backspace` or `Delete` removes the open concept, or right-click, then **Delete Concept**. Its relations go with it. You are asked first, because it cannot be undone. **Don't ask again** skips the question; turn it back on with **Re-enable delete confirmation** in your avatar menu. Wiki links to a deleted concept show as broken. | DeleteConfirmationDialog; `node-deletion.feature`; IdentityPanel L476 |
| *(reserved)* | The copy-paste branch adds Copy, cut, paste and duplicate here. | n/a |

Figures: `card` (anatomy) and `focus` (open, neighbour, distant).

**4 · Relations**

| Row | Says | Evidence |
| --- | --- | --- |
| Connect | Point at a card and dots appear on its edges. Drag from a dot onto another card. Two concepts have at most one relation, and a concept cannot relate to itself. | CustomNode L20-24; App.jsx L885-915; `connectable-node-handles.feature` |
| New concept and relation in one go | Drop the drag on empty space. Pick a type, name the relation, then press `Tab` to name the new concept. | App.jsx L1271+; story 010 |
| Name a relation | It opens for typing right after you connect. Later, double-click the arrow or right-click it, then **Edit Label**. `Enter` keeps; `Esc` reverts. An unnamed relation shows `????`. | App.jsx L912-919; InlineEdgeLabelInput L163 |
| Direction and Flip | The arrow shows how the label reads ("plays"). **Flip Direction** turns the arrow around and shows the label for the other way ("played by"), which you are asked to name if it is empty. | graphProjection L331-351; stories 014-015 |
| Delete a relation | Right-click it, then **Delete Relation**. Wiki links that relied on it show "Relation missing". | GraphContextMenu L134; `wiki-broken-links.feature` |

Figures: `handles` and `direction`.

**5 · Write the page**

| Row | Says | Evidence |
| --- | --- | --- |
| The text | Serif text is the knowledge itself. It saves as you type; there is no save button. Others can write in the same page at once, and you see their cursors and selections. | `wiki-collaboration.feature` |
| Format | Select text to get the toolbar: bold, italic, inline code, Paragraph or Heading 1-3, bullet and numbered lists, quote, code block, web link and concept link. Shortcuts: `Mod+B`, `Mod+I`, `Mod+Shift+8`, `Mod+Shift+7`. Typing `- ` or `1. ` at the start of a line starts a list; `Enter` on an empty item ends it. | FloatingToolbarPlugin; KeyboardShortcutPlugin; `wiki-formatting-shortcuts.feature` |
| Link a concept | Type `[[` (or press `Mod+Shift+K`) and choose from the suggestions. Selected text becomes the search. If the two concepts were not related yet, choosing one also adds a relation for you to name. | WikiLinkAutocompletePlugin L432, L549-589; App.jsx L2250-2296 |
| New concept from the page | In the suggestions, **Create new "…"**, then pick a type. The new card appears next to the concept you are writing in, with a pale yellow background so you can find it, and joins the to-do list. | App.jsx L2153-2215; `wiki-link-autocomplete.feature` |
| Web links | The globe in the toolbar, or `Mod+K`, then **Link to URL…**. | `wiki-external-link.feature` |
| Change a link | Put the cursor in a link. For a concept link: **Go to**, **Change target**, **Unlink**. For a web link: **Open**, **Unlink**, or edit the address. | LinkEditPlugin |
| Data | **Data** at the bottom of the panel holds the type's fields. A field marked `*` is required. | AttributeForm |

Figure `toolbar`.

**6 · Finish what you started**

| Row | Says | Evidence |
| --- | --- | --- |
| Unfinished | A concept is unfinished while it has no type (UFC), no title (or `????`), no wiki text, or an empty required field. In knowledge bases with domains it also needs a domain. Its title shows in a typewriter font and a red line circles the card. The panel says what is missing. | nodeValidation.js L33-111; CustomNode L242-244, L376-386; DetailPanel L302-325; SubsetTagControl L76 |
| To-do tab | Lists every unfinished concept and what it needs. Click one to open it with the missing field highlighted. | TodoDrawer; App.jsx L2299-2327 |

Figure `unfinished`. The red ring is CSS motion; the figure is static.

### Tab 2: Advanced

**7 · Several concepts at once**

| Row | Says | Evidence |
| --- | --- | --- |
| Select | Drag on empty canvas to draw a box; any card it touches is selected. `Shift`-click adds or removes one card. The open concept stays open. | App.jsx L2524-2530 (Partial mode); `selection-model.feature` |
| Move together | Drag any selected card and the whole selection moves. | App.jsx L1435-1460 |
| Delete together | `Backspace` or `Delete`, with one confirmation for all. | `selection-model.feature` (batch delete) |
| Clear | `Esc`, a click on empty canvas, or right-click, then **Deselect N concepts**. Double-clicking a card in a selection renames just that card. | `selection-model.feature` |

Figure `selection`.

**8 · Wiki links in depth**

| Row | Says | Evidence |
| --- | --- | --- |
| Colours | A link takes the colour of its concept's type. Links keep working after the concept is renamed. | WikiLinkColorPlugin; `wiki-link-uuid.feature` |
| States | **Relation missing**: struck through with a red "!", because the relation was removed. **Concept not found**: same look, because the concept was deleted. **Outside your domains**: dotted underline, cannot be followed. | WikiLinkStatusPlugin L30-38; App.css L531-580 |
| Repair | Click a struck-through link: **Re-link to …** (relation missing only), **Link to other concept**, **Create new concept**, **Remove link**. | WikiLinkStatusPlugin L484-520 |
| Go to | Point at a healthy link and **Go to** appears. | WikiLinkHoverPlugin |
| Not yet mentioned | Relations on the map that the text does not link yet are listed at the end of the page under "Relations not (yet) mentioned". Point at one: **Insert in text** or **Go to**. | UnmentionedRelations L346-446 |

Figure `link-states` (four chips).

**9 · Domains** (only in knowledge bases that define them, such as DEMAND)

| Row | Says | Evidence |
| --- | --- | --- |
| What they are | Tags that split a knowledge base by subject. An administrator decides which domains each team works in. | backend/app/models/schemas.py L544-561 |
| Tag a concept | Under the title: **Add**, then choose. × removes a tag. If your team has one domain, new concepts get it automatically and the tag cannot be changed. | SubsetTagControl; App.jsx L1063-1069 |
| What you see | Your team sees concepts in its domains, plus untagged ones. A concept moved out of your domains disappears from your map, and links to it turn dotted. | graphProjection L14-23; `graph-subsets.feature` |

Figure `domains`.

**10 · Working together**

| Row | Says | Evidence |
| --- | --- | --- |
| Who is here | Avatars top right. Yours is larger. Up to seven others are shown, then "+N". Point at an avatar for the name. | IdentityPanel L16-18, L506-534; `presence.feature` |
| Saved | The bottom-left line says **Saving…**, **Saved at 14:02.** or **Not saved yet; don't close this page.** | CollaborationStatus L65-95 (08bbbd7) |
| Connection lost | A yellow card counts down how long you can keep editing. After that editing pauses until the connection returns. You can still look around, select and copy. Keep the tab open. | CollaborationStatus L36-62; `collaboration-safety.feature` |
| Changes lost | If the connection broke and the server had moved on, a card says so and the editor carries on with the latest version. | CollaborationStatus L30-35 |
| Signed out | "Session expired": sign in again and you return where you were. | SessionExpiredDialog; `session-expired.feature` |
| Full | A knowledge base holds up to 10,000 concepts and relations together. When it is full, the editor says so; delete something to add more. | `src/yjs/graphCapacity.js` |

Figure `presence` (identity pill with avatars).

**11 · Knowledge bases and teams**

| Row | Says | Evidence |
| --- | --- | --- |
| Choosing | After signing in, pick a knowledge base. Each one is listed under the team you would enter with. The last one you used on this browser opens directly. | KnowledgebaseTeamChooser L118-236 |
| Switching | Click the knowledge base or team name at the top right and choose a row. Your latest edits must be saved first. "Please wait a moment" covers the switch; if it fails, **Return to your current view**. | IdentityPanel; KnowledgebaseTransitionModal; kbEntry.js L53-55 |
| One per tab | Each browser tab enters a knowledge base on its own. | authSession.js L99-113 |
| Administrator access *(Admins)* | Admins can enter any knowledge base without being in a team for it; the team shows as "Administrator access" and all domains are visible. | backend/app/routers/knowledgebases.py L133-144; graph_subset.py L168-171 |

### Tab 3: Teams & access

**12 · Who can do what.** Shipped as four rows (Members, Team owners, Administrators, Without an account) instead of a table: rows are searchable and render like every other section. The table below is the content they carry.

| | Member | Team owner | Admin |
| --- | --- | --- | --- |
| Work in knowledge bases assigned to your teams | yes | yes | any knowledge base |
| See your teams, members and pending invitations | yes | yes | all teams |
| Invite by email; revoke invitations | yes (your own) | yes (any for the team) | yes |
| Make owner or member, remove members, rename or delete the team | – | yes | yes |
| Add an existing user to a team | – | – | yes |
| Create, rename or delete knowledge bases; assign teams; set domains | – | – | yes |
| Manage users and admin rights | – | – | yes |

Footnote:
- Someone invited by email has no account until they accept.
- People reading a published knowledge base need no account and never see the editor.

Evidence: agent report §C and §D; TeamsPage L88-105; ManagementLayer L15-50; backend/app/services/team_membership.py.

**13 · Your account**

| Row | Says | Evidence |
| --- | --- | --- |
| Account settings | Your avatar, then **Account settings**: name, email, Administrator or Member, your teams, and **Change password** (at least 8 characters). | AccountPanel |
| Forgot password | **Forgot your password?** on the sign-in screen emails a link that works once and expires shortly. | ForgotPasswordScreen; email.py L125 |
| Invitations | An invitation email lets you set a password (or enter your existing one) and join as a member. Accepting signs you in. **Decline invitation** needs no account. | AcceptInvitationScreen; App.jsx L2956-3038 |
| Log out | Your avatar, then **Log out**. | IdentityPanel L489 |

The manual avoids exact link lifetimes, as the emails do ("expires shortly", "in a few days"). They come from deployment configuration.

**14 · Teams panel** (your avatar, then **Teams**)

| Row | Says | Role | Evidence |
| --- | --- | --- | --- |
| New team | **New team**; you become its owner. | all | TeamsPage L393, L737-778 |
| Invite | **Invite by email**. The link expires after a few days. Inviting the same address again resends it. Pending invitations are listed with **Revoke**. | all | TeamsPage L647-723 |
| Owners and members | **Make owner** and **Make member** apply at once. **Remove** asks first. You cannot make yourself a member if you are the last owner. | Team owners | TeamsPage L606-641, L95-105 |
| Rename and delete | **Rename**; **Delete team** asks first and removes memberships and invitations. | Team owners | TeamsPage L485-536, L780-811 |
| Add an existing user | Choose a user, then **Add**: they join as a member at once, without an email. | Admins | TeamsPage L542-571 |
| Keyboard | The team list is one tab stop; ↑ ↓ Home End move. Forms submit with `Enter` and say what is missing. | all | `team-panel-keyboard.feature` |

**15 · Knowledge bases panel** *(Admins)*

| Row | Says | Evidence |
| --- | --- | --- |
| Create | **New knowledgebase**: name and schema. The schema cannot be changed later. | KnowledgebasesPage L328, L439-509 |
| Rename | **Rename**; the web address stays the same. | KnowledgebasesPage L355-395 |
| Delete | Asks first and permanently removes everything in it. | KnowledgebasesPage L511-539 |
| Teams | **Teams**: **Assign** or **Unassign** each team (unassigning applies at once). Choose which domains each assigned team works in, and manage the domain list. | KnowledgebasesPage L541-651 |
| Publishing | Not in the app yet. | §F of agent report |

**16 · Users panel** *(Admins)*

| Row | Says | Evidence |
| --- | --- | --- |
| Add user | Email, name, optional admin rights; **Send invitation**, or set a temporary password instead. | AdminUsersPage L337-435 |
| Admin rights | **Make admin** and **Revoke admin** apply at once. The last admin cannot lose admin rights or be deleted. | AdminUsersPage L299-307; user_registry.py L242-247 |
| Resend invite | Sends a new activation link. | AdminUsersPage L308 |
| Delete | Asks first; the person can no longer sign in. | AdminUsersPage L437-474 |

### Tab 4: Keyboard

Groups are sections; rows are `keys → action`. Keys come from `shortcuts.js` (§7).

| Group | Rows |
| --- | --- |
| Map | `Space`+drag: pan · scroll: pan · `Mod`+scroll or pinch: zoom · drag on empty canvas: select with a box · `Shift`+click: add or remove a card from the selection · `Esc`: clear the selection · double-click empty canvas: new concept · right-click: menu for what is under the pointer · `Ctrl`+right-click: the browser's own menu |
| Concepts | click: open · double-click: rename · `Enter` / `Tab`: keep the title · `Esc`: undo the rename · `Backspace` / `Delete`: delete the open concept or the selection (asks first) · `Enter` on the panel title: rename |
| *(Edit)* | Reserved for copy-paste: Copy, Cut, Paste, Duplicate |
| Relations | double-click an arrow: edit the label · `Enter`: keep · `Esc`: revert · `Tab` after creating by drop: name the new concept |
| Writing | `Mod+B` bold · `Mod+I` italic · `Mod+Shift+8` bullet list · `Mod+Shift+7` numbered list · `- ` / `1. ` at line start: list · `Enter` on an empty item: end the list · `[[` or `Mod+Shift+K`: link a concept · `Mod+K`: insert a link (concept or web) · `Esc`: close the panel |
| Lists and menus | ↑ ↓: move · `Enter` / `Tab`: choose · `Esc`: close (the type list keeps a new concept untyped) |
| Panels and dialogs | `Esc`: close · ← → Home End: switch tabs · `?`: this manual |

### 4.6 Claims from the Dutch draft that the manual must not repeat

Verified wrong or outdated (agent report §H):
1. The chooser is skipped only for a single (team, knowledge base) pair or a remembered last choice. Admins always see "Administrator access" as well.
2. The avatar shows the first two characters of a name, not initials.
3. An expired invitation cannot be revoked; invite again instead.
4. **Resend invite** is an account activation link, not the team invitation.
5. For admins the Account panel lists every team.
6. Inviting does not create the account; accepting does.

## 5. Figures (inline SVG, editor style)

Each figure is a small component in `src/help/figures.jsx`, keyed by id, 132×64 and `aria-hidden`. The row text carries the meaning.
- Colours are the editor's real ones: card `#f7f3ed`, open card `#ebe4da`, selected `#dce6f0`, unplaced `#fdf3c4`, arrows `#6b5e54` and `#a8a29e`, link states from App.css.
- Type colours use two neutral example hues.

| id | Shows | Must follow |
| --- | --- | --- |
| `screen` | Schematic of the editor zones | App layout, FloatingButtonBar, IdentityPanel |
| `card` | Type tab, colour line, title, subtitle | CustomNode |
| `focus` | Open (larger), neighbour, faded distant | CustomNode states |
| `unfinished` | Typewriter title, red ring | CustomNode L242, L376 |
| `handles` | Card with four dots, drag line to a second card | CustomNode handles |
| `direction` | "plays" → and flipped ← "played by" | graphProjection edges |
| `toolbar` | The floating toolbar strip | FloatingToolbarPlugin |
| `link-states` | Healthy, relation missing, not found, outside domains | App.css L531-580, index.css L193 |
| `selection` | Marquee over two selected cards | CustomNode selected state |
| `domains` | Label, tag chips with ×, **Add** | SubsetTagControl |
| `presence` | Knowledge base and team pill, large self avatar, two small avatars, "+2" | IdentityPanel |

Maintenance rule, as in the cloud: a change to how the canvas, wiki or identity cluster draws one of these changes the figure in the same commit.

## 6. Search

It earns its place:
- The manual is "complete": about 80 rows across four tabs.
- Readers think in words ("flip", "invite", "domain"), not in tabs.
- The browser's find cannot see hidden tabs.

Because content is data, search is a pure function, which keeps it cheap.

- `searchManual(query)` matches every query word (case-insensitive) against the row term and the row body with markup stripped. It covers Basics, Advanced, Teams & access and Keyboard; Releases are not searched.
- Results replace the tab panel: the same rows, each with a muted "Basics · Relations" breadcrumb, grouped in manual order, with a `role="status"` count ("3 matches").
- No match: "Nothing matches “xyz”. Try a shorter word."
- Choosing a tab clears the search. The first `Esc` clears the search; the second closes the manual.

## 7. Platform-aware keys

- `src/utils/platform.js` keeps `IS_MAC` and gains two functions:
  - `displayKeys(keys, isMac = IS_MAC)`: `Mod`→⌘ or Ctrl, `Shift`→⇧ or Shift, `Alt`→⌥ or Alt, `Enter`, `Esc`, `Backspace`, `Delete`, `Space`, `Tab` and arrows.
  - `spokenKeys()`: an `aria-label` such as "Command Shift K".
- `formatShortcut()` becomes unused once the toolbar moves to tooltips, and is removed. It also fixes today's Mac rendering "⌘Shift8".
- `src/help/shortcuts.js` defines each displayed combo once, for example `SHORTCUTS.bold = ['Mod','B']`. Toolbar tooltips and the Keyboard tab import it, so displayed shortcuts cannot disagree.
  - This is a display source of truth only. Handlers stay where they are; a shortcut registry is a non-goal.
- Inline markup in manual strings: `` `Mod+K` `` renders as key chips.

## 8. Releases

**Format** (`src/help/releases.js`):

```js
// RELEASES rule: see the header comment and AGENTS.md (Help, releases and tooltips).
export const RELEASES = [
  { version: '0.17', date: '2026-11-05', title: 'a manual in the editor',
    changes: ['…', '…'] },
  // newest first
];
export const CURRENT_VERSION = RELEASES[0].version;
```

**Rendering:**
- An intro: "What changed, for people who use Kennisbaas. New controls, changed behaviour and fixed annoyances; nothing under the bonnet. The two newest releases are open; older ones fold away below."
- Each release has the heading `0.17 · 5 November 2026 · a manual in the editor` (Title style, date formatted en-GB) and a bullet list.
- The two newest are open, as in the cloud. The rest sit in one `<details>` with the summary "Earlier releases · 0.1 to 0.15".
- `OPEN_RELEASES = 2` is a single constant. If you prefer "only the newest open", that is a one-character change.

**Rules** (mirror the cloud's comment):
1. Anything a person can see or feel gets a line: a new control, changed behaviour, a fixed annoyance. Internals, refactors, performance work nobody notices, tests and deployment stay out.
2. **One user-visible merge into `development` makes one release.** It goes on top as the next minor version (0.17 → 0.18), dated the day of the merge. Same-day merges may share one entry.
   - This makes the rule mechanical. Whoever merges second (copy-paste or help) adds the next release, without coordinating on what a "release" is.
3. Lines are written for users: present tense, what changed, plain words, UI names in **bold**.
4. The pill on the tab shows `CURRENT_VERSION`; nothing else needs editing.

**How dates were reconstructed.**
- Each historical release is dated by the day its last change landed on `development` (the integration branch). Until 24 Sep 2026 the demo deployed from that line; since then it deploys from `main`, which moves forward to `development`.
- The local reflog shows `main` moving on 3 Sep, 24 Sep, 25 Sep, 2 Oct and 29 Oct 2026, which matches.
- Version numbers start at 0.1 for the first screen that showed a graph, and rise by 0.1 per coherent, user-visible step. Splits follow merges and themes, not calendar weeks.
- Knowledge Cloud releases (0.1-0.23) are a separate product with their own Releases tab and are not mirrored.

**Reconstructed release list** (draft copy; the final text is polished in implementation):

**0.17 · (merge day) · a manual in the editor** (this branch; `08bbbd7` is not yet on `main`)
- A **?** button at the bottom right, or the `?` key, opens this manual. **Releases** shows what changed.
- Buttons without words now say what they do when you point at them or reach them with the keyboard, with their shortcut.
- The save status is shorter: "Saved at 14:02." Connection problems appear in a yellow card at the bottom left.
- The **Clean-up layout** button is hidden for now.

**0.16 · 29 October 2026 · saved means saved**
- The status line confirms when your changes are safely stored, and at what time.
- Switching to another knowledge base first waits until your latest edits are saved. "Please wait a moment" covers the switch; if it fails, you can return to where you were.
- Moving several cards at once is smoother, and a move the server refuses snaps back.
- Large knowledge bases open reliably. A knowledge base holds up to 10,000 concepts and relations together; when it is full, the editor says so instead of dropping your change.
- After your sign-in expires and you sign in again, you return to exactly where you were.
- Screen readers announce the management and sign-in dialogs properly.

**0.15 · 25 September 2026 · warm paper, and every panel by keyboard**
- Accepting a team invitation signs you in and takes you to your knowledge bases.
- Sign-in and management screens have a warm paper look with clear focus outlines.
- The Teams, Users, Knowledge bases and Account panels work fully from the keyboard. Forms say what is missing instead of greying out their button.
- Removing a team member asks first, and the last owner of a team can no longer make themselves a member by accident.

**0.14 · 6 September 2026 · safe through a dropped connection**
- When the connection drops, a countdown shows how long you can keep editing. After that, editing pauses until you are back online, so nothing is lost silently.
- A line at the bottom left tells you whether your changes are saved.

**0.13 · 3 September 2026 · a public view, steadier rooms**
- Switching to another team in the same knowledge base takes effect straight away.
- Creating a concept from a wiki link works end to end: it gets its type, joins the to-do list, and the page you are writing stays open.
- If a knowledge base has to be reloaded, the editor tells you instead of failing quietly.
- A knowledge base an administrator has published can be read by anyone at its public address, without an account. Publishing itself is not in the app yet.

**0.12 · 30 August 2026 · domains, and a drawer for management**
- Teams, Knowledge bases, Users and your Account open in a drawer over the editor, with tabs. The browser's Back returns to the previous tab.
- When your sign-in expires, a dialog asks you to sign in again and brings you back.
- In knowledge bases with domains, such as DEMAND, administrators choose the domains each team works in. A team sees concepts in its domains, plus untagged ones.
- Tag a concept with its domains under its title. If your team has one domain, new concepts get it automatically.
- Links to concepts outside your domains have a dotted underline and cannot be followed.
- The knowledge base and team are one button, and the switcher lists your choices as a table.
- Your own avatar is larger than the others.
- Zooming out stops once the whole map fits, and panning always keeps part of it in view.
- Cards can show details under the title, such as a song's year and album.

**0.11 · 25 August 2026 · Escape does what you expect**
- `Esc` depends on where you are: in the wiki it closes the panel, in a title it undoes your typing, on the map it clears the selection.
- `Backspace` or `Delete` also removes the open concept when nothing is selected.
- The selection box no longer lingers after you have selected.

**0.10 · 9 July 2026 · accounts, teams and knowledge bases**
- Sign in with your email address and password, and reset a forgotten password by email.
- Administrators add people by invitation; invitees choose their own password.
- Create teams, invite people by email and decide who is an owner.
- After signing in you choose a knowledge base, and the team to enter it with.
- The top right shows where you are and who you are; click the knowledge base or team to switch.
- **Don't ask again** on the delete question, and **Re-enable delete confirmation** in your avatar menu.
- Double-clicking a card that is part of a selection renames just that card.
- Knowledge bases on the DEMAND schema, with problems and solutions.

**0.9 · 25 June 2026 · deleting asks first**
- `Backspace` or `Delete` removes the open concept after you confirm, and the removal now survives a reload.

**0.8 · 18 June 2026 · Back goes back**
- Every concept you open has its own web address, to bookmark or share.
- The browser's Back and Forward move between the concepts you opened. Back never undoes an edit.

**0.7 · 11 June 2026 · a real writing tool**
- Select text to format it: bold, italic, code, headings, lists, quotes and code blocks. `Mod+B`, `Mod+I` and the list shortcuts work too, and `- ` or `1. ` starts a list.
- Type `[[` to link a concept, with suggestions as you type. Choosing one also relates the two concepts if they were not yet.
- Create a new concept straight from the suggestions.
- Links keep working when the concept they point to is renamed.
- Link to web pages; put the cursor in a link to open, change or remove it.
- Links to a deleted concept or a removed relation are struck through with a red mark; click one to repair it.
- Relations not yet mentioned in the text are listed at the end of the page, ready to insert.

**0.6 · 16 April 2026 · build the map by hand**
- Double-click empty space to add a concept and pick its type; `Esc` keeps it untyped for now.
- Double-click a card to rename it where it is.
- Right-click the canvas, a concept or a relation for what you can do there, including **Change Type** and **Flip Direction**.
- Drag from the dots on a card's edge to another card to relate them, or onto empty space to create a related concept in one go.
- Name a relation right on its line. **Flip Direction** turns the arrow around and shows the label for the other way.
- `Shift`-click or drag a box to select several concepts.
- A slowly moving red line circles concepts that are not finished.

**0.5 · 13 April 2026 · a new panel, and others in view**
- Avatars at the top right show who else is in the knowledge base.
- Wiki pages are saved in the knowledge base itself, and several people can write in the same page at once.
- The concept panel is redesigned: the type as a coloured tab, a large title, the page, and the data fields in a compact **Data** section. Drag its edge to make it wider.
- Cards are softer, coloured by type, and clearly show whether they are open or selected.
- A concept without wiki text counts as unfinished, and the panel says what is still missing.
- Knowledge bases can follow different schemas, such as music or recipes.

**0.4 · 12 February 2026 · editing together**
- Several people can work in the same knowledge base at once. New concepts, edits and moved cards appear for everyone straight away.
- After a dropped connection the editor reconnects and catches up.

**0.3 · 29 November 2025 · what still needs work**
- **Fit Map** brings the whole graph into view, and a layout menu offers several automatic arrangements.
- A to-do tab on the left lists concepts that are not finished; click one to open it with the missing field highlighted.
- Unfinished concepts show their title in a handwritten-style font.

**0.2 · 31 October 2025 · a page for every concept**
- Click a concept to open its wiki page beside the map.
- Wiki links in a page take you to the concept they name.
- The concept you open grows a little; concepts further away fade and their arrows lose their labels, so the neighbourhood stands out.

**0.1 · 24 October 2025 · the graph on screen**
- The knowledge graph is drawn as a map of cards and arrows.
- The map lays itself out, so related concepts end up near each other.

Sources per release:

| Release | Commits |
| --- | --- |
| 0.1 | `c4cadf2`, `1e6f520` |
| 0.2 | `a0d8259`, `7ed9e71` |
| 0.3 | `2d24259`, `c661242`, `2065535` |
| 0.4 | `063b2cc`, `8121366` |
| 0.5 | `1e55d12`, `7de1428`, `c9506f6`, `31996fd`, `3234499`, `034d42d`, `9675a75`, `a43d91a`, `f92a47b` |
| 0.6 | `432ecc1`, `a5eb8fa`, `ead2138`, `c927770`, `5d62f5f`, `668b090`, `45d2a62`, `a5fd0eb`, `8f912ae`, `eb530d7`, `68e92f5` |
| 0.7 | merge `04098b6` |
| 0.8 | `1323e73` |
| 0.9 | `ea9d387` |
| 0.10 | `1d7a26c`, `f73f51b`, `1437e52`, `2ba72d3`, `f07ff65`, `0617131`, `efa8343`, merge `a8998a6` |
| 0.11 | `af6342c` |
| 0.12 | `d5f7933`, `a347461`, `578eb54`, `c543348`, `0682626`, `8b7db68`, `fdc9e97`, `830356d`, `1d59481`, `3b38ca2`, `a03d4f8` |
| 0.13 | `87f77cd`, `2d4a981`, `65c8847`, merge `426b348` |
| 0.14 | `5079121`, `bd78c9f`, `853a0ad` |
| 0.15 | `850c50c`, `2938b9a`, `9b02135`, `cc46d76`, `35c8b7e` |
| 0.16 | `2025e56`, `0804b95`, `f285099`, `780fadf`, `55328dc` |
| 0.17 | `08bbbd7` plus this branch |

## 9. New-release indicator

Worth it: people keep this tool open for months, and without a cue nobody opens Releases.

- **Storage:** `localStorage['kennisbaas:help:seen-release']`. Every read and write is wrapped in try/catch.
  - If storage is unavailable, no dot is shown. A dot that can never be dismissed is worse than none.
- **Unseen:** the stored value differs from `CURRENT_VERSION`. The first visit ever counts as unseen, which on first ship announces the manual itself.
- **Marked seen** when the Releases tab is shown, not merely when the manual opens.
- **Look:** a 7 px dot in the DESIGN.md pending tone, `state-pending-text`, meaning "waiting for you". It has a 2 px white ring and sits on the top-right corner of "?" and after the version on the pill.
  - The accessible name changes as described in §2. Colour is never the only signal.

## 10. File layout (single source of truth)

```text
src/help/
  releases.js      # RELEASES + CURRENT_VERSION (+ formatReleaseDate)
  manual.js        # TABS → sections → rows (data), header comment = maintenance rule
  shortcuts.js     # SHORTCUTS: displayed key combos, used by manual and tooltips
  figures.jsx      # <Figure id>: small SVG drawings (Figure.ids for the content test)
  helpShortcut.js  # shouldOpenHelp (the ? key rule), shouldFocusSearchOnOpen
  seenRelease.js   # per-browser new-release state (null when storage cannot write)
  markup.js        # parseInline(): **UI name**, `keys` → segments; plainText()
  search.js        # searchManual(query)
  HelpManual.jsx   # the dialog (tabs, search, releases pane, dot logic)
  HelpButton.jsx   # "?" button + tooltip + `?` listener + ?help= deep link; owns <HelpManual>
```

**Row schema:**

```js
{ id, term, body, figure?, roles?, commands? }
```

- `body` is a string with inline markup.
- `roles` is `['admin']` or `['owner']`.
- `commands` lists the command ids this row documents (§13).

The Keyboard tab rows are `{ id, keys: SHORTCUTS.x | gesture string, does }`.

**Changes outside `src/help/`:**

| File | Change |
| --- | --- |
| `FloatingButtonBar.jsx` | Mount `<HelpButton />` in the bottom-right cluster; add the Fit Map tooltip. |
| `main.jsx` | Wrap the app in one `<TooltipProvider>`. |
| `components/ui/tooltip.jsx` | Provider-presence context (`Tooltip` creates its own provider only when no ancestor provides one, so isolated component tests keep working), defaults `delayDuration=500` and `skipDelayDuration=300`, content `z-[1450]` (above the wiki popovers, which go up to 1300; see the note below), and a `Keys` slot. |
| `utils/platform.js` | Add `displayKeys` and `spokenKeys`; remove `formatShortcut`. |
| Per-surface tooltip edits | §11 |
| `AGENTS.md`, `CLAUDE.md` | §12 |

Note on stacking: the collaboration warning is z 1400 and should stay above dialogs. Tooltips are transient and small, so they may sit above the warning; 1450 is deliberate.

## 11. Tooltips

### 11.1 Rules

1. Every icon-only control has an accessible name **and** a tooltip whose label matches that name.
2. Labelled controls get a tooltip only when it adds information:
   - a shortcut;
   - a consequence (applies at once, no confirmation, side effects);
   - why the control is disabled or read-only;
   - a full name that is truncated.
3. Tooltip copy is sentence case, with no trailing full stop for single phrases. Optionally there is a muted second line for the consequence. Key chips sit on the right via `<Keys>`.
4. One app-level `TooltipProvider` controls timing: 500 ms on hover, 300 ms skip-delay between neighbours, and at once on keyboard focus (Radix behaviour). Radix never opens tooltips on touch.
5. A disabled or read-only control that needs explaining is wrapped in a focusable `span` trigger.
6. React controls get no native `title=` (no double tooltips). The one exception is Lexical DOM nodes (the filtered wiki link), which keep their `title`.
7. Canvas cards, arrows and handles get no tooltips: they are gesture surfaces, and with up to 10,000 elements a Radix root each costs too much. The truncated-title tooltip on cards stays.
8. Context menu items get none. `GraphContextMenu.jsx` belongs to the copy-paste branch; shortcut hints there are theirs to add.

### 11.2 Inventory and decisions

The full control list comes from a sweep of `src/**`: 185 rendered controls, 28 of them icon-only. Only controls that get a tooltip, or a decision worth recording, are listed. Everything else is a labelled control whose tooltip would add nothing (menus, forms, dialogs, auth screens).

| # | Surface · control (file) | Today | Tooltip copy | Keys |
| --- | --- | --- | --- | --- |
| 1 | Help "?" (new, `HelpButton.jsx`) | – | Help and manual / *New: release 0.17* | `?` |
| 2 | **Fit Map** (`FloatingButtonBar.jsx` L86) | none | Show the whole map / *Closes the open concept* | – |
| 3 | Knowledge base half (`IdentityPanel.jsx` L331) | truncated at 10.5rem | {full knowledge base name} / *Switch knowledge base or team* | – |
| 4 | Team half (L347) | truncated at 9rem | {team} / *Switch knowledge base or team*. The admin-entry variant was dropped: IdentityPanel cannot reliably tell admin entry apart (kbEntry stores "Admin", the chooser shows "Administrator access") | – |
| 5 | Your avatar (L396) | Tooltip plus native `title` on the child div (double) | {name} / *Account menu*. Remove `title`; add `aria-label="Account menu for {name}"` on the button | – |
| 6 | Other avatars (L512) | Tooltip plus native `title` | {name}. Remove `title`; give the group `aria-label="Also here: …"` | – |
| 7 | "+N" overflow (L529) | nothing; hidden names unreachable | Also here: {hidden names} | – |
| 8 | Panel close X (`DetailPanel.jsx` L338) | aria only | Close panel (no Esc chip: Esc closes the panel only from the wiki) | – |
| 9 | Panel title (L295, role=button) | nothing says it is editable | Click to rename | – |
| 10 | Panel resize edge (L378) | aria only, invisible until hover | Drag to resize / *Double-click to reset* | – |
| 11 | Domain tag × (`SubsetTagControl.jsx` L63) | aria only | Remove {value} | – |
| 12 | Read-only domain tag (one-domain team) | nothing explains it | Your team works in one {label}. New concepts get it once they have a type. The tag becomes focusable | – |
| 13 | To-do tab, closed (`TodoDrawer.jsx` L58) | vertical text | Unfinished concepts and what they still need | – |
| 14 | Card title when truncated (`CustomNode.jsx` L341) | Tooltip | **Keep as is** | – |
| 15 | Bold (`FloatingToolbarPlugin.jsx` L557) | native title | Bold | `Mod+B` |
| 16 | Italic (L568) | native title | Italic | `Mod+I` |
| 17 | Inline code (L579) | native title | Inline code | – |
| 18 | Bullet list (L613) | native title (Mac: "⌘Shift8") | Bullet list | `Mod+Shift+8` |
| 19 | Numbered list (L624) | native title | Numbered list | `Mod+Shift+7` |
| 20 | Quote (L635) | native title "Blockquote" | Quote | – |
| 21 | Code block (L646) | native title | Code block | – |
| 22 | Web link (L662) | title claims ⌘K, but ⌘K opens concept search | Link to a web address (no key; see §15.3) | – |
| 23 | Concept link (L672) | native title | Link to a concept | `Mod+Shift+K` |
| 24 | Management drawer close (`ManagementDrawer.jsx` L78) | aria only | Close | `Esc` |
| 25 | Default dialog X (`ui/dialog.jsx` L63; 8 management dialogs) | sr-only "Close" | Close. One change in the primitive covers all; check that open-time autofocus never lands on it | `Esc` |
| 26 | **Make owner** (`TeamsPage.jsx` L607) | – | Can rename and delete the team and manage its members | – |
| 27 | **Make member** (L619) | – | Takes away owner rights at once | – |
| 28 | **Revoke** (L707) | – | Cancels the invitation link at once | – |
| 29 | **Add** existing user (L570, admins) | – | Adds them as a member at once, without an email | – |
| 30 | **Invite** (L680) | – | Sends an email invitation; accepting makes them a member (no duration: it comes from configuration) | – |
| 31 | **Teams** on a knowledge base row (`KnowledgebasesPage.jsx` L404) | ambiguous label | Choose which teams can work in this knowledge base (domains exist only in some schemas) | – |
| 32 | **Rename** a knowledge base (L412) | – | The web address stays the same | – |
| 33 | Remove domain × (L586) | aria only, no confirmation | Removes {value} here and from every team | – |
| 34 | Domain toggle per team (L616) | name lacks team context | **Dropped:** right after **Assign** the chips are not refreshed, so a state-based line could lie. Only `aria-label="{value} for {team}"` | – |
| 35 | **Assign** / **Unassign** (L630) | red button, no confirmation | {team} can work here at once / {team} loses access at once | – |
| 36 | **Make admin** / **Revoke admin** (`AdminUsersPage.jsx` L299) | – | Full access to all users, teams and knowledge bases / Removes administrator rights at once | – |
| 37 | **Resend invite** (L308) | – | Emails a new activation link; following it sets a new password | – |

37 tooltips: 36 new or changed and 1 kept.

The aria-labels of the wiki toolbar become sentence case to match the tooltips ("Code block", "Bullet list", "Quote" …). Update the two component tests that query them by name in the same commit:
- `wiki-floating-toolbar.browser.test.jsx` L80-93
- `wiki-link-autocomplete.browser.test.jsx` L118

**Explicitly no tooltip:**

| Control | Why |
| --- | --- |
| Account menu items, context menu | Menu items carry their own text; the context menu is the copy-paste branch's. |
| Heading select | Its visible value is the label. |
| Link picker, link popover, repair menu, hover popup buttons | Fully labelled. |
| Type selector items | Fully labelled. |
| Switcher rows | Names truncated by the popover width; a layout question, not a tooltip. |
| Data fields | Labelled. |
| Delete confirmation | Labelled. |
| Session expired, transition modal | Labelled. |
| Auth screens | Labelled. |
| Chooser buttons | They live in App.jsx; deferred so App.jsx stays untouched. |
| Public site React Flow controls | Library titles; reader views are out of design scope. |
| Card handles | Gesture affordance, not focusable. |
| Wiki "!" badge | CSS pseudo-element; the repair menu explains on click. |

### 11.2a Behaviour added after review

- **Focus rule:** a tooltip opens on focus only when focus arrived by keyboard
  navigation (Tab, arrows, Home, End). Focus put back by code (after a dialog
  closes by click or Escape) opens nothing, so the next Escape still reaches
  the editor and Space cannot reopen what just closed (`ui/tooltip.jsx`).
- **Escape forwarding:** a tooltip that advertises Esc hands Escape on to its
  dialog (`Hint onEscape`): the manual's close button, the management drawer
  and the default dialog close button.
- All tooltips go through `components/Hint.jsx`.

### 11.3 Small accessibility fixes bundled with tooltips

These are names only, with no new behaviour:
- TypeSelector filter input `aria-label="Filter types"`.
- Self-avatar button `aria-label`.
- Presence group label.
- Domain toggle names with team context.

## 12. Maintenance rules (draft text)

**`AGENTS.md`**, new section "Help, releases and tooltips":

> The editor's manual, release notes and shortcut chips live in
> `my-react-flow-app/src/help/`.
> - **Manual:** whenever behaviour, controls or shortcuts change, update
>   `manual.js` (and `shortcuts.js` for keys) in the same commit.
> - **Figures:** a change to how the canvas, wiki or identity cluster draws
>   something shown in `figures.jsx` changes the figure in the same commit.
> - **Releases:** every merge into `development` that a person can see or feel
>   adds a release on top of `releases.js`: next minor version, the merge day's
>   date, lines written for users (new control, changed behaviour, fixed
>   annoyance). Internals, refactors, tests and deployment stay out. Same-day
>   merges may share one entry. The Releases pill reads the newest entry; no
>   other file changes.
> - **Tooltips:** a new icon-only control gets an accessible name and a tooltip;
>   a labelled control gets one only for a shortcut, a consequence or a
>   disabled reason. Use `components/ui/tooltip.jsx`, never `title=`.
> - `npm run test:unit -- tests/unit/help-content.test.js` checks the invariants.

The frontend **`CLAUDE.md`** gets a three-line pointer in Project Structure plus a "Help and releases" bullet under Key Patterns, linking to AGENTS.md. Header comments at the top of `releases.js` and `manual.js` repeat the rule where editors actually look, as the cloud template does.

## 13. Tests (test-first, lowest proving layer)

| Contract | Owner | File |
| --- | --- | --- |
| Release data invariants, markup parser, key mapping, search, manual integrity, command coverage | Vitest `unit` (native; data matrices) | `tests/unit/help-content.test.js` |
| Opening, tabs, Releases pill, folding, dot, search, Escape and focus, `?` key, deep link | Vitest `component` (Gherkin) | `tests/component/features/help-manual.feature` and `.browser.test.jsx` |
| Tooltip behaviour (delay, focus, keys, no double, stacking, disabled reason, consequence copy) | Vitest `component` (Gherkin) | `tests/component/features/tooltips.feature` and `.browser.test.jsx` |

No Playwright scenario: nothing crosses services. The existing E2E "Hovering an avatar shows the full username" keeps passing, because it asserts `role=tooltip` containing the name.

**`help-content.test.js`:**
- `RELEASES` is non-empty and `CURRENT_VERSION === RELEASES[0].version`.
- Versions match `^\d+\.\d+$` and are strictly descending (numeric per part).
- Dates are real ISO calendar dates and non-increasing.
- Each release has a title and at least one change; every change ends with a full stop.
- A jargon denylist, matched as whole words and case-insensitive (so "latest" does not trip "test"), finds nothing in titles or changes (TypeDB, Y.js, Yjs, Hocuspocus, CRDT, journal, refactor, test, E2E, Docker, API, commit, merge).
- `formatReleaseDate('2026-11-05') === '5 November 2026'`.
- `parseInline` turns `**x**` and `` `Mod+K` `` into segments; `plainText` strips them.
- `displayKeys(['Mod','Shift','K'], true)` gives ⌘ ⇧ K; with `false` it gives Ctrl Shift K.
- `searchManual`:
  - `'flip'` finds the Direction row;
  - multiple words are ANDed;
  - matching is case-insensitive;
  - an empty query returns nothing.
- Manual ids are unique, every `figure` exists in `FIGURES`, and every `roles` value is known.
- **Command coverage:** after `registerBuiltinCommands()`, every command outside the `navigation` category (node, edge, view) appears in some row's `commands`.
  - When copy-paste registers `node.copy` and similar, this fails until the manual documents them. That is the cheapest guard against a stale manual.

**`help-manual.feature`** scenarios:
1. The help button opens the manual on Basics. It renders the real `FloatingButtonBar`, which also proves the mount.
2. Pressing `?` on the canvas opens the manual.
3. Pressing `?` in a text field types a question mark and does not open the manual.
4. `?` does nothing while another dialog is open.
5. Escape closes the manual and returns focus to the help button.
6. A manual opened with `?` returns focus to where it was.
7. Arrow keys move between tabs, and the Releases tab shows the current version.
8. The two newest releases are open and earlier releases are folded.
9. An unseen release shows a dot until the Releases tab has been opened, and the dot stays gone after a re-render.
10. Search shows matching rows from any tab; the first Escape clears it.
11. A `?help=releases` address opens the manual on Releases and removes the parameter.

**`tooltips.feature`** scenarios:
1. Hovering an icon-only control shows its tooltip after a short delay (panel close).
2. Keyboard focus shows a tooltip at once, with its shortcut (toolbar Bold: `⌘B` / `Ctrl+B`).
3. Toolbar buttons and avatars have exactly one tooltip and no `title`.
4. A tooltip appears above the wiki toolbar (computed z-index).
5. A read-only domain tag explains why it cannot be removed.
6. **Make owner** explains its consequence.

## 14. Implementation order

1. Write `help-content.test.js` (red). Implement `releases.js`, `markup.js`, `shortcuts.js`, `platform.js` additions, `search.js`, and a minimal `manual.js` (green).
2. Write tooltips scenarios 1-4 (red). Change the tooltip primitive, add the provider in `main.jsx` and convert the toolbar (green).
3. Write `help-manual.feature` (red). Build `HelpButton` and `HelpManual` and mount them in `FloatingButtonBar` (green).
4. Write the full manual content and the figures, reviewing each row against the evidence column.
5. Add the remaining tooltips surface by surface, with tooltips scenarios 5-6.
6. Add the `AGENTS.md` and `CLAUDE.md` rules. Run `npx eslint` on the touched files and `npm run build`.
7. The user runs the unit and component lanes.

## 15. Findings to file separately (the manual describes only what is true)

1. **Concepts created from the wiki stay yellow.** `is_unplaced` is set at creation (App.jsx L2200), but no code path clears it. `updateEntityPosition` (`useGraphYjsBinding.js` L224-240) does not, which contradicts story 025. The manual says "appears with a pale yellow background" and does not promise that dragging clears it.
2. **Backspace with a selected arrow** (to verify):
   - React Flow deletes the relation without confirmation (App.jsx L877-883).
   - The global Delete handler may then also offer to delete the open concept (L1933-1956).
   - The manual documents only right-click, then **Delete Relation**.
3. **⌘K versus the globe button.** The toolbar title says the globe is ⌘K, but ⌘K opens concept search with a "Link to URL…" option. The tooltip drops the claim. Product may want ⌘K to mean "insert web link", the common convention.
4. **The status line mentions internals.** "Current changes are durable in TypeDB." appears in `CollaborationStatus.jsx` L53 and L92. See open question 2.
5. **Management gotchas** (agent report; the manual stays silent on these):
   - Resend invite resets an active user's password.
   - An admin can leave a team ownerless.
   - After **Assign**, all domain chips look off.
   - Switching off a team's last domain silently restores all domains.
   - The 8-character check blocks existing users with shorter passwords on the accept screen.
6. **Keyboard gaps** (non-goals here):
   - no keyboard way to connect concepts or resize the panel;
   - unmentioned relation chips and to-do issue rows are mouse-only (`TodoDrawer.jsx` L35).
7. **"Change target" does not change the target.** In the link popover it reopens the suggestions and inserts a new link at the cursor; the old link stays (`LinkEditPlugin.jsx`). The manual no longer mentions it.
8. **`Delete` does not delete a selection.** React Flow's `deleteKeyCode` defaults to `Backspace`, and App's own Delete handler returns as soon as anything is selected; a clicked card stays selected. The manual says `Backspace` only. The copy-paste branch adds `deleteKeyCode={['Backspace','Delete']}`; widen the manual rows (concept-delete, delete-together, key-delete) when it lands.
9. **Dead UI:**
   - the `FloatingButtonBar` Menubar fallback;
   - `UserPresence.jsx`;
   - the never-rendered Close and Back buttons in the three management pages.

## 16. Open questions (need a product decision)

1. **Versioning.** Approve 0.1 → 0.17 as reconstructed, and the rule "one user-visible merge into development = one release, dated that day" rather than "a release = a move of `main`".
2. **Status wording.** May this branch replace the two status texts that mention TypeDB with plain "Saved." wording? They are Robert's, from `08bbbd7`.
3. **Beyond the editor.** Should the chooser and sign-in screens also get the "?" button? It is a one-line App.jsx mount, best done after copy-paste lands.

## 17. Non-goals

- **No onboarding tour or coach marks:** the cloud has one, but nobody asked for it here.
- **No About tab or credits:** the version lives on the Releases pill.
- **No Dutch manual and no i18n:** the UI is English only (PRODUCT.md).
- **No screenshots or video:** they go stale; small SVG figures follow the code instead.
- **No shortcut registry or rebinding:** `shortcuts.js` is for display only.
- **No URL state while the manual is open:** only a one-time `?help=` read.
- **No `package.json` version:** it would need a Docker rebuild; `releases.js` is the source.
- **No server-side "what's new" tracking:** seen-state is per browser.
- **No tooltips on cards, arrows, handles, the public site or the Knowledge Cloud.**
- **No changes to `GraphContextMenu.jsx` or the App.jsx keyboard handlers:** the copy-paste branch owns them.
- **No fixes for the findings in §15 here:** they are filed separately.
- **No mirroring of Knowledge Cloud releases:** it keeps its own.
