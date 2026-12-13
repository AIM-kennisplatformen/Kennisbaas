import { memo, useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { ReactFlow, ReactFlowProvider, SelectionMode, useReactFlow } from '@xyflow/react';
import { conceptLocation, readFilter, withFilter } from './search/filterUrl';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import '@xyflow/react/dist/style.css';
import './App.css';
import { Provider, useAtomValue, useSetAtom, useStore } from 'jotai';
import { Button } from './components/ui/button';
import { CustomNode } from './components/CustomNode';
import { NodeMeasurementProvider } from './contexts/NodeMeasurementContext';
import { useFlowAnimation } from './hooks/useFlowAnimation';
import { useAutoSeededLayout } from './hooks/useAutoSeededLayout';
import { useGraphBounds } from './hooks/useGraphBounds';
import { useMapFilter, usePublishHeldIds, usePublishHiddenNeighbours } from './hooks/useMapFilter';
import { useOpenWhenPresent } from './hooks/useOpenWhenPresent';
import { usePublishDuplicateTitle } from './hooks/usePublishDuplicateTitle';
import { subsetInitialValues, suggestedTypeName } from './search/prefill';
import { useMapSearch, useSearchShortcut } from './hooks/useMapSearch';
import { FilterDuplicateNotice, FilterEmptyNotice } from './components/FilterRow';
import { FilteredNodeSpotlight } from './components/FilteredNodeSpotlight';
import { useGraphLayoutTools } from './hooks/useGraphLayoutTools';
import { GraphLayoutOverlay } from './components/GraphLayoutOverlay';
import { LAYOUT_BUSY_MESSAGE } from './utils/graphHistoryText';
import { useCanvasClipboard } from './hooks/useCanvasClipboard';
import { useCanvasEscapeKey } from './hooks/useCanvasEscapeKey';
import { graphClipboardStore } from './clipboard/graphClipboardStore';
import { graphNoticeAtom } from './store/graphNoticeAtom';
import { selectGraphMessage } from './clipboard/canvasClipboardHelpers';
import { notifyUserSessionChanged, useUserSession } from './hooks/useUserSession';
import { DetailPanel } from './components/DetailPanel';
import { FloatingButtonBar } from './components/FloatingButtonBar';
import { IdentityPanel } from './components/IdentityPanel';
import { ManagementLayer } from './components/management/ManagementLayer';
import { SessionExpiredDialog } from './components/session/SessionExpiredDialog';
import { CollaborationStatus } from './components/CollaborationStatus';
import { SharedDrawer } from './components/SharedDrawer';
import { TypeSelectorMenu } from './components/TypeSelectorMenu';
import { GraphContextMenu } from './components/GraphContextMenu';
import { InlineEdgeLabelInput } from './components/InlineEdgeLabelInput';
import { getNodeTitle } from './utils/wikiLoader';
import { buildKnowledgebasePageTitle } from './utils/pageTitle';
import { PublishControl } from './components/PublishControl';
import { HelpPage } from './help/HelpPage';
import { EditorRedirect, LegacyEditorRedirect, LegacyPublicRedirect } from './pages/LegacyPublicRedirect';
import { PublishedSitesDirectory } from './pages/PublishedSitesDirectory';
import { resolveKnowledgebase } from './utils/publicationApi';
import { editorPath } from './utils/editorRoutes';
import { applyNodeDistances, createGraphProjection } from './utils/graphProjection';
import { applyFlowNodeChanges, applyNodeSelection, applyNodesSelection, restoreNodePositions } from './utils/flowNodeChanges';
import { isConceptOpeningClick, isPlainNodeClick } from './utils/conceptClick';
import { allEntitiesAtom, edgesDataAtom } from './store/knowledgeGraphAtoms';
import { activeKnowledgebaseContextAtom, getDefaultArrowTypeFromSchema, getSchemaContextIdentity, schemaReadinessAtom } from './store/schemaAtom';
import { knowledgebaseTransitionAtom } from './store/knowledgebaseTransitionAtom';
import { KnowledgebaseTransitionModal } from './components/KnowledgebaseTransitionModal';
import { useGraphYjsBinding } from './hooks/useGraphYjsBinding';
import { useGraphUndo } from './hooks/useGraphUndo';
import { useGraphUndoControls } from './hooks/useGraphUndoControls';
import { useHistoryShortcuts } from './hooks/useHistoryShortcuts';
import { DELETE_KEY_CODE, useConceptDeletion } from './hooks/useConceptDeletion';
import * as graphRecords from './yjs/graphRecords';
import { seedInitialWikisWhenPopulated } from './yjs/wikiSeeding';
import { useWikiYjsBinding } from './hooks/useWikiYjsBinding';
import { isFormatMismatchKind, StartupErrorKind, StartupState, useYjsProvider } from './hooks/useYjsProvider';
import { YjsProvider, useYjs } from './contexts/YjsContext';
import { useSchemaDiscovery } from './hooks/useSchemaDiscovery';
import { ForgotPasswordScreen } from './components/ForgotPasswordScreen';
import { SetPasswordScreen } from './components/SetPasswordScreen';
import { AcceptInvitationScreen } from './components/AcceptInvitationScreen';
import { LoginPage } from './pages/LoginPage';
import { runUserMutation } from './collaboration/collaborationSession';
import { KnowledgebaseTeamChooser } from './components/KnowledgebaseTeamChooser';
import { chooseEntryFor, enterKnowledgebase } from './utils/kbEntry';
import { getCollaboratorColor } from './utils/collaboratorColors';
import { getDisplayTeamSlug } from './utils/teamSlug';
import {
  clearStoredAuthToken,
  getStoredAuthSession,
  clearStoredUserToken,
  getStoredUserSession,
  setStoredUserToken,
  purgeExpiredUserToken,
  getCurrentEntry,
} from './utils/authSession';
import {
  acceptInvite,
  acceptTeamInvitation,
  declineTeamInvitation,
  inspectTeamInvitation,
  listMyKnowledgebaseAccess,
  loginWithEmailPassword,
  requestPasswordReset,
  resetPassword,
} from './utils/apiClient';
import {
  registerBuiltinCommands,
  useCommandDispatch,
  CMD_NODE_START_RENAME,
  CMD_EDGE_DELETE,
  CMD_EDGE_FLIP_DIRECTION,
  CMD_EDGE_START_EDIT_LABEL,
  CMD_VIEW_FIT_MAP,
  CMD_VIEW_ZOOM_TO_100,
  contextMenuTargetIds,
} from './commands';
import {
  DEFAULT_MIN_ZOOM,
  getDetailPanelFrame,
  getDynamicMinZoom,
  getPanTranslateExtent,
  getRelatedNodePlacement,
  getCoveredLeftInset,
  hasCompleteStoredLayout,
} from './utils/flowLayoutGeometry';
import { LAYOUT_CLAIM_KEY, LAYOUT_CLAIM_STALE_MS } from './utils/layoutClaim';

// Register all built-in commands once, at module load time.
registerBuiltinCommands();

const DEBUG_GRAPH_PROJECTION = import.meta.env.DEV && import.meta.env.VITE_DEBUG_GRAPH_PROJECTION === 'true';
const FLOW_NODE_TYPES = { custom: CustomNode };
const FLOW_PRO_OPTIONS = { hideAttribution: true };
const FLOW_PAN_BUTTONS = [1];
const MemoDetailPanel = memo(DetailPanel);
const MemoSharedDrawer = memo(SharedDrawer);
const MemoFloatingButtonBar = memo(FloatingButtonBar);


// A management history entry carries only the selected record owned by its
// panel. Tab changes use the router's default push behavior; record changes
// replace that entry, so Back restores the previous panel and its selection.
const MANAGEMENT_RECORD_PARAM_BY_PANEL = {
  teams: 'team',
  account: null,
  knowledgebases: 'knowledgebase',
  users: 'user',
  online: null,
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

function getSubtitleMeasurementRequestKey(schemaKey, measurementKey) {
  return JSON.stringify([schemaKey, measurementKey]);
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

function FlowContent({ teamSlug, editorSlug, publicSlug, entryContext, onEnterKnowledgebase, onLogout }) {
  const [nodes, setNodes] = useState([]);
  const [draggingNodeId, setDraggingNodeId] = useState(null);
  const dragTargetsRef = useRef(null);
  const [selectedNode, setSelectedNode] = useState(null);
  const [selectedArrow, setSelectedArrow] = useState(null);
  const [detailPanelWidth, setDetailPanelWidth] = useState(null);
  const [fieldToHighlight, setFieldToHighlight] = useState(null);
  const hasAutoSeededLayoutRunRef = useRef(false);
  const searchInputRef = useRef(null);
  const searchControlRef = useRef(null);
  const spotlightRef = useRef(null);
  const [layoutClaimVersion, setLayoutClaimVersion] = useState(0);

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
  const { setViewport, getViewport, getNodes, getEdges, getNode, getEdge, updateNodeInternals, screenToFlowPosition, flowToScreenPosition, fitView } = useReactFlow();
  const {
    schema,
    loading: schemaLoading,
    ready: schemaReady,
    graphSubset,
    getEntityStyle,
    getSubtitleAttributes,
  } = useSchemaDiscovery();

  // Story 031: client-side routing for the currently central node (CCN).
  // `editorSlug` (the room, API and session key) and `publicSlug` (the URL key)
  // come from the room that resolved the URL; the concept param is the source
  // of truth for back/forward navigation. The display teamSlug prop may strip a
  // UUID suffix, so it is never used as a key.
  const navigate = useNavigate();
  const { conceptUuid: routeConceptUuid } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  // The current `?…` is read through a ref: the open-concept navigations keep it
  // (filter, help, panel...) but must not re-run on every search change.
  const routeSearchRef = useRef('');
  routeSearchRef.current = useLocation().search;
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
    updateEntityType,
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
    roomGeneration,
    loadState,
    startupState,
    isSeededWorkspace,
    canUserMutate,
    users: connectedUsers = [],
    awareness,
    insertGraphFragment,
    capturePublication,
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
  const graphProjectionRef = useRef(null);
  if (!graphProjectionRef.current || graphProjectionRef.current.document !== ydoc) {
    graphProjectionRef.current = { document: ydoc, projection: createGraphProjection() };
  }
  const graphProjection = graphProjectionRef.current.projection;
  // The filter (design sections 5 and 9): its text is the URL's `?filter=`, every change a history entry. While the
  // automatic first layout of a seeded knowledge base is pending it is not applied.
  const filterText = readFilter(searchParams);
  const filterSource = useMemo(() => ({
    filterText,
    setFilterText: (text) => setSearchParams((current) => withFilter(current, text)),
  }), [filterText, setSearchParams]);
  const layoutPending = useMemo(
    () => isSeededWorkspace
      && !hasCompleteStoredLayout(entities, ydoc?.getMap('layoutMeta').get(LAYOUT_CLAIM_KEY)),
    // The claim lives in the document; `layoutClaimVersion` changes whenever it does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entities, isSeededWorkspace, layoutClaimVersion, ydoc],
  );
  const mapFilter = useMapFilter({
    source: filterSource,
    entities,
    schema,
    schemaReady,
    graphSubset,
    openId: selectedNode?.id == null ? null : String(selectedNode.id),
    layoutPending,
  });
  const { holdConcepts, active: filterActive } = mapFilter;
  usePublishHeldIds(mapFilter.heldIds);
  usePublishDuplicateTitle(mapFilter);
  // The type menu opens with the filter's one `type:` value highlighted (design section 6, "Prefill").
  const tsmSuggestedTypeName = useMemo(
    () => suggestedTypeName(mapFilter.terms, (schema?.concept_types ?? []).map((type) => type.type_name)),
    [mapFilter.terms, schema],
  );
  const projectionSnapshot = useMemo(() => graphProjection.prepare({
    entities,
    graphEdges,
    schema,
    schemaReady,
    graphSubset,
    getEntityStyle,
    getSubtitleAttributes,
    shownEntityIds: mapFilter.active ? mapFilter.shownIds : null,
  }), [entities, getEntityStyle, getSubtitleAttributes, graphEdges, graphProjection, graphSubset, mapFilter.active,
    mapFilter.shownIds, schema, schemaReady]);
  usePublishHiddenNeighbours(projectionSnapshot.hiddenNeighbours, mapFilter);
  const {
    subsetEntityIds,
    shownEntityIds,
    normalizedGraphEdges,
    topologyNodes,
    topologyEdges,
    subtitleSchemaKey,
    subtitleMeasurementKeysById,
  } = projectionSnapshot;
  const navigationOwner = JSON.stringify([entryContext?.kbId, entryContext?.accountId]);
  const arrowIds = useMemo(() => new Set(topologyEdges.map((edge) => edge.id)), [topologyEdges]);
  // Changes links name what the team may see, whether or not the filter shows it; arrows are the drawn ones.
  const navigationTargets = useMemo(() => ({ conceptIds: subsetEntityIds, arrowIds }), [arrowIds, subsetEntityIds]);
  const selectedArrowId = selectedArrow?.owner === navigationOwner && arrowIds.has(selectedArrow.id) ? selectedArrow.id : null;
  const selectedNodeId = selectedNode?.id == null ? null : String(selectedNode.id);
  const nodeDistances = useMemo(() => graphProjection.getDistances(
    { topologyNodes, topologyEdges }, selectedNodeId,
  ), [graphProjection, selectedNodeId, topologyEdges, topologyNodes]);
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

  // Reconcile only changed source metadata/coordinates with controlled local
  // React Flow state. Unrelated in-progress drags and measurements stay intact.
  useEffect(() => {
    setNodes((currentNodes) => {
      const nextNodes = graphProjection.projectNodes(
        projectionSnapshot, currentNodes, markSubtitleMeasurementFresh,
      );
      if (DEBUG_GRAPH_PROJECTION) {
        console.log('[FlowContent] entity-to-node projection', {
          entityCount: projectionSnapshot.shownEntities.length,
          renderedNodeCount: nextNodes.length,
          changedNodeCount: nextNodes.reduce((count, node, index) => count + Number(node !== currentNodes[index]), 0),
        });
      }
      return nextNodes;
    });
  }, [graphProjection, markSubtitleMeasurementFresh, projectionSnapshot, setNodes]);

  // Geometry invalidates handles only on incident edges. Node/edge styles share
  // one distance map whose identity depends only on topology and the CCN id.
  const edges = useMemo(() => graphProjection.projectEdges(
    { normalizedGraphEdges, topologyEdges }, nodes, nodeDistances, selectedNodeId, editingEdgeId, selectedArrowId,
  ), [editingEdgeId, graphProjection, nodeDistances, nodes, normalizedGraphEdges, selectedNodeId, selectedArrowId, topologyEdges]);

  const measuredCcnIdRef = useRef(null);
  const pendingScaleIdsRef = useRef(new Set());
  useEffect(() => {
    setNodes((currentNodes) => applyNodeDistances(currentNodes, nodeDistances));
    const nextCcnId = selectedNodeId != null && shownEntityIds.has(selectedNodeId) ? selectedNodeId : null;
    const previousCcnId = measuredCcnIdRef.current;
    measuredCcnIdRef.current = nextCcnId;
    if (previousCcnId !== nextCcnId) {
      if (previousCcnId != null) pendingScaleIdsRef.current.add(previousCcnId);
      if (nextCcnId != null) pendingScaleIdsRef.current.add(nextCcnId);
    }
    for (const id of pendingScaleIdsRef.current) {
      if (!shownEntityIds.has(id)) pendingScaleIdsRef.current.delete(id);
    }
    if (pendingScaleIdsRef.current.size === 0 || typeof updateNodeInternals !== 'function') return undefined;
    const changedScaleIds = Array.from(pendingScaleIdsRef.current);
    const timeout = setTimeout(() => {
      updateNodeInternals(changedScaleIds);
      changedScaleIds.forEach((id) => pendingScaleIdsRef.current.delete(id));
    }, 50);
    return () => clearTimeout(timeout);
  }, [nodeDistances, selectedNodeId, setNodes, shownEntityIds, updateNodeInternals]);

  // Use the custom animation hook
  const { applyFcosePositions, stopAnimation, isAnimating } = useFlowAnimation(nodes, normalizedGraphEdges, setNodes);
  const layoutContextRef = useRef(null);
  layoutContextRef.current = { ydoc, roomGeneration, teamSlug, teamId: entryContext?.teamId, schemaReady };
  // Track measured extrema incrementally. Pointer movement does not rescan
  // every footprint, and selection count is independent of geometry changes.
  const { bounds: graphBounds, selectedCount } = useGraphBounds(nodes);
  // The deferred CCN timer must not select a node that is being deleted or cut.
  const cancelPendingSelection = useCallback(() => {
    if (pendingSelectionTimerRef.current) {
      clearTimeout(pendingSelectionTimerRef.current);
      pendingSelectionTimerRef.current = null;
      pendingSelectionRef.current = null;
    }
  }, []);
  const layoutNotifyRef = useRef(null);
  const notifyLayoutBusy = useCallback(() => layoutNotifyRef.current?.(LAYOUT_BUSY_MESSAGE), []);
  const layoutTools = useGraphLayoutTools({
    ydoc, nodes, edges: normalizedGraphEdges, setNodes, selectedCount, canUserMutate, isAnimating, isDragging: draggingNodeId !== null,
    containerRef: reactFlowContainerRef, syncAllPositions, onBusy: notifyLayoutBusy, onMenuOpen: cancelPendingSelection,
  });
  const applyFcoseWithGrid = useCallback((options) => applyFcosePositions({ ...options, snapToGrid: layoutTools.gridEnabled }),
    [applyFcosePositions, layoutTools.gridEnabled]);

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
    setSelectedArrow(null);
    setNodes((ns) => (ns.some((n) => n.selected)
      ? ns.map((n) => (n.selected ? { ...n, selected: false } : n))
      : ns));
  }, [setNodes]);

  // Context-dependent Escape (#17 AC-11, #18 AC-6): close the wiki from inside
  // it, leave text fields and dialogs alone, otherwise clear the selection.
  useCanvasEscapeKey({
    onEscapeInWiki: () => {
      if (selectedNodeRef.current) clearCcnRef.current?.();
    },
    onEscapeOnCanvas: deselectAllNodes,
  });
  
  // Opens a concept (the CCN) after DOUBLE_CLICK_DELAY, so that a double-click can
  // cancel it and rename instead. Shared by a select change (onNodesChange) and by
  // a click on the already selected concept (onNodeClick), for which React Flow
  // emits no select change.
  const scheduleConceptActivation = useCallback((node, nodesSnapshot) => {
    // If a context menu is open, or a handle drag just ended, skip all
    // CCN timer scheduling for this selection event.
    const suppressionIsActive = suppressCcnUntilRef.current > Date.now();
    const suppressedNodeMatches = suppressedCcnNodeIdRef.current === null
      || String(suppressedCcnNodeIdRef.current) === String(node.id);
    if (contextMenuOpenRef.current || (suppressionIsActive && suppressedNodeMatches)) return;

    // Cancel any previous pending selection
    clearTimeout(pendingSelectionTimerRef.current);

    // Capture viewport data now, with the snapshot the caller saw.
    const currentViewport = getViewport();

    // Remember the focus that existed before this click so a following
    // double-click can revert to it if the timer below opens the wiki.
    ccnBeforePendingRef.current = selectedNodeRef.current;

    // Store pending selection
    pendingSelectionRef.current = {
      node,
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
  }, [getViewport, setViewport, normalizedGraphEdges]);

  const onNodesChange = useCallback(
    (changes) => {
      changes = layoutTools.adjustChanges(changes);
      if (changes.some((change) => change.type === 'select' && change.selected)) setSelectedArrow(null);
      // Capture the gesture with the batch; the updater can run after pointer-up.
      const isBoxSelecting = boxSelectingRef.current;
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
        const isMultiSelect = shiftKeyRef.current || isBoxSelecting || newSelections.length > 1;
        
        // Detect node selection — delay CCN activation to allow double-click
        // to cancel it and enter inline-edit mode instead.
        // Skip CCN entirely during multi-select operations.
        const selectedChange = newSelections.length === 1 ? newSelections[0] : null;
        if (selectedChange && !isMultiSelect) {
          const newSelectedNode = nodesSnapshot.find(n => n.id === selectedChange.id);
          if (newSelectedNode) scheduleConceptActivation(newSelectedNode, nodesSnapshot);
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
        // A shrinking marquee can deselect many nodes without moving any of them.
        const isDragOperation = !isBoxSelecting
          && (draggingNodeId || (hasPositionChanges && selectChanges.length > 0) || isDragStarting);
        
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
        
        let updatedNodes = applyFlowNodeChanges(filteredChanges, nodesSnapshot);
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
    [draggingNodeId, layoutTools.adjustChanges, scheduleConceptActivation, subtitleMeasurementKeysById, subtitleSchemaKey],
  );

  // A plain click on the only selected concept that is not the open one opens it
  // like a click on an unselected concept (`isConceptOpeningClick` owns the rule).
  // Undo and redo select the restored concept this way, and React Flow emits no
  // select change for a click on a node that is already selected, so
  // onNodesChange never sees that click.
  const onNodeClick = useCallback((event, node) => {
    const currentNodes = getNodes();
    const selectedNodes = currentNodes.filter((candidate) => candidate.selected);
    if (!isConceptOpeningClick(event, {
      nodeId: node.id,
      openId: selectedNodeRef.current?.id,
      pendingId: pendingSelectionRef.current?.node.id,
      selectedIds: selectedNodes.map((candidate) => candidate.id),
    })) return;
    scheduleConceptActivation(selectedNodes[0], currentNodes);
  }, [getNodes, scheduleConceptActivation]);

  const onEdgesChange = useCallback((changes) => {
    changes.forEach((change) => {
      if (change.type === 'select') {
        setSelectedArrow((current) => change.selected ? { owner: navigationOwner, id: change.id }
          : current?.id === change.id ? null : current);
      }
      if (change.type === 'remove') {
        deleteEdge(change.id);
      }
    });
  }, [deleteEdge, navigationOwner]);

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
        const eSrc = String(edge.get('source_concept_uuid') ?? '');
        const eTgt = String(edge.get('target_concept_uuid') ?? '');
        if ((eSrc === sourceId && eTgt === targetId) || (eSrc === targetId && eTgt === sourceId)) {
          return; // silently reject duplicate
        }
      }
    }

    const edgeId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `edge-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

    // AC-1 (story 009): Create edge with '????' label
    const created = createEdge({
      arrow_uuid: edgeId,
      type_name: getDefaultArrowTypeFromSchema(schema),
      source_concept_uuid: sourceId,
      target_concept_uuid: targetId,
      label_forward: '????',
      label_backward: '',
      flipped_direction: false,
      description: '',
    });
    if (created === false) return;

    // AC-2 (story 009): Edge label enters inline edit mode with "????" selected
    setTimeout(() => {
      setEditingEdgeId(edgeId);
    }, 120);
  }, [createEdge, edgesMap, schema]);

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
    setNodes((ns) => applyNodeSelection(ns));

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

    const created = createEntity({
      concept_uuid: conceptUuid,
      type_name: 'unidentified_flying_concept',
      label: '????',
      description: '',
      position_x: flowPos.x,
      position_y: flowPos.y,
      has_wiki: false,
      is_unplaced: false,
    });
    if (created === false) return null;
    // A concept you create stays on a filtered map until you refresh.
    holdConcepts([conceptUuid]);

    return conceptUuid;
  }, [createEntity, holdConcepts]);

  const selectEntityType = useCallback((entityId, typeName) => {
    const current = graphRecords.readGraphRecord(entitiesMap?.get(String(entityId)));
    const initialValues = subsetInitialValues({ schema, typeName, graphSubset, current, filterTerms: mapFilter.terms });
    return updateEntityType(String(entityId), typeName, initialValues);
  }, [entitiesMap, graphSubset, mapFilter.terms, schema, updateEntityType]);

  // Double-click on empty canvas → create UFC node immediately, then open TSM
  const onPaneDoubleClick = useCallback((event) => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    // Only trigger when clicking the pane background, not nodes/edges
    const target = event.target;
    if (!target.classList?.contains('react-flow__pane') || spotlightRef.current?.conceptAt(event) != null) return;

    const screenX = event.clientX;
    const screenY = event.clientY;
    // Convert screen coords to flow coords for the node position
    const flowPos = screenToFlowPosition({ x: screenX, y: screenY });

    // Create a UFC node immediately so the user sees it appear below the TSM.
    // Offset: a bit left and above the click point so the TSM sits over the node.
    const nodePos = { x: flowPos.x - 30, y: flowPos.y - 20 };
    const nodeId = createImmediateUfcNode(nodePos);
    if (!nodeId) return;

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
      selectEntityType(changeTypeNodeId, typeName);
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
        if (selectEntityType(pendingNodeId, typeName) === false) return;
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
        if (selectEntityType(pendingNodeId, typeName) === false) return;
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

      const created = createEntity({
        concept_uuid: conceptUuid,
        type_name: typeName,
        label: '????',
        description: '',
        position_x: flowPos.x,
        position_y: flowPos.y,
        has_wiki: false,
        is_unplaced: false,
        ...subsetInitialValues({ schema, typeName, graphSubset, current: undefined, filterTerms: mapFilter.terms }),
      });
      if (created === false) return;
      holdConcepts([conceptUuid]);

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
  }, [createEntity, graphSubset, holdConcepts, mapFilter.terms, schema, selectEntityType, tsmMode]);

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
          const eSrc = String(edge.get('source_concept_uuid') ?? '');
          const eTgt = String(edge.get('target_concept_uuid') ?? '');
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
      const created = createEdge({
        arrow_uuid: edgeId,
        type_name: getDefaultArrowTypeFromSchema(schema),
        source_concept_uuid: sourceId,
        target_concept_uuid: targetId,
        label_forward: '????',
        label_backward: '',
        flipped_direction: false,
        description: '',
      });
      if (created === false) return;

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

    const created = createEntityAndEdge(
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
        type_name: getDefaultArrowTypeFromSchema(schema),
        source_concept_uuid: String(sourceNodeId),
        target_concept_uuid: nodeId,
        label_forward: '????',
        label_backward: '',
        flipped_direction: false,
        description: '',
      },
    );
    if (created === false) return;
    holdConcepts([nodeId]);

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
  }, [screenToFlowPosition, createEntityAndEdge, createEdge, edgesMap, schema, holdConcepts]);

  // Prevent self-connections (same source and target node).
  const isValidConnection = useCallback((connection) => {
    return connection.source !== connection.target;
  }, []);

  // Track when dragging starts
  const onNodeDragStart = useCallback((_event, node) => {
    stopAnimation('drag-start');
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    const liveNodes = getNodes();
    const dragged = liveNodes.find((current) => current.id === node.id) ?? node;
    const targets = dragged.selected ? liveNodes.filter((current) => current.selected) : [dragged];
    dragTargetsRef.current = { document: ydoc, ids: targets.map((current) => String(current.id)) };
    cancelPendingSelection();
    layoutTools.beginDrag(node.id);
    setDraggingNodeId(node.id);
  }, [cancelPendingSelection, getNodes, layoutTools.beginDrag, stopAnimation, ydoc]);


  // Track when dragging stops - sync position to Y.js
  const onNodeDragStop = useCallback((_event, node) => {
    setDraggingNodeId(null);
    const snappedPositions = layoutTools.endDrag();

    const drag = dragTargetsRef.current;
    dragTargetsRef.current = null;
    if (drag && drag.document !== ydoc) return;
    // Persist the original dragged selection as one validated atomic batch,
    // even if selection/presentation changed while the pointer was down.
    const liveNodes = getNodes();
    const byId = new Map(liveNodes.map((current) => [String(current.id), current]));
    const draggedLive = byId.get(String(node.id));
    const ids = drag?.ids ?? (draggedLive?.selected
      ? liveNodes.filter((current) => current.selected).map((current) => String(current.id))
      : [String(node.id)]);
    const positions = snappedPositions ?? ids.map((id) => ({ id, position: (byId.get(id) ?? (id === String(node.id) ? node : null))?.position }));
    if (syncAllPositions(positions) === false) {
      const rejectedIds = new Set(positions.map(({ id }) => String(id)));
      setNodes((current) => layoutContextRef.current.ydoc === ydoc
        ? restoreNodePositions(current, rejectedIds, entitiesMap) : current);
    }

    // Expose for E2E verification (the node actually under the cursor).
    if (typeof window !== 'undefined') {
      const exposed = draggedLive ?? node;
      window.__lastDragUpdate = {
        id: String(exposed.id),
        position: exposed.position,
        at: Date.now(),
      };
    }
  }, [entitiesMap, getNodes, layoutTools.endDrag, setNodes, syncAllPositions, ydoc]);

  const dynamicMinZoom = useMemo(() => {
    const bounds = graphBounds;
    return getDynamicMinZoom({
      bounds,
      viewportWidth: graphViewportSize.width,
      viewportHeight: graphViewportSize.height,
      defaultMinZoom: DEFAULT_MIN_ZOOM,
    });
  }, [graphBounds, graphViewportSize.width, graphViewportSize.height]);

  const panTranslateExtent = useMemo(() => getPanTranslateExtent({
    bounds: graphBounds,
    viewportWidth: graphViewportSize.width,
    viewportHeight: graphViewportSize.height,
    zoom: viewportZoom,
  }), [graphBounds, graphViewportSize.height, graphViewportSize.width, viewportZoom]);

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
      bounds: graphBounds,
    };
  }, [dynamicMinZoom, graphViewportSize.width, graphViewportSize.height, graphBounds]);

  // React to the existing shared claim, including an abandoned owner's expiry.
  useEffect(() => {
    if (!ydoc) return undefined;
    const meta = ydoc.getMap('layoutMeta');
    let expiryTimer;
    const changed = () => {
      clearTimeout(expiryTimer);
      setLayoutClaimVersion((version) => version + 1);
      const claim = meta.get(LAYOUT_CLAIM_KEY);
      if (claim?.status === 'running') {
        const remaining = LAYOUT_CLAIM_STALE_MS + 1 - (Date.now() - Number(claim.startedAt ?? 0));
        if (remaining > 0) expiryTimer = setTimeout(() => setLayoutClaimVersion((version) => version + 1), remaining);
      }
    };
    meta.observe(changed);
    changed();
    return () => {
      clearTimeout(expiryTimer);
      meta.unobserve(changed);
    };
  }, [ydoc]);

  const runAutoSeededLayout = useAutoSeededLayout({
    ydoc,
    nodeCount: nodes.length,
    draggingNodeId,
    graphSubset,
    applyFcosePositions: applyFcoseWithGrid,
    layoutContextRef,
    autoSeededRunRef: hasAutoSeededLayoutRunRef,
    updateLayoutMetrics,
  });

  useEffect(() => {
    const existingClaim = ydoc?.getMap('layoutMeta').get(LAYOUT_CLAIM_KEY);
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

    // Stored seeds keep their coordinates. Only origin-only legacy seeds need
    // randomized calculation.
    runAutoSeededLayout();
    return undefined;
  }, [
    entities,
    runAutoSeededLayout,
    isAnimating,
    isSeededWorkspace,
    isSynced,
    layoutClaimVersion,
    nodes,
    schemaLoading,
    subtitleMeasurementKeysById,
    subtitleSchemaKey,
    ydoc,
  ]);

  const clearCcn = useCallback(({ clearNodeSelection = true } = {}) => {
    // Clear the local CCN baseline, but retain the last observed route until
    // navigation commits. Otherwise an intermediate render with the old node
    // route mistakes it for Back, re-focuses that node and clears arrow selection.
    prevCcnIdRef.current = null;
    hasAppliedInitialRouteRef.current = true;
    if (publicSlug) navigate(conceptLocation(publicSlug, null, routeSearchRef.current));
    setSelectedNode(null);
    setSelectedArrow(null);
    if (clearNodeSelection) {
      setNodes((curr) => applyNodeSelection(curr));
    }
  }, [publicSlug, navigate, setNodes]);

  // Expose clearCcn to earlier callbacks (onNodeDoubleClick) via a ref to dodge
  // the temporal-dead-zone on this `const` declared after them.
  useEffect(() => {
    clearCcnRef.current = clearCcn;
  }, [clearCcn]);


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
      // The whole selection when the clicked concept is part of it.
      targetIds: contextMenuTargetIds(node.id, getNodes().filter((n) => n.selected).map((n) => n.id)),
    });
  }, [getNodes]);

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

  // --- Graph undo/redo: the history for the command layer and the toolbar, and select-and-reveal after a step ---
  const clearArrowSelection = useCallback(() => setSelectedArrow(null), []);
  const selectArrow = useCallback((arrowId) => setSelectedArrow({ owner: navigationOwner, id: arrowId }), [navigationOwner]);
  const [sharedDrawerOpen, setSharedDrawerOpen] = useState(false);
  const { history, feedback: historyFeedback, notify: notifyHistory } = useGraphUndoControls({
    nodes,
    visibleConceptIds: subsetEntityIds,
    visibleArrowIds: arrowIds,
    holdConcepts,
    setNodes,
    clearArrowSelection,
    selectArrow,
    detailPanelOpen: Boolean(selectedNode),
    detailPanelWidth,
    sharedDrawerOpen,
    layoutRun: layoutTools.layoutRun,
  });
  layoutNotifyRef.current = notifyHistory;

  // --- Graph clipboard (copy, cut, paste, duplicate, select all) ---
  // The wiring lives in useCanvasClipboard, shared with the component-test
  // workspace; App only says how it stores selection and focus.
  const canMutateGraph = canUserMutate && !isAnimating && !layoutTools.layoutRun.isAnimating && draggingNodeId == null;
  const detailPanelWidthRef = useRef(detailPanelWidth);
  detailPanelWidthRef.current = detailPanelWidth;
  const deleteFromContextMenuRef = useRef(null);
  const canvasClipboard = useCanvasClipboard({
    ydoc,
    schema,
    graphSubset,
    kbSlug: editorSlug,
    canMutate: canMutateGraph,
    minZoom: dynamicMinZoom,
    nodes,
    getSelectedIds: () => getNodes().filter((n) => n.selected).map((n) => String(n.id)),
    // A selection set directly on the nodes never activates the CCN.
    selectExactly: (ids) => setNodes((current) => applyNodesSelection(current, ids)),
    getFocusedConceptId: () => selectedNodeRef.current?.id ?? null,
    cancelPendingFocus: cancelPendingSelection,
    onFocusedConceptRemoved: () => clearCcn(),
    containerRef: reactFlowContainerRef,
    getPanelRight: () => (selectedNodeRef.current
      ? getDetailPanelFrame({
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        panelWidth: detailPanelWidthRef.current,
      }).right
      : null),
    insertGraphFragment,
    deleteEntities,
    holdConcepts,
    // The menu's targets: the selection, or the clicked concept.
    requestDelete: (nodeIds) => deleteFromContextMenuRef.current?.(nodeIds),
  });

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
    canMutate: canMutateGraph,
    clipboard: canvasClipboard.clipboard,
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
    focusSearch: () => searchControlRef.current?.openSearch(),
    history,
  });
  useHistoryShortcuts(dispatch);
  useSearchShortcut(dispatch);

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
    if (!nodeId) return;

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

  // Deleting concepts (Backspace on the selection, the context menu, Delete or
  // Backspace on the focused concept) asks no confirmation: it is one undo step.
  const { onBeforeDelete, onNodesDelete, onContextDeleteNodes } = useConceptDeletion({
    deleteEntities, dispatch, getNodes, getEdges, selectedNode, selectedNodeRef, clearCcn, cancelPendingSelection, closeContextMenu, canUserMutate,
  });
  deleteFromContextMenuRef.current = onContextDeleteNodes;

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
  // One path opens a concept for a link, the to-do list and the Changes drawer: hold it first when the filter hides it.
  const openersRef = useRef({});
  const openWhenPresent = useOpenWhenPresent({
    getNode, nodes, subsetIds: subsetEntityIds, holdConcepts, openersRef,
  });
  const openWikiTarget = useCallback((targetNode) => {
    const liveNodes = getNodes();
    if (targetNode && targetNode.id !== selectedNode?.id) {
      // Programmatically select the node by updating nodes
      setNodes((currentNodes) => applyNodeSelection(currentNodes, targetNode.id));
      // Trigger the selection which will handle viewport animation
      setSelectedNode(targetNode);
      
      const currentViewport = getViewport();
      const windowWidth = window.innerWidth;
      const windowHeight = window.innerHeight;
      
      // Calculate viewport to show selected node and its neighbors
      const newViewport = calculateViewportForSelection(
        targetNode,
        liveNodes,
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
  }, [getNodes, normalizedGraphEdges, selectedNode, getViewport, setViewport, setNodes]);

  // A link names its concept by id (rename-safe), or by title for legacy links. A concept the filter hides is held and
  // opens when its card is there.
  const handleWikiLinkClick = useCallback((payload) => {
    const targetId = typeof payload === 'object' && payload !== null ? payload.targetId : null;
    const linkText = typeof payload === 'object' && payload !== null ? payload.target : payload;
    let conceptId = targetId ? String(targetId) : null;
    if (!conceptId && linkText) {
      const wanted = String(linkText).toLowerCase();
      const byTitle = (title) => String(title ?? '').trim().toLowerCase() === wanted;
      conceptId = getNodes().find((node) => byTitle(getNodeTitle(node)))?.id
        ?? entities.find((entity) => subsetEntityIds.has(String(entity.concept_uuid)) && byTitle(entity.label))?.concept_uuid
        ?? null;
    }
    if (conceptId != null) openWhenPresent(conceptId, 'wiki');
  }, [entities, getNodes, openWhenPresent, subsetEntityIds]);

  // Story 031: select a node as the CCN and animate the viewport to it. Used by
  // the URL→CCN reconciliation (back/forward, deep links) so a routed focus
  // looks identical to a click-driven one.
  const focusNodeId = useCallback((targetNode) => {
    if (!targetNode) return;
    setSelectedArrow(null);
    setNodes((curr) => applyNodeSelection(curr, targetNode.id));
    setSelectedNode(targetNode);
    const newViewport = calculateViewportForSelection(
      targetNode,
      getNodes(),
      normalizedGraphEdges,
      getViewport(),
      window.innerWidth,
      window.innerHeight,
    );
    setViewport(newViewport, { duration: 500, easing: (t) => t * (2 - t) });
  }, [getNodes, normalizedGraphEdges, getViewport, setViewport]);

  // History provides identities only. Resolve again against today's visible
  // projection and React Flow's current indexed records, never historical labels.
  const handleChangeSelect = useCallback(({ kbId, accountId, objectKind, objectId }) => {
    const entry = getCurrentEntry(editorSlug);
    if (entry?.kbId !== kbId || entry.accountId !== accountId || getStoredUserSession()?.userId !== accountId
      || entryContext?.kbId !== kbId || entryContext.accountId !== accountId) return false;
    if (pendingSelectionTimerRef.current) {
      clearTimeout(pendingSelectionTimerRef.current);
      pendingSelectionTimerRef.current = null;
      pendingSelectionRef.current = null;
    }
    if (objectKind === 'arrow') {
      const edge = navigationTargets.arrowIds.has(objectId) ? getEdge(objectId) : null;
      if (!edge || !getNode(edge.source) || !getNode(edge.target)) return false;
      clearCcn();
      setSelectedArrow({ owner: navigationOwner, id: objectId });
      fitView({ nodes: [{ id: edge.source }, { id: edge.target }], padding: 0.3, duration: 500, minZoom: 0 });
    } else if (objectKind === 'concept' || objectKind === 'wiki') {
      if (!navigationTargets.conceptIds.has(objectId) || !openWhenPresent(objectId, 'change')) return false;
    } else return false;
    return true;
  }, [clearCcn, entryContext, fitView, getEdge, getNode, navigationOwner, navigationTargets, openWhenPresent, editorSlug]);

  const openFocusedTarget = useCallback((node) => {
    setFieldToHighlight(null);
    focusNodeId(node);
  }, [focusNodeId]);

  // A result opens the real card after the search has brought it back.
  const openConceptFromSearch = useCallback((conceptId) => {
    const node = getNode(String(conceptId));
    if (node) openFocusedTarget(node);
  }, [getNode, openFocusedTarget]);
  const closeConceptFromSearch = useCallback(() => {
    if (selectedNodeRef.current) clearCcn({ clearNodeSelection: false });
  }, [clearCcn]);
  const getSearchInsetLeft = useCallback(
    () => getCoveredLeftInset({ detailPanelOpen: Boolean(selectedNode), detailPanelWidth, sharedDrawerOpen }),
    [detailPanelWidth, selectedNode, sharedDrawerOpen],
  );
  const mapSearch = useMapSearch({
    filter: mapFilter,
    inputRef: searchInputRef,
    schema,
    nodes,
    setNodes,
    clearArrowSelection,
    closeOpenConcept: closeConceptFromSearch,
    openConcept: openConceptFromSearch,
    getInsetLeft: getSearchInsetLeft,
  });

  // Story 031 (CCN→URL): when the CCN changes locally (node click, wiki-link
  // navigation) reflect it in the URL so each focus is its own browser-history
  // entry. Acting only on a genuine CCN transition keeps it StrictMode-safe and
  // prevents a mount-time render from clobbering a deep link. Clearing is
  // handled imperatively by the gesture handlers (see below). AC-1.
  useEffect(() => {
    if (!publicSlug) return;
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
    navigate(conceptLocation(publicSlug, ccnId, routeSearchRef.current));
  }, [selectedNode?.id, routeConceptUuid, publicSlug, navigate]);

  // Story 031 (URL→CCN): derive the CCN from the route for browser back/forward,
  // deep-link cold loads, and a graceful fallback when the linked node does not
  // exist. Acting only on a route transition (or the not-yet-applied initial
  // route) avoids fighting the CCN→URL effect above. AC-2, AC-3, AC-6, AC-7.
  useEffect(() => {
    if (!publicSlug) return;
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
        navigate(conceptLocation(publicSlug, null, routeSearchRef.current), { replace: true });
      } else if (filterActive && subsetEntityIds.has(routeId) && !shownEntityIds.has(routeId)) {
        // A link names a concept the filter hides: hold it, and this effect runs again when its card arrives.
        holdConcepts([routeId]);
      }
      // else: the concept exists but its node is not laid out yet, or data is
      // still hydrating → retry when `nodes`/`entities`/`isSynced` change
      // (prevRouteIdRef is intentionally left stale so the transition is pending).
    } else {
      // Route has no node segment → clear the CCN (e.g. Back to the team root).
      prevRouteIdRef.current = null;
      hasAppliedInitialRouteRef.current = true;
      setSelectedNode((prev) => (prev ? null : prev));
      setNodes((curr) => applyNodeSelection(curr));
    }
  }, [routeConceptUuid, nodes, entities, isSynced, publicSlug, navigate, focusNodeId, selectedNode?.id, filterActive, holdConcepts, subsetEntityIds, shownEntityIds]);

  // Story 031 (AC-4): clicking empty canvas clears the CCN and imperatively
  // navigates to the knowledge base's editor root, making the clear action its own history entry.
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

  const onPaneClick = useCallback((event) => {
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
    const previewId = isPlainNodeClick(event) ? spotlightRef.current?.conceptAt(event) : null;
    if (previewId != null && openWhenPresent(previewId, 'spotlight')) return;
    // Navigate imperatively (from the event handler, not the CCN→URL effect) so
    // the route reliably flushes to the team root and clearing becomes its own
    // history entry; the URL→CCN effect then clears the CCN to match. AC-4.
    clearCcn();
  }, [clearCcn, openWhenPresent]);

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

    const created = createEntityAndEdge(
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
        type_name: getDefaultArrowTypeFromSchema(schema),
        source_concept_uuid: ccnId,
        target_concept_uuid: newNodeId,
        label_forward: '????',
        label_backward: '',
        flipped_direction: false,
        description: '',
      },
      { registerWiki: true },
    );
    if (created === false) return null;
    holdConcepts([newNodeId]);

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
    holdConcepts,
    schema,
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
      const match = getNodes().find((node) => getNodeTitle(node).toLowerCase() === String(targetTitle).toLowerCase());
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
      type_name: getDefaultArrowTypeFromSchema(schema),
      source_concept_uuid: ccnId,
      target_concept_uuid: resolvedTargetId,
      label_forward: '????',
      label_backward: '',
      flipped_direction: false,
      description: '',
    });
  }, [selectedNode, getNodes, graphEdges, createEdge, schema]);

  // Handle todo item clicks - select node and highlight field
  const openTodoTarget = useCallback((targetNode, fieldName) => {
    const liveNodes = getNodes();
    // Select the node
    setNodes((currentNodes) => applyNodeSelection(currentNodes, targetNode.id));
    setSelectedNode(targetNode);
    setFieldToHighlight(fieldName);
    
    const currentViewport = getViewport();
    const windowWidth = window.innerWidth;
    const windowHeight = window.innerHeight;
    
    // Calculate viewport to show selected node and its neighbors
    const newViewport = calculateViewportForSelection(
      targetNode,
      liveNodes,
      normalizedGraphEdges,
      currentViewport,
      windowWidth,
      windowHeight
    );
    
    setViewport(
      newViewport,
      { duration: 500, easing: (t) => t * (2 - t) }
    );
  }, [getNodes, normalizedGraphEdges, getViewport, setViewport, setNodes]);
  openersRef.current = {
    wiki: openWikiTarget,
    todo: openTodoTarget,
    change: openFocusedTarget,
    spotlight: openFocusedTarget,
  };
  const handleTodoSelect = useCallback((nodeId, fieldName) => {
    setSelectedArrow(null);
    openWhenPresent(nodeId, 'todo', fieldName);
  }, [openWhenPresent]);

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

  // The wiki opens from the selected card's pre-animation viewport. Later
  // unrelated card movement must not rerender its editor with a new object.
  const detailPanelViewport = useMemo(() => selectedNode ? getViewport() : null, [getViewport, selectedNode]);

  const identityPanel = useMemo(() => (
    <IdentityPanel
      kbName={currentEntry.kbName || teamSlug}
      teamName={currentEntry.teamName}
      currentKbSlug={editorSlug}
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
    />
  ), [currentEntry.kbName, currentEntry.teamName, currentEntry.teamId, teamSlug,
    editorSlug, identityUsername, currentUser, otherUsers, onEnterKnowledgebase,
    searchParams, setSearchParams, liveUserSession?.isAdmin, onLogout]);

  // Edits anywhere in the shared document make the publication comparison stale.
  const subscribeToDocumentChanges = useCallback((listener) => {
    if (!ydoc) return undefined;
    ydoc.on('update', listener);
    return () => ydoc.off('update', listener);
  }, [ydoc]);

  // The publish control sits beside the identity panel, in the same top-right group.
  const topRightControls = useMemo(() => (
    <>
      <PublishControl
        key={currentEntry.kbId}
        kbId={currentEntry.kbId}
        capturePublication={capturePublication}
        canCapture={isSynced}
        subscribeToChanges={subscribeToDocumentChanges}
      />
      {identityPanel}
    </>
  ), [capturePublication, currentEntry.kbId, identityPanel, isSynced, subscribeToDocumentChanges]);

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
        <MemoSharedDrawer onSelectNode={handleTodoSelect} navigationTargets={navigationTargets} onGoToObject={handleChangeSelect}
          onOpenChange={setSharedDrawerOpen} search={mapSearch} filter={mapFilter} openConceptId={selectedNode?.id} searchControlRef={searchControlRef} />
        
        {/* Detail Panel Overlay */}
        {selectedNode && (
          <MemoDetailPanel
            key={selectedNode.id}
            nodeTitle={getNodeTitle(selectedNode)}
            onClose={handleClosePanel}
            onWikiLinkClick={handleWikiLinkClick}
            onCreateEntityFromWiki={handleCreateEntityFromWiki}
            onEnsureRelationFromWiki={handleEnsureRelationFromWiki}
            graphEdges={graphEdges}
            visibleEntityIds={subsetEntityIds}
            onCreateEdge={createEdge}
            nodeId={selectedNode.id}
            nodePosition={selectedNode.position}
            viewport={detailPanelViewport}
            fieldToHighlight={fieldToHighlight}
            onHighlightComplete={handleHighlightComplete}
            onPanelWidthChange={setDetailPanelWidth}
          />
        )}

        {/* Floating Button Bar - positioned over the graph area (right half) */}
        <MemoFloatingButtonBar
          dispatch={dispatch}
          clipboard={canvasClipboard.toolbar}
          layoutTools={layoutTools}
          identityPanel={topRightControls}
          isAnimating={isAnimating || layoutTools.layoutRun.isAnimating}
          history={history}
          historyFeedback={historyFeedback}
        />
        
        <FilterDuplicateNotice filter={mapFilter} onShow={mapSearch.showConcept} insetLeft={getSearchInsetLeft()} />
        <FilterEmptyNotice filter={mapFilter} />

        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={FLOW_NODE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onBeforeDelete={onBeforeDelete}
          onNodesDelete={onNodesDelete}
          deleteKeyCode={DELETE_KEY_CODE}
          onConnect={onConnect}
          onConnectStart={onConnectStart}
          onConnectEnd={onConnectEnd}
          isValidConnection={isValidConnection}
          onNodeDragStart={onNodeDragStart}
          onNodeDragStop={onNodeDragStop}
          onDoubleClick={onPaneDoubleClick}
          onNodeClick={onNodeClick}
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
          panOnDrag={FLOW_PAN_BUTTONS}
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
          proOptions={FLOW_PRO_OPTIONS}
        >
          <GraphLayoutOverlay gridEnabled={layoutTools.gridEnabled} lines={layoutTools.lines} />
          <FilteredNodeSpotlight ref={spotlightRef} filter={mapFilter} schema={schema} nodes={nodes} relations={graphEdges} />
        </ReactFlow>

        {/* Inline Edge Label Input — positioned at the edge midpoint */}
        <InlineEdgeLabelInput
          edgeId={editingEdgeId}
          nodes={nodes}
          edges={graphEdges}
          tabFocusNodeId={compoundCreationNodeId}
          onClose={handleEdgeLabelClose}
          onTabComplete={handleEdgeLabelTabComplete}
        />

        {/* Clipboard results for screen readers; the selection is the visual feedback. */}
        <p className="sr-only" aria-live="polite" data-testid="graph-announcer">{canvasClipboard.announcement}</p>

        {/* Graph Context Menu — absolutely positioned at the right-click location */}
        <GraphContextMenu
          menuState={contextMenu}
          selectedCount={selectedCount}
          {...canvasClipboard.contextMenu.props(contextMenu, closeContextMenu)}
          onDeselectAll={handleContextDeselectAll}
          onClose={closeContextMenu}
          onFitMap={handleContextFitMap}
          onZoomTo100={handleContextZoomTo100}
          onAddNode={handleContextAddNode}
          onEditTitle={handleContextEditTitle}
          onChangeType={handleContextChangeType}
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
          suggestedTypeName={tsmSuggestedTypeName}
          onSelect={handleTsmSelect}
          onCancel={handleTsmCancel}
        />
      </div>
    </div>
  );
}

/**
 * The editor route `/:publicSlug/editor[/concepts/:conceptUuid]`. Rooms, API
 * paths and session storage are keyed by the editor slug, so the URL's public
 * slug is resolved to the knowledge base first and the room mounts only once
 * that is known, so there is no second room join. An unknown, deleted or
 * forbidden knowledge base goes back to the start page.
 */
function KnowledgebaseRoom() {
  const { publicSlug } = useParams();
  const [attempt, setAttempt] = useState(0);
  const [resolution, setResolution] = useState(null);
  const current = resolution?.publicSlug === publicSlug && resolution.attempt === attempt ? resolution : null;

  useEffect(() => {
    if (!publicSlug) return undefined;
    const controller = new AbortController();
    resolveKnowledgebase({ publicSlug, signal: controller.signal }).then(
      (kb) => {
        if (controller.signal.aborted) return;
        setResolution(kb?.slug
          ? { publicSlug, attempt, status: 'resolved', editorSlug: kb.slug }
          : { publicSlug, attempt, status: 'denied' });
      },
      (error) => {
        if (controller.signal.aborted) return;
        setResolution({
          publicSlug,
          attempt,
          status: error?.status === 404 || error?.status === 403 ? 'denied' : 'unreachable',
        });
      },
    );
    return () => controller.abort();
  }, [publicSlug, attempt]);

  if (!publicSlug || current?.status === 'denied') {
    return <Navigate to="/" replace state={{ accessError: true }} />;
  }
  if (current?.status === 'unreachable') {
    return (
      <CollaborationStartupScreen
        startupState={StartupState.ERROR}
        error={null}
        onRetry={() => setAttempt((count) => count + 1)}
      />
    );
  }
  if (!current) {
    return (
      <CollaborationStartupScreen
        startupState={StartupState.CHECKING}
        error={null}
        onRetry={() => {}}
      />
    );
  }
  return <EditorRoom key={current.editorSlug} slug={current.editorSlug} publicSlug={publicSlug} />;
}

function EditorRoom({ slug, publicSlug }) {
  const navigate = useNavigate();
  const location = useLocation();
  const setActiveKnowledgebaseContext = useSetAtom(activeKnowledgebaseContextAtom);
  const store = useStore();
  const userSession = useUserSession();
  const initialAuthSession = getStoredAuthSession();
  const [renewedToken, setRenewedToken] = useState(null);
  const [renewalFailed, setRenewalFailed] = useState(false);
  // The access map has no row for this knowledge base: nothing to choose, no way in.
  const [accessDenied, setAccessDenied] = useState(false);
  const [activeEntry, setActiveEntry] = useState(() => getCurrentEntry(slug));
  const currentRenewedToken = renewedToken?.kbSlug === slug
    && renewedToken.accountId === userSession?.userId ? renewedToken.token : null;
  const authSession = currentRenewedToken
    ? { ...initialAuthSession, token: currentRenewedToken }
    : initialAuthSession;

  useEffect(() => {
    document.title = buildKnowledgebasePageTitle(activeEntry?.kbSlug === slug ? activeEntry.kbName : null);
    return () => {
      document.title = buildKnowledgebasePageTitle();
    };
  }, [activeEntry?.kbName, activeEntry?.kbSlug, slug]);

  useEffect(() => {
    if (!slug) {
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    const storedEntry = getCurrentEntry(slug);
    // An entry left by another account in this tab says nothing about this one.
    const currentEntry = storedEntry?.accountId === userSession?.userId ? storedEntry : null;
    setRenewalFailed(false);
    setAccessDenied(false);
    const isCurrentAccount = () => !cancelled && getStoredUserSession()?.userId === userSession?.userId;

    const renewEntry = async () => {
      let target = currentEntry && {
        kbName: currentEntry.kbName || slug,
        teamId: currentEntry.teamId || undefined,
        teamName: currentEntry.teamName || '',
        adminContext: !currentEntry.teamId,
      };

      if (!target) {
        // A link opened in a tab that never entered this knowledge base: enter
        // it when the way in is unambiguous, otherwise let the person choose.
        let groups;
        try {
          groups = await listMyKnowledgebaseAccess();
        } catch {
          if (isCurrentAccount()) setRenewalFailed(true);
          return;
        }
        if (!isCurrentAccount()) return;
        const choice = chooseEntryFor(groups, slug);
        if (choice.kind === 'none') {
          setAccessDenied(true);
          setRenewalFailed(true);
          return;
        }
        if (choice.kind === 'choose') {
          setRenewalFailed(true);
          return;
        }
        target = choice;
      }

      try {
        await enterKnowledgebase({
          store,
          signal: controller.signal,
          kbSlug: slug,
          kbName: target.kbName,
          teamId: target.teamId,
          teamName: target.teamName,
          adminContext: target.adminContext,
        });
        if (!cancelled && getStoredUserSession()?.userId === userSession?.userId) {
          const nextEntry = getCurrentEntry(slug);
          setRenewedToken({ kbSlug: slug, accountId: nextEntry.accountId, token: getStoredAuthSession()?.token || null });
          setActiveEntry(nextEntry);
        }
      } catch (error) {
        if (error.name === 'AbortError') return;
        if (!cancelled && getStoredUserSession()?.userId === userSession?.userId) {
          clearStoredAuthToken();
          setRenewalFailed(true);
        }
      }
    };

    void renewEntry();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [slug, store, userSession?.userId]);

  useEffect(() => {
    const context = slug && activeEntry?.kbSlug === slug && activeEntry.kbId
      && activeEntry.accountId && activeEntry.accountId === userSession?.userId
      ? { kbId: activeEntry.kbId, accountId: activeEntry.accountId, kbSlug: slug, teamId: activeEntry.teamId || '' }
      : null;
    setActiveKnowledgebaseContext(context);

  }, [activeEntry, setActiveKnowledgebaseContext, slug, userSession?.userId]);
  useEffect(() => () => {
    setActiveKnowledgebaseContext(null);
  }, [setActiveKnowledgebaseContext]);
  const handleEnterKnowledgebase = useCallback(async (nextSlug) => {
    if (nextSlug !== slug) {
      const next = await resolveKnowledgebase({ slug: nextSlug });
      if (!next?.public_slug) throw new Error('Could not open the knowledgebase.');
      navigate(editorPath(next.public_slug));
      return;
    }

    const nextAuthSession = getStoredAuthSession();
    const nextEntry = getCurrentEntry(slug);
    if (!nextAuthSession?.token || !nextEntry?.kbId || nextEntry.accountId !== getStoredUserSession()?.userId) {
      setRenewalFailed(true);
      return;
    }

    setRenewalFailed(false);
    setRenewedToken({ kbSlug: slug, accountId: nextEntry.accountId, token: nextAuthSession.token });
    setActiveEntry(nextEntry);
  }, [navigate, slug]);

  const handleLogout = useCallback(() => {
    graphClipboardStore.forget();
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

  if (!currentRenewedToken && !renewalFailed) {
    return (
      <CollaborationStartupScreen
        startupState={StartupState.CHECKING}
        error={null}
        onRetry={() => {}}
      />
    );
  }

  if (renewalFailed || !authSession?.token || authSession.teamSlug !== slug) {
    return (
      <Navigate
        to="/"
        replace
        state={accessDenied
          ? { accessError: true }
          : { requestedKbSlug: slug, returnTo: location.pathname }}
      />
    );
  }


  return (
    <YjsInitializer
      key={slug}
      teamSlug={slug}
      token={authSession.token}
      userName={authSession.username}
      onAuthFailure={handleAuthFailure}
    >
      <ReactFlowProvider>
        <NodeMeasurementProvider>
          <FlowContent
            teamSlug={getDisplayTeamSlug(slug)}
            editorSlug={slug}
            publicSlug={publicSlug}
            entryContext={activeEntry}
            onEnterKnowledgebase={handleEnterKnowledgebase}
            onLogout={handleLogout}
          />
        </NodeMeasurementProvider>
      </ReactFlowProvider>
    </YjsInitializer>
  );
}

function RootAuthPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const setActiveKnowledgebaseContext = useSetAtom(activeKnowledgebaseContextAtom);
  const setTransition = useSetAtom(knowledgebaseTransitionAtom);
  const existingSession = getStoredAuthSession();
  const requestedKbSlug = typeof location.state?.requestedKbSlug === 'string' ? location.state.requestedKbSlug : '';
  const forceTeamEntry = location.state?.forceTeamEntry === true || searchParams.get('forceTeamEntry') === '1'
    || location.state?.accessError === true || Boolean(requestedKbSlug);

  useEffect(() => {
    setActiveKnowledgebaseContext(null);
    setTransition(null);
  }, [setActiveKnowledgebaseContext, setTransition]);

  const userSession = useUserSession();

  const handleAccountLogout = useCallback(() => {
    graphClipboardStore.forget();
    clearStoredUserToken();
    clearStoredAuthToken();
    notifyUserSessionChanged();
    navigate('/login', { replace: true });
  }, [navigate]);

  if (existingSession?.teamSlug && !forceTeamEntry) {
    return (
      <EditorRedirect
        editorSlug={existingSession.teamSlug}
        onFailed={() => navigate('/', { replace: true, state: { forceTeamEntry: true } })}
      />
    );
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
        autoEnter={location.state?.accessError !== true && !requestedKbSlug && !searchParams.get('panel')}
        requestedKbSlug={requestedKbSlug}
        onEntered={async (kbSlug) => {
          const kb = await resolveKnowledgebase({ slug: kbSlug });
          if (!kb?.public_slug) throw new Error('Could not open the knowledgebase.');
          const root = editorPath(kb.public_slug);
          // A shared link: after choosing, go back to the page that was asked for.
          const returnTo = location.state?.returnTo;
          const backToLink = kbSlug === requestedKbSlug && typeof returnTo === 'string'
            && (returnTo === root || returnTo.startsWith(`${root}/`));
          navigate(backToLink ? returnTo : root);
        }}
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
      const session = await loginWithEmailPassword(preview.email, password);
      setStoredUserToken(session.token);
      notifyUserSessionChanged();
      navigate('/', { replace: true });
    } catch (err) {
      setError(err?.message || 'Could not accept the invitation. The link may have expired.');
    } finally {
      setSubmitting(false);
    }
  }, [navigate, preview, token]);

  return (
    <AcceptInvitationScreen
      hasToken={Boolean(token)}
      submitting={submitting}
      error={error}
      preview={preview}
      onSubmit={handleSubmit}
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
    <div className="kb-paper min-h-screen bg-[#f3efe8] flex items-center justify-center p-6" data-testid="decline-invitation-screen">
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
          <p className="text-sm text-stone-600" data-testid="decline-invitation-loading">Declining your invitation…</p>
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

/**
 * The start page: the knowledge base chooser for a signed-in user, the
 * directory of published sites for everyone else. Every other protected route
 * still goes through RequireUserSession.
 */
function StartPage() {
  const session = useUserSession();

  useEffect(() => {
    if (!session?.token) {
      purgeExpiredUserToken();
    }
  }, [session?.token]);

  return session?.token ? <RootRoute /> : <PublishedSitesDirectory />;
}

const STARTUP_ERROR_COPY = {
  [StartupErrorKind.GRAPH_FORMAT_MISMATCH]: {
    title: 'This graph needs a newer app version.',
    message: 'Refresh or update the app before opening this graph. Editing is paused to protect your data.',
  },
  [StartupErrorKind.ACTIVITY_FORMAT_MISMATCH]: {
    title: 'This graph needs matching Changes support.',
    message: 'Refresh or update the app and collaboration service before opening this graph. Editing is paused to protect your data.',
  },
  [StartupErrorKind.SAVED_GRAPH_UNAVAILABLE]: {
    title: 'We couldn’t load the saved graph right now.',
    message: 'Your graph has not been lost. Please wait a moment and try again or refresh the page.',
  },
};

const DEFAULT_STARTUP_ERROR_COPY = {
  title: 'We couldn’t reach the shared graph right now.',
  message: 'Please wait a moment and try again or refresh the page.',
};


export function CollaborationStartupScreen({ startupState, error, onRetry }) {
  const isLoading = startupState === StartupState.CHECKING || startupState === StartupState.CONNECTING;
  const isFormatMismatch = isFormatMismatchKind(error?.kind);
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
        {!isLoading && isFormatMismatch && error.hasUnconfirmedChanges && (
          <p role="alert" style={{ color: '#92400e', marginTop: '16px' }}>
            Your local edits are still unconfirmed. Do not assume they were saved.
          </p>
        )}
        {!isLoading && !isFormatMismatch && (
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
  children,
}) {
  const account = useUserSession();
  const hasSeededInitialWikisRef = useRef(false);
  const store = useStore();
  const transition = useAtomValue(knowledgebaseTransitionAtom);
  const activeContext = useAtomValue(activeKnowledgebaseContextAtom);
  const { schema, ready: schemaReady, contextIdentity, error: schemaError } = useSchemaDiscovery();
  const contextMatches = activeContext?.kbSlug === teamSlug
    && contextIdentity === getSchemaContextIdentity(activeContext);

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
    capacityError: serverCapacityError,
    setLocalUser,
    reconnect,
    disconnect,
    serverUrl,
    collaborationSession,
    roomGeneration,
    editingState,
    persistenceState,
    editBlockAt,
    readyForIdentity,
    confirmPendingChanges,
    requestProjectionStatus,
    capturePublication,
  } = useYjsProvider({ teamSlug, token });
  // Mutation permission depends on editing/grace, not durable-save progress.
  const mutationEditingSession = useMemo(() => ({
    editing: editingState,
    editBlockAt: collaborationSession.editBlockAt,
  }), [editingState, collaborationSession.editBlockAt]);
  const userMutationGuard = useCallback(
    (mutation, options) => {
      const readiness = store.get(schemaReadinessAtom);
      return runUserMutation(mutationEditingSession, mutation, {
        ...options,
        identityMatches: !store.get(knowledgebaseTransitionAtom) && readyForIdentity
          && readiness.ready && readiness.contextIdentity === getSchemaContextIdentity(activeContext)
          && store.get(activeKnowledgebaseContextAtom)?.kbSlug === teamSlug
          && getStoredAuthSession()?.token === token,
      });
    },
    [activeContext, mutationEditingSession, readyForIdentity, store, teamSlug, token],
  );

  useEffect(() => {
    if (transition?.phase !== 'applying' || transition.kbSlug !== teamSlug
      || transition.teamId !== (activeContext?.teamId || '')) return;
    if ((readyForIdentity && schemaReady && contextMatches) || schemaError
      || startupState === StartupState.ERROR) {
      store.set(knowledgebaseTransitionAtom, null);
    }
  }, [activeContext?.teamId, contextMatches, readyForIdentity, schemaError, schemaReady, startupState, store, teamSlug, transition]);

  const canUserMutate = !transition && readyForIdentity && schemaReady && contextMatches && editingState !== 'blocked';
  const yjsBinding = useGraphYjsBinding(ydoc, userMutationGuard, contextMatches ? schema : null);
  // One graph history per Y.Doc: a replaced document (knowledgebase switch, STALE_DOCUMENT recovery) starts empty.
  const graphUndo = useGraphUndo(ydoc, canUserMutate);
  useEffect(() => {
    window.graphRecords = graphRecords;
    window.graphSchema = contextMatches ? schema : null;
    return () => { window.graphSchema = null; };
  }, [contextMatches, schema]);
  const graphNotice = useAtomValue(graphNoticeAtom);
  const wikiYjsBinding = useWikiYjsBinding(ydoc, teamSlug);
  const { entitiesMap } = yjsBinding;
  const { seedWikisIfEmpty } = wikiYjsBinding;

  // Log connection state changes
  useEffect(() => {
    if (DEBUG_GRAPH_PROJECTION) {
      console.debug('[YjsInitializer] connection', { connectionState, userCount: users.length });
    }
  }, [connectionState, users]);

  useEffect(() => {
    hasSeededInitialWikisRef.current = false;
  }, [teamSlug, userName]);

  useEffect(() => {
    if (!isSynced || loadState === null || !entitiesMap || hasSeededInitialWikisRef.current) {
      return undefined;
    }

    return seedInitialWikisWhenPopulated(entitiesMap, hasSeededInitialWikisRef, seedWikisIfEmpty);
  }, [entitiesMap, isSynced, loadState, seedWikisIfEmpty]);

  useEffect(() => {
    if (!userName || !account?.userId || !(isConnected || isSynced) || !provider?.awareness) {
      return;
    }
    const color = getCollaboratorColor(account.userId);
    const localUser = provider.awareness.getLocalState()?.user;
    if (localUser?.name === userName && localUser?.color === color) return;
    setLocalUser({ name: userName, color });
  }, [account?.userId, isConnected, isSynced, provider, setLocalUser, userName]);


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
    collaborationSession,
    roomGeneration,
    editingState,
    persistenceState,
    editBlockAt,
    confirmPendingChanges,
    requestProjectionStatus,
    capturePublication,
    userMutationGuard,
    canUserMutate,
    graphUndo,
  };

  return (
    <YjsProvider value={contextValue}>
      <CollaborationStatus
        session={collaborationSession}
        capacityError={selectGraphMessage({
          capacityError: yjsBinding.capacityError,
          graphNotice,
          serverCapacityError,
        })}
      />
      {transition && transition.phase !== 'error' ? null : schemaError ? (
        <CollaborationStartupScreen
          startupState={StartupState.ERROR}
          error={schemaError}
          onRetry={() => store.set(activeKnowledgebaseContextAtom, { ...activeContext })}
        />
      ) : errorKind === StartupErrorKind.AUTHENTICATION_FAILED ? null : startupState === StartupState.ERROR ? (
        <CollaborationStartupScreen startupState={startupState} error={error} onRetry={reconnect} />
      ) : !schemaReady || !contextMatches || !readyForIdentity || startupState === StartupState.CHECKING || startupState === StartupState.CONNECTING ? (
        <CollaborationStartupScreen
          startupState={startupState}
          error={error}
          onRetry={reconnect}
        />
      ) : (
        children
      )}
    </YjsProvider>
  );
}

export default function App({ store }) {
  return (
    <Provider store={store}>
      <Routes>
        <Route path="/help/:tab?/:section?" element={<HelpPage />} />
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
        <Route path="/" element={<StartPage />} />
        <Route
          path="/:publicSlug/editor"
          element={(
            <RequireUserSession>
              <KnowledgebaseRoom />
            </RequireUserSession>
          )}
        />
        {/* Story 031: the currently central node (CCN) lives in the URL as a
            path param so the browser history drives back/forward navigation. */}
        <Route
          path="/:publicSlug/editor/concepts/:conceptUuid"
          element={(
            <RequireUserSession>
              <KnowledgebaseRoom />
            </RequireUserSession>
          )}
        />
        {/* Retired editor addresses resolve to the new ones. */}
        <Route
          path="/kb/:slug"
          element={(
            <RequireUserSession>
              <LegacyEditorRedirect />
            </RequireUserSession>
          )}
        />
        <Route
          path="/kb/:slug/node/:conceptUuid"
          element={(
            <RequireUserSession>
              <LegacyEditorRedirect />
            </RequireUserSession>
          )}
        />
        {/* The retired public page only forwards to the published site's own address. */}
        <Route path="/public/:slug" element={<LegacyPublicRedirect />} />
        <Route path="*" element={<Navigate to="/" replace state={{ forceTeamEntry: true }} />} />
      </Routes>
      <SessionExpiredDialog />
      <KnowledgebaseTransitionModal />
    </Provider>
  );
}
