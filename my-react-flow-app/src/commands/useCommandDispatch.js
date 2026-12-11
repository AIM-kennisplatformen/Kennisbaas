/**
 * React hook that creates a dispatch function for executing commands.
 *
 * Called once in FlowContent. It assembles a fresh CommandContext from
 * current React/Y.js state on each dispatch() call (not at registration
 * time), so the context is never stale.
 *
 * @module commands/useCommandDispatch
 */

import { useCallback, useRef } from 'react';
import { commandRegistry } from './registry';

const noop = () => {};

/**
 * @param {Object} deps — all state reads, Y.js operations, React Flow
 *   operations, and UI callbacks that commands need.
 * @returns {{ dispatch: (commandId: string, args?: object) => import('./types').CommandExecutionResult, buildContext: () => import('./types').CommandContext }}
 */
export function useCommandDispatch({
  // State reads
  selectedNode,
  nodes,
  edges,
  editingEdgeId,
  contextMenuOpen,
  tsmOpen,
  detailPanelWidth,
  schema,
  canMutate = false,
  clipboard = null,

  // Y.js operations
  deleteEntity,
  deleteEntities,
  deleteEdge: deleteEdgeFn,
  createEntity,
  createEdge,
  createEntityAndEdge,
  updateEntityField,
  updateEdgeField,
  updateEntityPosition,
  syncAllPositions,
  edgesMap,
  entitiesMap,

  // React Flow
  setNodes,
  setViewport,
  getViewport,
  fitView,
  screenToFlowPosition,

  // UI callbacks
  setSelectedNode,
  setEditingEdgeId,
  setContextMenu,
  contextMenuOpenRef,
  setTsmOpen,
  clearCcn,
  focusSearch = noop,

  // Graph undo/redo (see GraphHistory in types.js)
  history,
}) {
  // Use a ref so the dispatch closure always reads the latest state
  // without needing to be recreated on every render.
  const stateRef = useRef(null);
  stateRef.current = {
    selectedNode,
    nodes,
    edges,
    editingEdgeId,
    contextMenuOpen,
    tsmOpen,
    detailPanelWidth,
    schema,
    canMutate,
    clipboard,
    deleteEntity,
    deleteEntities,
    deleteEdgeFn,
    createEntity,
    createEdge,
    createEntityAndEdge,
    updateEntityField,
    updateEdgeField,
    updateEntityPosition,
    syncAllPositions,
    edgesMap,
    entitiesMap,
    setNodes,
    setViewport,
    getViewport,
    fitView,
    screenToFlowPosition,
    setSelectedNode,
    setEditingEdgeId,
    setContextMenu,
    contextMenuOpenRef,
    setTsmOpen,
    clearCcn,
    focusSearch,
    history,
  };

  /**
   * Build a fresh CommandContext from current state.
   * Called inside dispatch() at execution time.
   *
   * @returns {import('./types').CommandContext}
   */
  const buildContext = useCallback(() => {
    const s = stateRef.current;

    return {
      // Selection state
      selectedNode: s.selectedNode,
      selectedNodeIds: s.nodes.filter((n) => n.selected).map((n) => n.id),
      nodes: s.nodes,
      edges: s.edges,

      // UI state
      isEditing: s.editingEdgeId !== null,
      editingEdgeId: s.editingEdgeId,
      contextMenuOpen: s.contextMenuOpen,
      tsmOpen: s.tsmOpen,
      detailPanelOpen: s.selectedNode !== null,
      detailPanelWidth: s.detailPanelWidth,

      // Schema
      schema: s.schema,

      // Mutation permission and graph clipboard
      canMutate: s.canMutate,
      clipboard: s.clipboard,

      // Y.js operations (delegates)
      yjs: {
        deleteEntity: s.deleteEntity,
        deleteEntities: s.deleteEntities,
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

      // React Flow operations
      flow: {
        setNodes: s.setNodes,
        setViewport: s.setViewport,
        getViewport: s.getViewport,
        fitView: s.fitView,
        screenToFlowPosition: s.screenToFlowPosition,
      },

      // UI callbacks
      ui: {
        setSelectedNode: s.setSelectedNode,
        setEditingEdgeId: s.setEditingEdgeId,
        setContextMenu: s.setContextMenu,
        closeContextMenu: () => {
          s.contextMenuOpenRef.current = false;
          s.setContextMenu(null);
        },
        setTsmOpen: s.setTsmOpen,
        clearCcn: s.clearCcn,
        closeDetailPanel: () => s.clearCcn(),
        focusSearch: () => s.focusSearch(),
        dispatchRenameNode: (nodeId) => {
          window.dispatchEvent(
            new CustomEvent('graph:rename-node', { detail: { nodeId } }),
          );
        },
      },

      history: s.history,
    };
  }, []);

  /**
   * Dispatch a command by ID, with optional arguments.
   *
   * Can be called from context menus, toolbar buttons, or any other trigger.
   *
   * @param {string} commandId
   * @param {object} [args] - Additional arguments (e.g. { nodeId }, { edgeId })
   * @returns {import('./types').CommandExecutionResult}
   */
  const dispatch = useCallback(
    (commandId, args) => {
      const ctx = buildContext();
      return commandRegistry.execute(commandId, ctx, args);
    },
    [buildContext],
  );

  return { dispatch, buildContext };
}
