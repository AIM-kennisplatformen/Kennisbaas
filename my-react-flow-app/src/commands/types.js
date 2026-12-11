/**
 * Command layer type definitions.
 *
 * These JSDoc typedefs define the shape of the command system.
 * They are consumed by the registry, dispatch hook, and individual commands.
 *
 * Commands carry no undo metadata of their own. Graph writes are undoable steps
 * because they run through `runGraphCommand`; undo and redo are the commands
 * `edit.undo` and `edit.redo`, which act on the per-tab graph history
 * (`ctx.history`). See ADR-0007 (`docs/adr/0007-collaborative-undo.md`).
 */

/**
 * A command represents a single, semantically named action that can be
 * triggered from any source: context menu, toolbar button, keyboard shortcut,
 * or programmatic call.
 *
 * @typedef {Object} Command
 * @property {string} id - Unique semantic identifier, e.g. 'node.delete', 'edge.flipDirection'
 * @property {string} label - Human-readable label for UI display (tooltips, palette, menus)
 * @property {CommandCategory} category - Grouping: 'node' | 'edge' | 'navigation' | 'view' | 'edit'
 * @property {(ctx: CommandContext, args?: object) => boolean} [canExecute]
 *   Guard: returns true if the command can execute in the current state.
 *   If omitted, the command is always executable.
 * @property {(ctx: CommandContext, args?: object) => void} execute
 *   Execute the command.
 * @property {boolean} [skipWhenEditing=false]
 *   A hint only: nothing in the registry reads it. Keyboard handlers decide
 *   for themselves by where the press landed (`keyTargetKind`); the undo and
 *   redo shortcuts do so in `useHistoryShortcuts`.
 */

/**
 * @typedef {'executed' | 'blocked' | 'unknown-command' | 'failed'} CommandExecutionStatus
 */

/**
 * @typedef {Object} CommandExecutionResult
 * @property {string} commandId
 * @property {CommandExecutionStatus} status
 * @property {boolean} ok
 * @property {*} [error]
 */

/**
 * @typedef {'node' | 'edge' | 'navigation' | 'view' | 'edit'} CommandCategory
 */

/**
 * Shared context passed to every command's canExecute and execute functions.
 * Assembled fresh on each dispatch call from current React/Y.js state.
 *
 * @typedef {Object} CommandContext
 * @property {import('@xyflow/react').Node | null} selectedNode - Current CCN
 * @property {string[]} selectedNodeIds - React Flow multi-selection set (node IDs where selected=true)
 * @property {import('@xyflow/react').Node[]} nodes - All current React Flow nodes
 * @property {Object[]} edges - Normalized graph edges from Jotai
 *
 * @property {boolean} isEditing - Whether any inline edit is currently active
 * @property {string | null} editingEdgeId - ID of the edge being label-edited, or null
 * @property {boolean} contextMenuOpen - Whether the context menu is visible
 * @property {boolean} tsmOpen - Whether the TypeSelectorMenu is visible
 * @property {boolean} detailPanelOpen - Whether the DetailPanel is visible (selectedNode !== null)
 * @property {number | null} detailPanelWidth - Current overridden detail panel width, or null for default width
 *
 * @property {YjsOperations} yjs - Y.js write operations
 * @property {FlowOperations} flow - React Flow viewport/node operations
 * @property {UICallbacks} ui - UI state setters
 * @property {GraphHistory} history - The per-tab graph undo history
 * @property {Object | null} schema - Schema data from useSchemaDiscovery
 * @property {boolean} [canMutate] - Whether graph mutations are currently allowed (editing not paused, no layout animation or drag)
 * @property {ClipboardOperations | null} [clipboard] - Graph clipboard operations from useGraphClipboard
 */

/**
 * @typedef {Object} ClipboardOperations
 * @property {(ids: string[], options?: {via?: 'menu'|'keyboard'}) => boolean} copy
 * @property {(ids: string[], options?: {via?: 'menu'|'keyboard'}) => boolean} cut
 * @property {(ids: string[]) => boolean} duplicate
 * @property {(flowPosition: {x: number, y: number} | null) => boolean} pasteFromMemory
 * @property {() => boolean} canPaste
 */

/**
 * @typedef {Object} YjsOperations
 * @property {(id: string) => void} deleteEntity
 * @property {(ids: string[]) => boolean} deleteEntities
 * @property {(id: string) => void} deleteEdge
 * @property {(data: Object) => void} createEntity
 * @property {(data: Object) => void} createEdge
 * @property {(entityData: Object, edgeData: Object) => void} createEntityAndEdge
 * @property {(id: string, field: string, value: *, options?: {expectedTypedScope?: import('yjs').Map}) => boolean} updateEntityField
 * @property {(id: string, field: string, value: *, options?: {expectedTypedScope?: import('yjs').Map}) => boolean} updateEdgeField
 * @property {(id: string, pos: {x: number, y: number}) => boolean} updateEntityPosition
 * @property {(positions: Array<{id: string, position: {x: number, y: number}}>, options?: {kind?: 'move' | 'layout'}) => boolean} syncAllPositions
 * @property {import('yjs').Map | null} edgesMap
 * @property {import('yjs').Map | null} entitiesMap
 */

/**
 * @typedef {Object} FlowOperations
 * @property {(updater: (nodes: import('@xyflow/react').Node[]) => import('@xyflow/react').Node[]) => void} setNodes
 * @property {(vp: Object, opts?: Object) => void} setViewport
 * @property {() => Object} getViewport
 * @property {(opts?: Object) => void} fitView
 * @property {(pos: {x: number, y: number}) => {x: number, y: number}} screenToFlowPosition
 */

/**
 * The graph history as commands see it. `undo` and `redo` also report what
 * happened (message bubble) and select and reveal the affected concepts.
 *
 * @typedef {Object} GraphHistory
 * @property {boolean} canUserMutate - False while editing is blocked: nothing is undone or redone, the history is kept
 * @property {boolean} canUndo
 * @property {boolean} canRedo
 * @property {string | null} undoLabel - Label of the step `undo` would revert, e.g. `rename of “Jazz”`
 * @property {string | null} redoLabel
 * @property {() => void} undo
 * @property {() => void} redo
 */

/**
 * @typedef {Object} UICallbacks
 * @property {(node: import('@xyflow/react').Node | null) => void} setSelectedNode
 * @property {(id: string | null) => void} setEditingEdgeId
 * @property {(menu: Object | null) => void} setContextMenu
 * @property {() => void} closeContextMenu - Closes the context menu and syncs contextMenuOpenRef
 * @property {(open: boolean) => void} setTsmOpen
 * @property {(options?: {clearNodeSelection?: boolean}) => void} clearCcn
 * @property {() => void} closeDetailPanel
 * @property {(nodeId: string) => void} dispatchRenameNode
 * @property {() => void} focusSearch - Put the cursor in the search box
 */
