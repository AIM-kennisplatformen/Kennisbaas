import { useState, useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import { ReactFlow, ReactFlowProvider, SelectionMode, applyNodeChanges, useReactFlow } from '@xyflow/react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import '@xyflow/react/dist/style.css';
import './App.css';
import { Provider, useAtomValue, useSetAtom } from 'jotai';
import { Button } from './components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './components/ui/dialog';
import { Checkbox } from './components/ui/checkbox';
import { Label } from './components/ui/label';
import { CustomNode } from './components/CustomNode';
import { useFlowAnimation } from './hooks/useFlowAnimation';
import { notifyUserSessionChanged, useUserSession } from './hooks/useUserSession';
import { DetailPanel } from './components/DetailPanel';
import { FloatingButtonBar } from './components/FloatingButtonBar';
import { IdentityPanel } from './components/IdentityPanel';
import { ManagementLayer } from './components/management/ManagementLayer';
import { SessionExpiredDialog } from './components/session/SessionExpiredDialog';
import { TodoDrawer } from './components/TodoDrawer';
import { TypeSelectorMenu } from './components/TypeSelectorMenu';
import { GraphContextMenu } from './components/GraphContextMenu';
import { DeleteConfirmationDialog } from './components/DeleteConfirmationDialog';
import { InlineEdgeLabelInput } from './components/InlineEdgeLabelInput';
import { getNodeTitle } from './utils/wikiLoader';
import { buildKnowledgebasePageTitle } from './utils/pageTitle';
import { PublicGraphView } from './public/PublicGraphView';
import { parseChosenDomains, serializeChosenDomains } from './public/publicApi';
import {
  createDocumentResetState,
  hasExceededResetBudget,
  reduceDocumentResetState,
  roomDocumentKey,
} from './utils/documentReset';
import { calculateNodeDistances } from './utils/graphTraversal';
import { isNodeUnfinished } from './utils/nodeValidation';
import { allEntitiesAtom, edgesDataAtom } from './store/knowledgeGraphAtoms';
import { activeKnowledgebaseContextAtom } from './store/schemaAtom';
import { useGraphYjsBinding } from './hooks/useGraphYjsBinding';
import { useWikiYjsBinding } from './hooks/useWikiYjsBinding';
import { StartupErrorKind, StartupState, useYjsProvider } from './hooks/useYjsProvider';
import { YjsContext, useYjs } from './contexts/YjsContext';
import { useSchemaDiscovery } from './hooks/useSchemaDiscovery';
import { ForgotPasswordScreen } from './components/ForgotPasswordScreen';
import { SetPasswordScreen } from './components/SetPasswordScreen';
import { AcceptInvitationScreen } from './components/AcceptInvitationScreen';
import { LoginPage } from './pages/LoginPage';
import { KnowledgebaseTeamChooser } from './components/KnowledgebaseTeamChooser';
import { enterKnowledgebase } from './utils/kbEntry';
import { pickDistinctColor } from './utils/collaboratorColors';
import { getDisplayTeamSlug } from './utils/teamSlug';
import {
  clearStoredAuthToken,
  getStoredAuthSession,
  clearStoredUserToken,
  getStoredUserSession,
  purgeExpiredUserToken,
  getCurrentEntry,
} from './utils/authSession';
import {
  acceptInvite,
  acceptTeamInvitation,
  declineTeamInvitation,
  inspectTeamInvitation,
  requestPasswordReset,
  resetPassword,
} from './utils/apiClient';
import {
  registerBuiltinCommands,
  useCommandDispatch,
  CMD_NODE_DELETE,
  CMD_NODE_START_RENAME,
  CMD_EDGE_DELETE,
  CMD_EDGE_FLIP_DIRECTION,
  CMD_EDGE_START_EDIT_LABEL,
  CMD_VIEW_FIT_MAP,
  CMD_VIEW_ZOOM_TO_100,
} from './commands';
import {
  DEFAULT_MIN_ZOOM,
  getDetailPanelFrame,
  getDynamicMinZoom,
  getNodesFlowBounds,
  getPanTranslateExtent,
  getRelatedNodePlacement,
  hasCompleteStoredLayout,
} from './utils/flowLayoutGeometry';
import { readSkipDeleteConfirm, writeSkipDeleteConfirm } from './utils/deleteConfirmationPreference';

// Register all built-in commands once, at module load time.
registerBuiltinCommands();

const DEBUG_GRAPH_PROJECTION = import.meta.env.DEV && import.meta.env.VITE_DEBUG_GRAPH_PROJECTION === 'true';


// A management history entry carries only the selected record owned by its
// panel. Tab changes use the router's default push behavior; record changes
// replace that entry, so Back restores the previous panel and its selection.
const MANAGEMENT_RECORD_PARAM_BY_PANEL = {
  teams: 'team',
  account: null,
  knowledgebases: 'knowledgebase',
  users: 'user',
};

function managementPanelSearchParams(searchParams, panel) {
  const next = new URLSearchParams(searchParams);
  const applicableRecordParam = MANAGEMENT_RECORD_PARAM_BY_PANEL[panel];
  next.set('panel', panel);
  for (const recordParam of ['team', 'knowledgebase', 'user']) {
    if (recordParam !== applicableRecordParam) {
      next.delete(recordParam);
    }
  }
  return next;
}

function managementRecordSearchParams(searchParams, recordParam, value) {
  const next = new URLSearchParams(searchParams);
  for (const candidate of ['team', 'knowledgebase', 'user']) {
    if (candidate !== recordParam) {
      next.delete(candidate);
    }
  }
  if (value == null) {
    next.delete(recordParam);
  } else {
    next.set(recordParam, value);
  }
  return next;
}

function readPositiveDimension(value, fallback) {
  const dimension = Number(value);
  return Number.isFinite(dimension) && dimension > 0 ? dimension : fallback;
}

function getSubtitleMeasurementKey(entity, attributeNames) {
  return JSON.stringify(attributeNames.map((name) => [name, entity?.[name] ?? null]));
}

function getSubtitleMeasurementRequestKey(schemaKey, measurementKey) {
  return JSON.stringify([schemaKey, measurementKey]);
}

// Choose the shortest handle pair using each card's current React Flow
// measurement. React Flow positions nodes by their top-left corner, while the
// handle offsets below are relative to each card centre.
function getEdgeHandles(sourceNode, targetNode) {
  const sourceWidth = readPositiveDimension(sourceNode.measured?.width ?? sourceNode.width, 160);
  const sourceHeight = readPositiveDimension(sourceNode.measured?.height ?? sourceNode.height, 80);
  const targetWidth = readPositiveDimension(targetNode.measured?.width ?? targetNode.width, 160);
  const targetHeight = readPositiveDimension(targetNode.measured?.height ?? targetNode.height, 80);
  const sourceX = sourceNode.position.x + sourceWidth / 2;
  const sourceY = sourceNode.position.y + sourceHeight / 2;
  const targetX = targetNode.position.x + targetWidth / 2;
  const targetY = targetNode.position.y + targetHeight / 2;

  const sourceHandles = {
    top: { x: sourceX, y: sourceNode.position.y, name: 'top' },
    bottom: { x: sourceX, y: sourceNode.position.y + sourceHeight, name: 'bottom' },
    left: { x: sourceNode.position.x, y: sourceY, name: 'left' },
    right: { x: sourceNode.position.x + sourceWidth, y: sourceY, name: 'right' },
  };
  const targetHandles = {
    top: { x: targetX, y: targetNode.position.y, name: 'target-top' },
    bottom: { x: targetX, y: targetNode.position.y + targetHeight, name: 'target-bottom' },
    left: { x: targetNode.position.x, y: targetY, name: 'target-left' },
    right: { x: targetNode.position.x + targetWidth, y: targetY, name: 'target-right' },
  };

  let minDistance = Infinity;
  let bestSourceHandle = 'right';
  let bestTargetHandle = 'target-left';
  Object.values(sourceHandles).forEach((sourceHandle) => {
    Object.values(targetHandles).forEach((targetHandle) => {
      const distance = Math.hypot(
        targetHandle.x - sourceHandle.x,
        targetHandle.y - sourceHandle.y,
      );
      if (distance < minDistance) {
        minDistance = distance;
        bestSourceHandle = sourceHandle.name;
        bestTargetHandle = targetHandle.name;
      }
    });
  });

  return { sourceHandle: bestSourceHandle, targetHandle: bestTargetHandle };
}

// Helper function to calculate viewport for selected node and its neighbors
function calculateViewportForSelection(selectedNode, allNodes, allEdges, currentViewport, windowWidth, windowHeight) {
  const NODE_WIDTH = 160;
  const NODE_HEIGHT = 80;
  const MARGIN = 40; // Margin from edges of the graph area
  
  // Find immediate neighbors (distance 1)
  const neighborIds = new Set();
  allEdges.forEach(edge => {
    if (edge.source === selectedNode.id) {
      neighborIds.add(edge.target);
    } else if (edge.target === selectedNode.id) {
      neighborIds.add(edge.source);
    }
  });
  
  // Get all nodes in the bounding box (selected + neighbors)
  const boundingBoxNodes = allNodes.filter(
    node => node.id === selectedNode.id || neighborIds.has(node.id)
  );
  
  if (boundingBoxNodes.length === 0) {
    return currentViewport;
  }
  
  // Calculate bounding box of selected node and neighbors
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  boundingBoxNodes.forEach(node => {
    const nodeLeft = node.position.x;
    const nodeRight = node.position.x + NODE_WIDTH;
    const nodeTop = node.position.y;
    const nodeBottom = node.position.y + NODE_HEIGHT;
    
    minX = Math.min(minX, nodeLeft);
    minY = Math.min(minY, nodeTop);
    maxX = Math.max(maxX, nodeRight);
    maxY = Math.max(maxY, nodeBottom);
  });
  
  // Bounding box dimensions in world coordinates
  const bbWidth = maxX - minX;
  const bbHeight = maxY - minY;
  const bbCenterX = (minX + maxX) / 2;
  const bbCenterY = (minY + maxY) / 2;
  
  // Calculate the graph area (right half of window)
  const graphAreaLeft = windowWidth / 2;
  const graphAreaWidth = windowWidth / 2;
  const graphAreaHeight = windowHeight;
  
  // Check if there are nodes outside the bounding box in each direction
  let hasNodesLeft = false, hasNodesRight = false, hasNodesTop = false, hasNodesBottom = false;
  allNodes.forEach(node => {
    if (boundingBoxNodes.some(bn => bn.id === node.id)) return; // Skip nodes in bounding box
    
    const nodeCenterX = node.position.x + NODE_WIDTH / 2;
    const nodeCenterY = node.position.y + NODE_HEIGHT / 2;
    
    if (nodeCenterX < minX) hasNodesLeft = true;
    if (nodeCenterX > maxX) hasNodesRight = true;
    if (nodeCenterY < minY) hasNodesTop = true;
    if (nodeCenterY > maxY) hasNodesBottom = true;
  });
  
  // Calculate required zoom to fit bounding box in graph area (with margin)
  const availableWidth = graphAreaWidth - 2 * MARGIN;
  const availableHeight = graphAreaHeight - 2 * MARGIN;
  
  const zoomToFitWidth = availableWidth / bbWidth;
  const zoomToFitHeight = availableHeight / bbHeight;
  const zoomToFit = Math.min(zoomToFitWidth, zoomToFitHeight);
  
  // Only zoom out if needed, never zoom in
  const newZoom = Math.min(currentViewport.zoom, zoomToFit);
  
  // Calculate bounding box size in screen coordinates at new zoom
  const bbScreenWidth = bbWidth * newZoom;
  const bbScreenHeight = bbHeight * newZoom;
  
  // Default: center the bounding box in the graph area
  let targetScreenX = graphAreaLeft + graphAreaWidth / 2;
  let targetScreenY = graphAreaHeight / 2;
  
  // Adjust position based on whether there are nodes outside the bounding box
  // If no nodes to the right but nodes to the left, align to right edge
  if (!hasNodesRight && hasNodesLeft) {
    targetScreenX = graphAreaLeft + graphAreaWidth - MARGIN - bbScreenWidth / 2;
  }
  // If no nodes to the left but nodes to the right, align to left edge
  else if (!hasNodesLeft && hasNodesRight) {
    targetScreenX = graphAreaLeft + MARGIN + bbScreenWidth / 2;
  }
  
  // If no nodes below but nodes above, align to bottom edge
  if (!hasNodesBottom && hasNodesTop) {
    targetScreenY = graphAreaHeight - MARGIN - bbScreenHeight / 2;
  }
  // If no nodes above but nodes below, align to top edge
  else if (!hasNodesTop && hasNodesBottom) {
    targetScreenY = MARGIN + bbScreenHeight / 2;
  }
  
  // Calculate viewport position
  // Formula: screenPos = worldPos * zoom + viewportPos
  // Therefore: viewportPos = screenPos - (worldPos * zoom)
  const newViewportX = targetScreenX - (bbCenterX * newZoom);
  const newViewportY = targetScreenY - (bbCenterY * newZoom);
  
  return { x: newViewportX, y: newViewportY, zoom: newZoom };
}

/**
 * Where a key press landed: the wiki editor (the app's only contenteditable),
 * some other text field, or the canvas.
 *
 * Classify by the event's target, never by `document.activeElement`: Chromium
 * routes a key press to whatever holds the selection, and after a programmatic
 * caret placement `activeElement` can still report `<body>` while the keys
 * genuinely reach the editor.
 */
function keyTargetKind(e) {
  const el = e.composedPath?.()[0] ?? e.target;
  if (el?.isContentEditable) return 'wiki';
  const tag = el?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return 'input';
  return 'canvas';
}

function FlowContent({ teamSlug, entryContext, onEnterKnowledgebase, onLogout }) {
  const [nodes, setNodes] = useState([]);
  const [draggingNodeId, setDraggingNodeId] = useState(null);
  const [selectedNode, setSelectedNode] = useState(null);
  const [detailPanelWidth, setDetailPanelWidth] = useState(null);
  const [fieldToHighlight, setFieldToHighlight] = useState(null);
  const hasAutoSeededLayoutRunRef = useRef(false);

  // #32: confirmation dialog before a node (concept) is deleted. `resolve` is
  // the pending promise resolver supplied by confirmNodeDeletion(); the dialog
  // buttons settle it with true (delete) or false (cancel).
  const [deleteConfirm, setDeleteConfirm] = useState({ open: false, count: 0 });
  const deleteConfirmResolveRef = useRef(null);
  // #32 follow-up: "don't ask again" checkbox state (reset each time the dialog
  // opens) and an in-memory mirror of the persisted opt-out so confirmNodeDeletion
  // can skip the dialog synchronously without re-reading localStorage every time.
  const [dontAskAgain, setDontAskAgain] = useState(false);
  // Mirror of the persisted opt-out. The ref gives confirmNodeDeletion a
  // synchronous read (no callback churn); the state drives the user-menu
  // affordance that lets the user re-enable the confirmation later.
  const [deleteConfirmSkipped, setDeleteConfirmSkipped] = useState(readSkipDeleteConfirm);
  const skipDeleteConfirmRef = useRef(deleteConfirmSkipped);
  const setSkipDeleteConfirm = useCallback((value) => {
    skipDeleteConfirmRef.current = value;
    writeSkipDeleteConfirm(value);
    setDeleteConfirmSkipped(value);
  }, []);

  // Delayed CCN selection: wait briefly before selecting a node as CCN so
  // double-click can cancel the selection and enter inline edit mode instead.
  const pendingSelectionRef = useRef(null); // { node, viewport }
  const pendingSelectionTimerRef = useRef(null);
  const contextMenuOpenRef = useRef(false);
  const DOUBLE_CLICK_DELAY = 250; // ms
  // Double-click (#17): a rename should never open/change the wiki. A double
  // click is two single clicks, so its first click can let the deferred CCN
  // timer fire *before* onNodeDoubleClick runs (whenever the gap between the two
  // clicks exceeds DOUBLE_CLICK_DELAY). These refs let the double-click handler
  // recognise a CCN it just opened and revert it:
  //  - selectedNodeRef: synchronous mirror of the CCN (selectedNode).
  //  - ccnBeforePendingRef: the CCN captured at the moment a pending single-click
  //    selection was scheduled (i.e. the CCN before this click sequence).
  //  - ccnActivatedAtRef: when the pending timer last committed a CCN, so we only
  //    revert a *fresh* activation (not a double-click on the existing CCN).
  const selectedNodeRef = useRef(null);
  const ccnBeforePendingRef = useRef(null);
  const ccnActivatedAtRef = useRef(0);
  // The node id the deferred CCN timer last committed, set synchronously in the
  // timer so onNodeDoubleClick can detect "this double-click's first click just
  // opened the wiki" without waiting for the (lagging) selectedNodeRef effect.
  const lastActivatedNodeIdRef = useRef(null);
  // Viewport captured before the CCN timer's centering animation, so a trailing
  // double-click can restore it (avoids the wiki revert leaving a jumped camera).
  const viewportBeforePendingRef = useRef(null);
  // Timestamps of the last two node pointer-downs. A double-click is two clicks
  // in quick succession, so prevNodeDownAtRef marks when THIS double-click's first
  // click happened. onNodeDoubleClick uses it to revert a CCN only when the timer
  // that opened it belongs to this click sequence — not an earlier, independent
  // click that legitimately opened a wiki before the user decided to rename.
  const lastNodeDownAtRef = useRef(0);
  const prevNodeDownAtRef = useRef(0);
  // clearCcn is defined further down; hold it in a ref so earlier callbacks
  // (onNodeDoubleClick) can use it without a temporal-dead-zone reference.
  const clearCcnRef = useRef(null);
  const { setViewport, getViewport, getNodes, updateNodeInternals, screenToFlowPosition, flowToScreenPosition, fitView } = useReactFlow();
  const {
    schema,
    loading: schemaLoading,
    graphSubset,
    getEntityStyle,
    getSubtitleAttributes,
  } = useSchemaDiscovery();

  // Story 031: client-side routing for the currently central node (CCN).
  // The raw route slug (NOT the display teamSlug prop, which may strip a UUID
  // suffix) and the node param are the source of truth for back/forward nav.
  const navigate = useNavigate();
  const { slug: routeTeamSlug, conceptUuid: routeConceptUuid } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const liveUserSession = useUserSession();
  // Change-detection baselines for the two reconciliation effects below. By
  // acting only on a genuine transition (and not on every re-render) the sync
  // is StrictMode-safe: a double-invoked effect sees "no change" and bails,
  // so it never pushes spuriously nor clobbers a deep-link URL on mount.
  const prevCcnIdRef = useRef(selectedNode?.id != null ? String(selectedNode.id) : null);
  const prevRouteIdRef = useRef(routeConceptUuid != null ? String(routeConceptUuid) : null);
  // Whether the URL's initial conceptUuid has been applied to the CCN once.
  const hasAppliedInitialRouteRef = useRef(false);

  // Y.js operations for syncing graph updates
  const {
    ydoc,
    updateEntityPosition,
    updateEntityField,
    updateEdgeField,
    createEntity,
    deleteEntities,
    deleteEntity,
    createEdge,
    createEntityAndEdge,
    deleteEdge,
    edgesMap,
    entitiesMap,
    syncAllPositions,
    isSynced,
    loadState,
    startupState,
    isSeededWorkspace,
    users: connectedUsers = [],
    awareness,
  } = useYjs();

  // Type Selector Menu state
  const [tsmOpen, setTsmOpen] = useState(false);
  const [tsmPosition, setTsmPosition] = useState({ x: 0, y: 0 });
  const [tsmMode, setTsmMode] = useState('creation');
  const [tsmCurrentTypeName, setTsmCurrentTypeName] = useState('unidentified_flying_concept');
  const tsmChangeTypeNodeIdRef = useRef(null);
  // Store the flow-space position where the new node should be created
  const tsmFlowPositionRef = useRef(null);
  // Store the UUID of a node created *before* TSM selection (immediate UFC)
  const tsmPendingNodeRef = useRef(null);

  // Context menu state
  const [contextMenu, setContextMenu] = useState(null);

  // Inline edge label editing state (story 008)
  const [editingEdgeId, setEditingEdgeId] = useState(null);

  // Edge creation via handle drag (stories 009/010)
  const connectingNodeIdRef = useRef(null);       // source node of the current handle drag
  const connectionMadeRef = useRef(false);         // true if onConnect fired (drop on valid target)
  const tsmEdgeCreationContextRef = useRef(null);  // { sourceNodeId, dropFlowPosition, pendingNodeId, pendingEdgeId }
  // Story 010 AC-4: compound creation Tab focus chain (edge label → node title)
  const [compoundCreationNodeId, setCompoundCreationNodeId] = useState(null);
  // Story 009 AC-3: suppress CCN selection briefly after a handle drag ends
  // (the post-drag click on the node would otherwise restart the CCN timer)
  const suppressCcnUntilRef = useRef(0);
  // Double-click rename suppression is node-specific: its trailing select event
  // must not reopen that node, but an immediate click on another node remains a
  // valid focus action. A null target means suppress every node (handle drag).
  const suppressedCcnNodeIdRef = useRef(null);
  // Track shift key for multi-select: when shift is held (or a selection box
  // selects multiple nodes at once), selection should NOT trigger CCN.
  const shiftKeyRef = useRef(false);

  // True while the user is dragging a marquee selection box. React Flow adds
  // nodes to the selection one change-batch at a time as the box grows, so each
  // batch looks like a single new selection; without this flag onNodesChange
  // would treat every step as a fresh single click and collapse the marquee to
  // one node (#17 AC-4).
  const boxSelectingRef = useRef(false);

  // Issue #99: the React Flow pane's own container — measured via
  // ResizeObserver so the "available graph viewport" used for the dynamic
  // zoom-out limit tracks window resize AND wiki-panel resize/open/close (the
  // panel is an absolutely-positioned overlay INSIDE this container, so per
  // the acceptance criteria it must NOT reduce the measured size).
  const reactFlowContainerRef = useRef(null);
  const [graphViewportSize, setGraphViewportSize] = useState({ width: 0, height: 0 });
  const [viewportZoom, setViewportZoom] = useState(1);

  // Jotai atoms for graph state
  const entities = useAtomValue(allEntitiesAtom);
  const graphEdges = useAtomValue(edgesDataAtom);
  const visibleEntities = useMemo(() => {
    if (!graphSubset.fieldName) return entities;
    const allowed = new Set(graphSubset.assignedValues);
    if (allowed.size === 0) return [];
    return entities.filter((entity) => {
      const raw = entity[graphSubset.fieldName];
      const values = Array.isArray(raw) ? raw : raw ? [raw] : [];
      // Unassigned concepts remain visible so the active team can finish newly
      // created nodes. Assigned concepts are projected by intersection.
      return values.length === 0 || values.some((value) => allowed.has(value));
    });
  }, [entities, graphSubset.assignedValues, graphSubset.fieldName]);
  const visibleEntityIds = useMemo(
    () => new Set(visibleEntities.map((entity) => String(entity.concept_uuid))),
    [visibleEntities],
  );
  const normalizedGraphEdges = useMemo(
    () => graphEdges.filter((edge) => (
      visibleEntityIds.has(String(edge.source_concept_uuid))
      && visibleEntityIds.has(String(edge.target_concept_uuid))
    )).map((edge) => ({
      ...edge,
      id: String(edge.arrow_uuid),
      source: String(edge.source_concept_uuid),
      target: String(edge.target_concept_uuid),
    })),
    [graphEdges, visibleEntityIds],
  );
  const subtitleSchemaKey = useMemo(() => JSON.stringify(
    (schema?.concept_types ?? []).map((conceptType) => [
      conceptType.type_name,
      Array.isArray(conceptType.subtitle_attributes) ? conceptType.subtitle_attributes : [],
    ]),
  ), [schema]);
  const subtitleMeasurementKeysById = useMemo(() => new Map(
    visibleEntities.map((entity) => [
      String(entity.concept_uuid),
      getSubtitleMeasurementKey(entity, getSubtitleAttributes(entity.type_name)),
    ]),
  ), [getSubtitleAttributes, visibleEntities]);
  const subtitleMeasurementKeysRef = useRef(subtitleMeasurementKeysById);
  const subtitleSchemaKeyRef = useRef(subtitleSchemaKey);
  subtitleMeasurementKeysRef.current = subtitleMeasurementKeysById;
  subtitleSchemaKeyRef.current = subtitleSchemaKey;

  const updateLayoutMetrics = useCallback((updates) => {
    if (typeof window === 'undefined') {
      return;
    }

    window.__layoutMetrics = {
      ...(window.__layoutMetrics ?? {}),
      teamSlug,
      loadState,
      startupState,
      isSynced,
      isSeededWorkspace,
      nodeCount: nodes.length,
      ...updates,
    };
  }, [isSeededWorkspace, isSynced, loadState, nodes.length, startupState, teamSlug]);

  useEffect(() => {
    if (!DEBUG_GRAPH_PROJECTION) return;

    console.log('[FlowContent] graph state snapshot', {
      teamSlug,
      startupState,
      loadState,
      isSynced,
      isSeededWorkspace,
      entityCount: entities.length,
      graphEdgeCount: graphEdges.length,
      renderedNodeCount: nodes.length,
    });
  }, [teamSlug, startupState, loadState, isSynced, isSeededWorkspace, entities.length, graphEdges.length, nodes.length]);

  useEffect(() => {
    hasAutoSeededLayoutRunRef.current = false;

    if (typeof window === 'undefined') {
      return;
    }

    window.__layoutMetrics = {
      teamSlug,
      loadState: null,
      startupState: null,
      isSynced: false,
      isSeededWorkspace: false,
      isAnimating: false,
      nodeCount: 0,
      lastLayoutSource: null,
      lastLayoutCompletedSource: null,
      autoFcoseStartedAt: null,
      autoFcoseCompletedAt: null,
    };
  }, [teamSlug]);

  useEffect(() => {
    setDetailPanelWidth(null);
  }, [selectedNode?.id]);

  // Issue #99: track the React Flow pane's own rendered size (NOT
  // window.innerWidth/innerHeight) so the dynamic zoom-out limit reacts to
  // window resize, and stays correct if the graph area's own size ever
  // changes independently of the window (it currently does not — the wiki
  // DetailPanel is an absolutely-positioned overlay drawn on top of the pane,
  // not a layout sibling that shrinks it — but observing the actual container
  // is the robust choice and matches the issue's "measured React Flow node
  // bounds, not fixed assumptions" spirit applied to the viewport side too).
  useEffect(() => {
    const el = reactFlowContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      setGraphViewportSize((prev) => (
        prev.width === rect.width && prev.height === rect.height
          ? prev
          : { width: rect.width, height: rect.height }
      ));
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const markSubtitleMeasurementFresh = useCallback((nodeId, completedRequestKey) => {
    const normalizedId = String(nodeId);
    const measurementKey = subtitleMeasurementKeysRef.current.get(normalizedId) ?? '[]';
    const measuredSchemaKey = subtitleSchemaKeyRef.current;
    const currentRequestKey = getSubtitleMeasurementRequestKey(measuredSchemaKey, measurementKey);
    if (completedRequestKey !== currentRequestKey) return;

    setNodes((currentNodes) => {
      const targetNode = currentNodes.find((node) => String(node.id) === normalizedId);
      if (
        !targetNode
        || (
          targetNode.data?.subtitleMeasurementKey === measurementKey
          && targetNode.data?.subtitleSchemaKey === measuredSchemaKey
        )
      ) {
        return currentNodes;
      }
      return currentNodes.map((node) => String(node.id) === normalizedId
        ? {
            ...node,
            data: {
              ...node.data,
              subtitleMeasurementKey: measurementKey,
              subtitleSchemaKey: measuredSchemaKey,
            },
          }
        : node);
    });
  }, [setNodes]);

  // Convert Y.js-backed entities to React Flow nodes
  useEffect(() => {
    setNodes((currentNodes) => {
      const existingNodeMap = new Map(currentNodes.map((node) => [node.id, node]));
      const mappingLog = DEBUG_GRAPH_PROJECTION ? [] : null;

      const nextNodes = visibleEntities.map((entity) => {
        const style = getEntityStyle(entity.type_name);

        // Priority: 1. Position from entity (Y.js), 2. Existing local position, 3. Default (0,0)
        // This ensures remote position changes from Y.js are applied to React Flow nodes
        const nodeId = String(entity.concept_uuid);
        const existingNode = existingNodeMap.get(nodeId);
        const hasStoredPosition = Number.isFinite(entity.position_x) && Number.isFinite(entity.position_y);
        const position = hasStoredPosition
          ? { x: entity.position_x, y: entity.position_y }
          : (existingNode ? existingNode.position : { x: 0, y: 0 });
        const subtitleMeasurementRequestKey = getSubtitleMeasurementRequestKey(
          subtitleSchemaKey,
          subtitleMeasurementKeysById.get(nodeId) ?? '[]',
        );

        if (mappingLog) {
          mappingLog.push({
            id: nodeId,
            positionSource: hasStoredPosition
              ? 'yjs-stored'
              : existingNode
                ? 'existing-local'
                : 'default-origin',
            entityPosition: hasStoredPosition
              ? { x: entity.position_x, y: entity.position_y }
              : null,
            existingLocalPosition: existingNode?.position ?? null,
            resolvedPosition: position,
          });
        }

        return {
          id: nodeId,
          type: 'custom',
          position,
          selected: existingNode?.selected ?? false,
          // Keep the last footprint visible while subtitle content is waiting
          // for React Flow's ResizeObserver/updateNodeInternals measurement.
          measured: existingNode?.measured,
          data: {
            ...existingNode?.data,
            label: entity.label ?? 'Untitled',
            background: style.bg_color,
            color: '#333',
            icon: style.icon,
            entityType: entity.type_name,
            entityColor: style.color,
            border: `2px solid ${style.color}`,
            borderRadius: '8px',
            padding: '8px',
            fontSize: '12px',
            width: 160,
            whiteSpace: 'pre-wrap',
            boxShadow: '0 4px 8px rgba(0, 0, 0, 0.1)',
            isUnfinished: isNodeUnfinished(entity, schema),
            onSubtitleMeasured: markSubtitleMeasurementFresh,
            subtitleMeasurementRequestKey,
          },
        };
      });

      if (DEBUG_GRAPH_PROJECTION) {
        console.log('[FlowContent] entity-to-node projection', {
          ydocClientId: ydoc?.clientID ?? null,
          entityCount: visibleEntities.length,
          existingNodeCount: currentNodes.length,
          mappings: mappingLog,
        });
      }

      return nextNodes;
    });
  }, [getEntityStyle, markSubtitleMeasurementFresh, schema, setNodes, subtitleMeasurementKeysById, subtitleSchemaKey, visibleEntities, ydoc]);

  // Derive rendered edges directly from Y.js/Jotai-backed relationships and current node positions
  const edges = useMemo(() => {
    const nodeMap = new Map(nodes.map((node) => [node.id, node]));
    const distances = selectedNode
      ? calculateNodeDistances(selectedNode.id, nodes, normalizedGraphEdges)
      : null;

    return normalizedGraphEdges.flatMap((edge) => {
      const sourceNode = nodeMap.get(edge.source);
      const targetNode = nodeMap.get(edge.target);

      if (!sourceNode || !targetNode) {
        return [];
      }

      const { sourceHandle, targetHandle } = getEdgeHandles(sourceNode, targetNode);

      const sourceDistance = distances?.get(edge.source) ?? Infinity;
      const targetDistance = distances?.get(edge.target) ?? Infinity;
      const isConnected = sourceDistance === 0 || targetDistance === 0;
      const bothDistant = selectedNode ? sourceDistance > 1 && targetDistance > 1 : false;

      let strokeColor = '#a8a29e'; // warm gray (stone-400)
      if (isConnected) {
        strokeColor = '#6b5e54'; // warm dark brown — connected edges
      } else if (bothDistant) {
        strokeColor = 'var(--distant-edge-color)';
      }

      // Story 014: Compute display label and marker placement based on flipped_direction
      const isFlipped = edge.flipped_direction === true;
      const displayLabel = isFlipped ? (edge.label_backward || '') : (edge.label_forward || '');
      const markerColor = isConnected ? '#6b5e54' : bothDistant ? '#e6e6e6' : '#a8a29e';

      return [{
        id: edge.id,
        source: edge.source,
        target: edge.target,
        label: displayLabel,
        type: 'default',
        animated: false,
        sourceHandle,
        targetHandle,
        // When flipped, arrowhead points toward source (markerStart); otherwise toward target (markerEnd)
        markerEnd: isFlipped ? undefined : {
          type: 'arrowclosed',
          color: markerColor,
        },
        markerStart: isFlipped ? {
          type: 'arrowclosed',
          color: markerColor,
        } : undefined,
        style: {
          stroke: strokeColor,
          strokeWidth: isConnected ? 2 : 1.5,
        },
        labelStyle: {
          fill: '#666',
          fontSize: '10px',
          fontWeight: 'normal',
          opacity: bothDistant ? 0 : 1,
        },
        labelBgStyle: {
          fill: 'white',
          fillOpacity: bothDistant ? 0 : 0.8,
        },
      }];
    });
  }, [nodes, normalizedGraphEdges, selectedNode]);

  // Update node styling based on selection
  useEffect(() => {
    if (selectedNode) {
      // Calculate distances from selected node
      const distances = calculateNodeDistances(selectedNode.id, nodes, normalizedGraphEdges);
      
      // Track which nodes will change their scale (for updateNodeInternals)
      const nodesNeedingUpdate = new Set();
      
      // Update nodes with distance information only (no width changes)
      setNodes(currentNodes => {
        const updatedNodes = currentNodes.map(node => {
          const distance = distances.get(node.id) ?? Infinity;
          const previousDistance = node.data.distance ?? null;
          
          // Track if this node's scale will change
          const wasSelected = previousDistance === 0;
          const isSelected = distance === 0;
          if (wasSelected !== isSelected) {
            nodesNeedingUpdate.add(node.id);
          }
          
          return {
            ...node,
            data: {
              ...node.data,
              distance,
            },
          };
        });

        return updatedNodes;
      });
      
      // Update React Flow's internal node measurements after state update
      // This is done outside setNodes to avoid closure issues with updateNodeInternals
      if (nodesNeedingUpdate.size > 0 && typeof updateNodeInternals === 'function') {
        setTimeout(() => {
          nodesNeedingUpdate.forEach(nodeId => {
            updateNodeInternals(nodeId);
          });
        }, 50);
      }
    } else {
      // Track which nodes were selected (for updateNodeInternals)
      let nodesNeedingUpdate = [];
      
      // Reset all nodes to remove distance data
      setNodes(currentNodes => {
        const resetNodes = currentNodes.map(node => {
          // Track if this node was selected before
          if (node.data.distance === 0) {
            nodesNeedingUpdate.push(node.id);
          }
          
          return {
            ...node,
            data: {
              ...node.data,
              distance: null,
            },
          };
        });

        return resetNodes;
      });
      
      // Update React Flow's internal node measurements after state update
      // This is done outside setNodes to avoid closure issues with updateNodeInternals
      if (nodesNeedingUpdate.length > 0 && typeof updateNodeInternals === 'function') {
        setTimeout(() => {
          nodesNeedingUpdate.forEach(nodeId => {
            updateNodeInternals(nodeId);
          });
        }, 50);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Intentionally excluding 'nodes': we read them for distance calculation but also modify them, which would cause infinite loop
  }, [selectedNode, normalizedGraphEdges, updateNodeInternals]);

  // Use the custom animation hook
  const { applyFcosePositions, isAnimating } = useFlowAnimation(nodes, normalizedGraphEdges, setNodes);

  useEffect(() => {
    updateLayoutMetrics({ isAnimating });
  }, [isAnimating, updateLayoutMetrics]);

  // Track shift key so we can distinguish multi-select from single-click CCN
  useEffect(() => {
    const onKeyDown = (e) => { if (e.key === 'Shift') shiftKeyRef.current = true; };
    const onKeyUp   = (e) => { if (e.key === 'Shift') shiftKeyRef.current = false; };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Clear the multi-selection (React Flow's local `node.selected` state) without
  // touching the CCN. Shared by the Escape shortcut and the canvas context menu's
  // "Deselect N concepts" item. (#17 AC-6/7/11)
  const deselectAllNodes = useCallback(() => {
    setNodes((ns) => (ns.some((n) => n.selected)
      ? ns.map((n) => (n.selected ? { ...n, selected: false } : n))
      : ns));
  }, [setNodes]);

  // Context-dependent Escape (#17 AC-11, #18 AC-6). Priority, top down:
  //  - a sub-UI already handled it (wiki floating toolbar, link popover, wiki
  //    link autocomplete): they either preventDefault or stop propagation.
  //  - inside the wiki editor: close the editor panel.
  //  - inside any other text field (inline rename, edge label, panel title):
  //    leave it to that field, which reverts its own edit.
  //  - otherwise: clear the multi-selection.
  useEffect(() => {
    const onEscape = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const kind = keyTargetKind(e);
      // The wiki needs no explicit commit — every keystroke already persisted
      // to Y.js — so Escape just closes the panel, like its close button does.
      if (kind === 'wiki') {
        if (selectedNodeRef.current) clearCcnRef.current?.();
        return;
      }
      if (kind === 'input') return;
      deselectAllNodes();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [deselectAllNodes]);
  
  const onNodesChange = useCallback(
    (changes) => {
      setNodes((nodesSnapshot) => {
        let filteredChanges = changes;
        
        // Check change types in this batch
        const hasPositionChanges = changes.some(change => change.type === 'position');
        const selectChanges = changes.filter(change => change.type === 'select');
        const deselectChanges = selectChanges.filter(c => !c.selected);
        const newSelections = selectChanges.filter(c => c.selected);

        // Multi-select detection: shift key held OR selection-box selecting
        // multiple nodes in one batch. In either case CCN must NOT activate
        // and we must NOT force single-selection.
        const isMultiSelect = shiftKeyRef.current || boxSelectingRef.current || newSelections.length > 1;
        
        // Detect node selection — delay CCN activation to allow double-click
        // to cancel it and enter inline-edit mode instead.
        // Skip CCN entirely during multi-select operations.
        const selectedChange = newSelections.length === 1 ? newSelections[0] : null;
        if (selectedChange && !isMultiSelect) {
          // If a context menu is open, or a handle drag just ended, skip all
          // CCN timer scheduling for this selection event.
          const suppressionIsActive = suppressCcnUntilRef.current > Date.now();
          const suppressedNodeMatches = suppressedCcnNodeIdRef.current === null
            || String(suppressedCcnNodeIdRef.current) === String(selectedChange.id);
          const isCcnSuppressed = contextMenuOpenRef.current
            || (suppressionIsActive && suppressedNodeMatches);
          if (!isCcnSuppressed) {
            const newSelectedNode = nodesSnapshot.find(n => n.id === selectedChange.id);
            if (newSelectedNode) {
              // Cancel any previous pending selection
              if (pendingSelectionTimerRef.current) {
                clearTimeout(pendingSelectionTimerRef.current);
              }

              // Capture viewport data now (inside setNodes callback where we have nodesSnapshot)
              const currentViewport = getViewport();

              // Remember the focus that existed before this click so a following
              // double-click can revert to it if the timer below opens the wiki.
              ccnBeforePendingRef.current = selectedNodeRef.current;

              // Store pending selection
              pendingSelectionRef.current = {
                node: newSelectedNode,
                nodesSnapshot,
                currentViewport,
              };

              // Delay the CCN activation to see if a double-click follows
              pendingSelectionTimerRef.current = setTimeout(() => {
                const pending = pendingSelectionRef.current;
                if (pending) {
                  setSelectedNode(pending.node);
                  // Synchronous bookkeeping so a trailing double-click can tell
                  // it was *this* timer that just opened the wiki, and revert it
                  // (focus + camera) cleanly.
                  selectedNodeRef.current = pending.node;
                  lastActivatedNodeIdRef.current = String(pending.node.id);
                  ccnActivatedAtRef.current = Date.now();
                  viewportBeforePendingRef.current = pending.currentViewport;

                  const windowWidth = window.innerWidth;
                  const windowHeight = window.innerHeight;

                  const newViewport = calculateViewportForSelection(
                    pending.node,
                    pending.nodesSnapshot,
                    normalizedGraphEdges,
                    pending.currentViewport,
                    windowWidth,
                    windowHeight
                  );

                  setViewport(
                    newViewport,
                    { duration: 500, easing: (t) => t * (2 - t) }
                  );

                  pendingSelectionRef.current = null;
                }
                pendingSelectionTimerRef.current = null;
              }, DOUBLE_CLICK_DELAY);
            }
          }
        } else if (isMultiSelect) {
          // Multi-select (Shift-toggle or marquee) is DECOUPLED from the CCN:
          // adding/removing nodes from the selection must never change which
          // wiki is focused. We only cancel a still-pending single-click CCN
          // timer so a plain click immediately followed by a Shift-click does
          // not later snap the CCN to the plain-clicked node. The existing CCN
          // (selectedNode) is intentionally left untouched. (#17 AC-2/14)
          if (pendingSelectionTimerRef.current) {
            clearTimeout(pendingSelectionTimerRef.current);
            pendingSelectionTimerRef.current = null;
            pendingSelectionRef.current = null;
          }
        } else {
          // Check for deselection (all nodes deselected)
          const hasDeselect = selectChanges.some(c => !c.selected);
          const allDeselected = !nodesSnapshot.some(n => n.selected);
          if (hasDeselect && allDeselected) {
            setSelectedNode(null);
          }
        }
        
        // Heuristic: If we get many deselect changes at once (typical when drag starts),
        // and we have selected nodes, it's likely a drag operation starting
        const isDragStarting = deselectChanges.length > 10 && nodesSnapshot.some(n => n.selected);
        
        // It's a drag operation if:
        // 1. draggingNodeId is already set, OR
        // 2. We have position + select changes together, OR
        // 3. We detect drag starting heuristic
        const isDragOperation = draggingNodeId || (hasPositionChanges && selectChanges.length > 0) || isDragStarting;
        
        if (isDragOperation) {
          // Filter out all selection changes during drag to preserve selection state
          filteredChanges = changes.filter((change) => change.type !== 'select');
        } else if (isMultiSelect) {
          // Multi-select mode: let React Flow handle selection naturally,
          // do NOT force single selection.
          filteredChanges = changes;
        } else {
          // Not dragging, not multi-select — enforce single selection
          if (selectChanges.length > 0) {
            const selectChange = selectChanges.find(c => c.selected);
            if (selectChange) {
              // Add deselect changes for all other nodes to ensure single selection
              const deselectOthers = nodesSnapshot
                .filter(n => n.id !== selectChange.id && n.selected)
                .map(n => ({ id: n.id, type: 'select', selected: false }));
              filteredChanges = [...changes, ...deselectOthers];
            }
          }
        }
        
        let updatedNodes = applyNodeChanges(filteredChanges, nodesSnapshot);
        const measuredNodeIds = new Set(
          changes.filter((change) => change.type === 'dimensions').map((change) => String(change.id)),
        );
        if (measuredNodeIds.size > 0) {
          updatedNodes = updatedNodes.map((node) => {
            const nodeId = String(node.id);
            if (!measuredNodeIds.has(nodeId)) return node;
            return {
              ...node,
              data: {
                ...node.data,
                // Freshness advances only after React Flow reports the new DOM
                // dimensions; the projection above never hides a stale card.
                subtitleMeasurementKey: subtitleMeasurementKeysById.get(nodeId) ?? '[]',
                subtitleSchemaKey,
              },
            };
          });
        }

        if (hasPositionChanges) {
          const positionChanges = changes.filter(change => change.type === 'position');
          positionChanges.forEach(change => {
            const movedNode = updatedNodes.find(node => node.id === change.id);
            if (movedNode?.position) {
              if (typeof window !== 'undefined') {
                window.__lastDragUpdate = {
                  id: String(movedNode.id),
                  position: movedNode.position,
                  at: Date.now(),
                };
              }
            }
          });
        }
        
        return updatedNodes;
      });
    },
    [draggingNodeId, normalizedGraphEdges, getViewport, setViewport, subtitleMeasurementKeysById, subtitleSchemaKey],
  );
  const onEdgesChange = useCallback((changes) => {
    changes.forEach((change) => {
      if (change.type === 'remove') {
        deleteEdge(change.id);
      }
    });
  }, [deleteEdge]);

  const onConnect = useCallback((params) => {
    // Mark that a valid connection was completed (so onConnectEnd knows not to act)
    connectionMadeRef.current = true;

    const sourceId = String(params.source);
    const targetId = String(params.target);

    // AC-3 (story 009): Self-edge prevented (also guarded by isValidConnection)
    if (sourceId === targetId) return;

    // AC-4 (story 009): Duplicate edge prevented — check both directions
    if (edgesMap) {
      for (const [, edge] of edgesMap.entries()) {
        const eSrc = String(edge?.source_concept_uuid ?? '');
        const eTgt = String(edge?.target_concept_uuid ?? '');
        if ((eSrc === sourceId && eTgt === targetId) || (eSrc === targetId && eTgt === sourceId)) {
          return; // silently reject duplicate
        }
      }
    }

    const edgeId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `edge-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

    // AC-1 (story 009): Create edge with '????' label
    createEdge({
      arrow_uuid: edgeId,
      type_name: 'generic_arrow',
      source_concept_uuid: sourceId,
      target_concept_uuid: targetId,
      label_forward: '????',
      label_backward: '',
      flipped_direction: false,
      description: '',
    });

    // AC-2 (story 009): Edge label enters inline edit mode with "????" selected
    setTimeout(() => {
      setEditingEdgeId(edgeId);
    }, 120);
  }, [createEdge, edgesMap]);

  // Double-click on an edge label → enter inline edge label editing (AC-1)
  const onEdgeDoubleClick = useCallback((_event, edge) => {
    setEditingEdgeId(edge.id);
  }, []);

  // Double-click on a node → rename it, clear the multi-selection, and leave the
  // wiki untouched (#17). A rename must never navigate/open the wiki, so we both
  // cancel a still-pending CCN timer AND undo a CCN this double-click's own first
  // click may have already opened (when the click gap exceeds DOUBLE_CLICK_DELAY).
  const onNodeDoubleClick = useCallback((_event, node) => {
    const nodeId = String(node.id);

    // 1) Fast double-click: the first click's CCN timer is still pending. Cancel
    //    it so the wiki never opens. (No revert needed — the CCN never changed.)
    const timerWasPending = pendingSelectionTimerRef.current != null;
    if (timerWasPending) {
      clearTimeout(pendingSelectionTimerRef.current);
      pendingSelectionTimerRef.current = null;
      pendingSelectionRef.current = null;
    }

    // 2) Block any imminent CCN activation triggered by this double-click's clicks
    //    (e.g. the trailing select change after we clear the selection below).
    suppressCcnUntilRef.current = Date.now() + 600;
    suppressedCcnNodeIdRef.current = nodeId;

    // 3) Slow double-click: the first click's CCN timer already fired and opened
    //    THIS node's wiki before we got here. A rename must not navigate, so undo
    //    that focus change — restore the previously-focused node, or close the
    //    panel if nothing was focused before.
    //    Crucially this must only fire when the wiki was opened by *this*
    //    double-click's own first click, not by an earlier independent click on
    //    the same node (e.g. click A → read its wiki → later double-click A to
    //    rename). We gate on the CCN having been committed at/after the first
    //    click of the current double-click sequence (prevNodeDownAtRef).
    const justOpenedThisNode =
      !timerWasPending &&
      lastActivatedNodeIdRef.current === nodeId &&
      ccnActivatedAtRef.current >= prevNodeDownAtRef.current;
    if (justOpenedThisNode) {
      const ccnBefore = ccnBeforePendingRef.current;
      if (ccnBefore && String(ccnBefore.id) !== nodeId) {
        setSelectedNode(ccnBefore); // restore the previously-focused node
      } else if (!ccnBefore) {
        clearCcnRef.current?.({ clearNodeSelection: false }); // no focus before
      }
      // Undo the timer's centering animation so the camera stays put.
      if (viewportBeforePendingRef.current) {
        setViewport(viewportBeforePendingRef.current, { duration: 0 });
      }
      lastActivatedNodeIdRef.current = null; // consume so it can't re-trigger
    }

    // 4) Undo the multi-selection so only the rename remains.
    setNodes((ns) =>
      ns.some((n) => n.selected) ? ns.map((n) => ({ ...n, selected: false })) : ns
    );

    // 5) Enter inline rename on the double-clicked node.
    window.dispatchEvent(
      new CustomEvent('graph:rename-node', { detail: { nodeId: node.id } })
    );
  }, [setNodes, setViewport]);

  // Clean up pending selection timer on unmount
  useEffect(() => {
    return () => {
      if (pendingSelectionTimerRef.current) {
        clearTimeout(pendingSelectionTimerRef.current);
      }
    };
  }, []);

  // Keep a synchronous mirror of the CCN so click/double-click handlers can read
  // the current focus without going through a stale render closure.
  useEffect(() => {
    selectedNodeRef.current = selectedNode;
  }, [selectedNode]);

  // Track the last two node pointer-downs (#17): lets onNodeDoubleClick tell a
  // "double-click to rename" sequence apart from an earlier independent click
  // that opened a wiki, so the slow-double-click revert never targets a stale CCN.
  useEffect(() => {
    const onPointerDown = (e) => {
      const t = e.target;
      if (!(t instanceof Element) || !t.closest('.react-flow__node')) return;
      prevNodeDownAtRef.current = lastNodeDownAtRef.current;
      lastNodeDownAtRef.current = Date.now();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, []);

  // Stable callbacks for InlineEdgeLabelInput (avoids re-render on every App render)
  const handleEdgeLabelClose = useCallback(() => {
    setEditingEdgeId(null);
    setCompoundCreationNodeId(null);
  }, []);

  const handleEdgeLabelTabComplete = useCallback(() => {
    setCompoundCreationNodeId(null);
  }, []);

  // Listen for programmatic edge-label-edit events (AC-9, used by stories 009/010/013)
  useEffect(() => {
    const handleEditEdgeLabel = (e) => {
      if (e.detail?.edgeId) {
        setEditingEdgeId(String(e.detail.edgeId));
      }
    };
    window.addEventListener('graph:edit-edge-label', handleEditEdgeLabel);
    return () => window.removeEventListener('graph:edit-edge-label', handleEditEdgeLabel);
  }, []);

  // Helper: create a UFC node immediately and return its UUID.
  // Used by both double-click-canvas and context-menu "Add Concept".
  const createImmediateUfcNode = useCallback((flowPos) => {
    const conceptUuid = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `entity-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

    createEntity({
      concept_uuid: conceptUuid,
      type_name: 'unidentified_flying_concept',
      label: '????',
      description: '',
      position_x: flowPos.x,
      position_y: flowPos.y,
      has_wiki: false,
      is_unplaced: false,
    });

    return conceptUuid;
  }, [createEntity]);

  const initializeSubsetField = useCallback((entityId, typeName) => {
    if (!graphSubset.fieldName || typeName === 'unidentified_flying_concept') return;
    const initialValues = graphSubset.assignedValues.length === 1
      ? [graphSubset.assignedValues[0]]
      : [];
    updateEntityField(String(entityId), graphSubset.fieldName, initialValues);
  }, [graphSubset.assignedValues, graphSubset.fieldName, updateEntityField]);

  // Double-click on empty canvas → create UFC node immediately, then open TSM
  const onPaneDoubleClick = useCallback((event) => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    // Only trigger when clicking the pane background, not nodes/edges
    const target = event.target;
    if (!target.classList?.contains('react-flow__pane')) return;

    const screenX = event.clientX;
    const screenY = event.clientY;
    // Convert screen coords to flow coords for the node position
    const flowPos = screenToFlowPosition({ x: screenX, y: screenY });

    // Create a UFC node immediately so the user sees it appear below the TSM.
    // Offset: a bit left and above the click point so the TSM sits over the node.
    const nodePos = { x: flowPos.x - 30, y: flowPos.y - 20 };
    const nodeId = createImmediateUfcNode(nodePos);

    tsmFlowPositionRef.current = nodePos;
    tsmPendingNodeRef.current = nodeId;
    setTsmPosition({ x: screenX, y: screenY });
    setTsmMode('creation');
    setTsmCurrentTypeName('unidentified_flying_concept');
    setTsmOpen(true);
  }, [screenToFlowPosition, createImmediateUfcNode]);

  // TSM: user picked a type → update existing pending node or create new
  const handleTsmSelect = useCallback((typeName) => {
    console.log('[tsm] handleTsmSelect', {
      typeName,
      mode: tsmMode,
      pendingNodeId: tsmPendingNodeRef.current,
      changeTypeNodeId: tsmChangeTypeNodeIdRef.current,
      hasEdgeCreationContext: Boolean(tsmEdgeCreationContextRef.current),
    });

    setTsmOpen(false);

    const changeTypeNodeId = tsmChangeTypeNodeIdRef.current;
    if (tsmMode === 'change-type') {
      tsmChangeTypeNodeIdRef.current = null;
      tsmFlowPositionRef.current = null;
      tsmPendingNodeRef.current = null;
      tsmEdgeCreationContextRef.current = null;

      if (!changeTypeNodeId) {
        console.warn('[tsm] change-type selection without target node', {
          typeName,
        });
        return;
      }

      console.log('[tsm] applying type change', {
        nodeId: changeTypeNodeId,
        typeName,
      });
      updateEntityField(String(changeTypeNodeId), 'type_name', typeName);
      const changingEntity = entities.find(
        (entity) => String(entity.concept_uuid) === String(changeTypeNodeId),
      );
      if (graphSubset.fieldName && changingEntity?.[graphSubset.fieldName] === undefined) {
        initializeSubsetField(changeTypeNodeId, typeName);
      }
      return;
    }

    // --- Story 010: edge creation via drop-on-empty-canvas ---
    // The UFC node + edge were already created in onConnectEnd; here we just
    // update the node's type (if a concrete type was chosen) and start editing.
    const edgeCreationContext = tsmEdgeCreationContextRef.current;
    if (edgeCreationContext) {
      tsmEdgeCreationContextRef.current = null;

      const { sourceNodeId, dropFlowPosition, pendingNodeId, pendingEdgeId } = edgeCreationContext;

      // Update the pre-created UFC node's type if a concrete type was selected
      if (typeName !== 'unidentified_flying_concept') {
        updateEntityField(pendingNodeId, 'type_name', typeName);
        initializeSubsetField(pendingNodeId, typeName);
      }

      // Expose for E2E / debugging
      if (typeof window !== 'undefined') {
        window.__lastTsmSelection = {
          typeName,
          conceptUuid: pendingNodeId,
          edgeUuid: pendingEdgeId,
          sourceNodeId,
          position: dropFlowPosition,
          at: Date.now(),
        };
      }

      // AC-4 (story 010): Set compound creation node so Tab in the edge label
      // will move focus to this node's title
      setCompoundCreationNodeId(pendingNodeId);

      // AC-3 (story 010): Focus on edge label first (in inline edit mode)
      setTimeout(() => {
        setEditingEdgeId(pendingEdgeId);
      }, 150);

      return;
    }

    // --- Existing flow: node creation (double-click canvas / context menu) ---
    const pendingNodeId = tsmPendingNodeRef.current;

    if (pendingNodeId) {
      // A UFC node was already created — update its type
      if (typeName !== 'unidentified_flying_concept') {
        updateEntityField(pendingNodeId, 'type_name', typeName);
        initializeSubsetField(pendingNodeId, typeName);
      }

      // Expose for E2E / debugging
      if (typeof window !== 'undefined') {
        const flowPos = tsmFlowPositionRef.current ?? { x: 0, y: 0 };
        window.__lastTsmSelection = { typeName, conceptUuid: pendingNodeId, position: flowPos, at: Date.now() };
      }

      // AC-3: Trigger inline edit mode so the user can type over "????"
      setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent('graph:rename-node', { detail: { nodeId: pendingNodeId } }),
        );
      }, 120);

      tsmPendingNodeRef.current = null;
      tsmFlowPositionRef.current = null;
    } else {
      // Fallback: no pending node (shouldn't normally happen but be safe)
      const flowPos = tsmFlowPositionRef.current ?? { x: 0, y: 0 };
      const conceptUuid = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `entity-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

      createEntity({
        concept_uuid: conceptUuid,
        type_name: typeName,
        label: '????',
        description: '',
        position_x: flowPos.x,
        position_y: flowPos.y,
        has_wiki: false,
        is_unplaced: false,
        ...(graphSubset.fieldName && typeName !== 'unidentified_flying_concept'
          ? { [graphSubset.fieldName]: graphSubset.assignedValues.length === 1 ? [graphSubset.assignedValues[0]] : [] }
          : {}),
      });

      if (typeof window !== 'undefined') {
        window.__lastTsmSelection = { typeName, conceptUuid, position: flowPos, at: Date.now() };
      }

      setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent('graph:rename-node', { detail: { nodeId: conceptUuid } }),
        );
      }, 120);

      tsmFlowPositionRef.current = null;
    }
  }, [createEntity, entities, graphSubset.assignedValues, graphSubset.fieldName, initializeSubsetField, tsmMode, updateEntityField]);

  // TSM: cancelled (change-type mode only)
  const handleTsmCancel = useCallback(() => {
    console.log('[tsm] handleTsmCancel', {
      mode: tsmMode,
      pendingNodeId: tsmPendingNodeRef.current,
      changeTypeNodeId: tsmChangeTypeNodeIdRef.current,
      hasEdgeCreationContext: Boolean(tsmEdgeCreationContextRef.current),
    });
    setTsmOpen(false);
    tsmChangeTypeNodeIdRef.current = null;
    tsmPendingNodeRef.current = null;
    tsmFlowPositionRef.current = null;
    tsmEdgeCreationContextRef.current = null;
  }, [tsmMode]);

  // Story 009/010: Track the source node when a handle drag begins.
  // Also suppress CCN selection during handle drag (US-009 AC-3: self-edge
  // attempt should not make the node become CCN).
  const onConnectStart = useCallback((_event, { nodeId }) => {
    connectingNodeIdRef.current = nodeId;
    connectionMadeRef.current = false;
    // Suppress CCN selection for 500ms after a handle drag starts
    suppressCcnUntilRef.current = Date.now() + 500;
    suppressedCcnNodeIdRef.current = null;
    // Cancel any pending CCN selection that the mousedown might have triggered
    if (pendingSelectionTimerRef.current) {
      clearTimeout(pendingSelectionTimerRef.current);
      pendingSelectionTimerRef.current = null;
      pendingSelectionRef.current = null;
    }
  }, []);

  // Story 010: When a handle drag ends, check if it was dropped on empty canvas
  const onConnectEnd = useCallback((event) => {
    const clientX = event?.clientX ?? event?.changedTouches?.[0]?.clientX ?? 0;
    const clientY = event?.clientY ?? event?.changedTouches?.[0]?.clientY ?? 0;

    // Expose for E2E / debugging
    if (typeof window !== 'undefined') {
      window.__lastConnectEnd = { x: clientX, y: clientY, at: Date.now() };
    }

    // If onConnect already fired, a valid connection was made — nothing more to do
    if (connectionMadeRef.current) {
      connectionMadeRef.current = false;
      connectingNodeIdRef.current = null;
      return;
    }

    const sourceNodeId = connectingNodeIdRef.current;
    connectingNodeIdRef.current = null;
    connectionMadeRef.current = false;
    // Extend CCN suppression past the post-drag click event
    suppressCcnUntilRef.current = Date.now() + 400;
    suppressedCcnNodeIdRef.current = null;

    if (!sourceNodeId) return;

    // Check if the drop landed on a node via:
    // 1. Direct DOM target check (the event target is inside an RF node)
    // 2. Hit-test: any .react-flow__node under the mouse at the drop position
    //    (covers the case where React Flow's connection overlay captures the event
    //    even though the mouse is visually on top of a node — e.g. quick clicks)
    const targetNodeEl =
      event?.target?.closest?.('.react-flow__node') ??
      document
        .elementsFromPoint(clientX, clientY)
        .find((el) => el.closest?.('.react-flow__node'))
        ?.closest?.('.react-flow__node');

    if (targetNodeEl) {
      // --- Story 009: Drop on existing node → create edge to that node ---
      const targetNodeId = targetNodeEl.getAttribute('data-id');
      if (!targetNodeId) return;

      const sourceId = String(sourceNodeId);
      const targetId = String(targetNodeId);

      // AC-3 (story 009): Self-edge prevented
      if (sourceId === targetId) return;

      // AC-4 (story 009): Duplicate edge prevented — check both directions
      if (edgesMap) {
        for (const [, edge] of edgesMap.entries()) {
          const eSrc = String(edge?.source_concept_uuid ?? '');
          const eTgt = String(edge?.target_concept_uuid ?? '');
          if (
            (eSrc === sourceId && eTgt === targetId) ||
            (eSrc === targetId && eTgt === sourceId)
          ) {
            return; // silently reject duplicate
          }
        }
      }

      const edgeId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `edge-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

      // AC-1 (story 009): Create edge with '????' label
      createEdge({
        arrow_uuid: edgeId,
        type_name: 'generic_arrow',
        source_concept_uuid: sourceId,
        target_concept_uuid: targetId,
        label_forward: '????',
        label_backward: '',
        flipped_direction: false,
        description: '',
      });

      // AC-2 (story 009): Edge label enters inline edit mode with "????" selected
      setTimeout(() => {
        setEditingEdgeId(edgeId);
      }, 120);

      return;
    }

    // AC-1 (story 010): Drop on empty canvas → show TSM at drop position.
    const flowPos = screenToFlowPosition({ x: clientX, y: clientY });

    // Create a UFC node + edge immediately (visible under the TSM), same pattern
    // as double-click-canvas which creates a UFC node before the TSM opens.
    const nodePos = { x: flowPos.x - 30, y: flowPos.y - 20 };

    const nodeId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `entity-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
    const edgeId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `edge-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

    createEntityAndEdge(
      {
        concept_uuid: nodeId,
        type_name: 'unidentified_flying_concept',
        label: '????',
        description: '',
        position_x: nodePos.x,
        position_y: nodePos.y,
        has_wiki: false,
        is_unplaced: false,
      },
      {
        arrow_uuid: edgeId,
        type_name: 'generic_arrow',
        source_concept_uuid: String(sourceNodeId),
        target_concept_uuid: nodeId,
        label_forward: '????',
        label_backward: '',
        flipped_direction: false,
        description: '',
      },
    );

    // Store the edge creation context for handleTsmSelect (with pre-created IDs)
    tsmEdgeCreationContextRef.current = {
      sourceNodeId: String(sourceNodeId),
      dropFlowPosition: nodePos,
      pendingNodeId: nodeId,
      pendingEdgeId: edgeId,
    };
    // Clear node-creation refs so they don't interfere
    tsmPendingNodeRef.current = null;
    tsmFlowPositionRef.current = null;

    // Delay TSM opening so that: (1) the mouseup event from the handle drag is
    // fully processed before the Radix Popover mounts (prevents auto-close), and
    // (2) React has time to render the newly created UFC node (via Y.js → Jotai
    // → entities → useEffect → setNodes) before the TSM overlay covers it.
    setTimeout(() => {
      setTsmPosition({ x: clientX, y: clientY });
      setTsmMode('creation');
      setTsmCurrentTypeName('unidentified_flying_concept');
      setTsmOpen(true);
    }, 80);
  }, [screenToFlowPosition, createEntityAndEdge, createEdge, edgesMap]);

  // Prevent self-connections (same source and target node).
  const isValidConnection = useCallback((connection) => {
    return connection.source !== connection.target;
  }, []);

  // Track when dragging starts
  const onNodeDragStart = useCallback((event, node) => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    console.log('[Drag] start', {
      id: node.id,
      position: node.position,
      eventType: event?.type,
    });
    setDraggingNodeId(node.id);
  }, []);

  // Track drag progress locally (avoid Y.js writes on every mouse move)
  const onNodeDrag = useCallback((event, node) => {
    console.log('[Drag] move', {
      id: node.id,
      position: node.position,
      eventType: event?.type,
    });
    if (typeof window !== 'undefined') {
      window.__lastDragUpdate = {
        id: String(node.id),
        position: node.position,
        at: Date.now(),
      };
    }
  }, []);

  // Track when dragging stops - sync position to Y.js
  const onNodeDragStop = useCallback((event, node) => {
    console.log('[Drag] stop', {
      id: node.id,
      position: node.position,
      eventType: event?.type,
    });
    setDraggingNodeId(null);

    // Batch move (#17 AC-9/15): when the dragged node is part of a multi-
    // selection, React Flow moves every selected node together. Persist the
    // final position of ALL moved nodes to Y.js, not just the one under the
    // cursor. Read fresh positions from the store so we never write stale
    // closure state. A solo drag (no selection) falls back to the dragged node.
    const liveNodes = getNodes();
    const draggedLive = liveNodes.find((n) => n.id === node.id);
    // React Flow only moves the whole selection when the dragged node is itself
    // part of it; dragging an unselected node moves only that node. Persist
    // accordingly so we never write stationary (selected-but-not-moved) nodes.
    const draggedIsSelected = !!draggedLive?.selected;
    const movedNodes = draggedIsSelected
      ? liveNodes.filter((n) => n.selected)
      : [draggedLive ?? node];
    const nodesToPersist = movedNodes.length > 0 ? movedNodes : [draggedLive ?? node];

    nodesToPersist.forEach((n) => {
      if (n?.position) {
        updateEntityPosition(n.id, n.position);
      }
    });

    // Expose for E2E verification (the node actually under the cursor).
    if (typeof window !== 'undefined') {
      const exposed = draggedLive ?? node;
      window.__lastDragUpdate = {
        id: String(exposed.id),
        position: exposed.position,
        at: Date.now(),
      };
    }
  }, [getNodes, updateEntityPosition]);

  // Issue #99: dynamic zoom-out limit. Recomputes from the CURRENT `nodes`
  // array (positions + `measured` dimensions — real rendered footprint, not
  // the fixed 160×80 assumption used elsewhere for layout math) and the
  // measured React Flow pane size, so it reacts to node creation/deletion,
  // layout completion, node-size changes, graph switching, and viewport
  // resize (window resize / wiki panel resize-open-close, via
  // `graphViewportSize`). See `getDynamicMinZoom` for the fit-fraction
  // formula and the small-graph-ceiling judgment call.
  const dynamicMinZoom = useMemo(() => {
    const bounds = getNodesFlowBounds(nodes);
    return getDynamicMinZoom({
      bounds,
      viewportWidth: graphViewportSize.width,
      viewportHeight: graphViewportSize.height,
      defaultMinZoom: DEFAULT_MIN_ZOOM,
    });
  }, [nodes, graphViewportSize.width, graphViewportSize.height]);

  const panTranslateExtent = useMemo(() => getPanTranslateExtent({
    bounds: getNodesFlowBounds(nodes),
    viewportWidth: graphViewportSize.width,
    viewportHeight: graphViewportSize.height,
    zoom: viewportZoom,
  }), [nodes, graphViewportSize.height, graphViewportSize.width, viewportZoom]);

  const handleViewportMove = useCallback((_event, viewport) => {
    setViewportZoom((currentZoom) => (
      Math.abs(currentZoom - viewport.zoom) < 0.000001 ? currentZoom : viewport.zoom
    ));
  }, []);

  // Expose for E2E assertions (mirrors the __layoutMetrics / __lastDragUpdate
  // pattern already used elsewhere in this file).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.__zoomMetrics = {
      minZoom: dynamicMinZoom,
      viewportWidth: graphViewportSize.width,
      viewportHeight: graphViewportSize.height,
      bounds: getNodesFlowBounds(nodes),
    };
  }, [dynamicMinZoom, graphViewportSize.width, graphViewportSize.height, nodes]);

  const handleFcoseLayout = useCallback((options = {}) => {
    const source = options.source ?? 'manual';
    const startUpdates = {
      lastLayoutSource: source,
    };

    if (source === 'auto-seeded') {
      startUpdates.autoFcoseStartedAt = Date.now();
      startUpdates.autoFcoseCompletedAt = null;
    }

    updateLayoutMetrics(startUpdates);

    applyFcosePositions({
      source,
      randomize: options.randomize,
      onComplete: ({ finalPositions }) => {
        const completionUpdates = {
          lastLayoutCompletedSource: source,
          nodeCount: finalPositions.length,
        };

        if (source === 'auto-seeded') {
          completionUpdates.autoFcoseCompletedAt = Date.now();
        }

        updateLayoutMetrics(completionUpdates);
        options.onComplete?.({ finalPositions, source });
      },
    });
  }, [applyFcosePositions, updateLayoutMetrics]);

  useEffect(() => {
    const claimKey = 'auto-seeded-layout';
    const existingClaim = ydoc?.getMap('layoutMeta').get(claimKey);
    const hasStoredLayout = hasCompleteStoredLayout(entities, existingClaim);
    const allNodesMeasured = !schemaLoading && nodes.length > 0 && nodes.every((node) => (
      node.data?.subtitleSchemaKey === subtitleSchemaKey
      && node.data?.subtitleMeasurementKey === subtitleMeasurementKeysById.get(String(node.id))
      && Number(node.measured?.width) > 0
      && Number(node.measured?.height) > 0
    ));

    if (
      hasAutoSeededLayoutRunRef.current
      || !isSeededWorkspace
      || !isSynced
      || isAnimating
      || entities.length === 0
      || nodes.length !== entities.length
      || !allNodesMeasured
      || hasStoredLayout
      || !ydoc
      || typeof window === 'undefined'
    ) {
      return undefined;
    }

    const layoutMeta = ydoc.getMap('layoutMeta');
    const now = Date.now();
    const isStaleClaim = existingClaim?.status === 'running'
      && now - Number(existingClaim?.startedAt ?? 0) > 15000;

    if (existingClaim && !isStaleClaim) {
      console.log('[FlowContent] auto-seeded layout skipped', {
        ydocClientId: ydoc.clientID,
        reason: 'layout-already-claimed',
        claim: existingClaim,
      });
      return undefined;
    }

    layoutMeta.set(claimKey, {
      status: 'running',
      clientId: ydoc.clientID,
      startedAt: now,
    });

    // Measurements are already current at this point. Start synchronously with
    // the Y.js claim so a later freshness/render update cannot cancel the only
    // scheduled run while leaving a permanent `running` claim behind.
    hasAutoSeededLayoutRunRef.current = true;
    handleFcoseLayout({
      source: 'auto-seeded',
      // Seeded entities all start at position (0,0). fcose needs randomized
      // initial positions to break that symmetry — with randomize:false it
      // cannot separate identical points and collapses every node onto the
      // y=x diagonal (heavy overlap). There are no meaningful starting
      // positions to preserve here, so randomizing is strictly better.
      randomize: true,
      onComplete: () => {
        layoutMeta.set(claimKey, {
          status: 'complete',
          clientId: ydoc.clientID,
          completedAt: Date.now(),
        });
      },
    });
    return undefined;
  }, [
    entities,
    handleFcoseLayout,
    isAnimating,
    isSeededWorkspace,
    isSynced,
    nodes,
    schemaLoading,
    subtitleMeasurementKeysById,
    subtitleSchemaKey,
    ydoc,
  ]);

  const clearCcn = useCallback(({ clearNodeSelection = true } = {}) => {
    // Keep the reconciliation baselines in lockstep with imperative clears.
    // Otherwise Back to the just-cleared node route can look like "no route
    // transition" to URL→CCN and leave the panel closed.
    prevCcnIdRef.current = null;
    prevRouteIdRef.current = null;
    hasAppliedInitialRouteRef.current = true;
    if (routeTeamSlug) navigate(`/kb/${encodeURIComponent(routeTeamSlug)}`);
    setSelectedNode(null);
    if (clearNodeSelection) {
      setNodes((curr) => (curr.some((n) => n.selected) ? curr.map((n) => ({ ...n, selected: false })) : curr));
    }
  }, [routeTeamSlug, navigate, setNodes]);

  // Expose clearCcn to earlier callbacks (onNodeDoubleClick) via a ref to dodge
  // the temporal-dead-zone on this `const` declared after them.
  useEffect(() => {
    clearCcnRef.current = clearCcn;
  }, [clearCcn]);

  // #32: open the "delete concept?" dialog and wait for the user's choice.
  // Resolves true (confirmed) or false (cancelled). Shared by the Backspace/
  // Delete path (onBeforeDelete) and the context-menu delete handler so both
  // ask for the same confirmation.
  const confirmNodeDeletion = useCallback((count) => {
    // #32 follow-up: the user opted out — delete straight away, no dialog.
    if (skipDeleteConfirmRef.current) return Promise.resolve(true);
    // Non-re-entrant: React Flow processes Backspace even while a Radix dialog
    // button is focused (a <button> is not an input/contenteditable), so a
    // second delete can fire mid-confirmation. Ignoring it keeps the first
    // request's target intact and avoids leaking the pending resolver — without
    // this, a context-menu delete of X followed by Backspace (CCN Y selected)
    // could resolve against Y and delete the wrong node.
    if (deleteConfirmResolveRef.current) return Promise.resolve(false);
    return new Promise((resolve) => {
      deleteConfirmResolveRef.current = resolve;
      setDontAskAgain(false); // start each confirmation with the box unchecked
      setDeleteConfirm({ open: true, count });
    });
  }, []);

  // Settle the pending confirmation promise and close the dialog. Safe to call
  // multiple times (e.g. button click followed by onOpenChange) — the resolver
  // is consumed once.
  const resolveDeleteConfirm = useCallback((confirmed) => {
    const resolve = deleteConfirmResolveRef.current;
    deleteConfirmResolveRef.current = null;
    setDeleteConfirm({ open: false, count: 0 });
    if (resolve) resolve(confirmed);
  }, []);

  // Confirm handler for the dialog's "Delete" button: persist the opt-out
  // first (if checked) so future deletions skip the dialog, then proceed.
  const handleConfirmDelete = useCallback(() => {
    if (dontAskAgain) {
      setSkipDeleteConfirm(true);
    }
    resolveDeleteConfirm(true);
  }, [dontAskAgain, setSkipDeleteConfirm, resolveDeleteConfirm]);

  // Re-enable the delete confirmation (undo "don't ask again"). Surfaced in the
  // user menu only while the opt-out is active.
  const handleReenableDeleteConfirm = useCallback(() => {
    setSkipDeleteConfirm(false);
  }, [setSkipDeleteConfirm]);

  // Persist selected concepts before React Flow mutates its local node state.
  // Waiting until onNodesDelete can race the controlled-node reconstruction,
  // which may reintroduce the entity before the Y.js observer clears Jotai.
  const onBeforeDelete = useCallback(
    async ({ nodes: nodesToDelete }) => {
      if (!nodesToDelete || nodesToDelete.length === 0) return true;
      const confirmed = await confirmNodeDeletion(nodesToDelete.length);
      if (!confirmed) return false;
      deleteEntities(nodesToDelete.map((node) => String(node.id)));
      return true;
    },
    [confirmNodeDeletion, deleteEntities],
  );

  // #35: persist Backspace/Delete node removals to Y.js. React Flow only mutates
  // local React state for node removals (onNodesChange), so without this the
  // entity stays in the Y.js maps and the node reappears after a refresh.
  // #32: also close the wiki/DetailPanel and clear the route when the deleted
  // set contains the currently central node.
  const onNodesDelete = useCallback(
    (deleted) => {
      if (!deleted || deleted.length === 0) return;
      const deletedIds = deleted.map((n) => String(n.id));
      // A node may be deleted while its CCN-activation timer is still pending;
      // cancel it so the timer cannot select a node that no longer exists.
      if (pendingSelectionTimerRef.current) {
        clearTimeout(pendingSelectionTimerRef.current);
        pendingSelectionTimerRef.current = null;
        pendingSelectionRef.current = null;
      }
      if (selectedNode && deletedIds.includes(String(selectedNode.id))) {
        clearCcn();
      }
      // Persist entity removal (cascade-deletes connected edges in one Y.js
      // transaction). Idempotent w.r.t. the edge 'remove' changes React Flow
      // also emits for the same cascade.
      deleteEntities(deletedIds);
    },
    [selectedNode, clearCcn, deleteEntities],
  );

  const handleClosePanel = useCallback(() => {
    // Closing the panel clears the CCN; navigate imperatively so it is its own
    // history entry and the route flushes (see onPaneClick). AC-4.
    clearCcn();
  }, [clearCcn]);

  // --- Context menu action handlers ---

  const onPaneContextMenu = useCallback((event) => {
    if (event.ctrlKey) {
      contextMenuOpenRef.current = false;
      setContextMenu(null);
      return;
    }
    event.preventDefault();
    contextMenuOpenRef.current = true;
    const flowPos = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    setContextMenu({
      type: 'canvas',
      position: { x: event.clientX, y: event.clientY },
      flowPosition: flowPos,
    });
  }, [screenToFlowPosition]);

  const onNodeContextMenu = useCallback((event, node) => {
    if (event.ctrlKey) {
      contextMenuOpenRef.current = false;
      setContextMenu(null);
      return;
    }
    event.preventDefault();
    contextMenuOpenRef.current = true;
    // Cancel any pending CCN selection triggered by this right-click
    if (pendingSelectionTimerRef.current) {
      clearTimeout(pendingSelectionTimerRef.current);
      pendingSelectionTimerRef.current = null;
      pendingSelectionRef.current = null;
    }
    setContextMenu({
      type: 'node',
      position: { x: event.clientX, y: event.clientY },
      nodeId: node.id,
    });
  }, []);

  const onEdgeContextMenu = useCallback((event, edge) => {
    if (event.ctrlKey) {
      contextMenuOpenRef.current = false;
      setContextMenu(null);
      return;
    }
    event.preventDefault();
    contextMenuOpenRef.current = true;
    setContextMenu({
      type: 'edge',
      position: { x: event.clientX, y: event.clientY },
      edgeId: edge.id,
    });
  }, []);

  const closeContextMenu = useCallback(() => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
  }, []);

  // Canvas context menu → "Deselect N concepts" (#17 AC-6). Clears the selection
  // (not the CCN) and closes the menu.
  const handleContextDeselectAll = useCallback(() => {
    deselectAllNodes();
    closeContextMenu();
  }, [deselectAllNodes, closeContextMenu]);

  // --- Command layer: dispatch function for executing commands ---
  const { dispatch } = useCommandDispatch({
    selectedNode,
    nodes,
    edges: normalizedGraphEdges,
    editingEdgeId,
    contextMenuOpen: Boolean(contextMenu),
    tsmOpen,
    detailPanelWidth,
    schema,
    deleteEntity,
    deleteEntities,
    deleteEdge,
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
    handleFcoseLayout,
  });

  // --- Context menu action handlers (delegating to command layer) ---

  // Fit Map — dispatch through command layer for structural separation
  const handleContextFitMap = useCallback(() => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    dispatch(CMD_VIEW_FIT_MAP);
  }, [dispatch]);

  // Zoom to 100% — dispatch through command layer
  const handleContextZoomTo100 = useCallback(() => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    dispatch(CMD_VIEW_ZOOM_TO_100);
  }, [dispatch]);

  // Context menu → Add Concept: create UFC node immediately, then open TSM
  // (Not migrated to command layer — involves complex TSM interaction state)
  const handleContextAddNode = useCallback((flowPosition) => {
    // Capture screen-space position from the context menu before closing it
    const screenPos = contextMenu?.position ?? { x: 0, y: 0 };
    contextMenuOpenRef.current = false;
    setContextMenu(null);

    // Create UFC node immediately (same offset as double-click)
    const nodePos = { x: flowPosition.x - 30, y: flowPosition.y - 20 };
    const nodeId = createImmediateUfcNode(nodePos);

    tsmFlowPositionRef.current = nodePos;
    tsmPendingNodeRef.current = nodeId;
    setTsmPosition(screenPos);
    setTsmMode('creation');
    setTsmCurrentTypeName('unidentified_flying_concept');
    setTsmOpen(true);
  }, [contextMenu, createImmediateUfcNode]);

  const handleContextEditTitle = useCallback((nodeId) => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    dispatch(CMD_NODE_START_RENAME, { nodeId });
  }, [dispatch]);

  // Change Type — not migrated to command layer (involves TSM interaction state)
  const handleContextChangeType = useCallback((nodeId) => {
    const screenPos = contextMenu?.position ?? { x: 0, y: 0 };
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    tsmChangeTypeNodeIdRef.current = String(nodeId);
    tsmPendingNodeRef.current = null;
    tsmFlowPositionRef.current = null;
    tsmEdgeCreationContextRef.current = null;
    const targetNode = nodes.find(n => String(n.id) === String(nodeId));
    setTsmCurrentTypeName(targetNode?.data?.entityType ?? 'unidentified_flying_concept');
    setTsmPosition(screenPos);
    setTsmMode('change-type');
    setTsmOpen(true);
    console.log('[context-menu] Change Type requested', {
      nodeId: String(nodeId),
      screenPos,
      tsmOpen: true,
      tsmMode: 'change-type',
    });
  }, [contextMenu, nodes]);

  const handleContextDeleteNode = useCallback(async (nodeId) => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    // Cancel any pending CCN selection timer
    if (pendingSelectionTimerRef.current) {
      clearTimeout(pendingSelectionTimerRef.current);
      pendingSelectionTimerRef.current = null;
      pendingSelectionRef.current = null;
    }
    // #32: confirm before deleting (same dialog as the Backspace/Delete path).
    const confirmed = await confirmNodeDeletion(1);
    if (!confirmed) return;
    // Delegate to command layer (handles CCN clearing + cascade deletion)
    dispatch(CMD_NODE_DELETE, { nodeId });
  }, [dispatch, confirmNodeDeletion]);

  // Delete/Backspace with nothing selected removes the focused concept (#18
  // AC-2). React Flow's built-in delete only takes nodes carrying `selected`,
  // so after an Escape-deselect the still-open wiki's concept had no keyboard
  // route to deletion. Same confirmation and command as the context menu.
  useEffect(() => {
    const onDeleteKey = async (e) => {
      if (e.key !== 'Backspace' && e.key !== 'Delete') return;
      // No `defaultPrevented` guard here: React Flow's own key watcher already
      // calls preventDefault on every canvas Backspace (to stop the browser
      // navigating back), so it says nothing about whether anything was deleted.
      // AC-3: inside a text field the key edits text, never a concept.
      if (keyTargetKind(e) !== 'canvas') return;
      // A multi-selection is React Flow's own path; don't delete twice.
      if (getNodes().some((n) => n.selected)) return;
      const ccn = selectedNodeRef.current;
      if (!ccn) return;
      // The deferred CCN timer must not resurrect a node we are deleting.
      if (pendingSelectionTimerRef.current) {
        clearTimeout(pendingSelectionTimerRef.current);
        pendingSelectionTimerRef.current = null;
        pendingSelectionRef.current = null;
      }
      const confirmed = await confirmNodeDeletion(1);
      if (!confirmed) return;
      dispatch(CMD_NODE_DELETE, { nodeId: ccn.id });
    };
    window.addEventListener('keydown', onDeleteKey);
    return () => window.removeEventListener('keydown', onDeleteKey);
  }, [getNodes, confirmNodeDeletion, dispatch]);

  const handleContextEditLabel = useCallback((edgeId) => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    dispatch(CMD_EDGE_START_EDIT_LABEL, { edgeId });
  }, [dispatch]);

  const handleContextFlipDirection = useCallback((edgeId) => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    dispatch(CMD_EDGE_FLIP_DIRECTION, { edgeId });
  }, [dispatch]);

  const handleContextDeleteEdge = useCallback((edgeId) => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    dispatch(CMD_EDGE_DELETE, { edgeId });
  }, [dispatch]);

  // Handle wiki link clicks - select node by stable UUID first, title fallback.
  // Accepts either a plain title string (legacy/external links) or a
  // { targetId, target } payload from wiki links (UUID-targeting, D-7 Option C).
  const handleWikiLinkClick = useCallback((payload) => {
    const targetId = typeof payload === 'object' && payload !== null ? payload.targetId : null;
    const linkText = typeof payload === 'object' && payload !== null ? payload.target : payload;

    // Prefer rename-safe UUID resolution (node id === concept_uuid).
    let targetNode = targetId
      ? nodes.find(node => String(node.id) === String(targetId))
      : null;

    // Fall back to case-insensitive title matching for legacy links.
    if (!targetNode && linkText) {
      targetNode = nodes.find(node => {
        const nodeTitle = getNodeTitle(node);
        return nodeTitle.toLowerCase() === String(linkText).toLowerCase();
      });
    }

    if (targetNode && targetNode.id !== selectedNode?.id) {
      // Programmatically select the node by updating nodes
      setNodes(currentNodes => {
        return currentNodes.map(n => ({
          ...n,
          selected: n.id === targetNode.id
        }));
      });
      // Trigger the selection which will handle viewport animation
      setSelectedNode(targetNode);
      
      const currentViewport = getViewport();
      const windowWidth = window.innerWidth;
      const windowHeight = window.innerHeight;
      
      // Calculate viewport to show selected node and its neighbors
      const newViewport = calculateViewportForSelection(
        targetNode,
        nodes,
        normalizedGraphEdges,
        currentViewport,
        windowWidth,
        windowHeight
      );
      
      setViewport(
        newViewport,
        { duration: 500, easing: (t) => t * (2 - t) }
      );
    }
  }, [nodes, normalizedGraphEdges, selectedNode, getViewport, setViewport, setNodes]);

  // Story 031: select a node as the CCN and animate the viewport to it. Used by
  // the URL→CCN reconciliation (back/forward, deep links) so a routed focus
  // looks identical to a click-driven one.
  const focusNodeId = useCallback((targetNode) => {
    if (!targetNode) return;
    setNodes((curr) => curr.map((n) => ({ ...n, selected: n.id === targetNode.id })));
    setSelectedNode(targetNode);
    const newViewport = calculateViewportForSelection(
      targetNode,
      nodes,
      normalizedGraphEdges,
      getViewport(),
      window.innerWidth,
      window.innerHeight,
    );
    setViewport(newViewport, { duration: 500, easing: (t) => t * (2 - t) });
  }, [nodes, normalizedGraphEdges, getViewport, setViewport]);

  // Story 031 (CCN→URL): when the CCN changes locally (node click, wiki-link
  // navigation) reflect it in the URL so each focus is its own browser-history
  // entry. Acting only on a genuine CCN transition keeps it StrictMode-safe and
  // prevents a mount-time render from clobbering a deep link. Clearing is
  // handled imperatively by the gesture handlers (see below). AC-1.
  useEffect(() => {
    if (!routeTeamSlug) return;
    const ccnId = selectedNode?.id != null ? String(selectedNode.id) : null;
    if (ccnId === prevCcnIdRef.current) return; // no real CCN transition
    prevCcnIdRef.current = ccnId;
    // Clearing the CCN (ccnId === null) is navigated imperatively by the gesture
    // handlers (onPaneClick / handleClosePanel). Issuing that navigate() from
    // here strands React Router's params: when no follow-up render occurs the
    // route context never flushes to the team root, so a subsequent Back becomes
    // a no-op and the previous CCN is not restored. Only mirror *focus* changes.
    if (!ccnId) return;
    const routeId = routeConceptUuid != null ? String(routeConceptUuid) : null;
    if (ccnId === routeId) return; // URL already matches the CCN
    navigate(`/kb/${encodeURIComponent(routeTeamSlug)}/node/${encodeURIComponent(ccnId)}`);
  }, [selectedNode?.id, routeConceptUuid, routeTeamSlug, navigate]);

  // Story 031 (URL→CCN): derive the CCN from the route for browser back/forward,
  // deep-link cold loads, and a graceful fallback when the linked node does not
  // exist. Acting only on a route transition (or the not-yet-applied initial
  // route) avoids fighting the CCN→URL effect above. AC-2, AC-3, AC-6, AC-7.
  useEffect(() => {
    if (!routeTeamSlug) return;
    const routeId = routeConceptUuid != null ? String(routeConceptUuid) : null;
    // Bail when the route did not change and the initial route was already
    // applied (so frequent `nodes` updates do not re-focus).
    if (routeId === prevRouteIdRef.current && hasAppliedInitialRouteRef.current) return;

    const ccnId = selectedNode?.id != null ? String(selectedNode.id) : null;
    if (routeId === ccnId) {
      prevRouteIdRef.current = routeId;
      hasAppliedInitialRouteRef.current = true;
      return;
    }

    if (routeId) {
      const targetNode = nodes.find((n) => String(n.id) === routeId);
      if (targetNode) {
        prevRouteIdRef.current = routeId;
        hasAppliedInitialRouteRef.current = true;
        focusNodeId(targetNode);
      } else if (isSynced && entities.length > 0 && !entities.some((e) => String(e.concept_uuid) === routeId)) {
        // AC-7: the graph is hydrated and the concept genuinely does not exist
        // (checked against the Y.js source data, not the possibly-lagging React
        // Flow `nodes` state). Fall back to the team root without focusing
        // anything and without surfacing an error.
        prevRouteIdRef.current = null;
        hasAppliedInitialRouteRef.current = true;
        setSelectedNode(null);
        navigate(`/kb/${encodeURIComponent(routeTeamSlug)}`, { replace: true });
      }
      // else: the concept exists but its node is not laid out yet, or data is
      // still hydrating → retry when `nodes`/`entities`/`isSynced` change
      // (prevRouteIdRef is intentionally left stale so the transition is pending).
    } else {
      // Route has no node segment → clear the CCN (e.g. Back to the team root).
      prevRouteIdRef.current = null;
      hasAppliedInitialRouteRef.current = true;
      setSelectedNode((prev) => (prev ? null : prev));
      setNodes((curr) => (curr.some((n) => n.selected) ? curr.map((n) => ({ ...n, selected: false })) : curr));
    }
  }, [routeConceptUuid, nodes, entities, isSynced, routeTeamSlug, navigate, focusNodeId, selectedNode?.id]);

  // Story 031 (AC-4): clicking empty canvas clears the CCN and imperatively
  // navigates to `/kb/:slug`, making the clear action its own history entry.
  // Marquee selection lifecycle (#17 AC-4): flag the box drag so onNodesChange
  // treats the incremental per-node selection changes as a multi-select and
  // never collapses them to a single node or activates the CCN.
  const onSelectionStart = useCallback(() => {
    boxSelectingRef.current = true;
    if (pendingSelectionTimerRef.current) {
      clearTimeout(pendingSelectionTimerRef.current);
      pendingSelectionTimerRef.current = null;
      pendingSelectionRef.current = null;
    }
  }, []);

  const onSelectionEnd = useCallback(() => {
    boxSelectingRef.current = false;
  }, []);

  const onPaneClick = useCallback(() => {
    // Defensive reset: if onSelectionEnd ever failed to fire (cancelled drag,
    // window blur mid-marquee), boxSelectingRef could stay stuck true and make
    // every later click look like a multi-select, permanently blocking the CCN.
    // A pane click only happens when no marquee is in progress, so clearing it
    // here is safe and recovers the stuck state. (#17)
    boxSelectingRef.current = false;
    if (pendingSelectionTimerRef.current) {
      clearTimeout(pendingSelectionTimerRef.current);
      pendingSelectionTimerRef.current = null;
      pendingSelectionRef.current = null;
    }
    // Navigate imperatively (from the event handler, not the CCN→URL effect) so
    // the route reliably flushes to the team root and clearing becomes its own
    // history entry; the URL→CCN effect then clears the CCN to match. AC-4.
    clearCcn();
  }, [clearCcn]);

  // Phase 4: "Create new…" from the wiki-link autocomplete.
  // Creates a new (unplaced) concept + a CCN→new edge atomically, opens the TSM
  // so the user can pick the concept type, and returns the new concept_uuid
  // synchronously so the caller can insert a WikiLinkNode immediately.
  //
  // The new node does NOT become the CCN (selectedNode is left untouched) so
  // the user keeps editing the current wiki.
  const handleCreateEntityFromWiki = useCallback(({ label, screenPosition } = {}) => {
    if (!selectedNode) {
      return null;
    }

    const ccnId = String(selectedNode.id);
    const ccnPosition = selectedNode.position ?? { x: 0, y: 0 };
    const newLabel = (typeof label === 'string' && label.trim()) ? label.trim() : '????';

    // Visibility-aware placement: prefer SE, then SW, NE, NW — choosing the
    // first quadrant where the new node would be visible in the graph area
    // (i.e. to the right of the detail panel, within the window).
    const windowWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
    const windowHeight = typeof window !== 'undefined' ? window.innerHeight : 0;
    const panelFrame = getDetailPanelFrame({
      viewportWidth: windowWidth,
      viewportHeight: windowHeight,
      panelWidth: detailPanelWidth,
    });
    const visibleArea = {
      left: panelFrame.right,
      top: 0,
      right: windowWidth,
      bottom: windowHeight,
    };

    const placement = getRelatedNodePlacement(ccnPosition, {
      flowToScreen: flowToScreenPosition,
      visibleArea,
    });

    const newNodeId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `entity-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
    const newEdgeId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `edge-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

    createEntityAndEdge(
      {
        concept_uuid: newNodeId,
        type_name: 'unidentified_flying_concept',
        label: newLabel,
        description: '',
        position_x: placement.x,
        position_y: placement.y,
        has_wiki: false,
        is_unplaced: true,
      },
      {
        arrow_uuid: newEdgeId,
        type_name: 'generic_arrow',
        source_concept_uuid: ccnId,
        target_concept_uuid: newNodeId,
        label_forward: '????',
        label_backward: '',
        flipped_direction: false,
        description: '',
      },
      { registerWiki: true },
    );

    // Open the TSM (creation mode) so the user can refine the concept's type.
    // The node already exists; handleTsmSelect will update its type_name.
    tsmEdgeCreationContextRef.current = null;
    tsmFlowPositionRef.current = { x: placement.x, y: placement.y };
    tsmPendingNodeRef.current = newNodeId;
    tsmChangeTypeNodeIdRef.current = null;

    const anchor = (screenPosition && Number.isFinite(screenPosition.x) && Number.isFinite(screenPosition.y))
      ? { x: screenPosition.x, y: screenPosition.y }
      : { x: Math.round(windowWidth / 2), y: Math.round(windowHeight / 2) };

    // Defer TSM opening so the WikiLinkNode insertion (triggered by the caller
    // right after this returns) and the Y.js → Jotai → nodes propagation settle
    // before the Radix popover mounts.
    setTimeout(() => {
      setTsmPosition(anchor);
      setTsmMode('creation');
      setTsmCurrentTypeName('unidentified_flying_concept');
      setTsmOpen(true);
    }, 80);

    return { conceptUuid: newNodeId, edgeUuid: newEdgeId };
  }, [
    selectedNode,
    detailPanelWidth,
    flowToScreenPosition,
    createEntityAndEdge,
  ]);

  // When a wiki link is created to an EXISTING concept, the wiki link and the
  // graph relation must stay coupled (design §8.2): ensure there is an edge
  // between the CCN and the linked concept. No-op when the target is the CCN
  // itself or an edge already connects them in either direction.
  const handleEnsureRelationFromWiki = useCallback(({ targetId, targetTitle } = {}) => {
    if (!selectedNode) {
      return;
    }

    const ccnId = String(selectedNode.id);

    // Resolve the target concept_uuid (prefer the explicit id, fall back to a
    // case-insensitive title match against the live nodes).
    let resolvedTargetId = targetId != null ? String(targetId) : null;
    if (!resolvedTargetId && targetTitle) {
      const match = nodes.find((node) => getNodeTitle(node).toLowerCase() === String(targetTitle).toLowerCase());
      resolvedTargetId = match ? String(match.id) : null;
    }

    if (!resolvedTargetId || resolvedTargetId === ccnId) {
      return;
    }

    const alreadyConnected = graphEdges.some((edge) => {
      const source = String(edge?.source_concept_uuid ?? '');
      const target = String(edge?.target_concept_uuid ?? '');
      return (
        (source === ccnId && target === resolvedTargetId)
        || (source === resolvedTargetId && target === ccnId)
      );
    });

    if (alreadyConnected) {
      return;
    }

    const newEdgeId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `edge-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

    createEdge({
      arrow_uuid: newEdgeId,
      type_name: 'generic_arrow',
      source_concept_uuid: ccnId,
      target_concept_uuid: resolvedTargetId,
      label_forward: '????',
      label_backward: '',
      flipped_direction: false,
      description: '',
    });
  }, [selectedNode, nodes, graphEdges, createEdge]);

  // Handle todo item clicks - select node and highlight field
  const handleTodoSelect = useCallback((nodeId, fieldName) => {
    const targetNode = nodes.find(n => n.id === String(nodeId));
    if (targetNode) {
      // Select the node
      setNodes(currentNodes =>
        currentNodes.map(n => ({
          ...n,
          selected: n.id === targetNode.id
        }))
      );
      setSelectedNode(targetNode);
      setFieldToHighlight(fieldName);
      
      const currentViewport = getViewport();
      const windowWidth = window.innerWidth;
      const windowHeight = window.innerHeight;
      
      // Calculate viewport to show selected node and its neighbors
      const newViewport = calculateViewportForSelection(
        targetNode,
        nodes,
        normalizedGraphEdges,
        currentViewport,
        windowWidth,
        windowHeight
      );
      
      setViewport(
        newViewport,
        { duration: 500, easing: (t) => t * (2 - t) }
      );
    }
  }, [nodes, normalizedGraphEdges, getViewport, setViewport, setNodes]);

  // Clear field highlight after animation completes
  const handleHighlightComplete = useCallback(() => {
    setFieldToHighlight(null);
  }, []);

  // The room owns this reactive entry context. Browser storage alone cannot
  // trigger a render when the user chooses another team for the same slug.
  const currentEntry = entryContext || {};
  // The awareness/presence identity is the team-session username (what
  // YjsInitializer publishes to awareness), which is the right key for the
  // "you vs others" split. Fall back to the user-account name/email.
  const identityUsername = useMemo(
    () =>
      getStoredAuthSession()?.username
      || getStoredUserSession()?.name
      || getStoredUserSession()?.email
      || 'User',
    [],
  );
  // Split awareness presence into "you" vs "others". The current user is
  // identified by the local awareness client id; as a safety net (the client
  // id can briefly mismatch across a reconnect) we also treat any entry sharing
  // our own username as self, so the current user is never double-listed under
  // "others".
  const localClientId = awareness?.clientID;
  const { currentUser, otherUsers } = useMemo(() => {
    let self = null;
    const others = [];
    (connectedUsers || []).forEach((user) => {
      if (!user?.name) {
        return;
      }
      const entry = {
        id: String(user.clientId ?? user.name),
        name: user.name,
        color: user.color,
      };
      const isSelf =
        (localClientId != null && user.clientId === localClientId) ||
        user.name === identityUsername;
      if (isSelf) {
        // Keep the first self match (prefer its color for the "You" avatar).
        if (self === null) {
          self = entry;
        }
      } else {
        others.push(entry);
      }
    });
    others.sort((a, b) => a.name.localeCompare(b.name));
    return { currentUser: self, otherUsers: others };
  }, [connectedUsers, localClientId, identityUsername]);

  const identityPanel = (
    <IdentityPanel
      kbName={currentEntry.kbName || teamSlug}
      teamName={currentEntry.teamName}
      currentKbSlug={routeTeamSlug}
      currentTeamId={currentEntry.teamId}
      username={identityUsername}
      currentUser={currentUser || { name: identityUsername }}
      otherUsers={otherUsers}
      onEnter={onEnterKnowledgebase}
      onManage={(panel) => {
        setSearchParams(managementPanelSearchParams(searchParams, panel));
      }}
      isAdmin={liveUserSession?.isAdmin === true}
      onLogout={onLogout}
      deleteConfirmSkipped={deleteConfirmSkipped}
      onReenableDeleteConfirm={handleReenableDeleteConfirm}
    />
  );

  return (
    <div style={{
      width: '100vw',
      height: '100vh',
      display: 'flex',
      flexDirection: 'column',
      backgroundColor: '#ffffff',
    }}>
      <ManagementLayer
        panel={searchParams.get('panel')}
        selectedTeamId={searchParams.get('team')}
        selectedKnowledgebaseId={searchParams.get('knowledgebase')}
        selectedUserId={searchParams.get('user')}
        onSelectPanel={(panel) => {
          setSearchParams(managementPanelSearchParams(searchParams, panel));
        }}
        onSelectRecord={(key, value) => {
          setSearchParams(managementRecordSearchParams(searchParams, key, value), { replace: true });
        }}
        onClose={() => {
          const next = new URLSearchParams(searchParams);
          next.delete('panel');
          next.delete('team');
          next.delete('knowledgebase');
          next.delete('user');
          setSearchParams(next, { replace: true });
          window.setTimeout(() => {
            document.querySelector('[data-testid="identity-self"]')?.focus();
          }, 0);
        }}
      />
      {/* Header - hidden but preserved for future use */}
      <div style={{
        padding: '10px',
        background: '#333',
        color: 'white',
        display: 'none', // Hidden
        alignItems: 'center',
        gap: '10px',
        justifyContent: 'space-between'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <h1 style={{ margin: 0, fontSize: '20px' }}>{teamSlug} | Kennisbaas v0.5</h1>
          {nodes.length > 0 && (
            <span style={{ fontSize: '14px' }}>
              {nodes.length} entities • {edges.length} relationships
            </span>
          )}
        </div>
        {nodes.length > 0 && null}
      </div>
      <div ref={reactFlowContainerRef} style={{ flex: 1, position: 'relative' }}>
        {/* Todo Drawer - always rendered when there are unfinished nodes */}
        <TodoDrawer onSelectNode={handleTodoSelect} />
        
        {/* Detail Panel Overlay */}
        {selectedNode && (
          <DetailPanel
            key={selectedNode.id}
            nodeTitle={getNodeTitle(selectedNode)}
            onClose={handleClosePanel}
            onWikiLinkClick={handleWikiLinkClick}
            onCreateEntityFromWiki={handleCreateEntityFromWiki}
            onEnsureRelationFromWiki={handleEnsureRelationFromWiki}
            graphEdges={graphEdges}
            visibleEntityIds={visibleEntityIds}
            onCreateEdge={createEdge}
            nodeId={selectedNode.id}
            nodePosition={selectedNode.position}
            viewport={getViewport()}
            fieldToHighlight={fieldToHighlight}
            onHighlightComplete={handleHighlightComplete}
            onPanelWidthChange={setDetailPanelWidth}
          />
        )}

        {/* Floating Button Bar - positioned over the graph area (right half) */}
        <FloatingButtonBar
          onFcoseLayout={() => handleFcoseLayout({ source: 'cleanup-button' })}
          dispatch={dispatch}
          identityPanel={identityPanel}
          isAnimating={isAnimating}
        />
        
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={{ custom: CustomNode }}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onBeforeDelete={onBeforeDelete}
          onNodesDelete={onNodesDelete}
          onConnect={onConnect}
          onConnectStart={onConnectStart}
          onConnectEnd={onConnectEnd}
          isValidConnection={isValidConnection}
          onNodeDragStart={onNodeDragStart}
          onNodeDrag={onNodeDrag}
          onNodeDragStop={onNodeDragStop}
          onDoubleClick={onPaneDoubleClick}
          onNodeDoubleClick={onNodeDoubleClick}
          onEdgeDoubleClick={onEdgeDoubleClick}
          onPaneClick={onPaneClick}
          onSelectionStart={onSelectionStart}
          onSelectionEnd={onSelectionEnd}
          onPaneContextMenu={onPaneContextMenu}
          onNodeContextMenu={onNodeContextMenu}
          onEdgeContextMenu={onEdgeContextMenu}
          zoomOnDoubleClick={false}
          selectNodesOnDrag={false}
          // Miro-style interaction (#17): a plain left-drag on the canvas draws a
          // marquee selection box instead of panning. Panning is done with the
          // middle mouse button (panOnDrag={[1]}), trackpad/scroll (panOnScroll),
          // or by holding Space while dragging (panActivationKeyCode). Shift is
          // the add/remove-from-selection modifier; selectionKeyCode is disabled
          // so only a plain drag (not Shift-drag) starts a marquee.
          selectionOnDrag
          panOnDrag={[1]}
          panOnScroll
          panActivationKeyCode="Space"
          selectionMode={SelectionMode.Partial}
          multiSelectionKeyCode="Shift"
          selectionKeyCode={null}
          fitView
          // Issue #99: dynamic zoom-out limit — React Flow applies this to
          // wheel, trackpad, pinch, and control-button zoom uniformly (it is
          // the same `minZoom` the store's d3-zoom scaleExtent uses for all
          // of them), so no separate wiring is needed per input method.
          minZoom={dynamicMinZoom}
          translateExtent={panTranslateExtent}
          onMove={handleViewportMove}
          attributionPosition="bottom-left"
          proOptions={{ hideAttribution: true }}
        />

        {/* Inline Edge Label Input — positioned at the edge midpoint */}
        <InlineEdgeLabelInput
          edgeId={editingEdgeId}
          nodes={nodes}
          edges={graphEdges}
          tabFocusNodeId={compoundCreationNodeId}
          onClose={handleEdgeLabelClose}
          onTabComplete={handleEdgeLabelTabComplete}
        />

        {/* Graph Context Menu — absolutely positioned at the right-click location */}
        <GraphContextMenu
          menuState={contextMenu}
          selectedCount={nodes.reduce((acc, n) => (n.selected ? acc + 1 : acc), 0)}
          onDeselectAll={handleContextDeselectAll}
          onClose={closeContextMenu}
          onFitMap={handleContextFitMap}
          onZoomTo100={handleContextZoomTo100}
          onAddNode={handleContextAddNode}
          onEditTitle={handleContextEditTitle}
          onChangeType={handleContextChangeType}
          onDeleteNode={handleContextDeleteNode}
          onEditLabel={handleContextEditLabel}
          onFlipDirection={handleContextFlipDirection}
          onDeleteEdge={handleContextDeleteEdge}
        />

        {/* Type Selector Menu — anchored at the double-click position */}
        <TypeSelectorMenu
          open={tsmOpen}
          anchorPosition={tsmPosition}
          mode={tsmMode}
          currentTypeName={tsmCurrentTypeName}
          onSelect={handleTsmSelect}
          onCancel={handleTsmCancel}
        />

        <DeleteConfirmationDialog
          open={deleteConfirm.open}
          count={deleteConfirm.count}
          dontAskAgain={dontAskAgain}
          onDontAskAgainChange={setDontAskAgain}
          onCancel={() => resolveDeleteConfirm(false)}
          onConfirm={handleConfirmDelete}
        />
      </div>
    </div>
  );
}

function KnowledgebaseRoom() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const setActiveKnowledgebaseContext = useSetAtom(activeKnowledgebaseContextAtom);
  const initialAuthSession = getStoredAuthSession();
  const [renewedToken, setRenewedToken] = useState(null);
  const [renewalFailed, setRenewalFailed] = useState(false);
  const [activeEntry, setActiveEntry] = useState(() => getCurrentEntry(slug));
  // Generation owns remount identity; consecutiveFailures owns the loop budget.
  // A successful replacement sync clears only the budget, never the generation.
  const [documentReset, dispatchDocumentReset] = useReducer(
    reduceDocumentResetState,
    slug,
    createDocumentResetState,
  );
  const [resetNoticeDismissed, setResetNoticeDismissed] = useState(false);
  const handleStaleDocument = useCallback(() => {
    dispatchDocumentReset({ type: 'stale' });
    setResetNoticeDismissed(false);
  }, []);
  const handleRetryAfterResetLoop = useCallback(() => {
    dispatchDocumentReset({ type: 'retry' });
    setResetNoticeDismissed(true);
  }, []);
  const handleDocumentSynced = useCallback(() => {
    dispatchDocumentReset({ type: 'synced' });
  }, []);
  useEffect(() => {
    dispatchDocumentReset({ type: 'slug', slug });
    setResetNoticeDismissed(true);
  }, [slug]);
  const authSession = renewedToken
    ? { ...initialAuthSession, token: renewedToken }
    : initialAuthSession;

  useEffect(() => {
    if (!activeEntry?.kbName) return undefined;

    const previousTitle = document.title;
    document.title = buildKnowledgebasePageTitle(activeEntry.kbName);
    return () => {
      document.title = previousTitle;
    };
  }, [activeEntry?.kbName]);

  useEffect(() => {
    if (!slug) {
      return;
    }
    let cancelled = false;
    const currentEntry = getCurrentEntry(slug);

    const renewEntry = async () => {
      if (!currentEntry) {
        setRenewalFailed(true);
        return;
      }

      try {
        await enterKnowledgebase({
          kbSlug: slug,
          kbName: currentEntry.kbName || slug,
          teamId: currentEntry.teamId || undefined,
          teamName: currentEntry.teamName || '',
          adminContext: !currentEntry.teamId,
        });
        if (!cancelled) {
          setRenewedToken(getStoredAuthSession()?.token || null);
          setActiveEntry(getCurrentEntry(slug));
        }
      } catch {
        if (!cancelled) {
          clearStoredAuthToken();
          setRenewalFailed(true);
        }
      }
    };

    void renewEntry();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  useEffect(() => {
    const context = slug && activeEntry?.kbSlug === slug
      ? { kbSlug: slug, teamId: activeEntry.teamId || '' }
      : null;
    setActiveKnowledgebaseContext(context);

    return () => {
      setActiveKnowledgebaseContext(null);
    };
  }, [activeEntry, setActiveKnowledgebaseContext, slug]);
  const handleEnterKnowledgebase = useCallback((nextSlug) => {
    if (nextSlug !== slug) {
      navigate(`/kb/${encodeURIComponent(nextSlug)}`);
      return;
    }

    const nextAuthSession = getStoredAuthSession();
    const nextEntry = getCurrentEntry(slug);
    if (!nextAuthSession?.token || !nextEntry) {
      setRenewalFailed(true);
      return;
    }

    setRenewalFailed(false);
    setRenewedToken(nextAuthSession.token);
    setActiveEntry(nextEntry);
  }, [navigate, slug]);

  const handleLogout = useCallback(() => {
    clearStoredUserToken();
    clearStoredAuthToken();
    navigate('/login', { replace: true });
  }, [navigate]);

  const handleAuthFailure = useCallback(() => {
    clearStoredAuthToken();
    navigate('/', { replace: true, state: { accessError: true } });
  }, [navigate]);

  if (!slug) {
    return <Navigate to="/" replace />;
  }

  if (!renewedToken && !renewalFailed) {
    return (
      <CollaborationStartupScreen
        startupState={StartupState.CHECKING}
        error={null}
        onRetry={() => {}}
      />
    );
  }

  if (renewalFailed || !authSession?.token || authSession.teamSlug !== slug) {
    return <Navigate to="/" replace state={{ requestedKbSlug: slug }} />;
  }

  // Every reset reloads the room from the server, so a room that keeps being
  // rejected would otherwise remount forever, discarding the user's work each
  // round without ever telling them. Stop and hand it back to the user instead.
  const consecutiveResetFailures = documentReset.slug === slug
    ? documentReset.consecutiveFailures
    : 0;
  if (hasExceededResetBudget(consecutiveResetFailures)) {
    return (
      <CollaborationStartupScreen
        startupState={StartupState.ERROR}
        error={{ kind: StartupErrorKind.DOCUMENT_RESET_LOOP, reason: null }}
        onRetry={handleRetryAfterResetLoop}
      />
    );
  }

  return (
    <>
      <YjsInitializer
        key={roomDocumentKey(slug, documentReset.generation)}
        teamSlug={slug}
        token={authSession.token}
        userName={authSession.username}
        onAuthFailure={handleAuthFailure}
        onStaleDocument={handleStaleDocument}
        onSynced={handleDocumentSynced}
      >
        <ReactFlowProvider>
          <FlowContent
            teamSlug={getDisplayTeamSlug(slug)}
            entryContext={activeEntry}
            onEnterKnowledgebase={handleEnterKnowledgebase}
            onLogout={handleLogout}
          />
        </ReactFlowProvider>
      </YjsInitializer>
      {documentReset.slug === slug && documentReset.generation > 0 && !resetNoticeDismissed && (
        <DocumentResetNotice onDismiss={() => setResetNoticeDismissed(true)} />
      )}
    </>
  );
}

function RootAuthPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const setActiveKnowledgebaseContext = useSetAtom(activeKnowledgebaseContextAtom);
  const existingSession = getStoredAuthSession();
  const forceTeamEntry = location.state?.forceTeamEntry === true || searchParams.get('forceTeamEntry') === '1';

  useEffect(() => {
    setActiveKnowledgebaseContext(null);
  }, [setActiveKnowledgebaseContext]);

  const userSession = useUserSession();

  const handleAccountLogout = useCallback(() => {
    clearStoredUserToken();
    clearStoredAuthToken();
    notifyUserSessionChanged();
    navigate('/login', { replace: true });
  }, [navigate]);

  if (existingSession?.teamSlug && !forceTeamEntry) {
    return <Navigate to={`/kb/${encodeURIComponent(existingSession.teamSlug)}`} replace />;
  }

  return (
    <div className="relative">
      <ManagementLayer
        panel={searchParams.get('panel')}
        selectedTeamId={searchParams.get('team')}
        selectedKnowledgebaseId={searchParams.get('knowledgebase')}
        selectedUserId={searchParams.get('user')}
        onSelectPanel={(panel) => {
          setSearchParams(managementPanelSearchParams(searchParams, panel));
        }}
        onSelectRecord={(key, value) => {
          setSearchParams(managementRecordSearchParams(searchParams, key, value), { replace: true });
        }}
        onClose={() => {
          const next = new URLSearchParams(searchParams);
          next.delete('panel');
          next.delete('team');
          next.delete('knowledgebase');
          next.delete('user');
          setSearchParams(next, { replace: true });
          window.setTimeout(() => {
            document.querySelector('[data-testid="identity-self"]')?.focus();
          }, 0);
        }}
      />
      <div className="absolute right-4 top-4 z-10 flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          data-testid="account-teams-link"
          onClick={() => setSearchParams(managementPanelSearchParams(searchParams, 'teams'))}
        >
          Teams
        </Button>
        {userSession?.isAdmin ? (
          <Button
            variant="outline"
            size="sm"
            data-testid="account-knowledgebases-link"
            onClick={() => setSearchParams(managementPanelSearchParams(searchParams, 'knowledgebases'))}
          >
            Knowledge bases
          </Button>
        ) : null}
        {userSession?.isAdmin ? (
          <Button
            variant="outline"
            size="sm"
            data-testid="account-admin-link"
            onClick={() => setSearchParams(managementPanelSearchParams(searchParams, 'users'))}
          >
            Admin
          </Button>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          data-testid="account-logout-button"
          onClick={handleAccountLogout}
        >
          Sign out
        </Button>
      </div>
      {/* Combined landing screen: knowledgebases grouped by the team the user
          would enter as. Selection screens collapse automatically — a single
          (team, KB) pair enters directly; a single team drops the team heading.
          The signed-in username is used as identity — no display-name entry.
          The schema is only asked when creating a new knowledgebase. */}
      <KnowledgebaseTeamChooser
        canCreate={userSession?.isAdmin === true}
        autoEnter={!searchParams.get('panel')}
        onEntered={(kbSlug) => navigate(`/kb/${encodeURIComponent(kbSlug)}`)}
      />
    </div>
  );
}

function RootRoute() {
  return <RootAuthPage />;
}


/**
 * "Forgot password" request page (issue #82, AC-14). Posts the email to the
 * backend, which emails a reset link. The confirmation is shown regardless of
 * whether the email exists (no account enumeration). In dev the backend may
 * return the reset link directly; we surface it so the flow is clickable.
 */
function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [devResetUrl, setDevResetUrl] = useState('');

  const handleSubmit = useCallback(async ({ email }) => {
    setSubmitting(true);
    setError('');
    try {
      const result = await requestPasswordReset(email);
      // Dev convenience: when the backend surfaces the token, build a clickable link.
      if (result?.reset_token) {
        setDevResetUrl(`/reset-password?token=${encodeURIComponent(result.reset_token)}`);
      }
      setSubmitted(true);
    } catch (err) {
      setError(err?.message || 'Could not start password reset.');
    } finally {
      setSubmitting(false);
    }
  }, []);

  return (
    <ForgotPasswordScreen
      submitting={submitting}
      submitted={submitted}
      error={error}
      devResetUrl={devResetUrl}
      onSubmit={handleSubmit}
      onBackToLogin={() => navigate('/login')}
    />
  );
}

/**
 * Token-driven "set a new password" page, shared by the reset and invite flows
 * (issue #82, AC-14). The token comes from the email link (`?token=`).
 */
function SetPasswordPage({ variant }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = useCallback(async ({ password }) => {
    setSubmitting(true);
    setError('');
    try {
      if (variant === 'invite') {
        await acceptInvite(token, password);
      } else {
        await resetPassword(token, password);
      }
      setDone(true);
    } catch (err) {
      setError(err?.message || 'Could not set your password. The link may have expired.');
    } finally {
      setSubmitting(false);
    }
  }, [variant, token]);

  return (
    <SetPasswordScreen
      variant={variant}
      hasToken={Boolean(token)}
      submitting={submitting}
      done={done}
      error={error}
      onSubmit={handleSubmit}
      onGoToLogin={() => navigate('/login')}
    />
  );
}

/** Team-invitation acceptance page (issue #43). */
function AcceptInvitationPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    inspectTeamInvitation(token)
      .then((data) => {
        if (!cancelled) setPreview(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'This invitation is no longer available.');
      });
    return () => { cancelled = true; };
  }, [token]);

  const handleSubmit = useCallback(async ({ password }) => {
    setSubmitting(true);
    setError('');
    try {
      await acceptTeamInvitation(token, password);
      setDone(true);
    } catch (err) {
      if (!needsPassword && err?.code === 'PASSWORD_REQUIRED' && !password) {
        setNeedsPassword(true);
        setError('Set a password to create your account and join the team.');
      } else {
        setError(err?.message || 'Could not accept the invitation. The link may have expired.');
      }
    } finally {
      setSubmitting(false);
    }
  }, [token, needsPassword]);

  return (
    <AcceptInvitationScreen
      hasToken={Boolean(token)}
      submitting={submitting}
      done={done}
      needsPassword={needsPassword}
      error={error}
      preview={preview}
      onSubmit={handleSubmit}
      onGoToLogin={() => navigate('/login')}
    />
  );
}

/** Team-invitation decline page reached from the signed email token. */
function DeclineInvitationPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [state, setState] = useState({ status: token ? 'confirm' : 'missing', error: '' });

  const handleDecline = useCallback(async () => {
    setState({ status: 'submitting', error: '' });
    try {
      await declineTeamInvitation(token);
      setState({ status: 'done', error: '' });
    } catch (err) {
      setState({ status: 'error', error: err?.message || 'Could not decline the invitation.' });
    }
  }, [token]);

  const isDone = state.status === 'done';
  const isLoading = state.status === 'submitting';

  return (
    <div className="min-h-screen bg-[#f3efe8] flex items-center justify-center p-6" data-testid="decline-invitation-screen">
      <div className="w-full max-w-md rounded-2xl border border-[#ddd5c8] bg-[#f7f3ed] p-8 text-center shadow-xl">
        <h1 className="mb-2 text-2xl font-semibold text-stone-800">Decline invitation</h1>
        {state.status === 'confirm' ? (
          <div className="space-y-4">
            <p className="text-sm text-stone-600">
              Decline this team invitation? No membership will be created.
            </p>
            <div className="flex gap-2">
              <Button className="flex-1" variant="outline" onClick={() => navigate('/login')}>
                Keep invitation
              </Button>
              <Button className="flex-1" variant="destructive" onClick={handleDecline}>
                Decline invitation
              </Button>
            </div>
          </div>
        ) : isLoading ? (
          <p className="text-sm text-stone-500" data-testid="decline-invitation-loading">Declining your invitation…</p>
        ) : isDone ? (
          <p className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700" data-testid="decline-invitation-success">
            Invitation declined. No membership was created.
          </p>
        ) : (
          <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700" data-testid="decline-invitation-error">
            {state.error || 'This invitation link is missing or invalid.'}
          </p>
        )}
        <Button className="mt-4 w-full" variant="outline" onClick={() => navigate('/login')}>
          Back to sign in
        </Button>
      </div>
    </div>
  );
}

/**
 * Wraps a protected element: redirects to /login when there is no valid user
 * session (covers expired tokens — AC-6 — since getStoredUserSession returns
 * null for expired tokens). The stale token is purged in an effect (not during
 * render) so the read stays side-effect free.
 */
/**
 * The public site route (#109): no session, no collaboration, no mutation.
 *
 * Deliberately outside RequireUserSession — a visitor without an account must
 * reach a published knowledgebase without being sent to /login. The domain pick
 * lives in the query string so the view is shareable and survives a reload.
 */
function PublicKnowledgebaseRoute() {
  const { slug } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const [loadedKnowledgebase, setLoadedKnowledgebase] = useState({ slug: null, name: '' });
  const publicKnowledgebaseName = loadedKnowledgebase.slug === slug
    ? loadedKnowledgebase.name
    : '';
  const chosenDomains = useMemo(
    () => parseChosenDomains(searchParams),
    [searchParams],
  );
  const handleChooseDomains = useCallback((domains) => {
    setSearchParams(serializeChosenDomains(domains), { replace: false });
  }, [setSearchParams]);
  const handleKnowledgebaseName = useCallback((name) => {
    setLoadedKnowledgebase({ slug, name });
  }, [slug]);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = buildKnowledgebasePageTitle(publicKnowledgebaseName || slug || 'Public graph');
    return () => { document.title = previousTitle; };
  }, [publicKnowledgebaseName, slug]);

  return (
    <PublicGraphView
      slug={slug}
      chosenDomains={chosenDomains}
      knowledgebaseName={publicKnowledgebaseName}
      onKnowledgebaseName={handleKnowledgebaseName}
      onChooseDomains={handleChooseDomains}
    />
  );
}

function RequireUserSession({ children }) {
  const location = useLocation();
  const session = useUserSession();

  useEffect(() => {
    if (!session?.token) {
      purgeExpiredUserToken();
    }
  }, [session?.token]);

  if (!session?.token) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return children;
}

const STARTUP_ERROR_COPY = {
  [StartupErrorKind.SAVED_GRAPH_UNAVAILABLE]: {
    title: 'We couldn’t load the saved graph right now.',
    message: 'Your graph has not been lost. Please wait a moment and try again or refresh the page.',
  },
  [StartupErrorKind.DOCUMENT_RESET_LOOP]: {
    title: 'This graph keeps being reloaded.',
    message: 'The server rejected this browser’s copy of the graph several times in a row, '
      + 'so we stopped retrying. Everything that was saved is still on the server; '
      + 'changes you made while disconnected could not be kept.',
  },
};

const DEFAULT_STARTUP_ERROR_COPY = {
  title: 'We couldn’t reach the shared graph right now.',
  message: 'Please wait a moment and try again or refresh the page.',
};

/**
 * Shown after the room was reloaded because the server rejected this browser's
 * document. The reload is silent otherwise, and anything the user changed while
 * disconnected is gone with the discarded document — they should hear that from
 * the app rather than discover it by missing their work.
 */
function DocumentResetNotice({ onDismiss }) {
  return (
    <div
      role="status"
      data-testid="document-reset-notice"
      style={{
        position: 'fixed',
        bottom: '24px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        gap: '16px',
        maxWidth: '620px',
        padding: '14px 18px',
        background: 'rgba(255, 255, 255, 0.97)',
        border: '1px solid rgba(148, 163, 184, 0.45)',
        borderRadius: '12px',
        boxShadow: '0 12px 32px rgba(15, 23, 42, 0.16)',
        fontSize: '14px',
        lineHeight: 1.5,
        color: '#334155',
      }}
    >
      <span>
        The connection was reset and this graph was reloaded from the server.
        If you changed anything while you were disconnected, it could not be saved.
      </span>
      <Button type="button" variant="outline" size="sm" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}

function CollaborationStartupScreen({ startupState, error, onRetry }) {
  const isLoading = startupState === StartupState.CHECKING || startupState === StartupState.CONNECTING;
  const errorCopy = STARTUP_ERROR_COPY[error?.kind] ?? DEFAULT_STARTUP_ERROR_COPY;

  const title = isLoading ? 'Opening your graph…' : errorCopy.title;
  const message = isLoading ? 'This can take a moment.' : errorCopy.message;

  return (
    <div
      data-testid={isLoading ? 'collaboration-loading-state' : 'collaboration-error-state'}
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '32px',
        background: 'linear-gradient(180deg, #f8fafc 0%, #e2e8f0 100%)',
      }}
    >
      <div
        style={{
          maxWidth: '560px',
          width: '100%',
          background: 'rgba(255, 255, 255, 0.95)',
          border: '1px solid rgba(148, 163, 184, 0.35)',
          borderRadius: '18px',
          boxShadow: '0 18px 60px rgba(15, 23, 42, 0.12)',
          padding: '32px',
          textAlign: 'center',
        }}
      >
        <div style={{ fontSize: '36px', marginBottom: '12px' }}>
          {isLoading ? '⏳' : '🌤️'}
        </div>
        <h1
          style={{
            margin: '0 0 12px',
            fontSize: '28px',
            lineHeight: 1.2,
            color: '#0f172a',
          }}
        >
          {title}
        </h1>
        <p
          style={{
            margin: 0,
            fontSize: '16px',
            lineHeight: 1.6,
            color: '#334155',
          }}
        >
          {message}
        </p>
        {!isLoading && (
          <div style={{ marginTop: '24px' }}>
            <Button type="button" onClick={onRetry}>
              Try again
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Component that initializes Y.js with data and provides Y.js context.
 * This replaces direct Jotai initialization - now all data flows through Y.js first.
 *
 * Phase 1: Uses HocuspocusProvider for WebSocket-based sync.
 *
 * @param {Object} props
 * @param {string} props.teamSlug - Team identifier for Y.js room (default: 'default')
 * @param {React.ReactNode} props.children
 */
function YjsInitializer({
  teamSlug = 'default',
  token = null,
  userName = '',
  onAuthFailure,
  onStaleDocument,
  onSynced,
  children,
}) {
  const assignedColorRef = useRef(null);
  const hasSeededInitialWikisRef = useRef(false);

  // Use the Y.js provider for WebSocket connection
  const {
    ydoc,
    provider,
    connectionState,
    startupState,
    loadState,
    isConnected,
    isSynced,
    error,
    errorKind,
    users,
    setLocalUser,
    reconnect,
    disconnect,
    serverUrl,
  } = useYjsProvider({ teamSlug, token, onStaleDocument });

  // Create the binding between Y.js and Jotai atoms
  const yjsBinding = useGraphYjsBinding(ydoc);
  const wikiYjsBinding = useWikiYjsBinding(ydoc, teamSlug);
  const { entityIdsArray, entitiesMap } = yjsBinding;
  const { seedWikisIfEmpty } = wikiYjsBinding;

  // Log connection state changes
  useEffect(() => {
    console.log(`[YjsInitializer] Connection state: ${connectionState}`);
    if (users.length > 0) {
      console.log(`[YjsInitializer] Connected users:`, users.map(u => u.name || u.clientId));
    }
  }, [connectionState, users]);

  useEffect(() => {
    assignedColorRef.current = null;
    hasSeededInitialWikisRef.current = false;
  }, [teamSlug, userName]);

  useEffect(() => {
    if (!isSynced || loadState === null || !entityIdsArray || !entitiesMap || hasSeededInitialWikisRef.current) {
      return undefined;
    }

    const seedInitialWikis = () => {
      if (hasSeededInitialWikisRef.current) {
        return;
      }

      const entityIds = entityIdsArray.toArray();
      if (entityIds.length === 0) {
        return;
      }

      hasSeededInitialWikisRef.current = true;
      void seedWikisIfEmpty(entityIds, entitiesMap);
    };

    seedInitialWikis();

    if (hasSeededInitialWikisRef.current) {
      return undefined;
    }

    entityIdsArray.observe(seedInitialWikis);

    return () => {
      entityIdsArray.unobserve(seedInitialWikis);
    };
  }, [entityIdsArray, entitiesMap, isSynced, loadState, seedWikisIfEmpty]);

  useEffect(() => {
    if (!userName || !(isConnected || isSynced) || !provider?.awareness) {
      return;
    }

    if (!assignedColorRef.current) {
      const awarenessStates = typeof provider.awareness.getStates === 'function'
        ? Array.from(provider.awareness.getStates().values())
        : [];
      const usedColors = awarenessStates
        .map((state) => state?.user?.color)
        .filter((color) => typeof color === 'string' && color.length > 0);

      assignedColorRef.current = pickDistinctColor(usedColors);
    }

    const localUser = provider.awareness.getLocalState()?.user;
    if (localUser?.name === userName && localUser?.color === assignedColorRef.current) {
      return;
    }

    setLocalUser({ name: userName, color: assignedColorRef.current });
  }, [isConnected, isSynced, provider, setLocalUser, userName]);

  useEffect(() => {
    if (isSynced) onSynced?.();
  }, [isSynced, onSynced]);

  useEffect(() => {
    if (errorKind === StartupErrorKind.AUTHENTICATION_FAILED && onAuthFailure) {
      onAuthFailure(error);
    }
  }, [error, errorKind, onAuthFailure]);

  const isSeededWorkspace = startupState === StartupState.SEEDED || loadState === 'missing';

  // Extended context value with provider info
  const contextValue = {
    ...yjsBinding,
    ...wikiYjsBinding,
    // Team identity
    teamSlug,
    // Raw Hocuspocus provider + shared awareness instance for collaboration plugins
    provider,
    awareness: provider?.awareness,
    // Connection status
    connectionState,
    startupState,
    loadState,
    isSeededWorkspace,
    isConnected,
    isSynced,
    error,
    errorKind,
    // Collaboration
    users,
    setLocalUser,
    reconnect,
    disconnect,
    serverUrl,
  };

  return (
    <YjsContext.Provider value={contextValue}>
      {errorKind === StartupErrorKind.AUTHENTICATION_FAILED ? null : startupState === StartupState.ERROR || startupState === StartupState.CHECKING || startupState === StartupState.CONNECTING ? (
        <CollaborationStartupScreen
          startupState={startupState}
          error={error}
          onRetry={reconnect}
        />
      ) : (
        children
      )}
    </YjsContext.Provider>
  );
}

export default function App({ store }) {
  return (
    <Provider store={store}>
      <Routes>
        {/* Issue #82: real email/password login gates the whole app. */}
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<SetPasswordPage variant="reset" />} />
        <Route path="/accept-invite" element={<SetPasswordPage variant="invite" />} />
        <Route path="/accept-invitation" element={<AcceptInvitationPage />} />
        <Route path="/decline-invitation" element={<DeclineInvitationPage />} />
        <Route path="/admin" element={<Navigate to="/?panel=users" replace />} />
        <Route path="/teams" element={<Navigate to="/?panel=teams" replace />} />
        <Route path="/knowledgebases" element={<Navigate to="/?panel=knowledgebases" replace />} />
        <Route
          path="/"
          element={(
            <RequireUserSession>
              <RootRoute />
            </RequireUserSession>
          )}
        />
        <Route
          path="/kb/:slug"
          element={(
            <RequireUserSession>
              <KnowledgebaseRoom />
            </RequireUserSession>
          )}
        />
        {/* Story 031: the currently central node (CCN) lives in the URL as a
            path param so the browser history drives back/forward navigation. */}
        <Route
          path="/kb/:slug/node/:conceptUuid"
          element={(
            <RequireUserSession>
              <KnowledgebaseRoom />
            </RequireUserSession>
          )}
        />
        {/* #109: the public site is reachable without a session. */}
        <Route path="/public/:slug" element={<PublicKnowledgebaseRoute />} />
        <Route path="*" element={<Navigate to="/" replace state={{ forceTeamEntry: true }} />} />
      </Routes>
      <SessionExpiredDialog />
    </Provider>
  );
}
