import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useReactFlow } from '@xyflow/react';
import { useSetAtom } from 'jotai';

import {
  CMD_NAV_SELECT_ALL,
  CMD_NODE_COPY,
  CMD_NODE_CUT,
  CMD_NODE_DUPLICATE,
  CMD_NODE_PASTE,
  commandRegistry,
  contextMenuTargetIds,
  registerBuiltinCommands,
  resolveTargetNodeIds,
} from '../commands';
import {
  PENDING_SELECTION_TIMEOUT_MS,
  nextAnnouncement,
  resolvePendingSelection,
  visibleGraphArea,
} from '../clipboard/canvasClipboardHelpers';
import { graphNoticeAtom } from '../store/graphNoticeAtom';
import { useGraphClipboard } from './useGraphClipboard';
import { useGraphYamlTransfer } from './useGraphYamlTransfer';

// Idempotent: every surface that mounts the canvas clipboard can run commands.
registerBuiltinCommands();

function focusedNodeOf(options) {
  const id = options.getFocusedConceptId();
  return id == null ? null : { id: String(id) };
}

/** How long an info line (lossy paste, unreadable clipboard) stays visible. */
export const GRAPH_NOTICE_MS = 10_000;

/**
 * The canvas clipboard as a surface mounts it: everything around
 * `useGraphClipboard` that does not depend on how the surface stores its
 * selection or focus. App and the component-test workspace both mount this,
 * so tests run the production wiring rather than a re-implementation.
 *
 * - targets: the selection, else the focused concept (`resolveTargetNodeIds`);
 * - menu items and select-all run the registered commands, `canExecute` included;
 * - pasted concepts become the selection once rendered, or within 2 s;
 * - info messages go to `graphNoticeAtom` and clear after 10 s;
 * - screen-reader announcements repeat audibly.
 *
 * @param {object} options
 * @param {import('yjs').Doc} options.ydoc
 * @param {object} options.schema
 * @param {{fieldName: string|null, assignedValues: string[]}} options.graphSubset
 * @param {string} options.kbSlug
 * @param {boolean} options.canMutate
 * @param {number} [options.minZoom]
 * @param {object[]} options.nodes rendered React Flow nodes
 * @param {() => string[]} options.getSelectedIds the multi-selection
 * @param {(ids: Set<string>) => void} options.selectExactly
 * @param {() => string|number|null} options.getFocusedConceptId the CCN
 * @param {() => void} options.cancelPendingFocus cancels a deferred click activation
 * @param {() => void} options.onFocusedConceptRemoved the CCN is being cut
 * @param {{current: HTMLElement|null}} [options.containerRef] element holding the canvas
 * @param {string} [options.kbId] real knowledgebase ID; YAML transfer is offered only with it
 * @param {string|null} [options.teamId] active team
 * @param {string|null} [options.accountId] signed-in account
 * @param {unknown} [options.roomGeneration] collaboration room generation
 * @param {() => Promise<object|null>} [options.requestAcceptanceReceipt] flushes and resolves the
 *   journal acceptance receipt for the current room, or null when it cannot be confirmed
 * @param {() => number|null} [options.getPanelRight] client x of an open wiki panel's right edge
 * @param {Function} options.insertGraphFragment
 * @param {Function} options.deleteEntities
 * @param {(ids: string[]) => void} options.requestDelete deletes the menu's targets
 */
export function useCanvasClipboard(options) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const { getNodes, getInternalNode, getViewport, setViewport, screenToFlowPosition } = useReactFlow();
  const setGraphNotice = useSetAtom(graphNoticeAtom);
  const [announcement, setAnnouncement] = useState('');
  const noticeTimerRef = useRef(null);
  const pendingSelectionRef = useRef(null);
  const pendingTimerRef = useRef(null);

  const notify = useCallback((message) => {
    clearTimeout(noticeTimerRef.current);
    setGraphNotice(message);
    if (message) noticeTimerRef.current = setTimeout(() => setGraphNotice(null), GRAPH_NOTICE_MS);
  }, [setGraphNotice]);
  useEffect(() => () => {
    clearTimeout(noticeTimerRef.current);
    setGraphNotice(null);
  }, [setGraphNotice]);

  const announce = useCallback((text) => setAnnouncement((previous) => nextAnnouncement(previous, text)), []);

  const settlePendingSelection = useCallback(() => {
    const result = resolvePendingSelection(
      pendingSelectionRef.current,
      new Set(getNodes().map((node) => String(node.id))),
      Date.now(),
    );
    if (result.status === 'none' || result.status === 'wait') return;
    pendingSelectionRef.current = null;
    clearTimeout(pendingTimerRef.current);
    if (result.status === 'apply') optionsRef.current.selectExactly(result.ids);
  }, [getNodes]);
  useEffect(() => {
    settlePendingSelection();
  }, [options.nodes, settlePendingSelection]);
  useEffect(() => () => clearTimeout(pendingTimerRef.current), []);

  const clipboardRef = useRef(null);
  const runCommand = useCallback((commandId, args) => {
    const current = optionsRef.current;
    return commandRegistry.execute(commandId, {
      selectedNode: focusedNodeOf(current),
      selectedNodeIds: current.getSelectedIds(),
      nodes: getNodes(),
      canMutate: current.canMutate,
      clipboard: clipboardRef.current,
      flow: {
        // Select-all edits selection flags; map that onto the surface's selection.
        setNodes: (updater) => current.selectExactly(new Set(
          updater(getNodes()).filter((node) => node.selected).map((node) => String(node.id)),
        )),
      },
    }, args);
  }, [getNodes]);

  const getTargetIds = useCallback(() => resolveTargetNodeIds({
    selectedNodeIds: optionsRef.current.getSelectedIds(),
    selectedNode: focusedNodeOf(optionsRef.current),
  }), []);

  const clipboard = useGraphClipboard({
    ydoc: options.ydoc,
    schema: options.schema,
    graphSubset: options.graphSubset,
    kbSlug: options.kbSlug,
    canMutate: options.canMutate,
    minZoom: options.minZoom,
    getNodes,
    getInternalNode,
    getViewport,
    setViewport,
    screenToFlowPosition,
    getTargetIds,
    getVisibleArea: () => visibleGraphArea(
      optionsRef.current.containerRef?.current?.getBoundingClientRect() ?? null,
      optionsRef.current.getPanelRight?.() ?? null,
    ),
    insertGraphFragment: (plan, insertOptions) => optionsRef.current.insertGraphFragment(plan, insertOptions),
    deleteEntities: (ids) => optionsRef.current.deleteEntities(ids),
    onBeforeRemove: (ids) => {
      const current = optionsRef.current;
      current.cancelPendingFocus();
      const focused = current.getFocusedConceptId();
      if (focused != null && ids.includes(String(focused))) current.onFocusedConceptRemoved();
    },
    onPasted: (ids) => {
      // A click just before must not open its concept and move the viewport away.
      optionsRef.current.cancelPendingFocus();
      pendingSelectionRef.current = { ids: new Set(ids.map(String)), at: Date.now() };
      clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = setTimeout(settlePendingSelection, PENDING_SELECTION_TIMEOUT_MS);
    },
    onSelectAll: () => {
      optionsRef.current.cancelPendingFocus();
      runCommand(CMD_NAV_SELECT_ALL);
    },
    notify,
    announce,
  });
  clipboardRef.current = clipboard;
  const { exportYaml, exportSchemaYaml, chooseFile, dialog: yamlImport } = useGraphYamlTransfer(options, {
    getNodes, notify, commitPlan: clipboard.commitPlan,
  });

  const hasTargets = getTargetIds().length > 0;
  const toolbar = useMemo(() => ({
    canCopy: hasTargets,
    canCut: options.canMutate && hasTargets,
    canPaste: options.canMutate && clipboard.hasClipboard,
    copy: () => runCommand(CMD_NODE_COPY),
    cut: () => runCommand(CMD_NODE_CUT),
    paste: () => runCommand(CMD_NODE_PASTE),
  }), [clipboard.hasClipboard, hasTargets, options.canMutate, runCommand]);

  const contextMenu = useMemo(() => ({
    /** The whole selection when the right-clicked concept is part of it. */
    targetIdsFor: (nodeId) => contextMenuTargetIds(nodeId, optionsRef.current.getSelectedIds()),
    /** GraphContextMenu clipboard props for an open menu; `close` closes it. */
    props: (menuState, close) => {
      const targets = (nodeId) => menuState?.targetIds ?? [String(nodeId)];
      return {
        targetCount: menuState?.targetIds?.length ?? 1,
        canMutate: options.canMutate,
        canPaste: clipboard.hasClipboard,
        onCopy: (nodeId) => { close(); runCommand(CMD_NODE_COPY, { nodeIds: targets(nodeId), via: 'menu' }); },
        onCut: (nodeId) => { close(); runCommand(CMD_NODE_CUT, { nodeIds: targets(nodeId), via: 'menu' }); },
        onDuplicate: (nodeId) => { close(); runCommand(CMD_NODE_DUPLICATE, { nodeIds: targets(nodeId) }); },
        onPaste: (flowPosition) => { close(); runCommand(CMD_NODE_PASTE, { flowPosition }); },
        onExportYaml: options.kbId && options.requestAcceptanceReceipt ? (nodeId) => { close(); exportYaml(targets(nodeId)); } : undefined,
        onImportYaml: options.kbId ? (flowPosition) => { close(); chooseFile(flowPosition); } : undefined,
        onExportSchemaYaml: options.kbId ? () => { close(); exportSchemaYaml(); } : undefined,
        onDeleteNode: (nodeId) => { close(); optionsRef.current.requestDelete(targets(nodeId)); },
      };
    },
  }), [chooseFile, clipboard.hasClipboard, exportSchemaYaml, exportYaml, options.canMutate, options.kbId, options.requestAcceptanceReceipt, runCommand]);

  return useMemo(() => ({ clipboard, announcement, contextMenu, toolbar, yamlImport }), [announcement, clipboard, contextMenu, toolbar, yamlImport]);
}
