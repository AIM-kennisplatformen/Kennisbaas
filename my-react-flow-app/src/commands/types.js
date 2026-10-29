/**
 * Command layer type definitions.
 *
 * These JSDoc typedefs define the shape of the command system.
 * They are consumed by the registry, dispatch hook, and individual commands.
 *
 * This layer currently models executable commands only. Undo metadata is
 * intentionally omitted until undo/redo has a concrete runtime implementation.
 */

/**
 * A command represents a single, semantically named action that can be
 * triggered from any source: context menu, toolbar button, keyboard shortcut,
 * or programmatic call.
 *
 * @typedef {Object} Command
 * @property {string} id - Unique semantic identifier, e.g. 'node.delete', 'edge.flipDirection'
 * @property {string} label - Human-readable label for UI display (tooltips, palette, menus)
 * @property {CommandCategory} category - Grouping: 'node' | 'edge' | 'navigation' | 'view'
 * @property {(ctx: CommandContext, args?: object) => boolean} [canExecute]
 *   Guard: returns true if the command can execute in the current state.
 *   If omitted, the command is always executable.
 * @property {(ctx: CommandContext, args?: object) => void} execute
 *   Execute the command.
 * @property {boolean} [skipWhenEditing=false]
 *   When true, a future keyboard shortcut system should not fire this command
 *   when focus is inside a text input, textarea, or contenteditable element.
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
 * @typedef {'node' | 'edge' | 'navigation' | 'view'} CommandCategory
 */

/**
 * A node of the controlled graph model rendered by `GraphCanvas`
 * (see plans/g6-port-contract.md §3).
 *
 * @typedef {Object} GraphNode
 * @property {string} id
 * @property {string} [type] - Key into the canvas `nodeTypes`
 * @property {{x: number, y: number}} position - Top-left corner in flow coordinates
 * @property {boolean} [selected]
 * @property {boolean} [dragging]
 * @property {{width: number, height: number}} [measured] - Rendered card size, once reported
 * @property {Object} data
 */

/**
 * Shared context passed to every command's canExecute and execute functions.
 * Assembled fresh on each dispatch call from current React/Y.js state.
 *
 * @typedef {Object} CommandContext
 * @property {GraphNode | null} selectedNode - Current CCN
 * @property {string[]} selectedNodeIds - Canvas multi-selection set (node IDs where selected=true)
 * @property {GraphNode[]} nodes - All current graph nodes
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
 * @property {FlowOperations} flow - Graph api viewport operations plus the node state setter
 * @property {UICallbacks} ui - UI state setters
 * @property {Object | null} schema - Schema data from useSchemaDiscovery
 */

/**
 * @typedef {Object} YjsOperations
 * @property {(id: string) => void} deleteEntity
 * @property {(ids: string[]) => void} deleteEntities
 * @property {(id: string) => void} deleteEdge
 * @property {(data: Object) => void} createEntity
 * @property {(data: Object) => void} createEdge
 * @property {(entityData: Object, edgeData: Object) => void} createEntityAndEdge
 * @property {(id: string, field: string, value: *) => void} updateEntityField
 * @property {(id: string, field: string, value: *) => void} updateEdgeField
 * @property {(id: string, pos: {x: number, y: number}) => void} updateEntityPosition
 * @property {(positions: Array<{id: string, position: {x: number, y: number}}>) => void} syncAllPositions
 * @property {import('yjs').Map | null} edgesMap
 * @property {import('yjs').Map | null} entitiesMap
 */

/**
 * @typedef {{x: number, y: number, zoom: number}} GraphViewport
 */

/**
 * Viewport operations from the graph api (`useGraphApi`, contract §7) plus
 * App's controlled node setter. The commands keep the `ctx.flow` name and
 * these property names; they no longer refer to React Flow.
 *
 * @typedef {Object} FlowOperations
 * @property {(updater: (nodes: GraphNode[]) => GraphNode[]) => void} setNodes - App's node state setter
 * @property {(viewport: GraphViewport, opts?: {duration?: number, easing?: (t: number) => number}) => Promise<void>} setViewport
 * @property {() => GraphViewport} getViewport
 * @property {(opts?: {padding?: number, duration?: number, minZoom?: number, maxZoom?: number, nodes?: {id: string}[]}) => Promise<void>} fitView
 * @property {(pos: {x: number, y: number}) => {x: number, y: number}} screenToFlowPosition - Client coordinates in, flow coordinates out
 */

/**
 * @typedef {Object} UICallbacks
 * @property {(node: GraphNode | null) => void} setSelectedNode
 * @property {(id: string | null) => void} setEditingEdgeId
 * @property {(menu: Object | null) => void} setContextMenu
 * @property {() => void} closeContextMenu - Closes the context menu and syncs contextMenuOpenRef
 * @property {(open: boolean) => void} setTsmOpen
 * @property {(options?: {clearNodeSelection?: boolean}) => void} clearCcn
 * @property {() => void} closeDetailPanel
 * @property {(nodeId: string) => void} dispatchRenameNode
 * @property {(options?: Object) => void} [runCleanupLayout]
 */
