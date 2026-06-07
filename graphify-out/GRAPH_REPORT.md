# Graph Report - .  (2026-06-07)

## Corpus Check
- 17 files · ~234,587 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 1392 nodes · 2955 edges · 72 communities (62 shown, 10 thin omitted)
- Extraction: 82% EXTRACTED · 18% INFERRED · 0% AMBIGUOUS · INFERRED: 544 edges (avg confidence: 0.61)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Culinary Domain Model|Culinary Domain Model]]
- [[_COMMUNITY_TypeDB Graph Schema Types|TypeDB Graph Schema Types]]
- [[_COMMUNITY_FastAPI Backend & Health|FastAPI Backend & Health]]
- [[_COMMUNITY_Auth & TypeDB Sync (JS)|Auth & TypeDB Sync (JS)]]
- [[_COMMUNITY_Lexical Wiki-Link Node|Lexical Wiki-Link Node]]
- [[_COMMUNITY_GraphPage E2E Page Object|GraphPage E2E Page Object]]
- [[_COMMUNITY_Backend Config & Settings|Backend Config & Settings]]
- [[_COMMUNITY_Phase3 Team-Isolation Steps|Phase3 Team-Isolation Steps]]
- [[_COMMUNITY_Frontend Dependencies|Frontend Dependencies]]
- [[_COMMUNITY_Structured Graph Persistence|Structured Graph Persistence]]
- [[_COMMUNITY_Architecture & Design Rationale|Architecture & Design Rationale]]
- [[_COMMUNITY_Collaboration E2E Steps|Collaboration E2E Steps]]
- [[_COMMUNITY_Phase2 API E2E Steps|Phase2 API E2E Steps]]
- [[_COMMUNITY_Graph Editing Command Layer|Graph Editing Command Layer]]
- [[_COMMUNITY_Todo Drawer & Type Selector|Todo Drawer & Type Selector]]
- [[_COMMUNITY_Collaborative Markdown Editor|Collaborative Markdown Editor]]
- [[_COMMUNITY_Hocuspocus Server Deps|Hocuspocus Server Deps]]
- [[_COMMUNITY_shadcn Form UI Primitives|shadcn Form UI Primitives]]
- [[_COMMUNITY_App Shell & Command Dispatch|App Shell & Command Dispatch]]
- [[_COMMUNITY_Custom Node & Inline Edge Label|Custom Node & Inline Edge Label]]
- [[_COMMUNITY_components.json Config|components.json Config]]
- [[_COMMUNITY_Detail Panel & Entity Atoms|Detail Panel & Entity Atoms]]
- [[_COMMUNITY_Global Teardown & Persistence Flush|Global Teardown & Persistence Flush]]
- [[_COMMUNITY_Playwright BDD Fixtures|Playwright BDD Fixtures]]
- [[_COMMUNITY_Graph Y.js Binding|Graph Y.js Binding]]
- [[_COMMUNITY_Floating Button Bar & Menubar|Floating Button Bar & Menubar]]
- [[_COMMUNITY_Wiki Y.js Binding|Wiki Y.js Binding]]
- [[_COMMUNITY_Floating Toolbar Plugin|Floating Toolbar Plugin]]
- [[_COMMUNITY_Schema Discovery & Completeness|Schema Discovery & Completeness]]
- [[_COMMUNITY_Wiki External-Link E2E + StepState|Wiki External-Link E2E + StepState]]
- [[_COMMUNITY_Context Menu UI|Context Menu UI]]
- [[_COMMUNITY_Keyboard Shortcut Plugin|Keyboard Shortcut Plugin]]
- [[_COMMUNITY_Phase7 Schema-Migration Steps|Phase7 Schema-Migration Steps]]
- [[_COMMUNITY_Dev Dependencies & ESLint|Dev Dependencies & ESLint]]
- [[_COMMUNITY_Phase5 Presence E2E Steps|Phase5 Presence E2E Steps]]
- [[_COMMUNITY_VS Code Settings|VS Code Settings]]
- [[_COMMUNITY_Wiki-Link Autocomplete Plugin|Wiki-Link Autocomplete Plugin]]
- [[_COMMUNITY_Anthropic Env Vars|Anthropic Env Vars]]
- [[_COMMUNITY_NPM Scripts|NPM Scripts]]
- [[_COMMUNITY_React Flow E2E Helpers|React Flow E2E Helpers]]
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
- [[_COMMUNITY_Community 62|Community 62]]
- [[_COMMUNITY_Community 63|Community 63]]
- [[_COMMUNITY_Community 64|Community 64]]
- [[_COMMUNITY_Community 66|Community 66]]

## God Nodes (most connected - your core abstractions)
1. `Concept` - 90 edges
2. `cn()` - 79 edges
3. `DisplayMeta` - 73 edges
4. `GraphService` - 55 edges
5. `GraphPage` - 48 edges
6. `Any` - 36 edges
7. `WikiLinkNode` - 28 edges
8. `datetime` - 25 edges
9. `GraphService` - 23 edges
10. `Arrow` - 23 edges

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
- **Centralized seed-data module and its consumers** — support_seed_data, steps_phase3_steps, steps_phase2_steps, support_api_helpers [EXTRACTED 0.90]
- **Scenario-scoped GraphStepState shared across step files** — fixtures_test_graphstepstate, steps_graph_steps_getgraphstepstate, steps_wiki_link_autocomplete_steps_getgraphstepstate [INFERRED 0.85]

## Communities (72 total, 10 thin omitted)

### Community 0 - "Culinary Domain Model"
Cohesion: 0.06
Nodes (103): str, Concept, Entity, Integer, Chef, ChefActiveYears, ChefAwards, ChefBirthPlace (+95 more)

### Community 1 - "TypeDB Graph Schema Types"
Cohesion: 0.09
Nodes (70): Any, Arrow, bool, Concept, datetime, str, Boolean, Double (+62 more)

### Community 2 - "FastAPI Backend & Health"
Cohesion: 0.06
Nodes (75): health_check(), lifespan(), typedb_health_check(), str, Exception, str, Any, Arrow (+67 more)

### Community 3 - "Auth & TypeDB Sync (JS)"
Cohesion: 0.06
Nodes (38): verifyTokenWithBackend(), buildGraphUrl(), createTypeDBSyncExtension(), extractGraphFromYDoc(), fetchAllWikiContent(), fetchGraphFromBackend(), getTeamSlug(), graphHasData() (+30 more)

### Community 4 - "Lexical Wiki-Link Node"
Cohesion: 0.06
Nodes (8): EDITOR_NODES, TRANSFORMERS_WITH_WIKI, $createWikiLinkNode(), $isWikiLinkNode(), WikiLinkNode, WIKI_LINK, $createWikiLinkNode(), WikiLinkNode

### Community 6 - "Backend Config & Settings"
Cohesion: 0.08
Nodes (27): Config, get_settings(), Settings, str, bool, str, str, BaseSettings (+19 more)

### Community 7 - "Phase3 Team-Isolation Steps"
Cohesion: 0.08
Nodes (34): expectRootEntryScreen(), fillRootEntryForm(), appendToWikiEditor(), assertPanelTitle(), blurWikiEditor(), getEditorHtml(), getRemoteCursorLayer(), getRemoteCursorNameLabel() (+26 more)

### Community 8 - "Frontend Dependencies"
Cohesion: 0.05
Nodes (44): dependencies, class-variance-authority, clsx, cmdk, cytoscape, cytoscape-avsdf, cytoscape-cola, cytoscape-fcose (+36 more)

### Community 9 - "Structured Graph Persistence"
Cohesion: 0.05
Nodes (43): Debounced Full-Graph Reconciliation, Structured Graph API (FastAPI), Team Isolation (per-team TypeDB database), TypeDB Structured Persistence, createTypeDBSyncExtension, UUIDv7 Identity (concept_uuid/arrow_uuid), Wiki Content Persistence (wiki_content attribute), wiki-root-{entityId} Y.XmlElement (+35 more)

### Community 10 - "Architecture & Design Rationale"
Cohesion: 0.05
Nodes (39): Mandatory BDD-E2E Test-First Rule, Headless Cytoscape Layout Computation, Jotai Fine-Grained State (entityAtomFamily), React Flow DOM Rendering, useFlowAnimation (cubic ease-out interpolation), Phase 2 Structured Graph Persistence Tests, UX Design and Agile Development: From Theory to Practice (paper), UX Design + Agile Integration (+31 more)

### Community 11 - "Collaboration E2E Steps"
Cohesion: 0.11
Nodes (30): entityUuidsByOriginalTitle, positionsBeforeDrag, waitForSync(), getComparableEntityFieldValue(), GraphStepState, renameYjsEntityLabel(), AwarenessUser, expectEntityExists() (+22 more)

### Community 12 - "Phase2 API E2E Steps"
Cohesion: 0.08
Nodes (21): ApiState, assertArrowShape(), assertComposeServicesRunning(), assertConceptShape(), ConceptTypeResponse, EXPECTED_COMPOSE_SERVICES, getMissingComposeServices(), GraphArrow (+13 more)

### Community 13 - "Graph Editing Command Layer"
Cohesion: 0.10
Nodes (16): deleteEdgeCommand, flipEdgeDirectionCommand, startEditEdgeLabelCommand, assertUniqueBuiltinIds(), builtinCommands, registerBuiltinCommands(), closeContextMenuCommand, closeDetailPanelCommand (+8 more)

### Community 14 - "Todo Drawer & Type Selector"
Cohesion: 0.13
Nodes (23): TodoDrawer(), TodoItem(), TodoTabButton(), TypeSelectorMenu(), useSchemaDiscovery(), useUnfinishedNodes(), WikiLinkColorPlugin(), activeTeamSlugAtom (+15 more)

### Community 15 - "Collaborative Markdown Editor"
Cohesion: 0.11
Nodes (13): CollaborativeMarkdownEditor(), EDITOR_NODES, IMPORT_TRANSFORMERS_WITH_WIKI, MARKDOWN_SHORTCUT_TRANSFORMERS, MarkdownEditor(), normalizeEntityId(), useOptionalYjsContext(), useWikiCollaborationV2() (+5 more)

### Community 16 - "Hocuspocus Server Deps"
Cohesion: 0.08
Nodes (23): dependencies, dotenv, @hocuspocus/server, lexical, @lexical/code, @lexical/headless, @lexical/link, @lexical/list (+15 more)

### Community 17 - "shadcn Form UI Primitives"
Cohesion: 0.13
Nodes (18): cn(), Checkbox(), Field(), FieldContent(), FieldDescription(), FieldError(), FieldGroup(), FieldLabel() (+10 more)

### Community 18 - "App Shell & Command Dispatch"
Cohesion: 0.14
Nodes (11): useCommandDispatch(), GraphContextMenu(), useFlowAnimation(), FlowContent(), loginWithBackend(), getRelatedNodePlacement(), calculateNodeDistances(), getDisplayTeamSlug() (+3 more)

### Community 19 - "Custom Node & Inline Edge Label"
Cohesion: 0.15
Nodes (13): CustomNode, InlineEdgeLabelInput(), getUserKey(), normalizeUser(), UserPresence(), useYjs(), YjsContext, BorderBeam() (+5 more)

### Community 20 - "components.json Config"
Cohesion: 0.09
Nodes (22): aliases, components, hooks, lib, ui, utils, iconLibrary, registries (+14 more)

### Community 21 - "Detail Panel & Entity Atoms"
Cohesion: 0.19
Nodes (18): DetailPanel(), getDetailPanel(), entityAtomFamily, getAttributesFromSchema(), getNeededAttributesFromSchema(), getDefaultDetailPanelWidth(), getDetailPanelFrame(), getNodeCenter() (+10 more)

### Community 22 - "Global Teardown & Persistence Flush"
Cohesion: 0.22
Nodes (19): globalTeardown(), waitForPersistenceFlush(), flushTeamDocument(), clearDockerComposeUsageMarker(), ComposeArgs, composeDown(), composePs(), composeRestart() (+11 more)

### Community 23 - "Playwright BDD Fixtures"
Cohesion: 0.13
Nodes (13): ApiTestState, { Given, When, Then }, test, UserSession, testDir, HandleTestState, state, assertValidLoggingEnv() (+5 more)

### Community 24 - "Graph Y.js Binding"
Cohesion: 0.13
Nodes (11): useGraphYjsBinding(), nuggets, relationships, jotaiStore, allEntitiesAtom, edgesDataAtom, entityIdsAtom, initializeEntitiesAtom (+3 more)

### Community 25 - "Floating Button Bar & Menubar"
Cohesion: 0.14
Nodes (13): FloatingButtonBar(), Menubar(), MenubarCheckboxItem(), MenubarContent(), MenubarItem(), MenubarLabel(), MenubarMenu(), MenubarRadioItem() (+5 more)

### Community 26 - "Wiki Y.js Binding"
Cohesion: 0.16
Nodes (16): getEntityFromSource(), normalizeEntityId(), useOptionalYjsContext(), useWikiYjsBinding(), ConnectionState, createStartupError(), fetchStartupStatus(), fetchStartupStatusOnce() (+8 more)

### Community 27 - "Floating Toolbar Plugin"
Cohesion: 0.15
Nodes (12): DEFAULT_TOOLBAR_RECT, FloatingToolbarPlugin(), getBlockTypeForSelection(), getElementFromNode(), getListAncestor(), getNativeSelectionRect(), INITIAL_TOOLBAR_STATE, isSelectionInsideRoot() (+4 more)

### Community 28 - "Schema Discovery & Completeness"
Cohesion: 0.12
Nodes (16): Dynamic Schema Discovery (GET /schema/concept-types), Two-Layer Schema (Concept/Arrow base + subtypes), has_wiki Completeness Signal, Band Entity Type, Entity Completeness Criteria, Genre Entity Type, Instrument Entity Type, Musician Entity Type (+8 more)

### Community 29 - "Wiki External-Link E2E + StepState"
Cohesion: 0.18
Nodes (11): GraphStepState, getGraphStepState(), getAutocomplete(), getWikiEditor(), placeCaretInside(), waitForWikiEditor(), focusEditorAtEnd(), getGraphStepState() (+3 more)

### Community 30 - "Context Menu UI"
Cohesion: 0.12
Nodes (9): ContextMenuCheckboxItem(), ContextMenuContent(), ContextMenuItem(), ContextMenuLabel(), ContextMenuRadioItem(), ContextMenuSeparator(), ContextMenuShortcut(), ContextMenuSubContent() (+1 more)

### Community 31 - "Keyboard Shortcut Plugin"
Cohesion: 0.17
Nodes (7): exitEmptyListItem(), isPlainFormattingShortcut(), isSelectionInEmptyListItem(), isShiftShortcut(), KeyboardShortcutPlugin(), IS_MAC, isMod()

### Community 32 - "Phase7 Schema-Migration Steps"
Cohesion: 0.14
Nodes (8): getActiveTeamSlug(), getActiveTeamSlug(), getAllYjsEdges(), GraphArrow, GraphConcept, StructuredGraphResponse, getAllYjsEdges(), waitForYjsEdges()

### Community 33 - "Dev Dependencies & ESLint"
Cohesion: 0.14
Nodes (14): devDependencies, baseline-browser-mapping, eslint, @eslint/js, eslint-plugin-react-hooks, eslint-plugin-react-refresh, globals, playwright-bdd (+6 more)

### Community 34 - "Phase5 Presence E2E Steps"
Cohesion: 0.21
Nodes (9): escapeCssAttributeValue(), expectPresenceAvatarCount(), getPresenceAvatarByUsername(), getPresenceAvatarInitials(), getPresenceAvatars(), waitForPresenceBar(), getAwarenessUserCount(), getAwarenessUsers() (+1 more)

### Community 35 - "VS Code Settings"
Cohesion: 0.14
Nodes (13): css.lint.unknownAtRules, favorites.resources, favorites.sortOrder, python.analysis.extraPaths, python.defaultInterpreterPath, python-envs.defaultEnvManager, python-envs.pythonProjects, workbench.colorCustomizations (+5 more)

### Community 36 - "Wiki-Link Autocomplete Plugin"
Cohesion: 0.23
Nodes (6): HighlightedLabel(), WikiLinkAutocompletePlugin(), fuzzyFilter(), fuzzyMatchIndices(), isValidExternalUrl(), normalizeExternalUrl()

### Community 37 - "Anthropic Env Vars"
Cohesion: 0.18
Nodes (10): env, ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, ANTHROPIC_BASE_URL, ANTHROPIC_DEFAULT_HAIKU_MODEL, ANTHROPIC_DEFAULT_OPUS_MODEL, ANTHROPIC_DEFAULT_SONNET_MODEL, permissions (+2 more)

### Community 38 - "NPM Scripts"
Cohesion: 0.18
Nodes (11): scripts, build, dev, lint, preview, test:e2e, test:e2e:debug, test:e2e:demo (+3 more)

### Community 39 - "React Flow E2E Helpers"
Cohesion: 0.22
Nodes (5): edgeExists(), getEdge(), getViewport(), Viewport, waitForAnimationComplete()

### Community 40 - "Community 40"
Cohesion: 0.18
Nodes (6): DialogContent(), DialogDescription(), DialogFooter(), DialogHeader(), DialogOverlay(), DialogTitle()

### Community 41 - "Community 41"
Cohesion: 0.58
Nodes (9): RootAuthPage(), TeamRoom(), clearStoredAuthToken(), getRememberedAuthIdentity(), getStoredAuthSession(), getStoredAuthToken(), isBrowser(), rememberAuthIdentity() (+1 more)

### Community 42 - "Community 42"
Cohesion: 0.49
Nodes (7): connect(), disconnect(), demonstrateDatabaseUsage(), main(), testQueryTypes(), executeReadQuery(), isConnected()

### Community 43 - "Community 43"
Cohesion: 0.20
Nodes (8): Command(), CommandDialog(), CommandGroup(), CommandInput(), CommandItem(), CommandList(), CommandSeparator(), CommandShortcut()

### Community 44 - "Community 44"
Cohesion: 0.22
Nodes (5): AttributeForm(), InlineInput(), InlineSelect(), FloatingLabelInput, FloatingLabelSelect

### Community 45 - "Community 45"
Cohesion: 0.39
Nodes (4): AuthScreen(), Button(), buttonVariants, Input()

### Community 46 - "Community 46"
Cohesion: 0.28
Nodes (6): LinkClickPlugin(), $isWikiLinkNode(), computePopoverPosition(), getNearestLinkNode(), LinkEditPlugin(), OPEN_WIKI_LINK_AUTOCOMPLETE_COMMAND

### Community 47 - "Community 47"
Cohesion: 0.28
Nodes (5): getConceptUuidByTitle(), getConceptUuidByTitle(), getWikiEditor(), waitForWikiEditor(), getYjsEntityByLabel()

### Community 48 - "Community 48"
Cohesion: 0.28
Nodes (8): InputGroup(), InputGroupAddon(), inputGroupAddonVariants, InputGroupButton(), inputGroupButtonVariants, InputGroupInput(), InputGroupText(), InputGroupTextarea()

### Community 49 - "Community 49"
Cohesion: 0.46
Nodes (4): applyAvsdfLayout(), applyColaLayout(), applyFcoseLayout(), reactFlowToCytoscape()

### Community 50 - "Community 50"
Cohesion: 0.29
Nodes (3): fillAndSubmitAuthForm(), resolvePlaceholder(), getYjsConnectionState()

### Community 51 - "Community 51"
Cohesion: 0.33
Nodes (5): edgesMap, entitiesMap, entityIdsArray, wikisMap, ydoc

### Community 52 - "Community 52"
Cohesion: 0.40
Nodes (4): name, private, type, version

### Community 54 - "Community 54"
Cohesion: 0.67
Nodes (4): BFS Distance Highlighting (graphTraversal), US-017 Selection Model (multi-select), US-030 CCN Click Logic Refinement, Currently Central Node (CCN)

### Community 55 - "Community 55"
Cohesion: 0.50
Nodes (3): compilerOptions, paths, @/*

### Community 57 - "Community 57"
Cohesion: 0.50
Nodes (3): ResizableHandle(), ResizablePanel(), ResizablePanelGroup()

## Knowledge Gaps
- **237 isolated node(s):** `allow`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `ANTHROPIC_DEFAULT_SONNET_MODEL` (+232 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **10 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `normalize_username()` connect `Backend Config & Settings` to `FastAPI Backend & Health`, `Custom Node & Inline Edge Label`?**
  _High betweenness centrality (0.138) - this node is a cross-community bridge._
- **Why does `datetime` connect `TypeDB Graph Schema Types` to `Culinary Domain Model`, `FastAPI Backend & Health`, `Backend Config & Settings`?**
  _High betweenness centrality (0.125) - this node is a cross-community bridge._
- **Why does `normalize_team_slug()` connect `Backend Config & Settings` to `FastAPI Backend & Health`, `Community 50`?**
  _High betweenness centrality (0.117) - this node is a cross-community bridge._
- **Are the 86 inferred relationships involving `Concept` (e.g. with `str` and `Any`) actually correct?**
  _`Concept` has 86 INFERRED edges - model-reasoned connections that need verification._
- **Are the 69 inferred relationships involving `cn()` (e.g. with `BorderBeam()` and `Button()`) actually correct?**
  _`cn()` has 69 INFERRED edges - model-reasoned connections that need verification._
- **Are the 71 inferred relationships involving `DisplayMeta` (e.g. with `Chef` and `ChefActiveYears`) actually correct?**
  _`DisplayMeta` has 71 INFERRED edges - model-reasoned connections that need verification._
- **Are the 30 inferred relationships involving `GraphService` (e.g. with `Exception` and `str`) actually correct?**
  _`GraphService` has 30 INFERRED edges - model-reasoned connections that need verification._