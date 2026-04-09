import { useState, useCallback, useEffect, useMemo } from 'react';
import { ReactFlow, ReactFlowProvider, applyNodeChanges, useReactFlow } from '@xyflow/react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import '@xyflow/react/dist/style.css';
import './App.css';
import { Provider, useAtomValue } from 'jotai';
import { Button } from './components/ui/button';
import { CustomNode } from './components/CustomNode';
import { useFlowAnimation } from './hooks/useFlowAnimation';
import { DetailPanel } from './components/DetailPanel';
import { FloatingButtonBar } from './components/FloatingButtonBar';
import { TodoDrawer } from './components/TodoDrawer';
import { loadWikiContent, getNodeTitle } from './utils/wikiLoader';
import { calculateNodeDistances } from './utils/graphTraversal';
import { isNodeUnfinished } from './utils/nodeValidation';
import { allEntitiesAtom, edgesDataAtom } from './store/knowledgeGraphAtoms';
import { useGraphYjsBinding } from './hooks/useGraphYjsBinding';
import { useYjsProvider } from './hooks/useYjsProvider';
import { YjsContext, useYjs } from './contexts/YjsContext';
import { TeamSelector } from './components/TeamSelector';
import { getDisplayTeamSlug } from './utils/teamSlug';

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

function FlowContent({ teamSlug, onSwitchTeam }) {
  const [nodes, setNodes] = useState([]);
  const [draggingNodeId, setDraggingNodeId] = useState(null);
  const [selectedNode, setSelectedNode] = useState(null);
  const [wikiContent, setWikiContent] = useState('');
  const [fieldToHighlight, setFieldToHighlight] = useState(null);
  const { setViewport, getViewport, updateNodeInternals } = useReactFlow();

  // Y.js operations for syncing graph updates
  const { updateEntityPosition, createEdge, deleteEdge } = useYjs();

  // Jotai atoms for graph state
  const entities = useAtomValue(allEntitiesAtom);
  const graphEdges = useAtomValue(edgesDataAtom);
  const normalizedGraphEdges = useMemo(
    () => graphEdges.map((edge) => ({
      ...edge,
      id: String(edge.id),
      source: String(edge.source),
      target: String(edge.target),
    })),
    [graphEdges],
  );
  
  // Convert Y.js-backed entities to React Flow nodes
  useEffect(() => {
    const newNodes = [];
    
    // Helper function to get emoji and color based on entity type
    const getEntityStyle = (type) => {
      switch (type) {
        case 'musician':
          return { emoji: '👤', color: '#4CAF50', bgColor: '#E8F5E9' };
        case 'band':
          return { emoji: '🎸', color: '#FF5722', bgColor: '#FFEBE9' };
        case 'song':
          return { emoji: '🎵', color: '#2196F3', bgColor: '#E3F2FD' };
        case 'genre':
          return { emoji: '🎼', color: '#9C27B0', bgColor: '#F3E5F5' };
        case 'instrument':
          return { emoji: '🎹', color: '#FF9800', bgColor: '#FFF3E0' };
        default:
          return { emoji: '⭐', color: '#607D8B', bgColor: '#ECEFF1' };
      }
    };
    
    // Use entities from context
    entities.forEach((node) => {
      const style = getEntityStyle(node.type);
      
      // Priority: 1. Position from entity (Y.js), 2. Existing local position, 3. Default (0,0)
      // This ensures remote position changes from Y.js are applied to React Flow nodes
      const existingNode = nodes.find(n => n.id === String(node.id));
      const position = node.position || (existingNode ? existingNode.position : { x: 0, y: 0 });
      
      const reactFlowNode = {
        id: String(node.id),
        type: 'custom',
        position: position,
        data: {
          label: `${node.title}\n${node.released !== 'N/A' ? `(${node.released})` : ''}`,
          background: style.bgColor,
          color: '#333',
          entityColor: style.color, // Entity type color for distant node text
          border: `2px solid ${style.color}`,
          borderRadius: '8px',
          padding: '8px',
          fontSize: '12px',
          width: 160,
          whiteSpace: 'pre-wrap',
          boxShadow: '0 4px 8px rgba(0, 0, 0, 0.1)',
          isUnfinished: isNodeUnfinished(node), // Flag for handwritten font styling
        }
      };
      newNodes.push(reactFlowNode);
    });
    
    setNodes(newNodes);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Intentionally excluding 'nodes' to preserve existing positions across Y.js-driven re-renders
}, [entities]);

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

      let strokeColor = '#999';
      if (isConnected) {
        strokeColor = '#1a73e8';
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
          color: '#999',
        },
        style: {
          stroke: strokeColor,
          strokeWidth: isConnected ? 2.5 : 1.5,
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

  // Load wiki content when a node is selected
  useEffect(() => {
    if (selectedNode) {
      setWikiContent(''); // Clear previous content
      loadWikiContent(selectedNode).then(content => {
        setWikiContent(content);
      });
    } else {
      setWikiContent('');
    }
  }, [selectedNode]);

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
  const { randomizePositions, applyAvsdfPositions, applyColaPositions, applyFcosePositions, isAnimating } = useFlowAnimation(nodes, normalizedGraphEdges, setNodes);
  
  const onNodesChange = useCallback(
    (changes) => {
      setNodes((nodesSnapshot) => {
        let filteredChanges = changes;
        
        // Check change types in this batch
        const hasPositionChanges = changes.some(change => change.type === 'position');
        const selectChanges = changes.filter(change => change.type === 'select');
        const deselectChanges = selectChanges.filter(c => !c.selected);
        
        // Detect node selection
        const selectedChange = selectChanges.find(c => c.selected);
        if (selectedChange) {
          const newSelectedNode = nodesSnapshot.find(n => n.id === selectedChange.id);
          if (newSelectedNode) {
            // Update selected node state
            setSelectedNode(newSelectedNode);
            
            const currentViewport = getViewport();
            const windowWidth = window.innerWidth;
            const windowHeight = window.innerHeight;
            
            // Calculate viewport to show selected node and its neighbors
            const newViewport = calculateViewportForSelection(
              newSelectedNode,
              nodesSnapshot,
              normalizedGraphEdges,
              currentViewport,
              windowWidth,
              windowHeight
            );
            
            // Apply the viewport change with smooth easing animation
            setViewport(
              newViewport,
              { duration: 500, easing: (t) => t * (2 - t) } // ease-out quad for smooth deceleration
            );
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
    const sourceEntity = entities.find((entity) => String(entity.id) === String(params.source));
    const targetEntity = entities.find((entity) => String(entity.id) === String(params.target));
    const edgeId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `edge-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

    createEdge({
      id: edgeId,
      source: params.source,
      target: params.target,
      label_forward: params.label || '',
      label_backward: '',
      description: '',
      sourceTitle: sourceEntity?.title || '',
      targetTitle: targetEntity?.title || '',
    });
  }, [createEdge, entities]);

  // Track when dragging starts
  const onNodeDragStart = useCallback((event, node) => {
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
    updateEntityPosition(parseInt(node.id), node.position);
    // Expose for E2E verification
    if (typeof window !== 'undefined') {
      window.__lastDragUpdate = {
        id: String(node.id),
        position: node.position,
        at: Date.now(),
      };
    }
  }, [updateEntityPosition]);


  // Layout button handlers
  const handleColaLayout = useCallback(() => {
    applyColaPositions();
  }, [applyColaPositions]);

  const handleAvsdfLayout = useCallback(() => {
    applyAvsdfPositions();
  }, [applyAvsdfPositions]);

  const handleFcoseLayout = useCallback(() => {
    applyFcosePositions();
  }, [applyFcosePositions]);

  const handleRandomLayout = useCallback(() => {
    randomizePositions();
  }, [randomizePositions]);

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

  return (
    <div style={{
      width: '100vw',
      height: '100vh',
      display: 'flex',
      flexDirection: 'column',
      backgroundColor: '#f5f5f5',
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
          <h1 style={{ margin: 0, fontSize: '20px' }}>Music Knowledge Graph</h1>
          {nodes.length > 0 && (
            <span style={{ fontSize: '14px' }}>
              {nodes.length} entities • {edges.length} relationships
            </span>
          )}
        </div>
        {nodes.length > 0 && (
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            <Button onClick={handleFcoseLayout} variant="default" disabled={isAnimating}>
              ⚡ {isAnimating ? 'Animating...' : 'fCoSE Layout'}
            </Button>
            <Button onClick={handleColaLayout} variant="default" disabled={isAnimating}>
              🌐 {isAnimating ? 'Animating...' : 'Cola Layout'}
            </Button>
            <Button onClick={handleAvsdfLayout} variant="default" disabled={isAnimating}>
              🔄 {isAnimating ? 'Animating...' : 'AVSDF Layout'}
            </Button>
            <Button onClick={handleRandomLayout} variant="secondary" disabled={isAnimating}>
              🎲 {isAnimating ? 'Animating...' : 'Randomize Layout'}
            </Button>
          </div>
        )}
      </div>
      <div style={{ flex: 1, position: 'relative' }}>
        {/* Todo Drawer - always rendered when there are unfinished nodes */}
        <TodoDrawer onSelectNode={handleTodoSelect} />
        
        {/* Detail Panel Overlay */}
        {selectedNode && (
          <DetailPanel
            key={selectedNode.id}
            nodeTitle={getNodeTitle(selectedNode)}
            wikiContent={wikiContent}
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
          onFcoseLayout={handleFcoseLayout}
          onColaLayout={handleColaLayout}
          onAvsdfLayout={handleAvsdfLayout}
          onRandomLayout={handleRandomLayout}
          onFitMap={handleFitMap}
          teamSlug={teamSlug}
          onSwitchTeam={onSwitchTeam}
          isAnimating={isAnimating}
        />
        
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={{ custom: CustomNode }}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onNodeDragStart={onNodeDragStart}
          onNodeDrag={onNodeDrag}
          onNodeDragStop={onNodeDragStop}
          selectNodesOnDrag={false}
          fitView
          attributionPosition="bottom-left"
          proOptions={{ hideAttribution: true }}
        />
      </div>
      {/* Footer - hidden but preserved for future use */}
      <div style={{
        padding: '10px',
        background: '#333',
        color: 'white',
        fontSize: '12px',
        display: 'none', // Hidden
        gap: '20px'
      }}>
        <span>👤 Musician</span>
        <span>👥 Collaborators</span>
        <span>🎸 Bands</span>
        <span>🎵 Songs</span>
        <span>🎹 Instruments</span>
        <span>🎼 Genres</span>
      </div>
    </div>
  );
}

function TeamRoom() {
  const { slug } = useParams();
  const navigate = useNavigate();

  if (!slug) {
    return <Navigate to="/" replace />;
  }

  return (
    <YjsInitializer teamSlug={slug}>
      <ReactFlowProvider>
        <FlowContent
          teamSlug={getDisplayTeamSlug(slug)}
          onSwitchTeam={() => navigate('/')}
        />
      </ReactFlowProvider>
    </YjsInitializer>
  );
}

function RootRoute() {
  const location = useLocation();
  const teamSlug = new URLSearchParams(location.search).get('team');

  if (teamSlug) {
    return <Navigate to={`/team/${encodeURIComponent(teamSlug)}`} replace />;
  }

  return <TeamSelector />;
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
function YjsInitializer({ teamSlug = 'default', children }) {
  // Use the Y.js provider for WebSocket connection
  const {
    ydoc,
    connectionState,
    isConnected,
    isSynced,
    users,
    setLocalUser,
    reconnect,
    disconnect,
    serverUrl,
  } = useYjsProvider({ teamSlug });

  // Create the binding between Y.js and Jotai atoms
  const yjsBinding = useGraphYjsBinding(ydoc);

  // Log connection state changes
  useEffect(() => {
    console.log(`[YjsInitializer] Connection state: ${connectionState}`);
    if (users.length > 0) {
      console.log(`[YjsInitializer] Connected users:`, users.map(u => u.name || u.clientId));
    }
  }, [connectionState, users]);

  // Extended context value with provider info
  const contextValue = {
    ...yjsBinding,
    // Connection status
    connectionState,
    isConnected,
    isSynced,
    // Collaboration
    users,
    setLocalUser,
    reconnect,
    disconnect,
    serverUrl,
  };

  return (
    <YjsContext.Provider value={contextValue}>
      {children}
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
