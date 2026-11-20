

## 🎯 Features

### Graph Visualization
- **Interactive Knowledge Graph** displaying musical entities (musicians, bands, songs, genres, instruments)
- **Custom Node Rendering** with visual categorization and drag handles
- **Smart Edge Routing** with automatic handle selection for optimal connections
- **Responsive Layout** that adapts to window size

Routine collaboration status appears as small grey text, 4px from the bottom-left
corner, with no background, border, or padding. Journal acceptance displays
"Saved at HH:mm." even while TypeDB application is pending, or "Saved." when no
acceptance time is available. Status messages omit sequence suffixes.

Save failures, connection loss with unconfirmed or previously accepted edits,
and discarded edits appear as yellow warning notifications above dialogs, with
a warning icon and larger black text. Warnings slide in from the bottom-left
once per warning type and remain visible without an exit animation. Countdown
ticks do not restart the animation or repeat the screen-reader announcement;
reduced-motion settings disable the slide. The unchanged saved-baseline
disconnection, editing-paused, and capacity messages keep their existing treatment.

Browser titles are `<knowledgebase name> | Kennisbaas` inside a knowledgebase and
`Kennisbaas` otherwise. The favicon uses `public/Kennisbaas-logo.png`.

### Changes drawer

Todo and Changes use one drawer with compact left-edge handles and subtly distinct
panel/tab colors. Both tabs remain available when Todo is empty. Only the active
handle follows the panel and says “Hide”; the inactive handle stays at the window
edge. Opening the other tab replaces the current panel. The active handle or
backdrop closes it. Panel and active handle slide together over 300 ms, without
motion when reduced motion is requested.
Panel content scrolls underneath the tabs; no extra tab-clearance inset is reserved.

Changes retains concept and arrow creation/deletion, concept movements, label
renames, saved properties, type replacements and direction flips, including your
own edits. It records each contributor's historical name/avatar, target labels
and actual edit times. Consecutive qualifying moves merge within 30 seconds;
label edits on the same field group within two minutes. Zero-net groups disappear.
Contributor and change-type filters sit side by side. Each collapsed row combines
the contributor names and action, quoting historical labels as `« label »` with
U+202F narrow no-break spaces inside the guillemets,
then shows its timestamp underneath. Dates under a week old use minutes/hours,
“yesterday” or a weekday; older entries show an absolute local date and time.
Expanded coordinates are rounded to whole canvas units; stored values are unchanged.
Account IDs deterministically select avatar colors across presence, history and
sessions; retained names and initials remain historical. The existing finite
palette can be shared by different accounts; names and initials identify them.

Selected drags retain their original concept set through one validated atomic
position batch. Repeated drags merge only for an identical set, regardless of
selection order; overlapping but different selections stay separate. Bulk rows
show a compact count, with historical identities and individual net positions
inline. Zero-net members are omitted from the visible count/details without
discarding the original grouping set or their historical baselines.

Final saved layout commits use a distinct completed layout entry. Local
calculation/animation frames and hydration do not create entries. Origin-only
legacy-seed normalization records its one newly saved final layout, not its
intermediate calculation. This adds no layout controls or algorithms; the
existing hidden cleanup control remains hidden. Separate commands keep their
own execution IDs even when manual drags share a display group.

Each intentional creation/deletion command has one completed summary. A concept
deletion includes connected arrows and any owned wiki in that summary. Inline
details show recorded graph values without technical IDs, serialized records or
deleted wiki text. Current target availability refreshes independently of
historical content revisions, so an older entry becomes unavailable when its
object is deleted, even if another object still has the same label. Available
object labels in the main description link to the current object only when it
is also in the current visible projection. Concepts use a light version of their
type color; arrows use cyan. Links have no underline. Expanded details do not
repeat their object-title heading or an unchanged label field, and never restore
saved values. Bulk actions list their individual target links in the description.

Property, type-change and direction commands create completed entries without a
new grouping window. A command changing several properties stays one entry;
typed replacement includes its original and resulting subtype values. Changed
values expand beneath the summary using existing schema property labels and
type-display conventions. Null and
empty collections show saved clears; omitted fields do not invent clears.
Flip Direction changes only the saved `flipped_direction` flag. Persisted
`is_unplaced` is included, but derived colors, unfinished styling, selection and
other personal viewing state are not property edits. There are no new appearance
controls or arrow-type selector. Existing typed-scope guards still reject stale
inputs after type replacement, including A-to-B-to-A.

Wiki edits share a generic entry for the attached concept when successive saved
changes are strictly less than ten minutes apart. Different contributors join
that same group, preserving their historical names/avatars and individual
fresh-contribution markers. Graph work and editor open/close/reconnect neither
split nor extend wiki grouping. Actual writing still interrupts the writer's
graph group, not another historical participant's unrelated work.

Wiki rows show their historical concept title directly in the description, linked
when available, without an empty expansion control. Rows have no active/completed
session label, first/last-edit lines, word counts, excerpts, text comparisons or
restore controls. Complete saved-content net-zero hides an
entry; a qualifying edit can revive its original group. Whole-content hashes
stay private to backend grouping. Current full wiki content retains the existing
save/recovery path. See [ADR-0006](../docs/adr/0006-ten-minute-wiki-activity-groups.md).

The editor now requires activity capability 6 from the collaboration service.
That service also negotiates capability 6 with the backend in both request and
response. Older combinations fail closed before editing. Releases must still
fence and drain active writers and use matched images. Semantic journal format
3, live graph format 3 and SQLite schema 2 are unchanged.

Frontend and collaboration-server Lexical packages move together to `0.46.0`,
the first release with the upstream fix for false update-cascade errors during
ordinary typing. Direct Collab V2 update callbacks pass `dirtyLeaves` between
`dirtyElements` and `normalizedNodes`. Link resolution uses its node transform,
created-node handling after hydration, and graph/schema-driven pass rather than
a redundant per-update waterfall.
This does not add wiki visit state or change the saved markdown/journal format.

The Changes handle has a subtle dot for retained unseen contributions by other
accounts. It remains available while the drawer is closed or Todo is empty.
Opening the latest unfiltered feed acknowledges only its successfully presented
head snapshot. Live presentation at the latest position follows the same rule;
hidden browser documents, active filters, older restored positions and requests
still in flight do not acknowledge hidden or future work. **New changes** returns
to the latest ordering; clear active filters before acknowledging the unfiltered
feed. Another person's new contribution can reactivate a seen shared group,
without a later own edit concealing it. Expired and suppressed net-zero groups
do not leave an orphaned dot.

Only a nonnegative integer acknowledgment is stored in browser local storage,
under the full immutable knowledgebase/account identity. Reload, room generation
and document replacement do not change that key. Separate browser storage,
accounts and new knowledgebases never inherit it, even when a slug is reused.
Same-key browser storage notifications can advance but never rewind it. Storage
failure keeps acknowledgment in memory until the drawer owner unmounts. Nothing
is sent to the server as a read receipt; there are no numeric counts, notification
channels or cross-device reading state.

The feed loads all retained pages and distinguishes an unavailable read from
empty history. Current account access and immutable knowledgebase identity scope
every read. Entries expire 90 days after their latest content edit, including in
inactive knowledgebases. Opening or expanding Changes does not extend retention.
Feed visibility follows TypeDB projection, so it can lag the durable-save status.
Changes is not an undo stack or historical-version browser. Undo is a separate
history, local to each browser tab, for the graph and the wiki separately
([ADR-0007](../docs/adr/0007-collaborative-undo.md)). See
[ADR-0004](../docs/adr/0004-retained-changes-projection.md) for storage, migrations
and the human-review/release gates.

### Layout Algorithms
- **fCoSE Layout** (default) - Force-directed with collision detection
- **Cola Layout** - Constraint-based force simulation
- **AVSDF Layout** - Circular arrangement algorithm
- **Random Layout** - Scattered positioning for contrast

The "Clean-up layout" toolbar button runs the fCoSE layout. A layout you start
is one undo step (Undo moves the concepts back at once, without animation); the
automatic layout of a newly seeded knowledgebase is not a step.

### Advanced Animations
- **Smooth 60fps Animations** using requestAnimationFrame
- **Cubic Ease-out** easing for natural deceleration
- **Sub-pixel Optimization** - animations terminate below 0.5px movement
- **Viewport Panning** - maintains focus during layout changes

### Interactive Highlighting
- **Node Selection** with automatic viewport centering
- **Distance-based Highlighting** using BFS algorithm
  - Selected nodes: 1.3x scale, bold text, blue border
  - Direct neighbors: normal styling
  - Distant nodes: muted colors
- **Smart Edge Styling** - animated blue for connected, muted for distant
- **Drag & Drop** with preserved selection state

## 🏗️ Architecture

```
my-react-flow-app/
├── src/
│   ├── App.jsx                    # Main application component
│   ├── components/
│   │   ├── CustomNode.jsx         # Scalable node component
│   │   └── ui/button.jsx          # UI components
│   ├── hooks/
│   │   └── useFlowAnimation.js    # Animation orchestration
│   ├── utils/
│   │   ├── cytoscapeLayout.js     # Layout algorithm wrappers
│   │   └── graphTraversal.js      # BFS distance calculation
│   └── database.js                # TypeDB integration
└── CODEBASE_ANALYSIS.md           # Detailed technical documentation
```

`main.jsx` creates the application root and its private Jotai store. Graph
bindings use the mounted Provider for both entity IDs and entity records; they
must not import the bootstrap module. Importing it can mount a second root under
Vite's timestamped module URLs and leave document data outside the rendered store.

## 🚀 Getting Started

### Prerequisites
- Node.js >= 20.19.0
- npm >= 8.0.0

### Installation

```bash
# Install dependencies
npm install

# Start development server
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview
```

### Development

The app runs on `http://localhost:5173` by default.

```bash
# Lint code
npm run lint
```

### Tests

`npm run test:all` runs every repository test lane, with the full E2E suite last.
It stops at the first failure. See the [repository test command](../README.md#available-commands)
for prerequisites and output capture.

Chooser scenarios must provision every intended knowledgebase option before
signing in. A single accessible option auto-enters and saves the knowledgebase
session; opening `/` afterward restores that workspace instead of the chooser.

Component tests load the production stylesheet in `tests/component/setup.js`.
That file alone owns mock-worker startup, per-test handler reset, and shutdown.
Tests import `mswWorker` from `tests/component/msw-worker.js`, not from the setup
file, and declare their own API response fixtures.

Browser local and session storage are cleared before and after each component
test file, so account tokens and preferences cannot leak into the next file.
Storage is preserved between Gherkin steps within a file. Fixtures must install
their own account and knowledgebase entry state rather than inherit a session.

Manual React updates import `act` from `tests/component/react-act.js`. It enables
the act environment only around the awaited update and restores the previous
setting afterward. The browser renderer owns that setting during rendering and
cleanup, so a one-time global assignment is not sufficient.
Visual hover/focus checks wait for CSS transitions to finish before inspecting
the settled styles.

The graph fixture anchors its absolute detail panel inside the panel's grid
column. The panel must not cover canvas controls during cross-surface scenarios.
For keyboard actions, wait for the target node to be visible and verify actual
DOM focus before sending the key. A changed central-node ID alone is not enough:
card remeasurement can temporarily hide the node and move focus to the document
body. While a confirmation is open, send subsequent keys within the modal's
focus scope instead of trying to focus a background node.

An unmocked API request rejects the request and fails its owning test even if
the component handles the resulting HTTP error. Failure diagnostics omit request
bodies, credentials, paths and query values. Common static assets retain the
mock library's normal bypass behavior. Executable BDD steps each run test hooks;
install handlers needed across multiple steps in a feature-local `beforeEach`.

### Collaboration dependency patch

`npm ci` runs [the Awareness lifetime patch](patches/y-protocols-awareness.mjs).
It removes the owned Awareness instance's document-destroy callback when that
instance is destroyed. Both ESM and CommonJS exports are patched. The installer
uses only Node built-ins and checks the package version and exact original or
patched SHA256 bytes. An unsupported dependency change fails installation.
Do not skip install scripts when building this app.

After upgrading `y-protocols`, review whether the upstream release still needs
the patch, then run `npm run test:awareness` and `npm run test:provider-retention`.
The latter checks the real collaboration hook's retired providers and documents
in an isolated browser, with transport I/O replaced only for the lifetime check.
The full-stack recovery scenarios own authentication and durable-edit behavior.

Docker copies `patches/` before installing dependencies. Local named dependency
volumes still need refreshing after a dependency change; see
[the volume instructions](../AGENTS.md#-gotcha-stale-frontend-node_modules-volume-after-dependency-changes).

### Dependency install scripts

npm 11 runs a dependency's install scripts only when `package.json` lists it in
`allowScripts` (npm 12 turns the warning into a failure). Three dependencies are
approved, each pinned to its installed version: `@tailwindcss/oxide` and
`esbuild` fetch their platform binary, and `msw` refreshes its service worker.
The project's own `postinstall` (the Awareness patch above) is not affected.

When a dependency upgrade changes one of those versions, or adds a package with
an install script, `npm ci` warns again. Review the script, then:

```bash
npm install-scripts ls                     # what is not yet approved
npm install-scripts approve <pkg> [<pkg>…] # pin the reviewed version
npm install-scripts prune                  # drop entries for removed versions
```


## 📚 Key Technologies

- **React 19.1.1** - UI framework
- **@xyflow/react 12.8.5** - Graph visualization library
- **Cytoscape.js 3.33.1** - Graph layout algorithms
  - `cytoscape-fcose` - Force-directed layout
  - `cytoscape-cola` - Constraint-based layout
  - `cytoscape-avsdf` - Circular layout
- **Tailwind CSS 4.1.13** - Utility-first styling
- **TypeDB Driver HTTP 3.5.0** - Database integration
- **Vite 7.1.7** - Build tool and dev server

## 🎮 Usage

### Layout Controls

Click the layout buttons in the top toolbar to apply different algorithms:

- **⚡ fCoSE Layout** - Optimal for general graphs, prevents overlaps
- **🌐 Cola Layout** - Best for clustered graphs
- **🔄 AVSDF Layout** - Creates circular arrangements
- **🎲 Randomize** - Scatters nodes randomly

### Node Interaction

- **Click** a node to select it and see connected relationships
- **Drag** nodes to manually adjust positions
- **Click background** to deselect

Drag completion commits all moved nodes in one guarded document transaction.
If the mutation is rejected, every affected node returns to its current
authoritative position without losing selection or measured dimensions.
Entities deleted during the drag are removed rather than recreated, and a
replacement document is never updated with the outgoing drag's positions.

### Visual Feedback

**Node States:**
- 👤 **Musician** - Green background
- 🎸 **Band** - Orange/red background  
- 🎵 **Song** - Blue background
- 🎼 **Genre** - Purple background
- 🎹 **Instrument** - Yellow background

**Selection Highlighting:**
- **Selected node** - Scaled 1.3x, bold text, blue border
- **Neighbors** - Normal appearance
- **Distant nodes** - Muted tomato colors

**Edge States:**
- **Connected** - Blue, animated, thicker
- **Distant** - Tomato color, hidden labels
- **Normal** - Gray, standard width

## 🔧 Technical Highlights

### Animation System
- Uses `requestAnimationFrame` for smooth 60fps animations
- Implements cubic ease-out easing: `1 - Math.pow(1 - progress, 3)`
- Early termination when movement < 0.5 pixels
- All layout transitions animated simultaneously

### Distance Calculation
- Breadth-First Search (BFS) algorithm computes shortest paths
- Treats graph as undirected for bidirectional highlighting
- O(V + E) complexity for efficient real-time updates

### Node Scaling
- CSS transform-based scaling for performance
- Wrapper dimensions adjust to match scaled content
- Handle positions remain accurate during scaling
- Smooth 300ms transitions for all visual changes

### Performance Optimizations
- Headless Cytoscape (no DOM overhead)
- Batch state updates minimize re-renders
- CSS transitions for visual states
- Memoized callbacks prevent unnecessary renders
- Smart edge updates only on position changes

## 📖 Documentation

For detailed technical documentation, architecture diagrams, and implementation details, see:

**[CODEBASE_ANALYSIS.md](./CODEBASE_ANALYSIS.md)**

This comprehensive guide includes:
- Complete architecture overview with Mermaid diagrams
- Animation system deep-dive
- Layout algorithm comparisons
- Node selection & highlighting implementation
- Component architecture details
- Performance optimization strategies

## 🤝 Development Notes

### Project Setup
- Built with Vite for fast development and optimized builds
- Uses ESLint with React-specific rules
- Configured with Tailwind CSS v4 via Vite plugin
- Path aliases configured (`@/` → `src/`)

### Key Files
- [`App.jsx`](./src/App.jsx) - Main component with React Flow integration
- [`useFlowAnimation.js`](./src/hooks/useFlowAnimation.js) - Animation hook with 4 layout functions
- [`CustomNode.jsx`](./src/components/CustomNode.jsx) - Scalable node component
- [`cytoscapeLayout.js`](./src/utils/cytoscapeLayout.js) - Layout algorithm wrappers
- [`graphTraversal.js`](./src/utils/graphTraversal.js) - BFS implementation

## 📝 License

This project is part of a larger knowledge graph exploration system.

## 🙏 Acknowledgments

- React Flow team for the excellent graph visualization library
- Cytoscape.js for powerful layout algorithms
- The React and Vite communities
