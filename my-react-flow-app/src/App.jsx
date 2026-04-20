import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { ReactFlow, ReactFlowProvider, applyNodeChanges, useReactFlow } from '@xyflow/react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import '@xyflow/react/dist/style.css';
import './App.css';
import { Provider, useAtomValue, useSetAtom } from 'jotai';
import { Button } from './components/ui/button';
import { CustomNode } from './components/CustomNode';
import { useFlowAnimation } from './hooks/useFlowAnimation';
import { DetailPanel } from './components/DetailPanel';
import { FloatingButtonBar } from './components/FloatingButtonBar';
import { TodoDrawer } from './components/TodoDrawer';
import { TypeSelectorMenu } from './components/TypeSelectorMenu';
import { GraphContextMenu } from './components/GraphContextMenu';
import { InlineEdgeLabelInput } from './components/InlineEdgeLabelInput';
import { UserPresence } from './components/UserPresence';
import { getNodeTitle } from './utils/wikiLoader';
import { calculateNodeDistances } from './utils/graphTraversal';
import { isNodeUnfinished } from './utils/nodeValidation';
import { allEntitiesAtom, edgesDataAtom } from './store/knowledgeGraphAtoms';
import { activeTeamSlugAtom, schemaCatalogLoadableAtom } from './store/schemaAtom';
import {
  deriveLinkKind,
  enabledDomainsAtom,
  enabledLinkKindsAtom,
  focusDomainAtom,
} from './store/demandFilterAtoms';
import { parseDomains } from './utils/domainColors';
import { DomainFilterPanel } from './components/DomainFilterPanel';
import { DemandLegend } from './components/DemandLegend';
import { useGraphYjsBinding } from './hooks/useGraphYjsBinding';
import { useWikiYjsBinding } from './hooks/useWikiYjsBinding';
import { StartupErrorKind, StartupState, useYjsProvider } from './hooks/useYjsProvider';
import { YjsContext, useYjs } from './contexts/YjsContext';
import { useSchemaDiscovery } from './hooks/useSchemaDiscovery';
import { AuthScreen } from './components/AuthScreen';
import { pickDistinctColor } from './utils/collaboratorColors';
import { getDisplayTeamSlug, normalizeTeamSlug } from './utils/teamSlug';
import {
  clearStoredAuthToken,
  getRememberedAuthIdentity,
  getStoredAuthSession,
  rememberAuthIdentity,
  setStoredAuthToken,
} from './utils/authSession';

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8000';

// Helper function to calculate which handles to connect to based on shortest distance
function getEdgeHandles(sourceX, sourceY, targetX, targetY, nodeWidth = 160, nodeHeight = 80, sourceScale = 1, targetScale = 1) {
  // Apply scale to node dimensions for visual accuracy
  const scaledSourceWidth = nodeWidth * sourceScale;
  const scaledSourceHeight = nodeHeight * sourceScale;
  const scaledTargetWidth = nodeWidth * targetScale;
  const scaledTargetHeight = nodeHeight * targetScale;
  
  // Define handle positions relative to node center
  const sourceHandles = {
    top: { x: sourceX, y: sourceY - scaledSourceHeight / 2, name: 'top' },
    bottom: { x: sourceX, y: sourceY + scaledSourceHeight / 2, name: 'bottom' },
    left: { x: sourceX - scaledSourceWidth / 2, y: sourceY, name: 'left' },
    right: { x: sourceX + scaledSourceWidth / 2, y: sourceY, name: 'right' },
  };
  
  const targetHandles = {
    top: { x: targetX, y: targetY - scaledTargetHeight / 2, name: 'target-top' },
    bottom: { x: targetX, y: targetY + scaledTargetHeight / 2, name: 'target-bottom' },
    left: { x: targetX - scaledTargetWidth / 2, y: targetY, name: 'target-left' },
    right: { x: targetX + scaledTargetWidth / 2, y: targetY, name: 'target-right' },
  };
  
  // Find the pair of handles with the shortest distance
  let minDistance = Infinity;
  let bestSourceHandle = 'right';
  let bestTargetHandle = 'target-left';
  
  Object.values(sourceHandles).forEach(sourceHandle => {
    Object.values(targetHandles).forEach(targetHandle => {
      const dx = targetHandle.x - sourceHandle.x;
      const dy = targetHandle.y - sourceHandle.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      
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

function FlowContent({ teamSlug, onSwitchTeam, onLogout }) {
  const [nodes, setNodes] = useState([]);
  const [draggingNodeId, setDraggingNodeId] = useState(null);
  const [selectedNode, setSelectedNode] = useState(null);
  const [fieldToHighlight, setFieldToHighlight] = useState(null);
  const hasAutoSeededLayoutRunRef = useRef(false);

  // Delayed CCN selection: wait briefly before selecting a node as CCN so
  // double-click can cancel the selection and enter inline edit mode instead.
  const pendingSelectionRef = useRef(null); // { node, viewport }
  const pendingSelectionTimerRef = useRef(null);
  const contextMenuOpenRef = useRef(false);
  const DOUBLE_CLICK_DELAY = 250; // ms
  const { setViewport, getViewport, updateNodeInternals, screenToFlowPosition, fitView } = useReactFlow();
  const { schema, getEntityStyle } = useSchemaDiscovery();

  // Y.js operations for syncing graph updates
  const {
    ydoc,
    updateEntityPosition,
    updateEntityField,
    createEntity,
    deleteEntity,
    createEdge,
    createEntityAndEdge,
    deleteEdge,
    edgesMap,
    isSynced,
    loadState,
    startupState,
    isSeededWorkspace,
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

  // Jotai atoms for graph state
  const entities = useAtomValue(allEntitiesAtom);
  const graphEdges = useAtomValue(edgesDataAtom);
  const normalizedGraphEdges = useMemo(
    () => graphEdges.map((edge) => ({
      ...edge,
      id: String(edge.arrow_uuid),
      source: String(edge.source_concept_uuid),
      target: String(edge.target_concept_uuid),
    })),
    [graphEdges],
  );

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
  
  // Convert Y.js-backed entities to React Flow nodes
  useEffect(() => {
    setNodes((currentNodes) => {
      const existingNodeMap = new Map(currentNodes.map((node) => [node.id, node]));
      const mappingLog = [];

      const nextNodes = entities.map((entity) => {
        const style = getEntityStyle(entity.type_name);

        // Priority: 1. Position from entity (Y.js), 2. Existing local position, 3. Default (0,0)
        // This ensures remote position changes from Y.js are applied to React Flow nodes
        const nodeId = String(entity.concept_uuid);
        const existingNode = existingNodeMap.get(nodeId);
        const hasStoredPosition = Number.isFinite(entity.position_x) && Number.isFinite(entity.position_y);
        const position = hasStoredPosition
          ? { x: entity.position_x, y: entity.position_y }
          : (existingNode ? existingNode.position : { x: 0, y: 0 });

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

        return {
          id: nodeId,
          type: 'custom',
          position,
          selected: existingNode?.selected ?? false,
          data: {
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
          },
        };
      });

      console.log('[FlowContent] entity-to-node projection', {
        ydocClientId: ydoc?.clientID ?? null,
        entityCount: entities.length,
        existingNodeCount: currentNodes.length,
        mappings: mappingLog,
      });

      return nextNodes;
    });
  }, [entities, getEntityStyle, schema, setNodes, ydoc]);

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

      const { sourceHandle, targetHandle } = getEdgeHandles(
        sourceNode.position.x,
        sourceNode.position.y,
        targetNode.position.x,
        targetNode.position.y,
      );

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

      return [{
        id: edge.id,
        source: edge.source,
        target: edge.target,
        label: edge.label_forward,
        type: 'default',
        animated: false,
        sourceHandle,
        targetHandle,
        markerEnd: {
          type: 'arrowclosed',
          color: isConnected ? '#6b5e54' : bothDistant ? '#e6e6e6' : '#a8a29e',
        },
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
  const { applyFcosePositions, applyDagrePositions, isAnimating } = useFlowAnimation(nodes, normalizedGraphEdges, setNodes);

  useEffect(() => {
    updateLayoutMetrics({ isAnimating });
  }, [isAnimating, updateLayoutMetrics]);
  
  const onNodesChange = useCallback(
    (changes) => {
      setNodes((nodesSnapshot) => {
        let filteredChanges = changes;
        
        // Check change types in this batch
        const hasPositionChanges = changes.some(change => change.type === 'position');
        const selectChanges = changes.filter(change => change.type === 'select');
        const deselectChanges = selectChanges.filter(c => !c.selected);
        
        // Detect node selection — delay CCN activation to allow double-click
        // to cancel it and enter inline-edit mode instead.
        const selectedChange = selectChanges.find(c => c.selected);
        if (selectedChange) {
          // If a context menu is open, or a handle drag just ended, skip all
          // CCN timer scheduling for this selection event.
          const isCcnSuppressed = contextMenuOpenRef.current
            || (suppressCcnUntilRef.current && Date.now() < suppressCcnUntilRef.current);
          if (!isCcnSuppressed) {
            const newSelectedNode = nodesSnapshot.find(n => n.id === selectedChange.id);
            if (newSelectedNode) {
              // Cancel any previous pending selection
              if (pendingSelectionTimerRef.current) {
                clearTimeout(pendingSelectionTimerRef.current);
              }

              // Capture viewport data now (inside setNodes callback where we have nodesSnapshot)
              const currentViewport = getViewport();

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
        } else {
          // Not dragging - handle normal selection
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
        
        const updatedNodes = applyNodeChanges(filteredChanges, nodesSnapshot);

        if (hasPositionChanges) {
          const positionChanges = changes.filter(change => change.type === 'position');
          positionChanges.forEach(change => {
            const movedNode = updatedNodes.find(node => node.id === change.id);
            if (movedNode?.position) {
              console.log('[Drag] onNodesChange position', {
                id: movedNode.id,
                position: movedNode.position,
              });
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
    [draggingNodeId, normalizedGraphEdges, getViewport, setViewport],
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

  // Double-click on a node → enter inline title editing (cancel pending CCN selection)
  const onNodeDoubleClick = useCallback((_event, node) => {
    // Cancel the pending CCN selection from the first click
    if (pendingSelectionTimerRef.current) {
      clearTimeout(pendingSelectionTimerRef.current);
      pendingSelectionTimerRef.current = null;
      pendingSelectionRef.current = null;
    }

    // Also revert the visual selection state that React Flow applied
    // (deselect the double-clicked node so it doesn't appear selected)
    setNodes((ns) => {
      const prev = selectedNode;
      // If a previous CCN existed, re-select it; otherwise deselect all
      return ns.map((n) => ({
        ...n,
        selected: prev ? n.id === prev.id : false,
      }));
    });

    // Trigger inline editing on the node
    window.dispatchEvent(
      new CustomEvent('graph:rename-node', { detail: { nodeId: node.id } })
    );
  }, [selectedNode, setNodes]);

  // Clean up pending selection timer on unmount
  useEffect(() => {
    return () => {
      if (pendingSelectionTimerRef.current) {
        clearTimeout(pendingSelectionTimerRef.current);
      }
    };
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
  }, [createEntity, tsmMode, updateEntityField]);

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

    if (!sourceNodeId) return;

    // Check if the drop landed on a node via:
    // 1. Direct DOM target check (the event target is inside an RF node)
    // 2. Hit-test: any .react-flow__node under the mouse at the drop position
    //    (covers the case where React Flow's connection overlay captures the event
    //    even though the mouse is visually on top of a node — e.g. quick clicks)
    const targetIsNode = event?.target?.closest?.('.react-flow__node');
    const nodeUnderMouse = !targetIsNode
      ? document.elementsFromPoint(clientX, clientY).find(
          (el) => el.closest?.('.react-flow__node')
        )
      : true;
    if (targetIsNode || nodeUnderMouse) return;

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
  }, [screenToFlowPosition, createEntityAndEdge]);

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
    // Sync the final position to Y.js
    updateEntityPosition(node.id, node.position);
    // Expose for E2E verification
    if (typeof window !== 'undefined') {
      window.__lastDragUpdate = {
        id: String(node.id),
        position: node.position,
        at: Date.now(),
      };
    }
  }, [updateEntityPosition]);


  const isDemandSchema = schema?.schema_name === 'demand';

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

    // The DEMAND schema has an explicit top-down hierarchy (problem → solution)
    // and is better served by a Dagre ranked layout than the force-directed
    // fcose.  Keep the existing API surface so callers (auto-seed, toolbar
    // button) don't need to know about the switch.
    const run = isDemandSchema ? applyDagrePositions : applyFcosePositions;

    run({
      source,
      randomize: options.randomize,
      nodes: options.nodes,
      edges: options.edges,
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
  }, [applyFcosePositions, applyDagrePositions, isDemandSchema, updateLayoutMetrics]);

  useEffect(() => {
    const hasNonZeroStoredPosition = entities.some((entity) => {
      const x = Number(entity?.position_x);
      const y = Number(entity?.position_y);

      return Number.isFinite(x) && Number.isFinite(y) && (x !== 0 || y !== 0);
    });

    if (
      hasAutoSeededLayoutRunRef.current
      || !isSeededWorkspace
      || !isSynced
      || isAnimating
      || entities.length === 0
      || nodes.length !== entities.length
      || hasNonZeroStoredPosition
      || !ydoc
      || typeof window === 'undefined'
    ) {
      return undefined;
    }

    const layoutMeta = ydoc.getMap('layoutMeta');
    const claimKey = 'auto-seeded-layout';
    const now = Date.now();
    const existingClaim = layoutMeta.get(claimKey);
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

    hasAutoSeededLayoutRunRef.current = true;
    const frameId = window.requestAnimationFrame(() => {
      handleFcoseLayout({
        source: 'auto-seeded',
        randomize: false,
        onComplete: () => {
          layoutMeta.set(claimKey, {
            status: 'complete',
            clientId: ydoc.clientID,
            completedAt: Date.now(),
          });
        },
      });
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [entities, handleFcoseLayout, isAnimating, isSeededWorkspace, isSynced, nodes.length, ydoc]);

  const handleClosePanel = useCallback(() => {
    setSelectedNode(null);
  }, []);

  // Handle fit map button click - deselect nodes and hide panel
  const handleFitMap = useCallback(() => {
    // Deselect all nodes
    setNodes(currentNodes =>
      currentNodes.map(node => ({
        ...node,
        selected: false
      }))
    );
    // Hide the editor panel
    setSelectedNode(null);
  }, [setNodes]);

  // --- Context menu action handlers ---

  const onPaneContextMenu = useCallback((event) => {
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

  // Fit Map — reuse existing handleFitMap which deselects + hides panel
  const handleContextFitMap = useCallback(() => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    handleFitMap();
    fitView({ padding: 0.1, duration: 500 });
  }, [handleFitMap, fitView]);

  // Zoom to 100% — centre on CCN if present, else viewport centre
  const NODE_WIDTH = 160;
  const NODE_HEIGHT = 80;
  const handleContextZoomTo100 = useCallback(() => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    const ww = window.innerWidth;
    const wh = window.innerHeight;

    if (selectedNode) {
      // Query actual panel width from DOM
      const panelEl = document.querySelector('[data-testid="detail-panel"]');
      const panelRightEdge = panelEl
        ? panelEl.getBoundingClientRect().right
        : 0;
      const graphCenterX = (panelRightEdge + ww) / 2;
      const graphCenterY = wh / 2;

      const nodeX = selectedNode.position.x + NODE_WIDTH / 2;
      const nodeY = selectedNode.position.y + NODE_HEIGHT / 2;
      setViewport(
        { x: graphCenterX - nodeX, y: graphCenterY - nodeY, zoom: 1 },
        { duration: 500 },
      );
    } else {
      // No CCN, no panel — centre on current viewport centre (full window)
      const currentVp = getViewport();
      const viewportCenterX = (ww / 2 - currentVp.x) / currentVp.zoom;
      const viewportCenterY = (wh / 2 - currentVp.y) / currentVp.zoom;
      setViewport(
        { x: ww / 2 - viewportCenterX, y: wh / 2 - viewportCenterY, zoom: 1 },
        { duration: 500 },
      );
    }
  }, [getViewport, setViewport, selectedNode]);

  // Context menu → Add Concept: create UFC node immediately, then open TSM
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
    window.dispatchEvent(new CustomEvent('graph:rename-node', { detail: { nodeId } }));
  }, []);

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

  const handleContextDeleteNode = useCallback((nodeId) => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);

    // AC-4: If the deleted node is the CCN, close the editor panel and clear CCN
    if (selectedNode && String(selectedNode.id) === String(nodeId)) {
      // Cancel any pending CCN selection timer
      if (pendingSelectionTimerRef.current) {
        clearTimeout(pendingSelectionTimerRef.current);
        pendingSelectionTimerRef.current = null;
        pendingSelectionRef.current = null;
      }
      setSelectedNode(null);
    }

    // AC-1 + AC-2 + AC-6: Atomically delete entity and cascade-delete connected edges
    deleteEntity(nodeId);
  }, [selectedNode, deleteEntity]);

  const handleContextEditLabel = useCallback((edgeId) => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    setEditingEdgeId(String(edgeId));
  }, []);

  const handleContextFlipDirection = useCallback((edgeId) => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    console.log('[context-menu] Flip Direction for relation', edgeId);
  }, []);

  const handleContextDeleteEdge = useCallback((edgeId) => {
    contextMenuOpenRef.current = false;
    setContextMenu(null);
    console.log('[context-menu] Delete Relation', edgeId);
  }, []);

  // Handle wiki link clicks - select node by title
  const handleWikiLinkClick = useCallback((linkText) => {
    // Find node with matching title (case-insensitive)
    const targetNode = nodes.find(node => {
      const nodeTitle = getNodeTitle(node);
      return nodeTitle.toLowerCase() === linkText.toLowerCase();
    });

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

  const enabledDomains = useAtomValue(enabledDomainsAtom);
  const enabledLinkKinds = useAtomValue(enabledLinkKindsAtom);
  const focusDomain = useAtomValue(focusDomainAtom);

  // Compute which nodes/edges should be hidden based on the DEMAND filters.
  // For non-DEMAND schemas we return the unmodified arrays so the existing
  // behaviour is preserved.
  const { displayedNodes, displayedEdges } = useMemo(() => {
    if (!isDemandSchema) {
      return { displayedNodes: nodes, displayedEdges: edges };
    }

    const entityById = new Map(entities.map((e) => [String(e.concept_uuid), e]));

    // Step 1: determine a node's primary domain + type
    const nodeDomains = new Map();
    for (const node of nodes) {
      const entity = entityById.get(node.id);
      const domains = parseDomains(entity?.domains);
      nodeDomains.set(node.id, {
        domains,
        typeName: entity?.type_name ?? null,
      });
    }

    // Step 2: determine each edge's link-kind and whether it should be hidden
    const hiddenEdgeIds = new Set();
    const edgeKindById = new Map();
    for (const edge of normalizedGraphEdges) {
      const sourceMeta = nodeDomains.get(String(edge.source));
      const targetMeta = nodeDomains.get(String(edge.target));
      const kind = deriveLinkKind(edge, sourceMeta?.typeName, targetMeta?.typeName);
      if (kind) {
        edgeKindById.set(String(edge.id ?? edge.arrow_uuid), kind);
        if (!enabledLinkKinds.has(kind)) {
          hiddenEdgeIds.add(String(edge.id ?? edge.arrow_uuid));
        }
      }
    }

    // Step 3: figure out which nodes are visible
    const hiddenNodeIds = new Set();

    if (focusDomain) {
      // Focus mode: only nodes with the focus domain + direct neighbours.
      const focusNodeIds = new Set();
      for (const [id, meta] of nodeDomains) {
        if (meta.domains.includes(focusDomain)) {
          focusNodeIds.add(id);
        }
      }
      const visibleNodeIds = new Set(focusNodeIds);
      for (const edge of normalizedGraphEdges) {
        const s = String(edge.source);
        const t = String(edge.target);
        if (focusNodeIds.has(s)) visibleNodeIds.add(t);
        if (focusNodeIds.has(t)) visibleNodeIds.add(s);
      }
      for (const node of nodes) {
        if (!visibleNodeIds.has(node.id)) hiddenNodeIds.add(node.id);
      }
    } else {
      // Domain-toggle mode: hide nodes whose primary domain is disabled.  Nodes
      // without any domain (e.g. generic concepts) stay visible.
      for (const [id, meta] of nodeDomains) {
        if (meta.domains.length === 0) continue;
        const anyEnabled = meta.domains.some((d) => enabledDomains.has(d));
        if (!anyEnabled) hiddenNodeIds.add(id);
      }
    }

    // Step 4: mark hidden on the produced node/edge arrays.  Using React Flow's
    // built-in `hidden` prop preserves node identity and positions, which means
    // toggling filters is cheap and does not re-trigger layout runs.
    const nextNodes = nodes.map((node) =>
      hiddenNodeIds.has(node.id) ? { ...node, hidden: true } : node,
    );
    const nextEdges = edges.map((edge) => {
      const edgeHidden =
        hiddenEdgeIds.has(String(edge.id))
        || hiddenNodeIds.has(String(edge.source))
        || hiddenNodeIds.has(String(edge.target));
      return edgeHidden ? { ...edge, hidden: true } : edge;
    });

    return { displayedNodes: nextNodes, displayedEdges: nextEdges };
  }, [
    isDemandSchema,
    nodes,
    edges,
    entities,
    normalizedGraphEdges,
    enabledDomains,
    enabledLinkKinds,
    focusDomain,
  ]);

  const handleCleanupLayout = useCallback(() => {
    // If a DEMAND filter/focus is active, only re-layout the currently visible
    // subgraph. This keeps the user's focus context intact and avoids reshuffling
    // the entire 450-node graph when they are intentionally working within a subset.
    const visibleNodes = displayedNodes.filter((n) => !n.hidden);
    const visibleNodeIds = new Set(visibleNodes.map((n) => String(n.id)));
    const visibleEdgeIds = new Set(displayedEdges.filter((e) => !e.hidden).map((e) => String(e.id)));
    const layoutEdges = normalizedGraphEdges.filter((e) => {
      const id = String(e.id);
      return (
        visibleEdgeIds.has(id)
        && visibleNodeIds.has(String(e.source))
        && visibleNodeIds.has(String(e.target))
      );
    });

    handleFcoseLayout({
      source: 'cleanup-button',
      nodes: visibleNodes,
      edges: layoutEdges,
    });
  }, [displayedEdges, displayedNodes, handleFcoseLayout, normalizedGraphEdges]);

  return (
    <div style={{
      width: '100vw',
      height: '100vh',
      display: 'flex',
      flexDirection: 'column',
      backgroundColor: '#ffffff',
    }}>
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
      <div style={{ flex: 1, position: 'relative' }}>
        {/* Todo Drawer - always rendered when there are unfinished nodes */}
        <TodoDrawer onSelectNode={handleTodoSelect} />
        
        {/* Detail Panel Overlay */}
        {selectedNode && (
          <DetailPanel
            key={selectedNode.id}
            nodeTitle={getNodeTitle(selectedNode)}
            onClose={handleClosePanel}
            onWikiLinkClick={handleWikiLinkClick}
            nodeId={selectedNode.id}
            nodePosition={selectedNode.position}
            viewport={getViewport()}
            fieldToHighlight={fieldToHighlight}
            onHighlightComplete={handleHighlightComplete}
          />
        )}

        {/* Floating Button Bar - positioned over the graph area (right half) */}
        <FloatingButtonBar
          onFcoseLayout={handleCleanupLayout}
          onFitMap={handleFitMap}
          teamSlug={teamSlug}
          onSwitchTeam={onSwitchTeam}
          onLogout={onLogout}
          presence={<UserPresence />}
          isAnimating={isAnimating}
        />
        
        {isDemandSchema && <DomainFilterPanel />}
        {isDemandSchema && <DemandLegend />}

        <ReactFlow
          nodes={displayedNodes}
          edges={displayedEdges}
          nodeTypes={{ custom: CustomNode }}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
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
          onPaneContextMenu={onPaneContextMenu}
          onNodeContextMenu={onNodeContextMenu}
          onEdgeContextMenu={onEdgeContextMenu}
          zoomOnDoubleClick={false}
          selectNodesOnDrag={false}
          fitView
          minZoom={0.05}
          maxZoom={4}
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
      </div>
    </div>
  );
}

function getAuthErrorMessage(error) {
  if (typeof error === 'string' && error.trim().length > 0) {
    return error;
  }

  const reason = typeof error?.reason === 'string' ? error.reason.trim() : '';
  if (reason.length > 0) {
    return reason;
  }

  return 'We could not verify your session. Please log in again.';
}

async function loginWithBackend(displayName, teamName) {
  const username = displayName.trim();
  const teamSlug = normalizeTeamSlug(teamName);
  const schemaName = arguments.length > 2 && typeof arguments[2] === 'string'
    ? arguments[2].trim().toLowerCase()
    : '';

  if (!username) {
    throw new Error('Display name is required.');
  }

  if (!teamSlug) {
    throw new Error('Team is required.');
  }

  const response = await fetch(`${BACKEND_URL}/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      username,
      team_slug: teamSlug,
      schema_name: schemaName || null,
    }),
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(payload?.detail || 'Unable to log in right now.');
  }

  return {
    token: payload.token,
    username: payload.username || username,
    teamSlug: payload.team_slug || teamSlug,
    schemaName: payload.schema_name || schemaName,
  };
}

function TeamRoom() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const setActiveTeamSlug = useSetAtom(activeTeamSlugAtom);
  const schemaCatalogResult = useAtomValue(schemaCatalogLoadableAtom);
  const [authSession, setAuthSession] = useState(() => getStoredAuthSession());
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const remembered = getRememberedAuthIdentity();
  const schemaOptions = useMemo(
    () => (schemaCatalogResult.state === 'hasData' ? schemaCatalogResult.data : []),
    [schemaCatalogResult],
  );

  useEffect(() => {
    setActiveTeamSlug(slug || null);

    return () => {
      setActiveTeamSlug(null);
    };
  }, [setActiveTeamSlug, slug]);

  const handleSubmit = useCallback(async ({ displayName, teamName, schemaName }) => {
    setSubmitting(true);
    setAuthError('');

    try {
      const session = await loginWithBackend(displayName, teamName, schemaName);
      setStoredAuthToken(session.token);
      rememberAuthIdentity({
        username: session.username,
        teamSlug: session.teamSlug,
        schemaName: session.schemaName,
      });
      setAuthSession(session);
      navigate(`/team/${encodeURIComponent(session.teamSlug)}`, {
        replace: session.teamSlug !== slug,
      });
    } catch (loginError) {
      clearStoredAuthToken();
      setAuthSession(null);
      setAuthError(getAuthErrorMessage(loginError));
    } finally {
      setSubmitting(false);
    }
  }, [navigate, slug]);

  const handleLogout = useCallback(() => {
    clearStoredAuthToken();
    setAuthSession(null);
    setAuthError('');
  }, []);

  const handleAuthFailure = useCallback((error) => {
    clearStoredAuthToken();
    setAuthSession(null);
    setAuthError(getAuthErrorMessage(error));
  }, []);

  if (!slug) {
    return <Navigate to="/" replace />;
  }

  if (!authSession?.token) {
    return (
      <AuthScreen
        initialDisplayName={remembered.username}
        initialTeamName={remembered.teamSlug || slug}
        initialSchemaName={remembered.schemaName}
        schemaOptions={schemaOptions}
        submitting={submitting}
        error={authError}
        onSubmit={handleSubmit}
      />
    );
  }

  return (
    <YjsInitializer
      teamSlug={slug}
      token={authSession.token}
      userName={authSession.username}
      onAuthFailure={handleAuthFailure}
    >
      <ReactFlowProvider>
        <FlowContent
          teamSlug={getDisplayTeamSlug(slug)}
          onSwitchTeam={() => navigate('/')}
          onLogout={handleLogout}
        />
      </ReactFlowProvider>
    </YjsInitializer>
  );
}

function RootAuthPage() {
  const navigate = useNavigate();
  const setActiveTeamSlug = useSetAtom(activeTeamSlugAtom);
  const schemaCatalogResult = useAtomValue(schemaCatalogLoadableAtom);
  const remembered = getRememberedAuthIdentity();
  const existingSession = getStoredAuthSession();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const schemaOptions = useMemo(
    () => (schemaCatalogResult.state === 'hasData' ? schemaCatalogResult.data : []),
    [schemaCatalogResult],
  );

  useEffect(() => {
    setActiveTeamSlug(null);
  }, [setActiveTeamSlug]);

  const handleSubmit = useCallback(async ({ displayName, teamName, schemaName }) => {
    setSubmitting(true);
    setError('');

    try {
      const session = await loginWithBackend(displayName, teamName, schemaName);
      setStoredAuthToken(session.token);
      rememberAuthIdentity({
        username: session.username,
        teamSlug: session.teamSlug,
        schemaName: session.schemaName,
      });
      navigate(`/team/${encodeURIComponent(session.teamSlug)}`, { replace: true });
    } catch (loginError) {
      clearStoredAuthToken();
      setError(getAuthErrorMessage(loginError));
    } finally {
      setSubmitting(false);
    }
  }, [navigate]);

  if (existingSession?.teamSlug) {
    return <Navigate to={`/team/${encodeURIComponent(existingSession.teamSlug)}`} replace />;
  }

  return (
    <AuthScreen
      initialDisplayName={remembered.username}
      initialTeamName={remembered.teamSlug}
      initialSchemaName={remembered.schemaName}
      schemaOptions={schemaOptions}
      submitting={submitting}
      error={error}
      onSubmit={handleSubmit}
    />
  );
}

function RootRoute() {
  const location = useLocation();
  const teamSlug = new URLSearchParams(location.search).get('team');

  if (teamSlug) {
    return <Navigate to={`/team/${encodeURIComponent(teamSlug)}`} replace />;
  }

  return <RootAuthPage />;
}

function CollaborationStartupScreen({ startupState, error, onRetry }) {
  const isLoading = startupState === StartupState.CHECKING || startupState === StartupState.CONNECTING;

  const title = isLoading
    ? 'Opening your graph…'
    : error?.kind === StartupErrorKind.SAVED_GRAPH_UNAVAILABLE
      ? 'We couldn’t load the saved graph right now.'
      : 'We couldn’t reach the shared graph right now.';

  const message = isLoading
    ? 'This can take a moment.'
    : error?.kind === StartupErrorKind.SAVED_GRAPH_UNAVAILABLE
      ? 'Your graph has not been lost. Please wait a moment and try again or refresh the page.'
      : 'Please wait a moment and try again or refresh the page.';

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
function YjsInitializer({ teamSlug = 'default', token = null, userName = '', onAuthFailure, children }) {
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
  } = useYjsProvider({ teamSlug, token });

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
        <Route path="/" element={<RootRoute />} />
        <Route path="/team/:slug" element={<TeamRoom />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Provider>
  );
}
