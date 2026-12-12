import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Provider as JotaiProvider, createStore, useAtomValue } from 'jotai';
import { applyEdgeChanges, Background, ReactFlow, ReactFlowProvider, useReactFlow } from '@xyflow/react';
import * as Y from 'yjs';
import { HocuspocusProvider } from '@hocuspocus/provider';
import '@xyflow/react/dist/style.css';

import { CustomNode } from '@/components/CustomNode';
import { NodeMeasurementProvider } from '@/contexts/NodeMeasurementContext';
import { GraphContextMenu } from '@/components/GraphContextMenu';
import { DetailPanel } from '@/components/DetailPanel';
import { MarkdownEditor } from '@/components/MarkdownEditor';
import { SharedDrawer } from '@/components/SharedDrawer';
import { TypeSelectorMenu } from '@/components/TypeSelectorMenu';
import { getCurrentEntry, getStoredUserSession } from '@/utils/authSession';
import { YjsProvider } from '@/contexts/YjsContext';
import { useGraphYjsBinding } from '@/hooks/useGraphYjsBinding';
import {
  edgesDataAtom,
  entityAtomFamily,
  entityIdsAtom,
  relationshipsAtom,
} from '@/store/knowledgeGraphAtoms';
import { activeKnowledgebaseContextAtom } from '@/store/schemaAtom';
import { getRelatedNodePlacement } from '@/utils/flowLayoutGeometry';
import { createEntityAndEdgeTransaction } from '@/yjs/graphTransactions';
import { CollaborationEditing, runUserMutation } from '@/collaboration/collaborationSession';
import { FloatingButtonBar } from '@/components/FloatingButtonBar';
import { registerBuiltinCommands, useCommandDispatch } from '@/commands';
import { useGraphUndoControls } from '@/hooks/useGraphUndoControls';
import { useGraphUndo } from '@/hooks/useGraphUndo';
import { useHistoryShortcuts } from '@/hooks/useHistoryShortcuts';
import { createEntityRecord, createEdgeRecord, readGraphRecord, replaceGraphType } from '@/yjs/graphRecords';
import { collectHiddenNeighbours, createGraphProjection } from '@/utils/graphProjection';
import { isPlainNodeClick } from '@/utils/conceptClick';
import { DELETE_KEY_CODE, useConceptDeletion } from '@/hooks/useConceptDeletion';
import { useFlowAnimation } from '@/hooks/useFlowAnimation';
import { useAutoSeededLayout } from '@/hooks/useAutoSeededLayout';
import { useGraphLayoutTools } from '@/hooks/useGraphLayoutTools';
import { GraphLayoutOverlay } from '@/components/GraphLayoutOverlay';
import { applyFlowNodeChanges, restoreNodePositions } from '@/utils/flowNodeChanges';
import { useYjs } from '@/contexts/YjsContext';
import musicSchema from '../../fixtures/musicSchema.json';
import { useCanvasClipboard } from '@/hooks/useCanvasClipboard';
import { useCanvasEscapeKey } from '@/hooks/useCanvasEscapeKey';
import { graphNoticeAtom } from '@/store/graphNoticeAtom';
import { selectGraphMessage } from '@/clipboard/canvasClipboardHelpers';
import { contextMenuTargetIds } from '@/commands/targeting';
import { FilterDuplicateNotice, FilterEmptyNotice } from '@/components/FilterRow';
import { FilteredNodeSpotlight } from '@/components/FilteredNodeSpotlight';
import { useOpenWhenPresent } from '@/hooks/useOpenWhenPresent';
import { useMapFilter, usePublishHeldIds, usePublishHiddenNeighbours } from '@/hooks/useMapFilter';
import { usePublishDuplicateTitle } from '@/hooks/usePublishDuplicateTitle';
import { subsetInitialValues, suggestedTypeName } from '@/search/prefill';
import { useMapSearch, useSearchShortcut } from '@/hooks/useMapSearch';

const DEFAULT_ENTITIES = [
  { concept_uuid: 'entity-a', type_name: 'musician', label: 'Luna Rivers', has_wiki: true, position_x: 40, position_y: 60 },
  { concept_uuid: 'entity-b', type_name: 'band', label: 'The Neon Collective', has_wiki: false, position_x: 320, position_y: 180 },
];
const DEFAULT_EDGES = [{
  arrow_uuid: 'edge-a-b',
  type_name: 'generic_arrow',
  source_concept_uuid: 'entity-a',
  target_concept_uuid: 'entity-b',
  label_forward: 'member of',
  label_backward: 'has member',
  flipped_direction: false,
}];

function createAwareness(states = new Map()) {
  let localState = {};
  return {
    getLocalState: () => localState,
    setLocalState: (nextState) => { localState = nextState; },
    getStates: () => states,
    on: () => {},
    off: () => {},
  };
}

const NOOP = () => {};
// The renderer shows every concept, as a knowledgebase without a subset does.
const NO_SUBSET = Object.freeze({ fieldName: null, assignedValues: [] });
const NO_HIDDEN_NEIGHBOURS = new Map();
// The projection's styling inputs; the cards of this renderer do their own styling.
const projectedEntityStyle = () => ({ bg_color: '#fff', icon: null, color: '#333' });
const projectedSubtitleAttributes = () => [];

/**
 * Opt-in production clipboard wiring for clipboard scenarios. Mounted inside
 * the React Flow and Jotai providers so it runs the same hook as App
 * (`useCanvasClipboard`) over the renderer's graph binding. Only how this
 * renderer stores selection and focus is supplied here.
 */
function ClipboardBridge({
  ydoc, kbSlug, canMutate, nodes, insertGraphFragment, deleteEntities, capacityError, getSelectedIds, selectExactly,
  getFocusedConceptId, cancelPendingFocus, onFocusedConceptRemoved, requestDelete, onReady, holdConcepts, schema,
}) {
  const { screenToFlowPosition } = useReactFlow();
  const canvas = useCanvasClipboard({
    ydoc,
    schema,
    graphSubset: NO_SUBSET,
    kbSlug,
    canMutate,
    nodes,
    getSelectedIds,
    selectExactly,
    getFocusedConceptId,
    cancelPendingFocus,
    onFocusedConceptRemoved,
    insertGraphFragment,
    deleteEntities,
    requestDelete,
    holdConcepts,
  });
  useEffect(() => {
    onReady({ canvas, screenToFlowPosition });
  }, [canvas, onReady, screenToFlowPosition]);
  const graphNotice = useAtomValue(graphNoticeAtom);
  return createPortal(
    <>
      <p data-testid="graph-notice">{selectGraphMessage({ capacityError, graphNotice }) ?? ''}</p>
      <p data-testid="graph-announcer" aria-live="polite" className="sr-only">{canvas.announcement}</p>
    </>,
    document.body,
  );
}

/** Opt-in App keyboard: the window-level Escape listener App mounts. Deleting is `useConceptDeletion`, always mounted. */
function AppKeyboardBridge({ onEscapeInWiki, onEscapeOnCanvas }) {
  useCanvasEscapeKey({ onEscapeInWiki, onEscapeOnCanvas });
  return null;
}

// App registers its commands at module load; the toolbar and shortcuts dispatch through the registry.
registerBuiltinCommands();

// The graph history and layout wiring of App's FlowContent: the same hooks, over this renderer's node and arrow state.
function UndoLayer({
  nodes, edges, arrowIds, subsetIds, holdConcepts, setNodes, clearArrowSelection, selectArrow, coveringPanelWidth, sharedDrawerOpen, setContextMenu, onLayoutReady,
  selectedId, clearCcn, clipboard, layoutTools, onAnimatingChange,
}) {
  const visibleArrowIds = useMemo(() => new Set(arrowIds), [arrowIds]);
  const contextMenuOpenRef = useRef(false);
  const { fitView } = useReactFlow();
  const { ydoc } = useYjs();
  const { applyFcosePositions, isAnimating } = useFlowAnimation(nodes, edges, setNodes);
  useEffect(() => onAnimatingChange(isAnimating), [isAnimating, onAnimatingChange]);
  const applyFcoseWithGrid = useCallback((options) => applyFcosePositions({ ...options, snapToGrid: layoutTools.gridEnabled }),
    [applyFcosePositions, layoutTools.gridEnabled]);
  const layoutContextRef = useRef(null);
  layoutContextRef.current = { ydoc, roomGeneration: 0, teamSlug: 'music', teamId: null, schemaReady: true };
  const autoSeededRunRef = useRef(false);
  const runAutoSeededLayout = useAutoSeededLayout({
    ydoc, nodeCount: nodes.length, draggingNodeId: null, graphSubset: NO_SUBSET, applyFcosePositions: applyFcoseWithGrid, layoutContextRef,
    autoSeededRunRef, updateLayoutMetrics: NOOP,
  });
  useEffect(() => { onLayoutReady({ runAutoSeededLayout }); }, [runAutoSeededLayout, onLayoutReady]);
  const { history, feedback } = useGraphUndoControls({
    nodes,
    visibleConceptIds: subsetIds,
    visibleArrowIds,
    holdConcepts,
    setNodes,
    clearArrowSelection,
    selectArrow,
    sharedDrawerOpen,
    detailPanelOpen: coveringPanelWidth !== null,
    detailPanelWidth: coveringPanelWidth,
    layoutRun: layoutTools.layoutRun,
  });
  // The real selection and detail panel, so the toolbar's Fit map acts on them as in App.
  const selectedNode = useMemo(() => (selectedId ? { id: selectedId } : null), [selectedId]);
  const { dispatch } = useCommandDispatch({
    nodes, selectedNode, fitView, setNodes, clearCcn, setContextMenu, contextMenuOpenRef, history,
  });
  useHistoryShortcuts(dispatch);
  return (
    <FloatingButtonBar
      dispatch={dispatch}
      history={history}
      clipboard={clipboard}
      layoutTools={layoutTools}
      historyFeedback={feedback}
      isAnimating={isAnimating || layoutTools.layoutRun.isAnimating}
    />
  );
}

/**
 * Opt-in search drawer. Mounted inside the Jotai and React Flow providers so it runs the same `useMapSearch` as
 * App; only how this renderer opens a concept and stores selection is supplied here.
 */
function SearchLayer({ schema, filter, inputRef, nodes, setNodes, clearArrowSelection, closeOpenConcept, openConcept, insetLeft, drawerProps }) {
  const getInsetLeft = useCallback(() => insetLeft, [insetLeft]);
  const search = useMapSearch({
    filter, inputRef, schema, nodes, setNodes, clearArrowSelection, closeOpenConcept, openConcept, getInsetLeft,
  });
  return (
    <>
      <SharedDrawer {...drawerProps} search={search} filter={filter} />
      <div style={{ position: 'absolute', gridColumn: 1, gridRow: 1, inset: 0, pointerEvents: 'none' }}>
        <FilterDuplicateNotice filter={filter} onShow={search.showConcept} insetLeft={insetLeft} />
        <FilterEmptyNotice filter={filter} />
      </div>
    </>
  );
}

/** The held concepts for the cards; the renderer calls `useMapFilter` above the Jotai provider the cards read. */
function HeldPublisher({ heldIds }) {
  usePublishHeldIds(heldIds);
  return null;
}

/** The duplicate-title lookup and message for the cards, which read them through the store. */
function DuplicateTitlePublisher({ filter }) {
  usePublishDuplicateTitle(filter);
  return null;
}

/** Per-card neighbour badge state, as App publishes it from the projection. */
function HiddenNeighboursPublisher({ hiddenNeighbours, filter }) {
  usePublishHiddenNeighbours(hiddenNeighbours, filter);
  return null;
}

export function GraphWorkspace(props) {
  return (
    <ReactFlowProvider>
      <GraphWorkspaceBody {...props} />
    </ReactFlowProvider>
  );
}

function GraphWorkspaceBody({
  initialEntities = DEFAULT_ENTITIES,
  initialEdges = DEFAULT_EDGES,
  initialWiki = '# Luna Rivers',
  // The team subset of the filter scenarios (a knowledge base's subset field and assigned values); every concept by default.
  teamSubset = NO_SUBSET,
  // The schema the document, the type menu's writes and the filter use; the music schema by default.
  schema = musicSchema,
  initialDocumentState = null,
  onNavigate = NOOP,
  onDocumentReady = NOOP,
  // Opt-in: run the wiki on a real HocuspocusProvider (configured like
  // useYjsProvider, never connecting) instead of the lightweight stand-in, and
  // hand it to the test, so remote updates can arrive through its own receiver.
  realProvider = false,
  onProviderReady = NOOP,
  onEntitiesChange = NOOP,
  realDetailPanel = false,
  initialSelectedIds = [],
  schemaContext = null,
  // Opt-in: the drawer is fixed-position chrome that shifts everything rendered
  // after it, which moves the detail-panel wrapper over the graph pane. Only the
  // scenarios that assert on the todo list should pay for that.
  realSharedDrawer = false,
  editingState = CollaborationEditing.ENABLED,
  // Opt-in: the production undo toolbar and shortcuts over the graph history, the Yjs observer that
  // keeps the canvas current with undo, redo and collaborators, and the full graph binding for the test.
  undoToolbar = false,
  onBindingReady = NOOP,
  // With undoToolbar: hands the test the runner of the production `useAutoSeededLayout`.
  onLayoutReady = NOOP,
  // With undoToolbar: a panel that covers the left of the graph pane, as App's detail panel does
  // (its width without the 24 px margin), and the collaborators in the awareness states.
  coveringPanelWidth = null,
  collaborators,
  // Opt-in: mount the production clipboard and mirror the graph from Y.js, so
  // records written by production transactions render.
  clipboard = false,
  clipboardToolbar = false,
  kbSlug = 'music',
  children = null,
  minZoom = 0.5,
  // Opt-in: App's window-level Escape listener.
  appKeyboard = false,
  // Opt-in: the search box and the filter over this renderer's concepts. App keeps the filter text in the URL;
  // this renderer has no router, so the same hook gets it from local state.
  searchBox = false,
  initialFilter = '',
  // The concept that is open at the start (the CCN): the first one by default, `null` for none, as App starts.
  initialOpenId = String(initialEntities[0].concept_uuid),
}) {
  const [selectedId, setSelectedId] = useState(initialOpenId);
  const [entitiesState, setEntitiesState] = useState(initialEntities);
  const [edgesState, setEdgesState] = useState(initialEdges);
  const [selectedIds, setSelectedIds] = useState(() => new Set(initialSelectedIds));
  const [menuState, setMenuState] = useState(null);
  const createdCountRef = useRef(0);
  const [tsmOpen, setTsmOpen] = useState(false);
  const [filterText, setFilterText] = useState(initialFilter);
  const filterSource = useMemo(() => ({ filterText, setFilterText }), [filterText]);
  const searchInputRef = useRef(null);
  const searchControlRef = useRef(null);
  const pendingWikiNodeRef = useRef(null);
  const pendingNavigationRef = useRef(null);
  useEffect(() => () => clearTimeout(pendingNavigationRef.current), []);
  const collaborationSession = useMemo(() => ({
    editing: editingState,
    editBlockAt: editingState === CollaborationEditing.BLOCKED ? 0 : null,
  }), [editingState]);
  const userMutationGuard = useCallback(
    (mutation, options) => runUserMutation(collaborationSession, mutation, options),
    [collaborationSession],
  );
  const store = useMemo(() => {
    const nextStore = createStore();
    const ids = initialEntities.map((entity) => String(entity.concept_uuid));
    nextStore.set(entityIdsAtom, ids);
    if (schemaContext) nextStore.set(activeKnowledgebaseContextAtom, schemaContext);
    for (const entity of initialEntities) nextStore.set(entityAtomFamily(String(entity.concept_uuid)), entity);
    nextStore.set(relationshipsAtom, initialEdges);
    nextStore.set(edgesDataAtom, initialEdges);
    return nextStore;
  }, [initialEdges, initialEntities, schemaContext]);
  const ydoc = useMemo(() => {
    const document = new Y.Doc();
    if (initialDocumentState) {
      Y.applyUpdate(document, initialDocumentState);
      return document;
    }
    const entities = document.getMap('entities');
    const edges = document.getMap('edges');
    for (const entity of initialEntities) {
      const id = String(entity.concept_uuid);
      entities.set(id, createEntityRecord(entity, schema));
    }
    // `selected` is view state (App keeps arrow selection outside the document), never part of the record.
    for (const { selected: _selected, ...edge } of initialEdges) edges.set(String(edge.arrow_uuid), createEdgeRecord(edge, schema));
    const primaryId = String(initialEntities[0].concept_uuid);
    document.getMap('wikis').set(primaryId, 'registered');
    document.getXmlElement(`wiki-root-${primaryId}`).setAttribute('seed-markdown', initialWiki);
    return document;
  }, [initialDocumentState, initialEdges, initialEntities, initialWiki, schema]);
  const provider = useMemo(() => {
    if (!realProvider) {
      return { awareness: createAwareness(collaborators), document: ydoc, synced: true, on: NOOP, off: NOOP };
    }
    const real = new HocuspocusProvider({
      url: 'ws://127.0.0.1:1',
      name: 'component-room',
      document: ydoc,
      autoConnect: false,
      sessionAwareness: false,
      flushDelay: false,
    });
    real.synced = true;
    return real;
  }, [collaborators, realProvider, ydoc]);
  useEffect(() => {
    onProviderReady(provider);
    return () => { if (realProvider) provider.destroy(); };
  }, [onProviderReady, provider, realProvider]);
  const graphProjection = useMemo(() => createGraphProjection(), [ydoc]);
  useEffect(() => {
    onDocumentReady(ydoc);
    return () => ydoc.destroy();
  }, [onDocumentReady, ydoc]);
  const binding = useGraphYjsBinding(ydoc, userMutationGuard, schema);
  const { updateEntityField: writeEntityField, startLabelInput, commitLabelInput, cancelLabelInput, syncAllPositions } = binding;
  useEffect(() => { onBindingReady(binding); });
  const canUserMutate = editingState !== CollaborationEditing.BLOCKED;
  // The graph history of the production app (YjsInitializer): one per document, only when asked for.
  const graphUndo = useGraphUndo(undoToolbar ? ydoc : null, canUserMutate);
  // App keeps node selection in the nodes; here it is the selectedIds state. React Flow's setNodes
  // is stood in for by a setter that applies the update to the current nodes and keeps what it selects.
  // Like React Flow's, an update sees the result of the updates queued before it, not only the last render.
  const nodesRef = useRef([]);
  const queuedNodesRef = useRef(null);
  const storedPositionsRef = useRef(new Map());
  const publishedPositionsRef = useRef(null);
  // Positions that only the canvas shows (the frames of a layout animation), as React Flow keeps them in its nodes.
  const [localPositions, setLocalPositions] = useState(null);
  const setFlowNodes = useCallback((update) => {
    const next = update(queuedNodesRef.current ?? nodesRef.current);
    queuedNodesRef.current = next;
    setSelectedIds(new Set(next.filter((node) => node.selected).map((node) => node.id)));
    const moved = next.filter((node) => {
      const stored = storedPositionsRef.current.get(node.id);
      return stored && (stored.x !== node.position.x || stored.y !== node.position.y);
    });
    setLocalPositions((current) => {
      if (moved.length === 0) return current === null ? current : null;
      const same = current?.size === moved.length
        && moved.every((node) => current.get(node.id)?.x === node.position.x && current.get(node.id)?.y === node.position.y);
      return same ? current : new Map(moved.map((node) => [node.id, node.position]));
    });
  }, []);
  const clearArrowSelection = useCallback(
    () => setEdgesState((current) => (current.some((edge) => edge.selected) ? current.map((edge) => ({ ...edge, selected: false })) : current)),
    [],
  );
  const selectArrow = useCallback((arrowId) => {
    setEdgesState((current) => current.map((edge) => ({ ...edge, selected: String(edge.arrow_uuid) === arrowId })));
  }, []);
  const [sharedDrawerOpen, setSharedDrawerOpen] = useState(false);
  // React Flow reports measured sizes through onNodesChange; App keeps them in its nodes.
  const [measuredById, setMeasuredById] = useState({});
  const onNodesChange = useCallback((changes) => {
    const measures = changes.filter((change) => change.type === 'dimensions' && change.dimensions);
    if (measures.length === 0) return;
    setMeasuredById((current) => {
      let next = current;
      for (const { id, dimensions } of measures) {
        const known = next[id];
        if (known?.width === dimensions.width && known?.height === dimensions.height) continue;
        next = { ...next, [id]: { width: dimensions.width, height: dimensions.height } };
      }
      return next;
    });
  }, []);

  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const [clipboardBridge, setClipboardBridge] = useState(null);
  // How this renderer stores selection and focus, for the shared clipboard wiring.
  const clipboardHandlers = useMemo(() => ({
    getSelectedIds: () => [...selectedIdsRef.current],
    selectExactly: (ids) => setSelectedIds(new Set(ids)),
    getFocusedConceptId: () => selectedIdRef.current,
    cancelPendingFocus: () => {
      clearTimeout(pendingNavigationRef.current);
      pendingNavigationRef.current = null;
    },
    onFocusedConceptRemoved: () => setSelectedId(null),
    onReady: setClipboardBridge,
  }), []);

  const yjs = useMemo(() => {
    const publishEntity = (id) => {
      const nextEntity = readGraphRecord(ydoc.getMap('entities').get(id));
      store.set(entityAtomFamily(id), nextEntity);
      setEntitiesState((current) => {
        const next = current.map((item) => String(item.concept_uuid) === id ? nextEntity : item);
        onEntitiesChange(next);
        return next;
      });
    };
    const mutateEntity = (id, mutation) => {
      const normalizedId = String(id);
      let accepted = false;
      userMutationGuard(() => {
        accepted = mutation(ydoc.getMap('entities').get(normalizedId));
        if (accepted) publishEntity(normalizedId);
      });
      return accepted;
    };
    return {
      ydoc,
      provider,
      getInitialMarkdown(id) {
        return String(id) === String(initialEntities[0].concept_uuid) ? initialWiki : '';
      },
      getWikiXmlFragment(id) {
        return ydoc.getXmlElement(`wiki-root-${String(id)}`);
      },
      editingState,
      editBlockAt: collaborationSession.editBlockAt,
      userMutationGuard,
      canUserMutate,
      graphUndo,
      startLabelInput,
      commitLabelInput,
      cancelLabelInput,
      updateEntityField(id, field, value, options) {
        const accepted = writeEntityField(id, field, value, options);
        if (accepted) publishEntity(String(id));
        return accepted;
      },
      syncAllPositions,
      updateEntityType(id, typeName, initialValues) {
        return mutateEntity(id, (record) => replaceGraphType(record, typeName, schema, initialValues));
      },
      getEntityTypedScope(id) {
        return ydoc.getMap('entities').get(String(id))?.get('typed') ?? null;
      },
    };
  }, [canUserMutate, collaborationSession.editBlockAt, editingState, graphUndo, initialEntities, initialWiki, onEntitiesChange, provider, schema, store,
    userMutationGuard, ydoc, writeEntityField, startLabelInput, commitLabelInput, cancelLabelInput, syncAllPositions]);

  // The Changes consumer must see replacement records through current flat
  // projections, just as the room-owned graph observer publishes them in App.
  useEffect(() => {
    if (!realSharedDrawer && !undoToolbar && !clipboard) return undefined;
    const entities = ydoc.getMap('entities');
    const arrows = ydoc.getMap('edges');
    const publish = () => {
      const nextEntities = [...entities.values()].map(readGraphRecord);
      const nextEdges = [...arrows.values()].map(readGraphRecord);
      store.set(entityIdsAtom, nextEntities.map((entity) => String(entity.concept_uuid)));
      for (const entity of nextEntities) store.set(entityAtomFamily(String(entity.concept_uuid)), entity);
      store.set(edgesDataAtom, nextEdges);
      store.set(relationshipsAtom, nextEdges);
      setEntitiesState(nextEntities);
      // As `projectNodes` does: a position that only the canvas shows (a layout's frame) is replaced when the
      // document's coordinates of that concept changed, and kept when anything else changed.
      const before = publishedPositionsRef.current ?? storedPositionsRef.current;
      const after = new Map(nextEntities.map((entity) => [String(entity.concept_uuid), { x: Number(entity.position_x), y: Number(entity.position_y) }]));
      publishedPositionsRef.current = after;
      setLocalPositions((current) => {
        if (!current) return current;
        const kept = new Map([...current].filter(([id]) => {
          const was = before.get(id);
          const now = after.get(id);
          return was && now && was.x === now.x && was.y === now.y;
        }));
        if (kept.size === current.size) return current;
        return kept.size === 0 ? null : kept;
      });
      // As App's projection does, the clipboard canvas renders only arrows between existing concepts.
      const rendered = clipboard
        ? nextEdges.filter((edge) => after.has(String(edge.source_concept_uuid)) && after.has(String(edge.target_concept_uuid)))
        : nextEdges;
      // A selected arrow stays selected across a Yjs update, as App keeps arrow selection outside the document.
      setEdgesState((current) => (undoToolbar || clipboard
        ? rendered.map((edge) => ({ ...edge, selected: current.some((known) => known.arrow_uuid === edge.arrow_uuid && known.selected) }))
        : rendered));
    };
    publish();
    entities.observeDeep(publish);
    arrows.observeDeep(publish);
    return () => { entities.unobserveDeep(publish); arrows.unobserveDeep(publish); };
  }, [realSharedDrawer, undoToolbar, clipboard, store, ydoc]);

  const addEdge = ({ targetId }) => {
    let result = null;
    userMutationGuard(() => {
      if (!targetId || String(targetId) === selectedId) return;
      const normalizedTargetId = String(targetId);
      const existing = edgesState.find((edge) => (
        [edge.source_concept_uuid, edge.target_concept_uuid].includes(selectedId)
        && [edge.source_concept_uuid, edge.target_concept_uuid].includes(normalizedTargetId)
      ));
      if (existing) {
        result = existing;
        return;
      }
      const edge = {
        arrow_uuid: `edge-created-${createdCountRef.current}`,
        source_concept_uuid: selectedId,
        target_concept_uuid: normalizedTargetId,
        label_forward: '????', label_backward: '', type_name: 'generic_arrow', flipped_direction: false,
      };
      ydoc.getMap('edges').set(edge.arrow_uuid, createEdgeRecord(edge, schema));
      setEdgesState((current) => [...current, edge]);
      result = edge;
    });
    return result;
  };

  const appendEdge = (edge) => {
    let result = null;
    userMutationGuard(() => {
      ydoc.getMap('edges').set(String(edge.arrow_uuid), createEdgeRecord(edge, schema));
      setEdgesState((current) => [...current, edge]);
      result = edge;
    });
    return result;
  };

  const deleteEdge = (edgeId) => userMutationGuard(() => {
    ydoc.getMap('edges').delete(String(edgeId));
    setEdgesState((current) => current.filter((edge) => String(edge.arrow_uuid) !== String(edgeId)));
    setMenuState(null);
  });

  // As App does: one graph command, so the arrows go with the concepts and one Undo brings them all back.
  const deleteEntities = (entityIds) => {
    const ids = entityIds.map(String);
    if (!binding.deleteEntities(ids)) return false;
    const gone = new Set(ids);
    store.set(entityIdsAtom, store.get(entityIdsAtom).filter((id) => !gone.has(String(id))));
    for (const id of ids) store.set(entityAtomFamily(id), null);
    setEntitiesState((current) => current.filter((entity) => !gone.has(String(entity.concept_uuid))));
    const connectedArrowIds = new Set(edgesState
      .filter((edge) => gone.has(String(edge.source_concept_uuid)) || gone.has(String(edge.target_concept_uuid)))
      .map((edge) => String(edge.arrow_uuid)));
    if (gone.has(selectedId)) setSelectedId(null);
    setSelectedIds((current) => new Set([...current].filter((id) => !gone.has(id))));
    setEdgesState((current) => current.filter((edge) => !connectedArrowIds.has(String(edge.arrow_uuid))));
    setMenuState(null);
    return true;
  };

  const createEntityFromWiki = ({ label }) => {
    let result = null;
    userMutationGuard(() => {
      createdCountRef.current += 1;
      const conceptUuid = `entity-created-${createdCountRef.current}`;
      const edgeUuid = `edge-created-${createdCountRef.current}`;
      const currentEntity = entitiesState.find((entity) => String(entity.concept_uuid) === selectedId);
      const placement = getRelatedNodePlacement({
        x: Number(currentEntity?.position_x ?? 0),
        y: Number(currentEntity?.position_y ?? 0),
      }, {
        flowToScreen: ({ x, y }) => ({ x, y }),
        visibleArea: { left: 0, top: 0, right: 1000, bottom: 650 },
      });
      const entity = {
        concept_uuid: conceptUuid,
        type_name: 'unidentified_flying_concept',
        label,
        position_x: placement.x,
        position_y: placement.y,
        has_wiki: false,
        is_unplaced: true,
      };
      const edge = {
        arrow_uuid: edgeUuid,
        source_concept_uuid: selectedId,
        target_concept_uuid: conceptUuid,
        label_forward: '????',
        label_backward: '',
        type_name: 'generic_arrow',
        flipped_direction: false,
      };
      createEntityAndEdgeTransaction(ydoc, entity, edge, { registerWiki: true, schema });
      store.set(entityAtomFamily(conceptUuid), entity);
      store.set(entityIdsAtom, [...store.get(entityIdsAtom), conceptUuid]);
      store.set(relationshipsAtom, [...store.get(relationshipsAtom), edge]);
      store.set(edgesDataAtom, [...store.get(edgesDataAtom), edge]);
      setEntitiesState((current) => [...current, entity]);
      setEdgesState((current) => [...current, edge]);
      pendingWikiNodeRef.current = conceptUuid;
      // A concept you create stays on a filtered map until you refresh.
      mapFilter.holdConcepts([conceptUuid]);
      setTimeout(() => setTsmOpen(true), 80);
      result = { conceptUuid, edgeUuid };
    });
    return result;
  };

  const selectWikiEntityType = (typeName) => {
    const conceptUuid = pendingWikiNodeRef.current;
    setTsmOpen(false);
    pendingWikiNodeRef.current = null;
    if (conceptUuid && typeName !== 'unidentified_flying_concept') {
      // As App's `selectEntityType`: the subset field the type owns gets the team's or the filter's domain.
      const current = readGraphRecord(ydoc.getMap('entities').get(conceptUuid));
      const initialValues = subsetInitialValues({ schema, typeName, graphSubset: teamSubset, current, filterTerms: mapFilter.terms });
      yjs.updateEntityType(conceptUuid, typeName, initialValues);
    }
  };

  // The filter, as App wires it: the team subset is everything here, and the canvas draws what the filter shows.
  const mapFilter = useMapFilter({
    source: filterSource,
    entities: entitiesState,
    schema,
    schemaReady: true,
    graphSubset: teamSubset,
    openId: selectedId,
  });
  const hiddenNeighbours = useMemo(
    () => (mapFilter.active
      ? collectHiddenNeighbours(edgesState, mapFilter.subsetIds, mapFilter.shownIds, undefined)
      : NO_HIDDEN_NEIGHBOURS),
    [edgesState, mapFilter.active, mapFilter.shownIds, mapFilter.subsetIds],
  );
  // What the canvas shows comes from the production projection, with the filter's shown concepts.
  const projectionSnapshot = useMemo(() => graphProjection.prepare({
    entities: entitiesState,
    graphEdges: edgesState,
    schema,
    schemaReady: true,
    graphSubset: teamSubset,
    getEntityStyle: projectedEntityStyle,
    getSubtitleAttributes: projectedSubtitleAttributes,
    shownEntityIds: mapFilter.active ? mapFilter.shownIds : null,
  }), [edgesState, entitiesState, graphProjection, mapFilter.active, mapFilter.shownIds, schema, teamSubset]);
  const shownEntitiesState = mapFilter.active ? projectionSnapshot.shownEntities : entitiesState;
  const drawnEdgesState = useMemo(
    () => (mapFilter.active
      ? edgesState.filter((edge) => mapFilter.shownIds.has(String(edge.source_concept_uuid))
        && mapFilter.shownIds.has(String(edge.target_concept_uuid)))
      : edgesState),
    [edgesState, mapFilter.active, mapFilter.shownIds],
  );
  // App keeps selection in the nodes, and `projectNodes` drops the nodes of concepts the filter hides: a hidden
  // concept is deselected because its node is gone. Here the selection is state, so the ids of the dropped nodes
  // leave it; which nodes are dropped is decided by the production projection, not by this renderer.
  const projectedNodesRef = useRef([]);
  useEffect(() => {
    const previous = projectedNodesRef.current;
    const next = graphProjection.projectNodes(projectionSnapshot, previous, NOOP);
    projectedNodesRef.current = next;
    const kept = new Set(next.map((node) => node.id));
    const dropped = previous.filter((node) => !kept.has(node.id)).map((node) => node.id);
    if (dropped.length === 0) return;
    setSelectedIds((current) => (dropped.some((id) => current.has(id))
      ? new Set([...current].filter((id) => !dropped.includes(id))) : current));
  }, [graphProjection, projectionSnapshot]);

  const nodes = shownEntitiesState.map((entity) => ({
    id: String(entity.concept_uuid),
    type: 'concept',
    position: localPositions?.get(String(entity.concept_uuid)) ?? { x: Number(entity.position_x), y: Number(entity.position_y) },
    selected: selectedIds.has(String(entity.concept_uuid)),
    data: { label: entity.label, distance: String(entity.concept_uuid) === selectedId ? 0 : 1 },
    ...(undoToolbar && measuredById[String(entity.concept_uuid)] ? { measured: measuredById[String(entity.concept_uuid)] } : {}),
  }));
  // A layout effect: the passive effects of the undo layer, a child, run after it and must see these nodes.
  useLayoutEffect(() => {
    nodesRef.current = nodes;
    queuedNodesRef.current = null;
    storedPositionsRef.current = new Map(entitiesState.map((entity) => [String(entity.concept_uuid), { x: Number(entity.position_x), y: Number(entity.position_y) }]));
  });


  const edges = drawnEdgesState.map((edge) => ({
    id: String(edge.arrow_uuid),
    source: String(edge.source_concept_uuid),
    target: String(edge.target_concept_uuid),
    selected: edge.selected === true,
    zIndex: 5,
  }));
  const projectedInput = realSharedDrawer ? {
    normalizedGraphEdges: edges.map((edge, index) => ({ ...drawnEdgesState[index], ...edge })),
    topologyNodes: nodes, topologyEdges: edges,
  } : null;
  const renderedEdges = projectedInput ? graphProjection.projectEdges(
    projectedInput, nodes, graphProjection.getDistances(projectedInput, selectedId), selectedId, null,
    edges.find((edge) => edge.selected)?.id ?? null,
  ) : edges;

  // App's deletion wiring, over this renderer's state: the same hook, and a command dispatcher that
  // carries the deletion (the toolbar's dispatcher in UndoLayer carries the history).
  const { getNode, getNodes, getEdges, fitView } = useReactFlow();
  const spotlightRef = useRef(null);
  const openersRef = useRef({});
  openersRef.current.spotlight = (node) => {
    setSelectedIds(new Set([node.id]));
    setSelectedId(node.id);
    onNavigate(node.id);
  };
  const openSpotlightConcept = useOpenWhenPresent({
    getNode, nodes, subsetIds: mapFilter.subsetIds, holdConcepts: mapFilter.holdConcepts, openersRef,
  });
  const selectedNodeRef = useRef(null);
  selectedNodeRef.current = selectedId ? { id: selectedId } : null;
  const contextMenuOpenRef = useRef(false);
  const clearCcn = useCallback(() => setSelectedId(null), []);
  const cancelPendingSelection = useCallback(() => {
    clearTimeout(pendingNavigationRef.current);
    pendingNavigationRef.current = null;
  }, []);
  const layoutContainerRef = useRef(null);
  const [layoutAnimating, setLayoutAnimating] = useState(false);
  const [layoutDragging, setLayoutDragging] = useState(false);
  const layoutTools = useGraphLayoutTools({
    ydoc, nodes, edges, setNodes: setFlowNodes, selectedCount: selectedIds.size, canUserMutate, isAnimating: layoutAnimating, isDragging: layoutDragging,
    containerRef: layoutContainerRef, syncAllPositions, onMenuOpen: cancelPendingSelection,
  });
  const onLayoutNodesChange = (changes) => {
    const adjusted = layoutTools.adjustChanges(changes);
    onNodesChange(adjusted);
    const positions = adjusted.filter((change) => change.type === 'position');
    if (positions.length > 0) setFlowNodes((current) => applyFlowNodeChanges(positions, current));
  };
  const onLayoutDragStop = () => {
    setLayoutDragging(false);
    const positions = layoutTools.endDrag();
    if (positions && syncAllPositions(positions) === false) {
      const ids = new Set(positions.map(({ id }) => id));
      setFlowNodes((current) => restoreNodePositions(current, ids, ydoc.getMap('entities')));
    }
  };
  const closeContextMenu = useCallback(() => setMenuState(null), []);
  const { dispatch } = useCommandDispatch({
    selectedNode: selectedNodeRef.current,
    nodes,
    edges: [],
    editingEdgeId: null,
    deleteEntities,
    fitView,
    setNodes: NOOP,
    setContextMenu: setMenuState,
    contextMenuOpenRef,
    clearCcn,
    focusSearch: () => searchControlRef.current?.openSearch(),
  });
  useSearchShortcut(dispatch);
  const { onBeforeDelete, onNodesDelete, onContextDeleteNodes } = useConceptDeletion({
    deleteEntities,
    dispatch,
    getNodes,
    getEdges,
    selectedNode: selectedNodeRef.current,
    selectedNodeRef,
    clearCcn,
    cancelPendingSelection,
    closeContextMenu,
    canUserMutate,
  });
  return (
    <JotaiProvider store={store}>
      <YjsProvider value={yjs}>
        <HeldPublisher heldIds={mapFilter.heldIds} />
        <DuplicateTitlePublisher filter={mapFilter} />
        <HiddenNeighboursPublisher hiddenNeighbours={hiddenNeighbours} filter={mapFilter} />
        <div
          ref={layoutContainerRef}
          data-testid="graph-workspace"
          style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', width: 1000, height: 650, ...(undoToolbar || searchBox ? { position: 'relative' } : {}) }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && event.target.closest?.('[contenteditable="true"]')) {
              setSelectedId(null);
            }
          }}
        >
            <NodeMeasurementProvider>
            <ReactFlow
              nodes={nodes}
              edges={renderedEdges}
              nodeTypes={{ concept: CustomNode }}
              onNodeClick={(event, node) => {
                clearTimeout(pendingNavigationRef.current);
                pendingNavigationRef.current = null;
                if (event.shiftKey) {
                  setSelectedIds((current) => {
                    const next = new Set(current);
                    if (next.has(node.id)) next.delete(node.id); else next.add(node.id);
                    return next;
                  });
                  return;
                }
                // The second click of a double-click, a modifier or a control of the card opens nothing, as in App.
                if (!isPlainNodeClick(event)) return;
                // Match App's deferred CCN activation so a real double-click can
                // rename without the preceding click opening the wiki.
                pendingNavigationRef.current = setTimeout(() => {
                  pendingNavigationRef.current = null;
                  setSelectedId(node.id);
                  setSelectedIds((current) => current.size === 0 ? current : new Set());
                  onNavigate(node.id);
                }, 250);
              }}
              onNodeDoubleClick={(_event, node) => {
                clearTimeout(pendingNavigationRef.current);
                pendingNavigationRef.current = null;
                setSelectedIds(new Set());
                window.dispatchEvent(new CustomEvent('graph:rename-node', { detail: { nodeId: node.id } }));
              }}
              onNodeContextMenu={(event, node) => {
                event.preventDefault();
                setMenuState({
                  type: 'node',
                  nodeId: node.id,
                  targetIds: clipboard && clipboardBridge
                    ? clipboardBridge.canvas.contextMenu.targetIdsFor(node.id)
                    : contextMenuTargetIds(node.id, [...selectedIds]),
                  position: { x: event.clientX, y: event.clientY },
                });
              }}
              onBeforeDelete={onBeforeDelete}
              onNodesDelete={onNodesDelete}
              deleteKeyCode={DELETE_KEY_CODE}
              onEdgesDelete={(deletedEdges) => deletedEdges.forEach((edge) => deleteEdge(edge.id))}
              onNodesChange={undoToolbar ? onLayoutNodesChange : undefined}
              onNodeDragStart={undoToolbar ? (_event, node) => { cancelPendingSelection(); setLayoutDragging(true); layoutTools.beginDrag(node.id); } : undefined}
              onNodeDragStop={undoToolbar ? onLayoutDragStop : undefined}
              {...(searchBox ? { selectionOnDrag: true, panOnDrag: [1], selectionKeyCode: null } : {})}
              selectNodesOnDrag={false}
              onEdgesChange={(changes) => setEdgesState((current) => applyEdgeChanges(changes, current))}
              onEdgeContextMenu={(event, edge) => {
                event.preventDefault();
                setMenuState({ type: 'edge', edgeId: edge.id, position: { x: event.clientX, y: event.clientY } });
              }}
              onPaneClick={(event) => {
                const id = isPlainNodeClick(event) ? spotlightRef.current?.conceptAt(event) : null;
                if (id != null && openSpotlightConcept(id, 'spotlight')) return;
                setMenuState(null);
                setSelectedIds(new Set());
              }}
              onPaneContextMenu={(event) => {
                event.preventDefault();
                const position = { x: event.clientX, y: event.clientY };
                const flowPosition = clipboard && clipboardBridge
                  ? clipboardBridge.screenToFlowPosition(position)
                  : { x: 0, y: 0 };
                setMenuState({ type: 'canvas', position, flowPosition });
              }}
              onEdgeClick={(_event, selectedEdge) => {
                setEdgesState((current) => current.map((edge) => ({
                  ...edge,
                  selected: String(edge.arrow_uuid) === String(selectedEdge.id),
                })));
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setSelectedIds(new Set());
                // Deleting concepts is App's: React Flow's own key, and the window listener of `useConceptDeletion`.
                if (event.key !== 'Delete' && event.key !== 'Backspace') return;
                const edgeId = event.target.closest?.('.react-flow__edge')?.getAttribute('data-id');
                if (edgeId) deleteEdge(edgeId);
              }}
              fitView
              minZoom={minZoom}
            >
              {undoToolbar ? <GraphLayoutOverlay gridEnabled={layoutTools.gridEnabled} gridPulse={layoutTools.gridPulse} lines={layoutTools.lines} /> : <Background />}
              <FilteredNodeSpotlight ref={spotlightRef} filter={mapFilter} schema={schema} nodes={nodes} relations={edgesState} />
            </ReactFlow>
            {appKeyboard && (
              <AppKeyboardBridge
                onEscapeInWiki={() => setSelectedId(null)}
                onEscapeOnCanvas={() => setSelectedIds(new Set())}
              />
            )}
            {clipboard && (
              <ClipboardBridge
                ydoc={ydoc}
                kbSlug={kbSlug}
                canMutate={canUserMutate}
                nodes={nodes}
                insertGraphFragment={binding.insertGraphFragment}
                deleteEntities={deleteEntities}
                capacityError={binding.capacityError}
                requestDelete={onContextDeleteNodes}
                holdConcepts={mapFilter.holdConcepts}
                schema={schema}
                {...clipboardHandlers}
              />
            )}
            </NodeMeasurementProvider>
            {clipboardToolbar && !undoToolbar && clipboardBridge && (
              <FloatingButtonBar
                clipboard={clipboardBridge.canvas.toolbar}
                dispatch={() => {}}
              />
            )}
            {undoToolbar && (
              <UndoLayer
                nodes={nodes}
                edges={edges}
                arrowIds={drawnEdgesState.map((edge) => String(edge.arrow_uuid))}
                subsetIds={mapFilter.subsetIds}
                holdConcepts={mapFilter.holdConcepts}
                setNodes={setFlowNodes}
                clearArrowSelection={clearArrowSelection}
                selectArrow={selectArrow}
                sharedDrawerOpen={sharedDrawerOpen}
                coveringPanelWidth={coveringPanelWidth}
                setContextMenu={setMenuState}
                onLayoutReady={onLayoutReady}
                selectedId={selectedId}
                clearCcn={clearCcn}
                clipboard={clipboardToolbar ? clipboardBridge?.canvas.toolbar : null}
                layoutTools={layoutTools}
                onAnimatingChange={setLayoutAnimating}
              />
            )}
            {searchBox && (
              <SearchLayer
                schema={schema}
                filter={mapFilter}
                inputRef={searchInputRef}
                nodes={nodes}
                setNodes={setFlowNodes}
                clearArrowSelection={clearArrowSelection}
                closeOpenConcept={clearCcn}
                openConcept={(id) => { setSelectedId(String(id)); onNavigate(String(id)); }}
                insetLeft={coveringPanelWidth === null ? 0 : coveringPanelWidth + 24}
                drawerProps={{ onOpenChange: setSharedDrawerOpen, openConceptId: selectedId, searchControlRef }}
              />
            )}
            {undoToolbar && coveringPanelWidth !== null && (
              <div
                data-testid="covering-panel"
                style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: coveringPanelWidth + 24, zIndex: 10, background: 'rgba(30, 41, 59, 0.35)', pointerEvents: 'none' }}
              />
            )}
          <GraphContextMenu
            menuState={menuState}
            onClose={() => setMenuState(null)}
            onDeleteNode={(nodeId) => onContextDeleteNodes(menuState?.targetIds ?? [nodeId])}
            {...(clipboard && clipboardBridge
              ? clipboardBridge.canvas.contextMenu.props(menuState, () => setMenuState(null))
              : {})}
            onDeleteEdge={deleteEdge}
            onEditTitle={(nodeId) => {
              window.dispatchEvent(new CustomEvent('graph:rename-node', { detail: { nodeId } }));
              setMenuState(null);
            }}
            selectedCount={selectedIds.size}
            onDeselectAll={() => { setSelectedIds(new Set()); setMenuState(null); }}
          />
          {realSharedDrawer && !searchBox && <SharedDrawer onSelectNode={NOOP} onOpenChange={setSharedDrawerOpen}
            navigationTargets={{ conceptIds: new Set(nodes.map((node) => node.id)), arrowIds: new Set(renderedEdges.map((edge) => edge.id)) }}
            onGoToObject={({ kbId, accountId, objectKind, objectId }) => {
              const entry = getCurrentEntry(schemaContext?.kbSlug);
              if (kbId !== entry?.kbId || accountId !== entry?.accountId || accountId !== getStoredUserSession()?.userId) return false;
              if (objectKind === 'arrow') {
                if (!edges.some((edge) => edge.id === objectId)) return false;
                setSelectedId(null);
                setEdgesState((current) => current.map((edge) => ({ ...edge, selected: String(edge.arrow_uuid) === objectId })));
              } else {
                if (!nodes.some((node) => node.id === objectId)) return false;
                setSelectedId(objectId);
                setSelectedIds(new Set([objectId]));
              }
              return true;
            }} />}
          <TypeSelectorMenu
            open={tsmOpen}
            anchorPosition={{ x: 500, y: 300 }}
            mode="creation"
            currentTypeName="unidentified_flying_concept"
            suggestedTypeName={suggestedTypeName(mapFilter.terms, schema.concept_types.map((type) => type.type_name))}
            onSelect={selectWikiEntityType}
          />
          {/* Keep the absolute detail panel inside its own grid column. */}
          <div style={{ position: 'relative' }} data-testid="component-detail-panel" data-node-id={selectedId ?? undefined}>
            {selectedId && realDetailPanel ? (
              <DetailPanel
                nodeId={selectedId}
                nodeTitle={entitiesState.find((entity) => String(entity.concept_uuid) === selectedId)?.label ?? ''}
                nodePosition={nodes.find((node) => node.id === selectedId)?.position ?? { x: 0, y: 0 }}
                viewport={{ x: 0, y: 0, zoom: 1 }}
                graphEdges={edgesState}
                visibleEntityIds={mapFilter.subsetIds}
                onClose={() => setSelectedId(null)}
                onWikiLinkClick={(payload) => {
                  const targetId = typeof payload === 'object' && payload !== null ? payload.targetId : payload;
                  setSelectedId(String(targetId));
                  onNavigate(String(targetId));
                }}
                onCreateEntityFromWiki={createEntityFromWiki}
                onEnsureRelationFromWiki={addEdge}
                onCreateEdge={appendEdge}
              />
            ) : selectedId ? (
              <MarkdownEditor
                entityId={selectedId}
                entities={entitiesState}
                edges={edgesState}
                visibleEntityIds={mapFilter.subsetIds}
                onWikiLinkClick={(payload) => {
                  const targetId = typeof payload === 'object' && payload !== null ? payload.targetId : payload;
                  setSelectedId(String(targetId));
                  onNavigate(String(targetId));
                }}
                onCreateEntityFromWiki={createEntityFromWiki}
                onEnsureRelationFromWiki={addEdge}
                onCreateEdge={appendEdge}
              />
            ) : null}
          </div>
          {children}
        </div>
      </YjsProvider>
    </JotaiProvider>
  );
}
