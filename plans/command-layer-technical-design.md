# Command Layer Technical Design

## 1. Goal

Introduce a **command layer** into the client-side architecture that decouples *what an action does* from *how it is triggered*. Today, action logic is inlined inside React callbacks — context menu handlers, double-click handlers, and `onNodesChange` — making the same action unreachable from a second trigger source without duplicating code. The command layer extracts each semantic action into a standalone, testable unit that any trigger source can invoke through a single `dispatch(commandId, args)` call.

This refactoring is an **internal structural improvement**. It does not change any user-visible behavior. It anticipates two future systems that will build on top of it:

- **Keyboard shortcut system** — will map key combinations to command IDs (not designed here).
- **Undo/redo** — this document planned a per-command `UndoEntry`. That design was not built: undo is a Yjs `UndoManager` that records the command boundaries of `runGraphCommand` (see [ADR-0007](../docs/adr/0007-collaborative-undo.md)).

---

## 2. Codebase Audit — Action Catalog

Every user-triggerable action in the current codebase, mapped to the exact function and file that implements it.

### 2.1 Entity (Node) Actions

| # | Semantic Action | Current trigger | Current implementation | What it does |
|---|---|---|---|---|
| A1 | **Delete node with cascade** | Context menu → [`handleContextDeleteNode`](my-react-flow-app/src/App.jsx:1481) | Calls [`deleteEntity(nodeId)`](my-react-flow-app/src/hooks/useGraphYjsBinding.js:393) | Y.js transaction: delete connected edges from `edgesMap`, delete entity from `entitiesMap`, remove ID from `entityIdsArray`. Clears CCN if the deleted node was the CCN. |
| A2 | **Create node (UFC immediate)** | Double-click canvas → [`onPaneDoubleClick`](my-react-flow-app/src/App.jsx:849); Context menu → [`handleContextAddNode`](my-react-flow-app/src/App.jsx:1436) | Calls [`createImmediateUfcNode(flowPos)`](my-react-flow-app/src/App.jsx:829) → [`createEntity()`](my-react-flow-app/src/hooks/useGraphYjsBinding.js:373) | Y.js transaction: add entity to `entitiesMap` + `entityIdsArray`. Then opens TypeSelectorMenu. |
| A3 | **Change node type** | Context menu → [`handleContextChangeType`](my-react-flow-app/src/App.jsx:1460); TSM selection → [`handleTsmSelect`](my-react-flow-app/src/App.jsx:875) | Calls [`updateEntityField(nodeId, 'type_name', typeName)`](my-react-flow-app/src/hooks/useGraphYjsBinding.js:267) | Merges `type_name` into entity in `entitiesMap`. |
| A4 | **Start inline rename** | Double-click node → [`onNodeDoubleClick`](my-react-flow-app/src/App.jsx:772); Context menu → [`handleContextEditTitle`](my-react-flow-app/src/App.jsx:1454); Post-TSM selection | Dispatches `CustomEvent('graph:rename-node')`. [`CustomNode`](my-react-flow-app/src/components/CustomNode.jsx:182) listens → [`startEditing()`](my-react-flow-app/src/components/CustomNode.jsx:74). | Sets local `isEditing=true`, stores `originalTitleRef`, focuses input. |
| A5 | **Confirm rename** | Enter/Tab/click-away in CustomNode → [`exitEditMode()`](my-react-flow-app/src/components/CustomNode.jsx:82) | Writes final value to Y.js via `updateEntityField(id, 'label', value)`. Empty → `'????'`. | Exits edit mode. |
| A6 | **Revert rename** | Escape in CustomNode → [`revertEdit()`](my-react-flow-app/src/components/CustomNode.jsx:96) | Writes `originalTitleRef.current` back to Y.js via `updateEntityField()`. | Exits edit mode with original value restored. |
| A7 | **Update entity field** | DetailPanel AttributeForm → [`handleAttributeUpdate`](my-react-flow-app/src/components/DetailPanel.jsx:225) | Calls `updateEntityField(nodeId, field, value)` | Merges field into entity in `entitiesMap`. |
| A8 | **Update entity position** | Drag stop → [`onNodeDragStop`](my-react-flow-app/src/App.jsx:1214) | Calls [`updateEntityPosition(node.id, node.position)`](my-react-flow-app/src/hooks/useGraphYjsBinding.js:279) | Updates `position_x`/`position_y` in `entitiesMap`. |
| A9 | **Create node + edge (compound)** | Handle drag → drop on empty canvas → [`onConnectEnd`](my-react-flow-app/src/App.jsx:1034) | Calls [`createEntityAndEdge()`](my-react-flow-app/src/hooks/useGraphYjsBinding.js:437) | Y.js transaction: create entity + edge atomically. Opens TSM. |

### 2.2 Edge (Relation) Actions

| # | Semantic Action | Current trigger | Current implementation | What it does |
|---|---|---|---|---|
| B1 | **Create edge** | Handle drag → drop on node → [`onConnect`](my-react-flow-app/src/App.jsx:723) / [`onConnectEnd`](my-react-flow-app/src/App.jsx:1070) | Calls [`createEdge()`](my-react-flow-app/src/hooks/useGraphYjsBinding.js:427) | Adds edge to `edgesMap`. Opens inline label editor. |
| B2 | **Delete edge** | RF edge removal → [`onEdgesChange`](my-react-flow-app/src/App.jsx:715); Context menu → [`handleContextDeleteEdge`](my-react-flow-app/src/App.jsx:1533) | Calls [`deleteEdge(edgeId)`](my-react-flow-app/src/hooks/useGraphYjsBinding.js:452) | Removes edge from `edgesMap`. |
| B3 | **Start edge label edit** | Double-click edge → [`onEdgeDoubleClick`](my-react-flow-app/src/App.jsx:767); Context menu → [`handleContextEditLabel`](my-react-flow-app/src/App.jsx:1500); programmatic `graph:edit-edge-label` event | Sets `editingEdgeId` state. [`InlineEdgeLabelInput`](my-react-flow-app/src/components/InlineEdgeLabelInput.jsx:52) reads from Y.js. | Shows inline input at edge midpoint. |
| B4 | **Confirm edge label** | Enter/Tab/click-away in InlineEdgeLabelInput → [`exitEditMode()`](my-react-flow-app/src/components/InlineEdgeLabelInput.jsx:158) | Writes final value to Y.js via `updateEdgeField()`. Empty `label_forward` → `'????'`. | Clears `editingEdgeId`. |
| B5 | **Revert edge label** | Escape in InlineEdgeLabelInput → [`revertEdit()`](my-react-flow-app/src/components/InlineEdgeLabelInput.jsx:170) | Writes `originalValueRef.current` back to Y.js. | Clears `editingEdgeId`. |
| B6 | **Flip edge direction** | Context menu → [`handleContextFlipDirection`](my-react-flow-app/src/App.jsx:1506) | Calls `updateEdgeField(edgeId, 'flipped_direction', !current)`. If newly active label is empty, opens inline edit. | Toggles direction boolean in `edgesMap`. |

### 2.3 UI / Navigation Actions

| # | Semantic Action | Current trigger | Current implementation | What it does |
|---|---|---|---|---|
| C1 | **Close detail panel** | X button → [`handleClosePanel`](my-react-flow-app/src/App.jsx:1330) | `setSelectedNode(null)` | Hides DetailPanel; clears distance-based styling. |
| C2 | **Close context menu** | Click outside / Escape → [`closeContextMenu`](my-react-flow-app/src/App.jsx:1386) via [`GraphContextMenu`](my-react-flow-app/src/components/GraphContextMenu.jsx:34) | `contextMenuOpenRef.current = false; setContextMenu(null)` | Hides context menu. |
| C3 | **Close type selector** | Escape/click-away → [`handleTsmCancel`](my-react-flow-app/src/App.jsx:1003) / [`handleOpenChange`](my-react-flow-app/src/components/TypeSelectorMenu.jsx:71) | `setTsmOpen(false)` + clear pending refs | Hides TSM. In creation mode, Escape selects UFC type. |
| C4 | **Select node as CCN** | Click node → delayed activation in [`onNodesChange`](my-react-flow-app/src/App.jsx:566); Wiki link click → [`handleWikiLinkClick`](my-react-flow-app/src/App.jsx:1540); Todo click → [`handleTodoSelect`](my-react-flow-app/src/App.jsx:1580) | `setSelectedNode(node)` + viewport animation via `setViewport()` | Opens DetailPanel, distance-based styling. |
| C5 | **Deselect all nodes** | Click canvas (implicit through `onNodesChange`) | `setNodes(ns => ns.map(n => ({ ...n, selected: false })))` | Clears selection set. |
| C6 | **Fit map** | Toolbar button → [`handleFitMap`](my-react-flow-app/src/App.jsx:1335); Context menu → [`handleContextFitMap`](my-react-flow-app/src/App.jsx:1392) | Deselects all, hides panel, calls `fitView()` | Viewport animation. |
| C7 | **Zoom to 100%** | Context menu → [`handleContextZoomTo100`](my-react-flow-app/src/App.jsx:1402) | Computes centered viewport at zoom=1, calls `setViewport()` | Viewport animation. |
| C8 | **Run cleanup layout** | Toolbar button → [`handleFcoseLayout`](my-react-flow-app/src/App.jsx:1234) | `applyFcosePositions()` → headless Cytoscape → animate → `syncAllPositions` | Positions all nodes; syncs to Y.js. |

### 2.4 Bugs Found During Audit

1. **`handleContextDeleteEdge`** at [line 1533](my-react-flow-app/src/App.jsx:1533) only logs `'[context-menu] Delete Relation'` but never actually calls `deleteEdge(edgeId)`.

---

## 3. Command Interface

```javascript
// src/commands/types.js — JSDoc type definitions

/**
 * @typedef {Object} Command
 * @property {string} id - Unique semantic identifier, e.g. 'node.delete'
 * @property {string} label - Human-readable label for UI display
 * @property {CommandCategory} category - Grouping: 'node' | 'edge' | 'navigation' | 'view'
 * @property {(ctx: CommandContext, args?: object) => boolean} [canExecute]
 *   Guard: returns true if command can execute. If omitted, always executable.
 * @property {(ctx: CommandContext, args?: object) => UndoEntry | void} execute
 *   Execute the command. Returns an UndoEntry if the command is undoable.
 * @property {boolean} [skipWhenEditing=false]
 *   When true, a future keyboard shortcut system should not fire this command
 *   when focus is inside a text input, textarea, or contenteditable element.
 */

/**
 * @typedef {'node' | 'edge' | 'navigation' | 'view'} CommandCategory
 */

/**
 * @typedef {Object} UndoEntry
 * @property {string} commandId - The command that produced this entry
 * @property {string} label - Human-readable description (e.g. 'Delete "Miles Davis"')
 * @property {() => void} undo - Reverse the action
 * @property {() => void} redo - Re-apply the action
 */

/**
 * @typedef {Object} CommandContext
 * @property {import('@xyflow/react').Node | null} selectedNode - Current CCN
 * @property {string[]} selectedNodeIds - React Flow multi-selection set
 * @property {import('@xyflow/react').Node[]} nodes
 * @property {Object[]} edges - Normalized graph edges from Jotai
 *
 * @property {boolean} isEditing - Any inline edit currently active
 * @property {string | null} editingEdgeId
 * @property {boolean} contextMenuOpen
 * @property {boolean} tsmOpen
 * @property {boolean} detailPanelOpen
 *
 * @property {YjsOperations} yjs - Y.js write operations
 * @property {FlowOperations} flow - React Flow viewport/node operations
 * @property {UICallbacks} ui - UI state setters
 * @property {Object | null} schema
 */
```

**Design note on `args`:** Commands that operate on a specific entity by ID (context menu targets) receive a second `args` parameter (e.g. `{ nodeId }`, `{ edgeId }`). Commands that operate on the current selection read `ctx.selectedNodeIds` or `ctx.selectedNode` directly. This avoids forcing context menus to manipulate selection state before dispatching.

---

## 4. Command Registry

```javascript
// src/commands/registry.js

class CommandRegistry {
  constructor() {
    /** @type {Map<string, Command>} */
    this._commands = new Map();
  }

  /** Register a command. Throws on duplicate ID. */
  register(command) {
    if (this._commands.has(command.id)) {
      throw new Error(`Command "${command.id}" is already registered.`);
    }
    this._commands.set(command.id, command);
  }

  /** Register multiple commands at once. */
  registerAll(commands) {
    for (const cmd of commands) {
      this.register(cmd);
    }
  }

  /** Look up a command by ID. */
  get(id) {
    return this._commands.get(id);
  }

  /**
   * Execute a command by ID. Checks canExecute first.
   * Returns the UndoEntry if undoable, undefined otherwise.
   */
  execute(id, ctx, args) {
    const command = this._commands.get(id);
    if (!command) {
      console.warn(`[CommandRegistry] Unknown command: "${id}"`);
      return undefined;
    }
    if (command.canExecute && !command.canExecute(ctx, args)) {
      return undefined;
    }
    try {
      return command.execute(ctx, args) ?? undefined;
    } catch (error) {
      console.error(`[CommandRegistry] "${id}" failed:`, error);
      return undefined;
    }
  }

  /** Iterate all commands (future palette UI). */
  [Symbol.iterator]() {
    return this._commands.values();
  }

  /** Get commands by category. */
  getByCategory(category) {
    return [...this._commands.values()].filter(cmd => cmd.category === category);
  }

  get size() {
    return this._commands.size;
  }
}

export const commandRegistry = new CommandRegistry();
```

---

## 5. Command Implementations

Each command wraps existing functions with zero duplication. The `execute` body is the same logic that lives in the current callback, extracted into a portable function.

### 5.1 Node Commands

```javascript
// src/commands/nodeCommands.js

export const deleteNodeCommand = {
  id: 'node.delete',
  label: 'Delete Concept',
  category: 'node',
  skipWhenEditing: true,

  canExecute: (ctx, args) => {
    if (args?.nodeId) return true;
    return ctx.selectedNodeIds.length > 0 || ctx.selectedNode !== null;
  },

  execute: (ctx, args) => {
    // Determine target: explicit nodeId (context menu) or selection/CCN
    const nodeIds = args?.nodeId
      ? [String(args.nodeId)]
      : ctx.selectedNodeIds.length > 0
        ? [...ctx.selectedNodeIds]
        : ctx.selectedNode
          ? [ctx.selectedNode.id]
          : [];

    if (nodeIds.length === 0) return;

    // Snapshot for undo (entities + cascade-deleted edges)
    const deletedEntities = [];
    const deletedEdges = [];
    const nodeIdSet = new Set(nodeIds.map(String));

    for (const id of nodeIds) {
      const data = ctx.yjs.entitiesMap?.get(String(id));
      if (data) deletedEntities.push({ ...data });
    }
    if (ctx.yjs.edgesMap) {
      for (const [key, edge] of ctx.yjs.edgesMap.entries()) {
        const src = String(edge?.source_concept_uuid ?? '');
        const tgt = String(edge?.target_concept_uuid ?? '');
        if (nodeIdSet.has(src) || nodeIdSet.has(tgt)) {
          deletedEdges.push({ ...edge, arrow_uuid: key });
        }
      }
    }

    // Clear CCN if it's being deleted
    if (ctx.selectedNode && nodeIdSet.has(String(ctx.selectedNode.id))) {
      ctx.ui.setSelectedNode(null);
    }

    // Execute: delegate to existing deleteEntity (handles cascade internally)
    for (const id of nodeIds) {
      ctx.yjs.deleteEntity(id);
    }

    return {
      commandId: 'node.delete',
      label: nodeIds.length === 1
        ? `Delete "${deletedEntities[0]?.label ?? 'node'}"`
        : `Delete ${nodeIds.length} nodes`,
      undo: () => {
        for (const entity of deletedEntities) ctx.yjs.createEntity(entity);
        for (const edge of deletedEdges) ctx.yjs.createEdge(edge);
      },
      redo: () => {
        if (ctx.selectedNode && nodeIdSet.has(String(ctx.selectedNode.id))) {
          ctx.ui.setSelectedNode(null);
        }
        for (const id of nodeIds) ctx.yjs.deleteEntity(id);
      },
    };
  },
};

export const startRenameNodeCommand = {
  id: 'node.startRename',
  label: 'Rename Concept',
  category: 'node',
  skipWhenEditing: true,

  canExecute: (ctx, args) => {
    return Boolean(args?.nodeId || ctx.selectedNode);
  },

  execute: (ctx, args) => {
    const nodeId = args?.nodeId ?? ctx.selectedNode?.id;
    if (!nodeId) return;
    // Delegates to existing CustomEvent mechanism
    ctx.ui.dispatchRenameNode(nodeId);
  },
};
```

### 5.2 Edge Commands

```javascript
// src/commands/edgeCommands.js

export const deleteEdgeCommand = {
  id: 'edge.delete',
  label: 'Delete Relation',
  category: 'edge',

  canExecute: (ctx, args) => Boolean(args?.edgeId),

  execute: (ctx, args) => {
    const edgeId = String(args.edgeId);
    const edgeData = ctx.yjs.edgesMap?.get(edgeId);
    if (!edgeData) return;

    const snapshot = { ...edgeData, arrow_uuid: edgeId };
    ctx.yjs.deleteEdge(edgeId);

    return {
      commandId: 'edge.delete',
      label: `Delete relation "${snapshot.label_forward || '????'}"`,
      undo: () => ctx.yjs.createEdge(snapshot),
      redo: () => ctx.yjs.deleteEdge(edgeId),
    };
  },
};

export const flipEdgeDirectionCommand = {
  id: 'edge.flipDirection',
  label: 'Flip Direction',
  category: 'edge',

  canExecute: (ctx, args) => Boolean(args?.edgeId),

  execute: (ctx, args) => {
    const edgeId = String(args.edgeId);
    if (!ctx.yjs.edgesMap) return;

    const existing = ctx.yjs.edgesMap.get(edgeId);
    if (!existing) return;

    const wasFlipped = existing.flipped_direction === true;
    const newFlipped = !wasFlipped;

    ctx.yjs.updateEdgeField(edgeId, 'flipped_direction', newFlipped);

    // If newly active label is empty, open inline edit
    const activeLabel = newFlipped
      ? (existing.label_backward ?? '')
      : (existing.label_forward ?? '');
    if (activeLabel.trim() === '') {
      requestAnimationFrame(() => ctx.ui.setEditingEdgeId(edgeId));
    }

    return {
      commandId: 'edge.flipDirection',
      label: 'Flip edge direction',
      undo: () => ctx.yjs.updateEdgeField(edgeId, 'flipped_direction', wasFlipped),
      redo: () => ctx.yjs.updateEdgeField(edgeId, 'flipped_direction', newFlipped),
    };
  },
};

export const startEditEdgeLabelCommand = {
  id: 'edge.startEditLabel',
  label: 'Edit Label',
  category: 'edge',

  canExecute: (ctx, args) => Boolean(args?.edgeId),

  execute: (ctx, args) => {
    ctx.ui.setEditingEdgeId(String(args.edgeId));
  },
};
```

### 5.3 Navigation / View Commands

```javascript
// src/commands/navigationCommands.js

export const closeDetailPanelCommand = {
  id: 'navigation.closeDetailPanel',
  label: 'Close Detail Panel',
  category: 'navigation',
  canExecute: (ctx) => ctx.detailPanelOpen,
  execute: (ctx) => ctx.ui.setSelectedNode(null),
};

export const closeContextMenuCommand = {
  id: 'navigation.closeContextMenu',
  label: 'Close Context Menu',
  category: 'navigation',
  canExecute: (ctx) => ctx.contextMenuOpen,
  execute: (ctx) => ctx.ui.setContextMenu(null),
};

export const closeTypeSelectorCommand = {
  id: 'navigation.closeTypeSelector',
  label: 'Close Type Selector',
  category: 'navigation',
  canExecute: (ctx) => ctx.tsmOpen,
  execute: (ctx) => ctx.ui.setTsmOpen(false),
};

export const deselectAllCommand = {
  id: 'navigation.deselectAll',
  label: 'Deselect All',
  category: 'navigation',
  skipWhenEditing: true,
  canExecute: (ctx) => ctx.selectedNodeIds.length > 0,
  execute: (ctx) => {
    ctx.flow.setNodes((ns) => ns.map((n) => ({ ...n, selected: false })));
  },
};

export const fitMapCommand = {
  id: 'view.fitMap',
  label: 'Fit Map',
  category: 'view',
  execute: (ctx) => {
    ctx.flow.setNodes((ns) => ns.map((n) => ({ ...n, selected: false })));
    ctx.ui.setSelectedNode(null);
    ctx.flow.fitView({ padding: 0.1, duration: 500 });
  },
};

export const zoomTo100Command = {
  id: 'view.zoomTo100',
  label: 'Zoom to 100%',
  category: 'view',
  execute: (ctx) => {
    const ww = window.innerWidth;
    const wh = window.innerHeight;

    if (ctx.selectedNode) {
      const panelEl = document.querySelector('[data-testid="detail-panel"]');
      const panelRightEdge = panelEl ? panelEl.getBoundingClientRect().right : 0;
      const graphCenterX = (panelRightEdge + ww) / 2;
      const graphCenterY = wh / 2;
      const nodeX = ctx.selectedNode.position.x + 80;
      const nodeY = ctx.selectedNode.position.y + 40;
      ctx.flow.setViewport(
        { x: graphCenterX - nodeX, y: graphCenterY - nodeY, zoom: 1 },
        { duration: 500 },
      );
    } else {
      const currentVp = ctx.flow.getViewport();
      const vcx = (ww / 2 - currentVp.x) / currentVp.zoom;
      const vcy = (wh / 2 - currentVp.y) / currentVp.zoom;
      ctx.flow.setViewport(
        { x: ww / 2 - vcx, y: wh / 2 - vcy, zoom: 1 },
        { duration: 500 },
      );
    }
  },
};
```

### 5.4 Registration

```javascript
// src/commands/index.js

import { commandRegistry } from './registry';
import { deleteNodeCommand, startRenameNodeCommand } from './nodeCommands';
import { deleteEdgeCommand, flipEdgeDirectionCommand, startEditEdgeLabelCommand } from './edgeCommands';
import {
  closeDetailPanelCommand, closeContextMenuCommand, closeTypeSelectorCommand,
  deselectAllCommand, fitMapCommand, zoomTo100Command,
} from './navigationCommands';

export function registerBuiltinCommands() {
  commandRegistry.registerAll([
    deleteNodeCommand,
    startRenameNodeCommand,
    deleteEdgeCommand,
    flipEdgeDirectionCommand,
    startEditEdgeLabelCommand,
    closeDetailPanelCommand,
    closeContextMenuCommand,
    closeTypeSelectorCommand,
    deselectAllCommand,
    fitMapCommand,
    zoomTo100Command,
  ]);
}

export { commandRegistry };
```

---

## 6. React Integration

### 6.1 useCommandDispatch Hook

```javascript
// src/commands/useCommandDispatch.js

import { useCallback, useRef } from 'react';
import { commandRegistry } from './registry';

/**
 * Hook that creates a dispatch function for executing commands.
 * Called once in FlowContent. Assembles CommandContext from current state
 * on each dispatch call (not at registration time).
 */
export function useCommandDispatch({
  // State reads
  selectedNode, nodes, edges, editingEdgeId, contextMenuOpen, tsmOpen, schema,
  // Y.js operations
  deleteEntity, deleteEdge: deleteEdgeFn, createEntity, createEdge, createEntityAndEdge,
  updateEntityField, updateEdgeField, updateEntityPosition, syncAllPositions,
  edgesMap, entitiesMap,
  // React Flow
  setNodes, setViewport, getViewport, fitView, screenToFlowPosition,
  // UI callbacks
  setSelectedNode, setEditingEdgeId, setContextMenu, setTsmOpen, handleFcoseLayout,
}) {
  // Use a ref so the dispatch closure always reads the latest state
  const stateRef = useRef(null);
  stateRef.current = {
    selectedNode, nodes, edges, editingEdgeId, contextMenuOpen, tsmOpen, schema,
    deleteEntity, deleteEdgeFn, createEntity, createEdge, createEntityAndEdge,
    updateEntityField, updateEdgeField, updateEntityPosition, syncAllPositions,
    edgesMap, entitiesMap,
    setNodes, setViewport, getViewport, fitView, screenToFlowPosition,
    setSelectedNode, setEditingEdgeId, setContextMenu, setTsmOpen, handleFcoseLayout,
  };

  /** Build a fresh CommandContext from current state. */
  const buildContext = useCallback(() => {
    const s = stateRef.current;
    return {
      selectedNode: s.selectedNode,
      selectedNodeIds: s.nodes.filter((n) => n.selected).map((n) => n.id),
      nodes: s.nodes,
      edges: s.edges,
      isEditing: s.editingEdgeId !== null,
      editingEdgeId: s.editingEdgeId,
      contextMenuOpen: s.contextMenuOpen,
      tsmOpen: s.tsmOpen,
      detailPanelOpen: s.selectedNode !== null,
      schema: s.schema,
      yjs: {
        deleteEntity: s.deleteEntity,
        deleteEdge: s.deleteEdgeFn,
        createEntity: s.createEntity,
        createEdge: s.createEdge,
        createEntityAndEdge: s.createEntityAndEdge,
        updateEntityField: s.updateEntityField,
        updateEdgeField: s.updateEdgeField,
        updateEntityPosition: s.updateEntityPosition,
        syncAllPositions: s.syncAllPositions,
        edgesMap: s.edgesMap,
        entitiesMap: s.entitiesMap,
      },
      flow: {
        setNodes: s.setNodes,
        setViewport: s.setViewport,
        getViewport: s.getViewport,
        fitView: s.fitView,
        screenToFlowPosition: s.screenToFlowPosition,
      },
      ui: {
        setSelectedNode: s.setSelectedNode,
        setEditingEdgeId: s.setEditingEdgeId,
        setContextMenu: s.setContextMenu,
        setTsmOpen: s.setTsmOpen,
        closeDetailPanel: () => s.setSelectedNode(null),
        dispatchRenameNode: (nodeId) => {
          window.dispatchEvent(new CustomEvent('graph:rename-node', { detail: { nodeId } }));
        },
        runCleanupLayout: s.handleFcoseLayout,
      },
    };
  }, []);

  const dispatch = useCallback((commandId, args) => {
    const ctx = buildContext();
    return commandRegistry.execute(commandId, ctx, args);
  }, [buildContext]);

  return { dispatch, buildContext };
}
```

### 6.2 Wiring in FlowContent

```javascript
// In FlowContent (App.jsx) — add near the top of the component:

const { dispatch } = useCommandDispatch({
  selectedNode, nodes, edges: normalizedGraphEdges,
  editingEdgeId, contextMenuOpen: Boolean(contextMenu), tsmOpen,
  schema,
  deleteEntity, deleteEdge, createEntity, createEdge, createEntityAndEdge,
  updateEntityField, updateEdgeField, updateEntityPosition,
  syncAllPositions: /* from useGraphYjsBinding */ yjsBinding.syncAllPositions,
  edgesMap, entitiesMap: /* from useGraphYjsBinding */ yjsBinding.entitiesMap,
  setNodes, setViewport, getViewport, fitView, screenToFlowPosition,
  setSelectedNode, setEditingEdgeId, setContextMenu, setTsmOpen,
  handleFcoseLayout,
});
```

---

## 7. Migration Strategy

### 7.1 Approach

**Incremental, behavior-preserving refactoring.** Each step is a standalone commit that can be merged independently. No behavior changes until all existing callbacks have been migrated.

```mermaid
flowchart TD
    S1[Step 1: Add src/commands infrastructure - pure addition] --> S2[Step 2: Register commands + create dispatch hook]
    S2 --> S3[Step 3: Migrate context menu handlers to dispatch]
    S3 --> S4[Step 4: Migrate toolbar handlers to dispatch]
    S4 --> S5[Step 5: Fix deleteEdge bug via dispatch]
```

### 7.2 Step Details

**Step 1: Add infrastructure** — No existing code touched.
- Create `src/commands/` with `types.js`, `registry.js`, `index.js`.
- Call `registerBuiltinCommands()` in [`main.jsx`](my-react-flow-app/src/main.jsx) (or top of `App.jsx`).

**Step 2: Add dispatch hook** — No behavior change.
- Create `useCommandDispatch.js`.
- Call `useCommandDispatch()` in `FlowContent` and store `dispatch` in a local variable.
- No callers yet — existing handlers continue to work.

**Step 3: Migrate context menu handlers** — Behavior-preserving.
- Replace inline logic in `handleContextDeleteNode`, `handleContextFlipDirection`, `handleContextEditTitle`, `handleContextEditLabel`, `handleContextDeleteEdge` with `dispatch()` calls.
- The context menu close (`setContextMenu(null)` + `contextMenuOpenRef.current = false`) stays in the wrapper callback, since it's trigger-specific (only context menu closes itself).

**Step 4: Migrate toolbar handlers** — Behavior-preserving.
- Replace `handleContextFitMap`, `handleContextZoomTo100` with `dispatch('view.fitMap')` and `dispatch('view.zoomTo100')`.

**Step 5: Fix deleteEdge bug** — Behavior fix.
- [`handleContextDeleteEdge`](my-react-flow-app/src/App.jsx:1533) currently only logs. After migration it calls `dispatch('edge.delete', { edgeId })`, which actually deletes the edge.

### 7.3 Before/After Examples

#### Context Menu → Delete Node

**Before** ([`App.jsx:1481`](my-react-flow-app/src/App.jsx:1481)):
```javascript
const handleContextDeleteNode = useCallback((nodeId) => {
  contextMenuOpenRef.current = false;
  setContextMenu(null);
  if (selectedNode && String(selectedNode.id) === String(nodeId)) {
    if (pendingSelectionTimerRef.current) {
      clearTimeout(pendingSelectionTimerRef.current);
      pendingSelectionTimerRef.current = null;
      pendingSelectionRef.current = null;
    }
    setSelectedNode(null);
  }
  deleteEntity(nodeId);
}, [selectedNode, deleteEntity]);
```

**After:**
```javascript
const handleContextDeleteNode = useCallback((nodeId) => {
  contextMenuOpenRef.current = false;
  setContextMenu(null);
  if (pendingSelectionTimerRef.current) {
    clearTimeout(pendingSelectionTimerRef.current);
    pendingSelectionTimerRef.current = null;
    pendingSelectionRef.current = null;
  }
  dispatch('node.delete', { nodeId });
}, [dispatch]);
```

The CCN clearing, cascade deletion, and undo snapshot capture are all handled inside `deleteNodeCommand.execute`.

#### Context Menu → Flip Edge Direction

**Before** ([`App.jsx:1506`](my-react-flow-app/src/App.jsx:1506)):
```javascript
const handleContextFlipDirection = useCallback((edgeId) => {
  contextMenuOpenRef.current = false;
  setContextMenu(null);
  if (!edgesMap) return;
  const normalizedId = String(edgeId);
  const existing = edgesMap.get(normalizedId);
  if (!existing) return;
  const newFlipped = !(existing.flipped_direction === true);
  updateEdgeField(normalizedId, 'flipped_direction', newFlipped);
  const activeLabel = newFlipped ? (existing.label_backward ?? '') : (existing.label_forward ?? '');
  if (activeLabel.trim() === '') {
    requestAnimationFrame(() => { setEditingEdgeId(normalizedId); });
  }
}, [edgesMap, updateEdgeField]);
```

**After:**
```javascript
const handleContextFlipDirection = useCallback((edgeId) => {
  contextMenuOpenRef.current = false;
  setContextMenu(null);
  dispatch('edge.flipDirection', { edgeId });
}, [dispatch]);
```

---

## 8. What This Enables (Future Systems)

The command layer is designed to be consumed by two future systems:

### Keyboard Shortcut System (future)
A shortcut manager would:
- Map key combinations to command IDs (e.g. `Delete` → `'node.delete'`).
- Read `command.skipWhenEditing` to avoid firing during text input.
- Call `dispatch(commandId)` — same as context menus do.
- The `canExecute` guards prevent shortcuts from running when preconditions are not met.

### Undo/Redo System (not built this way)
Superseded by [ADR-0007](../docs/adr/0007-collaborative-undo.md): commands return no `UndoEntry`, and the history is a per-tab `Y.UndoManager`. The original sketch, kept for the record: a history stack would:
- Intercept the `UndoEntry` returned by `dispatch()` (or `commandRegistry.execute()`).
- Push it onto an undo stack.
- Register `Ctrl+Z` / `Ctrl+Shift+Z` commands that call `entry.undo()` / `entry.redo()`.
- The undo closures capture Y.js operation references, so they write back through the same collaboration layer.

The command layer enables both systems; this document designs neither.

---

## 9. File-by-File Summary

| File | Change | Description |
|---|---|---|
| `src/commands/types.js` | **New** | JSDoc type definitions for Command, UndoEntry, CommandContext |
| `src/commands/registry.js` | **New** | CommandRegistry class + singleton |
| `src/commands/nodeCommands.js` | **New** | deleteNode, startRename commands |
| `src/commands/edgeCommands.js` | **New** | deleteEdge, flipDirection, startEditLabel commands |
| `src/commands/navigationCommands.js` | **New** | closeDetailPanel, closeContextMenu, closeTypeSelector, deselectAll, fitMap, zoomTo100 commands |
| `src/commands/useCommandDispatch.js` | **New** | React hook building CommandContext and returning dispatch |
| `src/commands/index.js` | **New** | registerBuiltinCommands + re-exports |
| `src/App.jsx` | **Modified** | Add `useCommandDispatch` call; replace 6 context menu handlers with `dispatch()` calls; fix deleteEdge bug |
