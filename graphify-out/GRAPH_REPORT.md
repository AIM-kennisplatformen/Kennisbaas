# Graph Report - .  (2026-06-07)

## Corpus Check
- 205 files · ~229,159 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 1400 nodes · 2839 edges · 86 communities (67 shown, 19 thin omitted)
- Extraction: 81% EXTRACTED · 19% INFERRED · 0% AMBIGUOUS · INFERRED: 532 edges (avg confidence: 0.61)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Backend Domain Models (MusicCulinary)|Backend Domain Models (Music/Culinary)]]
- [[_COMMUNITY_Backend Graph Base Models & Service|Backend Graph Base Models & Service]]
- [[_COMMUNITY_Backend API Routers (Auth & Graph v2)|Backend API Routers (Auth & Graph v2)]]
- [[_COMMUNITY_E2E Step Definitions & Y.js Helpers|E2E Step Definitions & Y.js Helpers]]
- [[_COMMUNITY_E2E GraphPage Page-Object|E2E GraphPage Page-Object]]
- [[_COMMUNITY_Backend Config, TypeDB & Team Registry|Backend Config, TypeDB & Team Registry]]
- [[_COMMUNITY_Frontend Dependencies|Frontend Dependencies]]
- [[_COMMUNITY_Persistence & Collaboration Architecture|Persistence & Collaboration Architecture]]
- [[_COMMUNITY_Editing UX & Feature User Stories|Editing UX & Feature User Stories]]
- [[_COMMUNITY_Frontend Command Layer|Frontend Command Layer]]
- [[_COMMUNITY_Phase 2 Persistence E2E Steps|Phase 2 Persistence E2E Steps]]
- [[_COMMUNITY_Phase 6 Wiki Collaboration E2E Steps|Phase 6 Wiki Collaboration E2E Steps]]
- [[_COMMUNITY_NodeEdge UI Components|Node/Edge UI Components]]
- [[_COMMUNITY_Context Menu & Type Selector UI|Context Menu & Type Selector UI]]
- [[_COMMUNITY_Hocuspocus Server Runtime|Hocuspocus Server Runtime]]
- [[_COMMUNITY_Backend FastAPI Main & Health|Backend FastAPI Main & Health]]
- [[_COMMUNITY_Lexical Collaborative Wiki Editor|Lexical Collaborative Wiki Editor]]
- [[_COMMUNITY_Hocuspocus Server Dependencies|Hocuspocus Server Dependencies]]
- [[_COMMUNITY_Community 18|Community 18]]
- [[_COMMUNITY_Community 19|Community 19]]
- [[_COMMUNITY_Community 20|Community 20]]
- [[_COMMUNITY_Community 21|Community 21]]
- [[_COMMUNITY_Community 22|Community 22]]
- [[_COMMUNITY_Community 23|Community 23]]
- [[_COMMUNITY_Community 24|Community 24]]
- [[_COMMUNITY_Community 25|Community 25]]
- [[_COMMUNITY_Community 26|Community 26]]
- [[_COMMUNITY_Community 27|Community 27]]
- [[_COMMUNITY_Community 28|Community 28]]
- [[_COMMUNITY_Community 29|Community 29]]
- [[_COMMUNITY_Community 30|Community 30]]
- [[_COMMUNITY_Community 31|Community 31]]
- [[_COMMUNITY_Community 32|Community 32]]
- [[_COMMUNITY_Community 33|Community 33]]
- [[_COMMUNITY_Community 34|Community 34]]
- [[_COMMUNITY_Community 35|Community 35]]
- [[_COMMUNITY_Community 36|Community 36]]
- [[_COMMUNITY_Community 37|Community 37]]
- [[_COMMUNITY_Community 38|Community 38]]
- [[_COMMUNITY_Community 39|Community 39]]
- [[_COMMUNITY_Community 40|Community 40]]
- [[_COMMUNITY_Community 41|Community 41]]
- [[_COMMUNITY_Community 42|Community 42]]
- [[_COMMUNITY_Community 43|Community 43]]
- [[_COMMUNITY_Community 44|Community 44]]
- [[_COMMUNITY_Community 45|Community 45]]
- [[_COMMUNITY_Community 46|Community 46]]
- [[_COMMUNITY_Community 47|Community 47]]
- [[_COMMUNITY_Community 48|Community 48]]
- [[_COMMUNITY_Community 49|Community 49]]
- [[_COMMUNITY_Community 50|Community 50]]
- [[_COMMUNITY_Community 51|Community 51]]
- [[_COMMUNITY_Community 52|Community 52]]
- [[_COMMUNITY_Community 53|Community 53]]
- [[_COMMUNITY_Community 54|Community 54]]
- [[_COMMUNITY_Community 55|Community 55]]
- [[_COMMUNITY_Community 56|Community 56]]
- [[_COMMUNITY_Community 57|Community 57]]
- [[_COMMUNITY_Community 58|Community 58]]
- [[_COMMUNITY_Community 59|Community 59]]
- [[_COMMUNITY_Community 60|Community 60]]
- [[_COMMUNITY_Community 61|Community 61]]
- [[_COMMUNITY_Community 62|Community 62]]
- [[_COMMUNITY_Community 63|Community 63]]
- [[_COMMUNITY_Community 64|Community 64]]
- [[_COMMUNITY_Community 65|Community 65]]
- [[_COMMUNITY_Community 66|Community 66]]
- [[_COMMUNITY_Community 67|Community 67]]
- [[_COMMUNITY_Community 68|Community 68]]
- [[_COMMUNITY_Community 69|Community 69]]
- [[_COMMUNITY_Community 70|Community 70]]
- [[_COMMUNITY_Community 71|Community 71]]
- [[_COMMUNITY_Community 72|Community 72]]
- [[_COMMUNITY_Community 74|Community 74]]
- [[_COMMUNITY_Community 75|Community 75]]
- [[_COMMUNITY_Community 76|Community 76]]
- [[_COMMUNITY_Community 77|Community 77]]
- [[_COMMUNITY_Community 78|Community 78]]
- [[_COMMUNITY_Community 79|Community 79]]

## God Nodes (most connected - your core abstractions)
1. `Concept` - 90 edges
2. `cn()` - 74 edges
3. `DisplayMeta` - 73 edges
4. `GraphService` - 55 edges
5. `GraphPage` - 50 edges
6. `str` - 44 edges
7. `Any` - 36 edges
8. `WikiLinkNode` - 27 edges
9. `datetime` - 24 edges
10. `bool` - 24 edges

## Surprising Connections (you probably didn't know these)
- `UX Design + Agile Integration` --conceptually_related_to--> `Graph Editing UX (immediate-persist edit model)`  [INFERRED]
  my-react-flow-app/public/fonts/User_Experience_Design_and_Agile_Development_From_.pdf → plans/graph-editing-UX.md
- `Hocuspocus Lifecycle Hooks (onLoad/onStore Document)` --references--> `TypeDB Structured Persistence`  [INFERRED]
  hocuspocus-server/README.md → my-react-flow-app/ARCHITECTURE.md
- `US-019 Node Drag Locking` --implements--> `Y.js + Hocuspocus Realtime CRDT`  [INFERRED]
  user-stories/019-node-drag-locking.md → my-react-flow-app/ARCHITECTURE.md
- `US-020 Concurrent Edge Deduplication` --implements--> `Y.js + Hocuspocus Realtime CRDT`  [INFERRED]
  user-stories/020-concurrent-edge-deduplication.md → my-react-flow-app/ARCHITECTURE.md
- `Nugget (Base Entity Type)` --conceptually_related_to--> `Two-Layer Schema (Concept/Arrow base + subtypes)`  [INFERRED]
  knowledge-graph/schema.md → my-react-flow-app/ARCHITECTURE.md

## Import Cycles
- 1-file cycle: `backend/app/main.py -> backend/app/main.py`
- 1-file cycle: `backend/app/services/graph_service.py -> backend/app/services/graph_service.py`
- 3-file cycle: `my-react-flow-app/src/App.jsx -> my-react-flow-app/src/hooks/useGraphYjsBinding.js -> my-react-flow-app/src/main.jsx -> my-react-flow-app/src/App.jsx`

## Hyperedges (group relationships)
- **Docker Compose Full Stack Orchestration** — root_readme_my_react_flow_app, root_readme_backend, root_readme_hocuspocus_server, architecture_typedb_persistence [EXTRACTED 1.00]
- **Collaborative Edit-to-Persistence Flow** — claude_jotai_state, architecture_yjs_hocuspocus, architecture_debounced_reconciliation, architecture_structured_api, architecture_typedb_persistence [INFERRED 0.85]
- **Music Domain Entity Types** — schema_musician, schema_band, schema_genre, schema_instrument, schema_song [EXTRACTED 1.00]
- **Architecture Migration Design Docs** — plans_typedb_migration_structured, plans_wiki_migration_db, plans_collaborative_editing_technical_design_plan [INFERRED 0.75]
- **E2E Test Quality & Isolation Plans** — plans_e2e_test_fixes, plans_e2e_test_isolation_uuid_rooms, plans_phase5_e2e_handoff, plans_phase6_wiki_collab_fix [INFERRED 0.75]
- **Node Creation Feature Cluster** — user_stories_003_type_selector_menu, user_stories_006_node_creation_double_click, user_stories_007_node_creation_context_menu, user_stories_004_inline_node_title_editing [INFERRED 0.75]
- **Edge Creation & Direction Feature Cluster** — user_stories_002_connectable_handles, user_stories_008_inline_edge_label_input, user_stories_009_edge_creation_drop_existing, user_stories_010_edge_creation_drop_empty, user_stories_014_edge_direction_model [INFERRED 0.75]
- **Broken Wiki Link Lifecycle** — user_stories_016_edge_deletion_cascade, user_stories_027_broken_link_detection, user_stories_028_broken_link_repair, user_stories_029_broken_links_unfinished [INFERRED 0.85]

## Communities (86 total, 19 thin omitted)

### Community 0 - "Backend Domain Models (Music/Culinary)"
Cohesion: 0.06
Nodes (103): str, Concept, Entity, Integer, Chef, ChefActiveYears, ChefAwards, ChefBirthPlace (+95 more)

### Community 1 - "Backend Graph Base Models & Service"
Cohesion: 0.09
Nodes (70): Any, Arrow, bool, Concept, datetime, str, Boolean, Double (+62 more)

### Community 2 - "Backend API Routers (Auth & Graph v2)"
Cohesion: 0.09
Nodes (53): str, Exception, str, BaseModel, GraphService, HTTPException, _extract_team_slug_from_document_name(), login() (+45 more)

### Community 3 - "E2E Step Definitions & Y.js Helpers"
Cohesion: 0.08
Nodes (40): entityUuidsByOriginalTitle, positionsBeforeDrag, waitForSync(), HandleTestState, state, getComparableEntityFieldValue(), GraphStepState, renameYjsEntityLabel() (+32 more)

### Community 5 - "Backend Config, TypeDB & Team Registry"
Cohesion: 0.08
Nodes (27): Config, get_settings(), Settings, str, bool, str, str, BaseSettings (+19 more)

### Community 6 - "Frontend Dependencies"
Cohesion: 0.05
Nodes (44): dependencies, class-variance-authority, clsx, cmdk, cytoscape, cytoscape-avsdf, cytoscape-cola, cytoscape-fcose (+36 more)

### Community 7 - "Persistence & Collaboration Architecture"
Cohesion: 0.05
Nodes (43): Debounced Full-Graph Reconciliation, Structured Graph API (FastAPI), Team Isolation (per-team TypeDB database), TypeDB Structured Persistence, createTypeDBSyncExtension, UUIDv7 Identity (concept_uuid/arrow_uuid), Wiki Content Persistence (wiki_content attribute), wiki-root-{entityId} Y.XmlElement (+35 more)

### Community 8 - "Editing UX & Feature User Stories"
Cohesion: 0.05
Nodes (39): Mandatory BDD-E2E Test-First Rule, Headless Cytoscape Layout Computation, Jotai Fine-Grained State (entityAtomFamily), React Flow DOM Rendering, useFlowAnimation (cubic ease-out interpolation), Phase 2 Structured Graph Persistence Tests, UX Design and Agile Development: From Theory to Practice (paper), UX Design + Agile Integration (+31 more)

### Community 9 - "Frontend Command Layer"
Cohesion: 0.10
Nodes (17): deleteEdgeCommand, flipEdgeDirectionCommand, startEditEdgeLabelCommand, assertUniqueBuiltinIds(), builtinCommands, registerBuiltinCommands(), closeContextMenuCommand, closeDetailPanelCommand (+9 more)

### Community 10 - "Phase 2 Persistence E2E Steps"
Cohesion: 0.07
Nodes (20): ApiState, assertArrowShape(), assertComposeServicesRunning(), assertConceptShape(), ConceptTypeResponse, ConceptTypesResponse, EXPECTED_COMPOSE_SERVICES, getMissingComposeServices() (+12 more)

### Community 11 - "Phase 6 Wiki Collaboration E2E Steps"
Cohesion: 0.13
Nodes (23): appendToWikiEditor(), assertPanelTitle(), blurWikiEditor(), getDetailPanel(), getDetailPanelTitle(), getEditorHtml(), getRemoteCursorLayer(), getRemoteCursorNameLabel() (+15 more)

### Community 12 - "Node/Edge UI Components"
Cohesion: 0.16
Nodes (14): DetailPanel(), InlineEdgeLabelInput(), getUserKey(), normalizeUser(), UserPresence(), useYjs(), entityAtomFamily, BorderBeam() (+6 more)

### Community 13 - "Context Menu & Type Selector UI"
Cohesion: 0.11
Nodes (13): CustomNode, GraphContextMenu(), TypeSelectorMenu(), YjsContext, useGraphYjsBinding(), useYjsProvider(), loginWithBackend(), YjsInitializer() (+5 more)

### Community 14 - "Hocuspocus Server Runtime"
Cohesion: 0.09
Nodes (16): verifyTokenWithBackend(), populateYDocFromGraph(), __dirname, documentsNeedingWikiSeed, __filename, HEALTH_PORT, healthServer, loadAllSeedData() (+8 more)

### Community 15 - "Backend FastAPI Main & Health"
Cohesion: 0.17
Nodes (22): health_check(), lifespan(), typedb_health_check(), Any, Arrow, bool, str, FastAPI (+14 more)

### Community 16 - "Lexical Collaborative Wiki Editor"
Cohesion: 0.12
Nodes (14): CollaborativeMarkdownEditor(), EDITOR_NODES, IMPORT_TRANSFORMERS_WITH_WIKI, LinkClickPlugin(), MARKDOWN_SHORTCUT_TRANSFORMERS, MarkdownEditor(), normalizeEntityId(), useOptionalYjsContext() (+6 more)

### Community 17 - "Hocuspocus Server Dependencies"
Cohesion: 0.08
Nodes (23): dependencies, dotenv, @hocuspocus/server, lexical, @lexical/code, @lexical/headless, @lexical/link, @lexical/list (+15 more)

### Community 19 - "Community 19"
Cohesion: 0.09
Nodes (22): aliases, components, hooks, lib, ui, utils, iconLibrary, registries (+14 more)

### Community 20 - "Community 20"
Cohesion: 0.24
Nodes (18): globalTeardown(), flushTeamDocument(), clearDockerComposeUsageMarker(), ComposeArgs, composeDown(), composePs(), composeRestart(), composeStart() (+10 more)

### Community 21 - "Community 21"
Cohesion: 0.22
Nodes (18): ConnectionState, createStartupError(), fetchStartupStatus(), fetchStartupStatusOnce(), isTokenStructurallyValid(), mapCloseReasonToStartupError(), StartupErrorKind, StartupState (+10 more)

### Community 23 - "Community 23"
Cohesion: 0.14
Nodes (13): DEFAULT_TOOLBAR_RECT, FloatingToolbarPlugin(), getBlockTypeForSelection(), getElementFromNode(), getListAncestor(), getNativeSelectionRect(), INITIAL_TOOLBAR_STATE, isSelectionInsideRoot() (+5 more)

### Community 24 - "Community 24"
Cohesion: 0.18
Nodes (16): AttributeForm(), InlineInput(), InlineSelect(), cn(), Field(), FieldContent(), FieldDescription(), FieldError() (+8 more)

### Community 25 - "Community 25"
Cohesion: 0.14
Nodes (13): FloatingButtonBar(), Menubar(), MenubarCheckboxItem(), MenubarContent(), MenubarItem(), MenubarLabel(), MenubarMenu(), MenubarRadioItem() (+5 more)

### Community 26 - "Community 26"
Cohesion: 0.14
Nodes (12): ApiTestState, { Given, When, Then }, GraphStepState, test, UserSession, testDir, assertValidLoggingEnv(), isE2EQuiet (+4 more)

### Community 27 - "Community 27"
Cohesion: 0.16
Nodes (9): computePopoverPosition(), LinkEditPlugin(), HighlightedLabel(), OPEN_WIKI_LINK_AUTOCOMPLETE_COMMAND, WikiLinkAutocompletePlugin(), fuzzyFilter(), fuzzyMatchIndices(), isValidExternalUrl() (+1 more)

### Community 28 - "Community 28"
Cohesion: 0.18
Nodes (15): activeTeamSlugAtom, availableTypeNamesAtom, conceptTypesAtom, DEFAULT_SCHEMA_STYLE, getAttributesFromSchema(), getBaseAttributesFromSchema(), getFormAttributesFromSchema(), getNeededAttributesFromSchema() (+7 more)

### Community 29 - "Community 29"
Cohesion: 0.12
Nodes (16): Dynamic Schema Discovery (GET /schema/concept-types), Two-Layer Schema (Concept/Arrow base + subtypes), has_wiki Completeness Signal, Band Entity Type, Entity Completeness Criteria, Genre Entity Type, Instrument Entity Type, Musician Entity Type (+8 more)

### Community 30 - "Community 30"
Cohesion: 0.17
Nodes (8): jotaiStore, allEntitiesAtom, edgesDataAtom, entityIdsAtom, initializeEntitiesAtom, relationshipsAtom, unfinishedCountAtom, unfinishedNodesAtom

### Community 31 - "Community 31"
Cohesion: 0.12
Nodes (9): ContextMenuCheckboxItem(), ContextMenuContent(), ContextMenuItem(), ContextMenuLabel(), ContextMenuRadioItem(), ContextMenuSeparator(), ContextMenuShortcut(), ContextMenuSubContent() (+1 more)

### Community 32 - "Community 32"
Cohesion: 0.25
Nodes (12): TodoDrawer(), TodoItem(), TodoTabButton(), useSchemaDiscovery(), useUnfinishedNodes(), WikiLinkColorPlugin(), getStyleFromSchema(), expandHexColor() (+4 more)

### Community 33 - "Community 33"
Cohesion: 0.14
Nodes (14): devDependencies, baseline-browser-mapping, eslint, @eslint/js, eslint-plugin-react-hooks, eslint-plugin-react-refresh, globals, playwright-bdd (+6 more)

### Community 34 - "Community 34"
Cohesion: 0.14
Nodes (3): GraphArrow, GraphConcept, StructuredGraphResponse

### Community 35 - "Community 35"
Cohesion: 0.27
Nodes (13): getWikiEditor(), hasAncestorMatchingText(), hasBoldText(), hasEmptyListItem(), hasHeadingText(), hasUnderlinedText(), hasVisibleText(), isSelectionInsideListItem() (+5 more)

### Community 36 - "Community 36"
Cohesion: 0.14
Nodes (13): css.lint.unknownAtRules, favorites.resources, favorites.sortOrder, python.analysis.extraPaths, python.defaultInterpreterPath, python-envs.defaultEnvManager, python-envs.pythonProjects, workbench.colorCustomizations (+5 more)

### Community 37 - "Community 37"
Cohesion: 0.19
Nodes (6): exitEmptyListItem(), isPlainFormattingShortcut(), isSelectionInEmptyListItem(), isShiftShortcut(), KeyboardShortcutPlugin(), isMod()

### Community 38 - "Community 38"
Cohesion: 0.23
Nodes (6): escapeCssAttributeValue(), expectPresenceAvatarCount(), getPresenceAvatarByUsername(), getPresenceAvatarColor(), getPresenceAvatarInitials(), waitForPresenceBar()

### Community 39 - "Community 39"
Cohesion: 0.18
Nodes (10): env, ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, ANTHROPIC_BASE_URL, ANTHROPIC_DEFAULT_HAIKU_MODEL, ANTHROPIC_DEFAULT_OPUS_MODEL, ANTHROPIC_DEFAULT_SONNET_MODEL, permissions (+2 more)

### Community 40 - "Community 40"
Cohesion: 0.24
Nodes (9): buildGraphUrl(), createTypeDBSyncExtension(), fetchGraphFromBackend(), getTeamSlug(), graphHasData(), persistGraphToBackend(), persistWikiToBackend(), serializeAndPersistWikiRoots() (+1 more)

### Community 41 - "Community 41"
Cohesion: 0.33
Nodes (10): fetchAllWikiContent(), hydrateWikiRoots(), createHeadlessWikiEditor(), createNoOpProvider(), markdownHasVisibleText(), markdownToYDoc(), registerCollaborationListenersV2(), wikiRootHasVisibleText() (+2 more)

### Community 42 - "Community 42"
Cohesion: 0.29
Nodes (10): useFlowAnimation(), FlowContent(), getDefaultDetailPanelWidth(), getDetailPanelFrame(), getNodeCenter(), getNodeCenterScreenPosition(), getRelatedNodePlacement(), getZoomTo100Viewport() (+2 more)

### Community 43 - "Community 43"
Cohesion: 0.18
Nodes (11): scripts, build, dev, lint, preview, test:e2e, test:e2e:debug, test:e2e:demo (+3 more)

### Community 44 - "Community 44"
Cohesion: 0.20
Nodes (4): edgeExists(), getEdge(), getViewport(), Viewport

### Community 45 - "Community 45"
Cohesion: 0.18
Nodes (6): DialogContent(), DialogDescription(), DialogFooter(), DialogHeader(), DialogOverlay(), DialogTitle()

### Community 46 - "Community 46"
Cohesion: 0.27
Nodes (7): getEntityFromSource(), normalizeEntityId(), useOptionalYjsContext(), useWikiYjsBinding(), getYjsTypes(), getNodeTitle(), loadWikiContent()

### Community 47 - "Community 47"
Cohesion: 0.49
Nodes (7): connect(), disconnect(), demonstrateDatabaseUsage(), main(), testQueryTypes(), executeReadQuery(), isConnected()

### Community 48 - "Community 48"
Cohesion: 0.27
Nodes (5): focusEditorAtEnd(), getConceptUuidByTitle(), getWikiEditor(), selectTextInWikiEditor(), waitForWikiEditor()

### Community 49 - "Community 49"
Cohesion: 0.20
Nodes (8): Command(), CommandDialog(), CommandGroup(), CommandInput(), CommandItem(), CommandList(), CommandSeparator(), CommandShortcut()

### Community 50 - "Community 50"
Cohesion: 0.39
Nodes (4): AuthScreen(), Button(), buttonVariants, Input()

### Community 51 - "Community 51"
Cohesion: 0.28
Nodes (4): backendGraph(), expectRootEntryScreen(), fillRootEntryForm(), apiGetStructuredGraph()

### Community 52 - "Community 52"
Cohesion: 0.28
Nodes (8): InputGroup(), InputGroupAddon(), inputGroupAddonVariants, InputGroupButton(), inputGroupButtonVariants, InputGroupInput(), InputGroupText(), InputGroupTextarea()

### Community 53 - "Community 53"
Cohesion: 0.29
Nodes (3): extractGraphFromYDoc(), toPlainObject(), WikiProjectionManager

### Community 54 - "Community 54"
Cohesion: 0.46
Nodes (4): applyAvsdfLayout(), applyColaLayout(), applyFcoseLayout(), reactFlowToCytoscape()

### Community 55 - "Community 55"
Cohesion: 0.39
Nodes (5): EDITOR_NODES, TRANSFORMERS_WITH_WIKI, $createWikiLinkNode(), $isWikiLinkNode(), WIKI_LINK

### Community 57 - "Community 57"
Cohesion: 0.33
Nodes (3): getConceptUuidByTitle(), getWikiEditor(), waitForWikiEditor()

### Community 58 - "Community 58"
Cohesion: 0.47
Nodes (3): getWikiEditor(), placeCaretInside(), waitForWikiEditor()

### Community 59 - "Community 59"
Cohesion: 0.33
Nodes (5): edgesMap, entitiesMap, entityIdsArray, wikisMap, ydoc

### Community 61 - "Community 61"
Cohesion: 0.40
Nodes (4): name, private, type, version

### Community 62 - "Community 62"
Cohesion: 0.50
Nodes (3): getElementFromTarget(), getWikiLinkElement(), WikiLinkHoverPlugin()

### Community 64 - "Community 64"
Cohesion: 0.67
Nodes (4): BFS Distance Highlighting (graphTraversal), US-017 Selection Model (multi-select), US-030 CCN Click Logic Refinement, Currently Central Node (CCN)

### Community 65 - "Community 65"
Cohesion: 0.50
Nodes (3): compilerOptions, paths, @/*

## Knowledge Gaps
- **238 isolated node(s):** `allow`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `ANTHROPIC_DEFAULT_SONNET_MODEL` (+233 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **19 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Path` connect `Backend Config, TypeDB & Team Registry` to `Hocuspocus Server Runtime`?**
  _High betweenness centrality (0.043) - this node is a cross-community bridge._
- **Why does `Concept` connect `Backend Domain Models (Music/Culinary)` to `Backend Graph Base Models & Service`, `Backend FastAPI Main & Health`?**
  _High betweenness centrality (0.034) - this node is a cross-community bridge._
- **Are the 86 inferred relationships involving `Concept` (e.g. with `str` and `Any`) actually correct?**
  _`Concept` has 86 INFERRED edges - model-reasoned connections that need verification._
- **Are the 64 inferred relationships involving `cn()` (e.g. with `BorderBeam()` and `Button()`) actually correct?**
  _`cn()` has 64 INFERRED edges - model-reasoned connections that need verification._
- **Are the 71 inferred relationships involving `DisplayMeta` (e.g. with `Chef` and `ChefActiveYears`) actually correct?**
  _`DisplayMeta` has 71 INFERRED edges - model-reasoned connections that need verification._
- **Are the 30 inferred relationships involving `GraphService` (e.g. with `Exception` and `str`) actually correct?**
  _`GraphService` has 30 INFERRED edges - model-reasoned connections that need verification._
- **What connects `allow`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` to the rest of the system?**
  _315 weakly-connected nodes found - possible documentation gaps or missing edges._