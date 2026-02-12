import { useState, useCallback, useEffect } from 'react';
import { ReactFlow, ReactFlowProvider, applyNodeChanges, applyEdgeChanges, addEdge, useReactFlow } from '@xyflow/react';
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
import { allEntitiesAtom } from './store/knowledgeGraphAtoms';
import { useGraphYjsBinding } from './hooks/useGraphYjsBinding';
import { useYjsProvider, ConnectionState } from './hooks/useYjsProvider';
import { YjsContext, useYjs } from './contexts/YjsContext';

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

function FlowContent({ data }) {
  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [draggingNodeId, setDraggingNodeId] = useState(null);
  const [selectedNode, setSelectedNode] = useState(null);
  const [wikiContent, setWikiContent] = useState('');
  const [fieldToHighlight, setFieldToHighlight] = useState(null);
  const { setViewport, getViewport, updateNodeInternals } = useReactFlow();

  // Y.js operations for syncing position updates
  const { updateEntityPosition, syncAllPositions } = useYjs();

  // Jotai atoms for entity state
  const entities = useAtomValue(allEntitiesAtom);
  
  // Convert knowledge graph data to React Flow nodes and edges
  useEffect(() => {
    // Use entities from context instead of raw data props for nodes
    // But we still need edges from data props as they aren't in context yet (or we could add them)
    // For now, let's use the entities from context which might be updated
    
    if (!entities || entities.length === 0 || !data || !data.allEdges) return;
    
    const newNodes = [];
    const newEdges = [];
    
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
    
    // Create nodes from all entities with positioning from Y.js
    const nodeMap = new Map();
    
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
      nodeMap.set(reactFlowNode.id, reactFlowNode);
    });
    
    // Create edges from all relationships with smart handle positioning
    data.allEdges.forEach((edge) => {
      const sourceNode = nodeMap.get(String(edge.source));
      const targetNode = nodeMap.get(String(edge.target));
      
      if (sourceNode && targetNode) {
        const { sourceHandle, targetHandle } = getEdgeHandles(
          sourceNode.position.x,
          sourceNode.position.y,
          targetNode.position.x,
          targetNode.position.y
        );
        
        const reactFlowEdge = {
          id: String(edge.id),
          source: String(edge.source),
          target: String(edge.target),
          label: edge.label_forward,
          type: 'default',
          animated: false,
          sourceHandle,
          targetHandle,
          markerEnd: {
            type: 'arrowclosed',
            color: '#999',
          },
          style: { stroke: '#999', strokeWidth: 1.5 },
          labelStyle: {
            fill: '#666',
            fontSize: '10px',
            fontWeight: 'normal',
          },
          labelBgStyle: { fill: 'white', fillOpacity: 0.8 },
        };
        newEdges.push(reactFlowEdge);
      }
    });
    
    setNodes(newNodes);
    setEdges(newEdges);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Intentionally excluding 'nodes' to prevent infinite loop: we read nodes only to preserve existing positions
}, [data, entities, syncAllPositions]);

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

  // Function to update edge handles based on node positions
  const updateEdgePositions = useCallback((currentNodes, currentEdges) => {
    // Create a map for quick node lookup
    const nodeMap = new Map(currentNodes.map(n => [n.id, n]));

    return currentEdges.map((edge) => {
      const sourceNode = nodeMap.get(edge.source);
      const targetNode = nodeMap.get(edge.target);
      
      if (!sourceNode || !targetNode) return edge;

      // Use fixed width since scaling is done via CSS transform
      const { sourceHandle, targetHandle } = getEdgeHandles(
        sourceNode.position.x,
        sourceNode.position.y,
        targetNode.position.x,
        targetNode.position.y,
        160, // Fixed width
        80   // Fixed height
      );

      return {
        ...edge,
        sourceHandle,
        targetHandle,
      };
    });
  }, []);

  // Update node and edge styling based on selection
  useEffect(() => {
    if (selectedNode) {
      // Calculate distances from selected node
      const distances = calculateNodeDistances(selectedNode.id, nodes, edges);
      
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
        
        // Update edge styling (positions don't change since we use fixed widths)
        setEdges(currentEdges => {
          return currentEdges.map(edge => {
            const sourceDistance = distances.get(edge.source) ?? Infinity;
            const targetDistance = distances.get(edge.target) ?? Infinity;
            
            // Edge is connected if it connects to the selected node (distance 0)
            const isConnected = sourceDistance === 0 || targetDistance === 0;
            
            // Both nodes are distant (distance > 1)
            const bothDistant = sourceDistance > 1 && targetDistance > 1;
            
            // Determine edge color
            let strokeColor = '#999'; // default gray
            if (isConnected) {
              strokeColor = '#1a73e8'; // blue for connected
            } else if (bothDistant) {
              strokeColor = 'var(--distant-edge-color)'; // persimmon/tomato for distant
            }
            
            return {
              ...edge,
              animated: false,
              style: {
                ...edge.style,
                stroke: strokeColor,
                strokeWidth: isConnected ? 2.5 : 1.5,
              },
              labelStyle: {
                ...edge.labelStyle,
                opacity: bothDistant ? 0 : 1,
              },
              labelBgStyle: {
                ...edge.labelBgStyle,
                fillOpacity: bothDistant ? 0 : 0.8,
              },
            };
          });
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
        
        // Reset edge styling
        setEdges(currentEdges => {
          return currentEdges.map(edge => ({
            ...edge,
            animated: false,
            style: {
              stroke: '#999',
              strokeWidth: 1.5,
            },
            labelStyle: {
              fill: '#666',
              fontSize: '10px',
              fontWeight: 'normal',
              opacity: 1,
            },
            labelBgStyle: {
              fill: 'white',
              fillOpacity: 0.8,
            },
          }));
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Intentionally excluding 'nodes' and 'edges': we read them for distance calculation but also modify them, which would cause infinite loop
  }, [selectedNode, updateEdgePositions, updateNodeInternals]);

  // Use the custom animation hook
  const { randomizePositions, applyAvsdfPositions, applyColaPositions, applyFcosePositions, isAnimating } = useFlowAnimation(nodes, edges, setNodes, setEdges, updateEdgePositions);
  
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
              edges,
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
        
        // Update edge positions when nodes move
        setEdges((edgesSnapshot) => updateEdgePositions(updatedNodes, edgesSnapshot));
        
        return updatedNodes;
      });
    },
    [updateEdgePositions, draggingNodeId, edges, getViewport, setViewport],
  );
  const onEdgesChange = useCallback(
    (changes) => setEdges((edgesSnapshot) => applyEdgeChanges(changes, edgesSnapshot)),
    [],
  );
  const onConnect = useCallback(
    (params) => setEdges((edgesSnapshot) => addEdge(params, edgesSnapshot)),
    [],
  );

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
        edges,
        currentViewport,
        windowWidth,
        windowHeight
      );
      
      setViewport(
        newViewport,
        { duration: 500, easing: (t) => t * (2 - t) }
      );
    }
  }, [nodes, edges, selectedNode, getViewport, setViewport, setNodes]);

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
        edges,
        currentViewport,
        windowWidth,
        windowHeight
      );
      
      setViewport(
        newViewport,
        { duration: 500, easing: (t) => t * (2 - t) }
      );
    }
  }, [nodes, edges, getViewport, setViewport, setNodes]);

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

/**
 * Component that initializes Y.js with data and provides Y.js context.
 * This replaces direct Jotai initialization - now all data flows through Y.js first.
 *
 * Phase 1: Uses HocuspocusProvider for WebSocket-based sync.
 * Server-side seeding: When connected to a server, the server handles seed data.
 * Local-only mode: Client seeds data if running without a server.
 *
 * Data flow:
 * 1. Server connected: Server seeds → Y.js → Jotai (via observers)
 * 2. Local-only: data props → Y.js → Jotai (via observers)
 * 3. On edit: UI → Y.js → Jotai (via observers)
 * 4. Remote edit: Hocuspocus → Y.js → Jotai (via observers)
 *
 * @param {Object} props
 * @param {Object} props.data - Initial data to populate Y.js (only used in local-only mode)
 * @param {string} props.teamSlug - Team identifier for Y.js room (default: 'default')
 * @param {boolean} props.localOnly - Skip server connection if true
 * @param {React.ReactNode} props.children
 */
function YjsInitializer({ data, teamSlug = 'default', localOnly = false, children }) {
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
  } = useYjsProvider({ teamSlug, localOnly });

  // Create the binding between Y.js and Jotai atoms
  const yjsBinding = useGraphYjsBinding(ydoc);
  const { initializeYjs } = yjsBinding;

  // Initialize Y.js with data ONLY in local-only mode
  // When connected to a server, the server handles seeding to prevent duplicate keys
  useEffect(() => {
    // If connected to server, server handles seeding - don't seed on client
    if (!localOnly && (isConnected || isSynced)) {
      console.log('[YjsInitializer] Connected to server - server handles seed data');
      return;
    }

    // Only seed in local-only mode
    if (!localOnly) {
      // Still waiting for connection or disconnected - don't seed yet
      if (connectionState !== ConnectionState.DISCONNECTED) {
        return;
      }
      // If truly disconnected after trying, fall through to local seeding
      console.log('[YjsInitializer] Disconnected from server - falling back to local seed');
    }

    // Local-only mode: seed if Y.js is empty
    const entities = data?.nuggets || data?.allNodes || [];
    const edges = data?.relationships || data?.allEdges || [];

    const existingEntityCount = ydoc?.getArray('entityIds')?.length || 0;
    
    if (entities.length > 0 && existingEntityCount === 0) {
      console.log('[YjsInitializer] Local-only mode: Initializing Y.js with', entities.length, 'entities');
      initializeYjs({ entities, edges });
    } else if (existingEntityCount > 0) {
      console.log('[YjsInitializer] Y.js already has', existingEntityCount, 'entities, skipping initialization');
    }
  }, [data, ydoc, connectionState, localOnly, isConnected, isSynced, initializeYjs]);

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

export default function App({ data, store, teamSlug = 'default' }) {
  // Normalize data for FlowContent (it uses data.allEdges)
  const flowContentData = {
    ...data,
    allNodes: data.nuggets || data.allNodes || [],
    allEdges: data.relationships || data.allEdges || []
  };

  return (
    <Provider store={store}>
      <YjsInitializer data={data} teamSlug={teamSlug}>
        <ReactFlowProvider>
          <FlowContent data={flowContentData} />
        </ReactFlowProvider>
      </YjsInitializer>
    </Provider>
  );
}
