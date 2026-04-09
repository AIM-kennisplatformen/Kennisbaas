import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  Background,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './App.css';
import { CustomNode } from './components/CustomNode';
import { CustomEdge } from './components/CustomEdge';
import { ConnectionDialog } from './components/ConnectionDialog';
import { CreateNodeDialog } from './components/CreateNodeDialog';
import { GraphContextMenu } from './components/GraphContextMenu';
import { useFlowAnimation } from './hooks/useFlowAnimation';
import { DetailPanel } from './components/DetailPanel';
import { FloatingButtonBar } from './components/FloatingButtonBar';
import { loadWikiContent } from './utils/wikiLoader';
import { applyFcoseLayout } from './utils/cytoscapeLayout';
import { calculateNodeDistances } from './utils/graphTraversal';
import { KnowledgeGraphProvider, useKnowledgeGraph } from './contexts/KnowledgeGraphContext';
import { getEntityColor } from './utils/colorUtils';

const nodeTypes = { custom: CustomNode };
const edgeTypes = { custom: CustomEdge };
const DEMAND_LOGO_EXPANDED_STORAGE_KEY = 'knowledge-graph:demand-logo-expanded';

function getStoredDemandLogoExpanded() {
  if (typeof window === 'undefined') return true;
  const saved = window.localStorage.getItem(DEMAND_LOGO_EXPANDED_STORAGE_KEY);
  return saved === null ? true : saved === 'true';
}


function FlowContent() {
  const {
    entities,
    relationships,
    getEntityById,
    addEntity,
    updateEntity,
    deleteEntity,
    addRelationship,
    reconnectRelationship,
  } = useKnowledgeGraph();

  const [nodePositions, setNodePositions] = useState({});
  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [wikiContent, setWikiContent] = useState('');

  const selectedEntity = selectedNodeId ? getEntityById(selectedNodeId) : null;
  const selectedEntityTitle = selectedEntity?.title || null;

  // Connection dialog state
  const [pendingConnection, setPendingConnection] = useState(null);
  const [connectionDialogOpen, setConnectionDialogOpen] = useState(false);

  // Create node dialog state
  const [createNodeOpen, setCreateNodeOpen] = useState(false);
  const [createNodePosition, setCreateNodePosition] = useState({ x: 0, y: 0 });
  const [createNodeSourceId, setCreateNodeSourceId] = useState(null);

  // Context menu state
  const [contextMenu, setContextMenu] = useState(null);

  // Dark/light mode
  const [colorMode, setColorMode] = useState(() => {
    return 'dark';
  });
  const [demandLogoExpanded, setDemandLogoExpanded] = useState(getStoredDemandLogoExpanded);

  const connectingNodeRef = useRef(null);
  const draggingNodeRef = useRef(null);

  const { screenToFlowPosition, setViewport, getViewport, fitView } = useReactFlow();

  useEffect(() => {
    if (colorMode === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [colorMode]);

  useEffect(() => {
    window.localStorage.setItem(DEMAND_LOGO_EXPANDED_STORAGE_KEY, String(demandLogoExpanded));
  }, [demandLogoExpanded]);

  const toggleColorMode = useCallback(() => {
    setColorMode(prev => prev === 'dark' ? 'light' : 'dark');
  }, []);

  // --- Project nodes from entities + positions ---
  const nodes = useMemo(() => {
    return entities.map((entity) => {
      const pos = nodePositions[String(entity.id)] || { x: 0, y: 0 };
      return {
        id: String(entity.id),
        type: 'custom',
        position: pos,
        data: {
          label: entity.title,
          title: entity.title,
          entityType: entity.type,
          entityColor: getEntityColor(entity.type),
          distance: null,
        },
      };
    });
  }, [entities, nodePositions]);

  // --- Project edges from relationships ---
  // No handle computation here: CustomEdge uses floating edges (useInternalNode)
  const edges = useMemo(() => {
    return relationships.map((rel) => ({
      id: `rel-${rel.id}`,
      source: String(rel.sourceId),
      target: String(rel.targetId),
      type: 'custom',
      reconnectable: true,
      data: {
        relationshipId: rel.id,
        labelForward: rel.labelForward,
        label: rel.labelForward,
        labelBackward: rel.labelBackward,
        description: rel.description,
      },
      markerEnd: {
        type: 'arrowclosed',
        color: 'var(--color-muted-foreground)',
        width: 16,
        height: 16,
      },
    }));
  }, [relationships]);

  // BFS distances only depend on graph topology + selection, NOT positions.
  // Memoized separately so styling memos stay stable during drag.
  const distances = useMemo(() => {
    if (!selectedNodeId) return null;
    const nodeStubs = entities.map(e => ({ id: String(e.id) }));
    const edgeStubs = relationships.map(r => ({ source: String(r.sourceId), target: String(r.targetId) }));
    return calculateNodeDistances(selectedNodeId, nodeStubs, edgeStubs);
  }, [selectedNodeId, entities, relationships]);

  // --- Apply distance-based styling when node is selected ---
  const styledNodes = useMemo(() => {
    if (!distances) return nodes;
    return nodes.map(node => ({
      ...node,
      data: { ...node.data, distance: distances.get(node.id) ?? Infinity },
    }));
  }, [nodes, distances]);

  const styledEdges = useMemo(() => {
    if (!distances) return edges;
    return edges.map(edge => {
      const srcDist = distances.get(edge.source) ?? Infinity;
      const tgtDist = distances.get(edge.target) ?? Infinity;
      const isHighlighted = srcDist === 0 || tgtDist === 0;
      const isDistant = srcDist > 1 && tgtDist > 1;
      return {
        ...edge,
        data: { ...edge.data, isHighlighted, isDistant },
        markerEnd: {
          ...edge.markerEnd,
          color: isHighlighted ? 'var(--color-primary)' : 'var(--color-muted-foreground)',
        },
      };
    });
  }, [edges, distances]);

  // --- Initial layout ---
  useEffect(() => {
    if (entities.length === 0) return;
    const needsLayout = Object.keys(nodePositions).length === 0;
    if (!needsLayout) return;

    const tempNodes = entities.map(e => ({ id: String(e.id), position: { x: 0, y: 0 } }));
    const tempEdges = relationships.map(r => ({
      id: `rel-${r.id}`, source: String(r.sourceId), target: String(r.targetId),
    }));
    const positions = applyFcoseLayout(tempNodes, tempEdges, {
      quality: 'proof', nodeSeparation: 200, idealEdgeLength: 300,
      nodeRepulsion: 50000, gravity: 0.05, gravityRange: 5.0, numIter: 5000,
    });
    setNodePositions(positions);
  }, [entities, relationships]);

  // --- Wiki loading ---
  useEffect(() => {
    if (selectedEntity) {
      setWikiContent('');
      loadWikiContent(selectedEntity).then(setWikiContent);
    } else {
      setWikiContent('');
    }
  }, [selectedNodeId, selectedEntityTitle]);

  // --- Flow animation hook ---
  const { randomizePositions, applyAvsdfPositions, applyColaPositions, applyFcosePositions, isAnimating } =
    useFlowAnimation(styledNodes, styledEdges, setNodePositions);

  // --- Handlers ---

  const onNodesChange = useCallback((changes) => {
    const positionChanges = changes.filter(c => c.type === 'position' && c.position);
    if (positionChanges.length > 0) {
      setNodePositions(prev => {
        const next = { ...prev };
        positionChanges.forEach(c => { next[c.id] = c.position; });
        return next;
      });
    }

    const selectChanges = changes.filter(c => c.type === 'select');
    const isDragSelectionNoise =
      draggingNodeRef.current !== null || (positionChanges.length > 0 && selectChanges.length > 0);

    if (selectChanges.length > 0 && !isDragSelectionNoise) {
      const selected = selectChanges.find(c => c.selected);
      if (selected) {
        setSelectedNodeId(selected.id);
      } else if (selectChanges.some(c => !c.selected)) {
        setSelectedNodeId(null);
      }
    }
  }, []);

  const onEdgesChange = useCallback(() => {}, []);

  const onConnect = useCallback((params) => {
    const sourceEntity = getEntityById(params.source);
    const targetEntity = getEntityById(params.target);
    if (sourceEntity && targetEntity) {
      setPendingConnection({
        sourceId: params.source, targetId: params.target,
        sourceEntity, targetEntity,
      });
      setConnectionDialogOpen(true);
    }
  }, [getEntityById]);

  const onConnectStart = useCallback((_, { nodeId }) => {
    connectingNodeRef.current = nodeId;
  }, []);

  const onNodeDragStart = useCallback((_, node) => {
    draggingNodeRef.current = node.id;
  }, []);

  const onNodeDragStop = useCallback(() => {
    draggingNodeRef.current = null;
  }, []);

  const onConnectEnd = useCallback((event) => {
    const sourceId = connectingNodeRef.current;
    connectingNodeRef.current = null;

    if (!sourceId) return;

    const targetIsPane = event.target?.classList?.contains('react-flow__pane');
    if (!targetIsPane) return;

    const position = screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    });

    setCreateNodePosition(position);
    setCreateNodeSourceId(sourceId);
    setCreateNodeOpen(true);
  }, [screenToFlowPosition]);

  const onReconnect = useCallback((oldEdge, newConnection) => {
    const relId = oldEdge.data?.relationshipId;
    if (!relId) return;
    reconnectRelationship(relId, {
      newSourceId: newConnection.source,
      newTargetId: newConnection.target,
    });
  }, [reconnectRelationship]);

  const handleConnectionConfirm = useCallback(({ labelForward, labelBackward, description }) => {
    if (pendingConnection) {
      addRelationship({
        sourceId: pendingConnection.sourceId,
        targetId: pendingConnection.targetId,
        labelForward, labelBackward, description,
      });
    }
    setPendingConnection(null);
    setConnectionDialogOpen(false);
  }, [pendingConnection, addRelationship]);

  const handleConnectionCancel = useCallback(() => {
    setPendingConnection(null);
    setConnectionDialogOpen(false);
  }, []);

  // --- Create node handler ---
  const handleCreateNodeConfirm = useCallback(({ title, type }) => {
    const newEntity = addEntity({ title, type });
    if (!newEntity) return;

    const newId = String(newEntity.id);

    setNodePositions(prev => ({
      ...prev,
      [newId]: createNodePosition,
    }));

    if (createNodeSourceId) {
      const sourceEntity = getEntityById(createNodeSourceId);
      if (sourceEntity) {
        setTimeout(() => {
          setPendingConnection({
            sourceId: createNodeSourceId,
            targetId: newId,
            sourceEntity,
            targetEntity: newEntity,
          });
          setConnectionDialogOpen(true);
        }, 100);
      }
    }

    setCreateNodeOpen(false);
    setCreateNodeSourceId(null);
    setSelectedNodeId(newId);
  }, [addEntity, createNodePosition, createNodeSourceId, getEntityById]);

  const handleCreateNodeCancel = useCallback(() => {
    setCreateNodeOpen(false);
    setCreateNodeSourceId(null);
  }, []);

  // --- Context menu handlers ---
  const onNodeContextMenu = useCallback((event, node) => {
    event.preventDefault();
    const entity = getEntityById(node.id);
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      type: 'node',
      nodeId: node.id,
      entity,
    });
  }, [getEntityById]);

  const onPaneContextMenu = useCallback((event) => {
    event.preventDefault();
    const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      type: 'canvas',
      flowPosition: position,
    });
  }, [screenToFlowPosition]);

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  const onPaneClick = useCallback(() => {
    setSelectedNodeId(null);
    closeContextMenu();
  }, [closeContextMenu]);

  const handleContextRename = useCallback(() => {
    if (contextMenu?.nodeId) {
      window.dispatchEvent(new CustomEvent('graph:rename-node', {
        detail: { nodeId: contextMenu.nodeId },
      }));
    }
    closeContextMenu();
  }, [contextMenu, closeContextMenu]);

  const handleContextDelete = useCallback(() => {
    if (contextMenu?.nodeId) {
      deleteEntity(contextMenu.nodeId);
      if (selectedNodeId === contextMenu.nodeId) {
        setSelectedNodeId(null);
      }
    }
    closeContextMenu();
  }, [contextMenu, deleteEntity, selectedNodeId, closeContextMenu]);

  const handleContextChangeType = useCallback((newType) => {
    if (contextMenu?.nodeId) {
      updateEntity(contextMenu.nodeId, { type: newType });
    }
  }, [contextMenu, updateEntity]);

  const handleContextCreateNode = useCallback(() => {
    if (contextMenu?.type === 'canvas') {
      setCreateNodePosition(contextMenu.flowPosition);
      setCreateNodeSourceId(null);
      setCreateNodeOpen(true);
    } else if (contextMenu?.type === 'node') {
      const nodePos = nodePositions[contextMenu.nodeId] || { x: 0, y: 0 };
      setCreateNodePosition({ x: nodePos.x + 250, y: nodePos.y });
      setCreateNodeSourceId(contextMenu.nodeId);
      setCreateNodeOpen(true);
    }
    closeContextMenu();
  }, [contextMenu, nodePositions, closeContextMenu]);

  const handleContextDuplicate = useCallback(() => {
    if (contextMenu?.entity) {
      const { title, type, description } = contextMenu.entity;
      const newEntity = addEntity({
        title: `${title} (copy)`,
        type,
        description,
      });
      if (newEntity) {
        const nodePos = nodePositions[contextMenu.nodeId] || { x: 0, y: 0 };
        setNodePositions(prev => ({
          ...prev,
          [String(newEntity.id)]: { x: nodePos.x + 30, y: nodePos.y + 50 },
        }));
        setSelectedNodeId(String(newEntity.id));
      }
    }
    closeContextMenu();
  }, [contextMenu, addEntity, nodePositions, closeContextMenu]);

  const handleClosePanel = useCallback(() => {
    setSelectedNodeId(null);
  }, []);

  const handleFitMap = useCallback(() => {
    setSelectedNodeId(null);
  }, []);

  const handleWikiLinkClick = useCallback((linkText) => {
    const target = entities.find(e => e.title.toLowerCase() === linkText.toLowerCase());
    if (target && String(target.id) !== selectedNodeId) {
      setSelectedNodeId(String(target.id));
    }
  }, [entities, selectedNodeId]);

  const onMoveStart = useCallback(() => {
    if (contextMenu) setContextMenu(null);
  }, [contextMenu]);

  return (
    <div className="w-screen h-screen flex flex-col bg-background">
      <div className="flex-1 relative">
        {/* Inspector Panel */}
        {selectedEntity && (
          <DetailPanel
            key={selectedNodeId}
            nodeTitle={selectedEntity.title}
            wikiContent={wikiContent}
            onClose={handleClosePanel}
            onWikiLinkClick={handleWikiLinkClick}
            nodeId={selectedNodeId}
            nodePosition={nodePositions[selectedNodeId]}
            viewport={getViewport()}
          />
        )}

        <button
          type="button"
          onClick={() => setDemandLogoExpanded(prev => !prev)}
          className="absolute right-8 top-7 z-[5] select-none rounded-md transition-opacity hover:opacity-100"
          aria-label={demandLogoExpanded ? 'Hide Demand logo' : 'Show Demand logo'}
          title={demandLogoExpanded ? 'Hide Demand logo' : 'Show Demand logo'}
        >
          <img
            src="/brand/demand-logo.png"
            alt="Demand"
            className={`h-auto transition-all duration-200 ${
              demandLogoExpanded
                ? 'w-[148px] opacity-[0.18] saturate-[0.94] dark:opacity-[0.16] dark:grayscale dark:invert dark:sepia-[0.1] dark:brightness-[0.86] dark:contrast-[0.92]'
                : 'w-[34px] opacity-[0.11] saturate-[0.78] dark:opacity-[0.12] dark:grayscale dark:invert dark:sepia-[0.1] dark:brightness-[0.82] dark:contrast-[0.9]'
            }`}
          />
        </button>

        {/* Floating Controls */}
        <FloatingButtonBar
          onFcoseLayout={applyFcosePositions}
          onColaLayout={applyColaPositions}
          onAvsdfLayout={applyAvsdfPositions}
          onRandomLayout={randomizePositions}
          onFitMap={handleFitMap}
          isAnimating={isAnimating}
          colorMode={colorMode}
          onToggleColorMode={toggleColorMode}
        />

        {/* Canvas */}
        <ReactFlow
          nodes={styledNodes}
          edges={styledEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onConnectStart={onConnectStart}
          onConnectEnd={onConnectEnd}
          onReconnect={onReconnect}
          onNodeDragStart={onNodeDragStart}
          onNodeDragStop={onNodeDragStop}
          onPaneClick={onPaneClick}
          onNodeContextMenu={onNodeContextMenu}
          onPaneContextMenu={onPaneContextMenu}
          onMoveStart={onMoveStart}
          selectNodesOnDrag={false}
          connectionLineType="bezier"
          connectionLineStyle={{
            stroke: 'var(--color-primary)',
            strokeWidth: 2,
            strokeDasharray: '6 3',
            opacity: 0.6,
          }}
          fitView
          colorMode={colorMode}
          proOptions={{ hideAttribution: true }}
          defaultEdgeOptions={{ type: 'custom' }}
        >
          <Background
            variant="dots"
            gap={24}
            size={1}
            color="var(--color-muted-foreground)"
            style={{ opacity: 0.15 }}
          />
        </ReactFlow>

        {/* Context Menu */}
        {contextMenu && (
          <GraphContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            type={contextMenu.type}
            entity={contextMenu.entity}
            onClose={closeContextMenu}
            onRename={handleContextRename}
            onDelete={handleContextDelete}
            onChangeType={handleContextChangeType}
            onCreateNode={handleContextCreateNode}
            onDuplicate={handleContextDuplicate}
          />
        )}

        {/* Connection Dialog */}
        <ConnectionDialog
          open={connectionDialogOpen}
          onOpenChange={setConnectionDialogOpen}
          sourceEntity={pendingConnection?.sourceEntity}
          targetEntity={pendingConnection?.targetEntity}
          onConfirm={handleConnectionConfirm}
          onCancel={handleConnectionCancel}
        />

        {/* Create Node Dialog */}
        <CreateNodeDialog
          open={createNodeOpen}
          onOpenChange={setCreateNodeOpen}
          onConfirm={handleCreateNodeConfirm}
          onCancel={handleCreateNodeCancel}
          sourceEntity={createNodeSourceId ? getEntityById(createNodeSourceId) : null}
        />
      </div>
    </div>
  );
}

export default function App({ initialData }) {
  return (
    <KnowledgeGraphProvider initialData={initialData}>
      <ReactFlowProvider>
        <FlowContent />
      </ReactFlowProvider>
    </KnowledgeGraphProvider>
  );
}
