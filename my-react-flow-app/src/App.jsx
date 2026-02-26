import { useState, useCallback, useEffect } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  applyEdgeChanges,
  addEdge,
  useReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "./App.css";
import { Button } from "./components/ui/button";
import { CustomNode } from "./components/CustomNode";
import { useFlowAnimation } from "./hooks/useFlowAnimation";
import { applyFcoseLayout } from "./utils/cytoscapeLayout";
import { calculateNodeDistances } from "./utils/graphTraversal";

// Helper function to calculate which handles to connect to based on shortest distance
function getEdgeHandles(
  sourceX,
  sourceY,
  targetX,
  targetY,
  nodeWidth = 160,
  nodeHeight = 80,
  sourceScale = 1,
  targetScale = 1,
) {
  // Apply scale to node dimensions for visual accuracy
  const scaledSourceWidth = nodeWidth * sourceScale;
  const scaledSourceHeight = nodeHeight * sourceScale;
  const scaledTargetWidth = nodeWidth * targetScale;
  const scaledTargetHeight = nodeHeight * targetScale;

  // Define handle positions relative to node center
  const sourceHandles = {
    top: { x: sourceX, y: sourceY - scaledSourceHeight / 2, name: "top" },
    bottom: { x: sourceX, y: sourceY + scaledSourceHeight / 2, name: "bottom" },
    left: { x: sourceX - scaledSourceWidth / 2, y: sourceY, name: "left" },
    right: { x: sourceX + scaledSourceWidth / 2, y: sourceY, name: "right" },
  };

  const targetHandles = {
    top: {
      x: targetX,
      y: targetY - scaledTargetHeight / 2,
      name: "target-top",
    },
    bottom: {
      x: targetX,
      y: targetY + scaledTargetHeight / 2,
      name: "target-bottom",
    },
    left: {
      x: targetX - scaledTargetWidth / 2,
      y: targetY,
      name: "target-left",
    },
    right: {
      x: targetX + scaledTargetWidth / 2,
      y: targetY,
      name: "target-right",
    },
  };

  // Find the pair of handles with the shortest distance
  let minDistance = Infinity;
  let bestSourceHandle = "right";
  let bestTargetHandle = "target-left";

  Object.values(sourceHandles).forEach((sourceHandle) => {
    Object.values(targetHandles).forEach((targetHandle) => {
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

// Get current dataset from URL parameter
const urlParams = new URLSearchParams(window.location.search);
const currentDataset = urlParams.get("dataset") || "music";

function FlowContent({ data }) {
  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [draggingNodeId, setDraggingNodeId] = useState(null);
  const [selectedNode, setSelectedNode] = useState(null);
  const [layoutMode, setLayoutMode] = useState(null); // null, 'dagre-tb', 'dagre-lr'
  const { setViewport, getViewport, updateNodeInternals } = useReactFlow();

  // Convert knowledge graph data to React Flow nodes and edges
  useEffect(() => {
    if (!data || !data.allNodes || !data.allEdges) return;

    const newNodes = [];
    const newEdges = [];

    // Helper function to get emoji and color based on entity type
    const getEntityStyle = (type) => {
      switch (type) {
        case "musician":
          return { emoji: "👤", color: "#4CAF50", bgColor: "#E8F5E9" };
        case "band":
          return { emoji: "🎸", color: "#FF5722", bgColor: "#FFEBE9" };
        case "song":
          return { emoji: "🎵", color: "#2196F3", bgColor: "#E3F2FD" };
        case "genre":
          return { emoji: "🎼", color: "#9C27B0", bgColor: "#F3E5F5" };
        case "instrument":
          return { emoji: "🎹", color: "#FF9800", bgColor: "#FFF3E0" };
        default:
          return { emoji: "⭐", color: "#607D8B", bgColor: "#ECEFF1" };
      }
    };

    // Create nodes from all entities with placeholder positioning
    const nodeMap = new Map();
    data.allNodes.forEach((node) => {
      const style = getEntityStyle(node.type);

      const reactFlowNode = {
        id: String(node.id),
        type: "custom",
        position: { x: 0, y: 0 }, // Placeholder - will be set by fCoSE
        data: {
          label: `${node.title}\n${node.released !== "N/A" ? `(${node.released})` : ""}`,
          background: style.bgColor,
          color: "#333",
          border: `2px solid ${style.color}`,
          borderRadius: "8px",
          padding: "8px",
          fontSize: "12px",
          width: 160,
          whiteSpace: "pre-wrap",
          boxShadow: "0 4px 8px rgba(0, 0, 0, 0.1)",
        },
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
          targetNode.position.y,
        );

        const reactFlowEdge = {
          id: String(edge.id),
          source: String(edge.source),
          target: String(edge.target),
          label: edge.label_forward,
          type: "default",
          animated: false,
          sourceHandle,
          targetHandle,
          markerEnd: {
            type: "arrowclosed",
            color: "#999",
          },
          style: { stroke: "#999", strokeWidth: 1.5 },
          labelStyle: {
            fill: "#666",
            fontSize: "10px",
            fontWeight: "normal",
          },
          labelBgStyle: { fill: "white", fillOpacity: 0.8 },
        };
        newEdges.push(reactFlowEdge);
      }
    });

    // Apply fCoSE layout to get initial positions
    const fcosePositions = applyFcoseLayout(newNodes, newEdges, {
      quality: "proof",
      nodeSeparation: 200,
      idealEdgeLength: 300,
      nodeRepulsion: 50000,
      gravity: 0.05,
      gravityRange: 5.0,
      numIter: 5000,
      initialEnergyOnIncremental: 0.3,
      tile: true,
      tilingPaddingVertical: 20,
      tilingPaddingHorizontal: 20,
    });

    // Apply fCoSE positions to nodes
    const nodesWithPositions = newNodes.map((node) => ({
      ...node,
      position: fcosePositions[node.id] || node.position,
    }));

    // Update React Flow state with positioned nodes
    setNodes(nodesWithPositions);
    setEdges(newEdges);
  }, [data]);

  // Function to update edge handles based on node positions and current layout mode
  const updateEdgePositions = useCallback(
    (currentNodes, currentEdges) => {
      // Create a map for quick node lookup
      const nodeMap = new Map(currentNodes.map((n) => [n.id, n]));

      return currentEdges.map((edge) => {
        const sourceNode = nodeMap.get(edge.source);
        const targetNode = nodeMap.get(edge.target);

        if (!sourceNode || !targetNode) return edge;

        // For dagre layouts, use fixed handles based on direction
        if (layoutMode === "dagre-tb") {
          return {
            ...edge,
            sourceHandle: "bottom",
            targetHandle: "target-top",
          };
        } else if (layoutMode === "dagre-lr") {
          return {
            ...edge,
            sourceHandle: "right",
            targetHandle: "target-left",
          };
        }

        // For other layouts, use shortest distance calculation
        const { sourceHandle, targetHandle } = getEdgeHandles(
          sourceNode.position.x,
          sourceNode.position.y,
          targetNode.position.x,
          targetNode.position.y,
          160, // Fixed width
          80, // Fixed height
        );

        return {
          ...edge,
          sourceHandle,
          targetHandle,
        };
      });
    },
    [layoutMode],
  );

  // Update node and edge styling based on selection
  useEffect(() => {
    if (selectedNode) {
      // Calculate distances from selected node
      const distances = calculateNodeDistances(selectedNode.id, nodes, edges);

      // Track which nodes will change their scale (for updateNodeInternals)
      const nodesNeedingUpdate = new Set();

      // Update nodes with distance information only (no width changes)
      setNodes((currentNodes) => {
        const updatedNodes = currentNodes.map((node) => {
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
        setEdges((currentEdges) => {
          return currentEdges.map((edge) => {
            const sourceDistance = distances.get(edge.source) ?? Infinity;
            const targetDistance = distances.get(edge.target) ?? Infinity;

            // Edge is connected if it connects to the selected node (distance 0)
            const isConnected = sourceDistance === 0 || targetDistance === 0;

            // Both nodes are distant (distance > 1)
            const bothDistant = sourceDistance > 1 && targetDistance > 1;

            // Determine edge color
            let strokeColor = "#999"; // default gray
            if (isConnected) {
              strokeColor = "#1a73e8"; // blue for connected
            } else if (bothDistant) {
              strokeColor = "var(--distant-edge-color)"; // persimmon/tomato for distant
            }

            return {
              ...edge,
              animated: isConnected,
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

        // Update React Flow's internal node measurements after state update
        setTimeout(() => {
          nodesNeedingUpdate.forEach((nodeId) => {
            updateNodeInternals(nodeId);
          });
        }, 50);

        return updatedNodes;
      });
    } else {
      // Track which nodes were selected (for updateNodeInternals)
      const nodesNeedingUpdate = new Set();

      // Reset all nodes to remove distance data
      setNodes((currentNodes) => {
        const resetNodes = currentNodes.map((node) => {
          // Track if this node was selected before
          if (node.data.distance === 0) {
            nodesNeedingUpdate.add(node.id);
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
        setEdges((currentEdges) => {
          return currentEdges.map((edge) => ({
            ...edge,
            animated: false,
            style: {
              stroke: "#999",
              strokeWidth: 1.5,
            },
            labelStyle: {
              fill: "#666",
              fontSize: "10px",
              fontWeight: "normal",
              opacity: 1,
            },
            labelBgStyle: {
              fill: "white",
              fillOpacity: 0.8,
            },
          }));
        });

        // Update React Flow's internal node measurements after state update
        setTimeout(() => {
          nodesNeedingUpdate.forEach((nodeId) => {
            updateNodeInternals(nodeId);
          });
        }, 50);

        return resetNodes;
      });
    }
  }, [selectedNode, updateEdgePositions, updateNodeInternals]);

  // Use the custom animation hook
  const {
    randomizePositions,
    applyAvsdfPositions,
    applyColaPositions,
    applyEulerPositions,
    applyFcosePositions,
    applyDagreTBPositions,
    applyDagreLRPositions,
    isAnimating,
  } = useFlowAnimation(nodes, edges, setNodes, setEdges, updateEdgePositions);

  const onNodesChange = useCallback(
    (changes) => {
      setNodes((nodesSnapshot) => {
        let filteredChanges = changes;

        // Check change types in this batch
        const hasPositionChanges = changes.some(
          (change) => change.type === "position",
        );
        const selectChanges = changes.filter(
          (change) => change.type === "select",
        );
        const deselectChanges = selectChanges.filter((c) => !c.selected);

        // Detect node selection
        const selectedChange = selectChanges.find((c) => c.selected);
        if (selectedChange) {
          const newSelectedNode = nodesSnapshot.find(
            (n) => n.id === selectedChange.id,
          );
          if (newSelectedNode) {
            // Update selected node state
            setSelectedNode(newSelectedNode);

            const currentViewport = getViewport();

            // Center the selected node in the right half of the window
            const windowWidth = window.innerWidth;
            const windowHeight = window.innerHeight;

            // Get node dimensions (from node data or defaults)
            const nodeWidth = newSelectedNode.data?.width || 160;
            const nodeHeight = 80; // Approximate height based on typical node content

            // Center the node in the viewport
            const targetScreenX = windowWidth / 2;
            const targetScreenY = windowHeight / 2;

            // Calculate the node's center position (position is top-left corner)
            const nodeCenterX = newSelectedNode.position.x + nodeWidth / 2;
            const nodeCenterY = newSelectedNode.position.y + nodeHeight / 2;

            // Calculate required viewport position
            // Formula in React Flow: screenPos = worldPos * zoom + viewportPos
            // Therefore: viewportPos = screenPos - (worldPos * zoom)
            const newViewportX =
              targetScreenX - nodeCenterX * currentViewport.zoom;
            const newViewportY =
              targetScreenY - nodeCenterY * currentViewport.zoom;

            // Apply the viewport change with smooth easing animation
            setViewport(
              { x: newViewportX, y: newViewportY, zoom: currentViewport.zoom },
              { duration: 500, easing: (t) => t * (2 - t) }, // ease-out quad for smooth deceleration
            );
          }
        } else {
          // Check for deselection (all nodes deselected)
          const hasDeselect = selectChanges.some((c) => !c.selected);
          const allDeselected = !nodesSnapshot.some((n) => n.selected);
          if (hasDeselect && allDeselected) {
            setSelectedNode(null);
          }
        }

        // Heuristic: If we get many deselect changes at once (typical when drag starts),
        // and we have selected nodes, it's likely a drag operation starting
        const isDragStarting =
          deselectChanges.length > 10 && nodesSnapshot.some((n) => n.selected);

        // It's a drag operation if:
        // 1. draggingNodeId is already set, OR
        // 2. We have position + select changes together, OR
        // 3. We detect drag starting heuristic
        const isDragOperation =
          draggingNodeId ||
          (hasPositionChanges && selectChanges.length > 0) ||
          isDragStarting;

        if (isDragOperation) {
          // Filter out all selection changes during drag to preserve selection state
          filteredChanges = changes.filter(
            (change) => change.type !== "select",
          );
        } else {
          // Not dragging - handle normal selection
          if (selectChanges.length > 0) {
            const selectChange = selectChanges.find((c) => c.selected);
            if (selectChange) {
              // Add deselect changes for all other nodes to ensure single selection
              const deselectOthers = nodesSnapshot
                .filter((n) => n.id !== selectChange.id && n.selected)
                .map((n) => ({ id: n.id, type: "select", selected: false }));
              filteredChanges = [...changes, ...deselectOthers];
            }
          }
        }

        const updatedNodes = applyNodeChanges(filteredChanges, nodesSnapshot);

        // Update edge positions when nodes move
        setEdges((edgesSnapshot) =>
          updateEdgePositions(updatedNodes, edgesSnapshot),
        );

        return updatedNodes;
      });
    },
    [updateEdgePositions, draggingNodeId],
  );
  const onEdgesChange = useCallback(
    (changes) =>
      setEdges((edgesSnapshot) => applyEdgeChanges(changes, edgesSnapshot)),
    [],
  );
  const onConnect = useCallback(
    (params) => setEdges((edgesSnapshot) => addEdge(params, edgesSnapshot)),
    [],
  );

  // Track when dragging starts
  const onNodeDragStart = useCallback((event, node) => {
    setDraggingNodeId(node.id);
  }, []);

  // Track when dragging stops
  const onNodeDragStop = useCallback(() => {
    setDraggingNodeId(null);
  }, []);

  // Layout button handlers
  const handleColaLayout = useCallback(() => {
    setLayoutMode(null); // Reset layout mode for non-dagre layouts
    applyColaPositions();
  }, [applyColaPositions]);

  const handleAvsdfLayout = useCallback(() => {
    setLayoutMode(null); // Reset layout mode for non-dagre layouts
    applyAvsdfPositions();
  }, [applyAvsdfPositions]);

  const handleFcoseLayout = useCallback(() => {
    setLayoutMode(null); // Reset layout mode for non-dagre layouts
    applyFcosePositions();
  }, [applyFcosePositions]);

  const handleEulerLayout = useCallback(() => {
    setLayoutMode(null); // Reset layout mode for non-dagre layouts
    applyEulerPositions();
  }, [applyEulerPositions]);

  const handleRandomLayout = useCallback(() => {
    setLayoutMode(null); // Reset layout mode for non-dagre layouts
    randomizePositions();
  }, [randomizePositions]);

  const handleDagreTBLayout = useCallback(() => {
    setLayoutMode("dagre-tb"); // Set layout mode for top-to-bottom dagre
    applyDagreTBPositions();
  }, [applyDagreTBPositions]);

  const handleDagreLRLayout = useCallback(() => {
    setLayoutMode("dagre-lr"); // Set layout mode for left-to-right dagre
    applyDagreLRPositions();
  }, [applyDagreLRPositions]);

  return (
    <div
      style={{
        width: "100vw",
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        backgroundColor: "#f5f5f5",
      }}
    >
      <div
        style={{
          padding: "10px",
          background: "#333",
          color: "white",
          display: "flex",
          alignItems: "center",
          gap: "10px",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <h1 style={{ margin: 0, fontSize: "20px" }}>
            {currentDataset === "genres"
              ? "🎼 Genre Evolution"
              : "🎵 Music Knowledge Graph"}
          </h1>
          {nodes.length > 0 && (
            <span style={{ fontSize: "14px" }}>
              {nodes.length} entities • {edges.length} relationships
            </span>
          )}
          <div style={{ marginLeft: "20px", display: "flex", gap: "8px" }}>
            <a
              href="?dataset=music"
              style={{
                color: currentDataset === "music" ? "#fff" : "#888",
                textDecoration:
                  currentDataset === "music" ? "underline" : "none",
                fontSize: "12px",
              }}
            >
              Musicians
            </a>
            <span style={{ color: "#666" }}>|</span>
            <a
              href="?dataset=genres"
              style={{
                color: currentDataset === "genres" ? "#fff" : "#888",
                textDecoration:
                  currentDataset === "genres" ? "underline" : "none",
                fontSize: "12px",
              }}
            >
              Genre Evolution
            </a>
          </div>
        </div>
        {nodes.length > 0 && (
          <div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
            <Button
              onClick={handleEulerLayout}
              variant="default"
              disabled={isAnimating}
            >
              ⚡ {isAnimating ? "Animating..." : "Euler Layout"}
            </Button>
            <Button
              onClick={handleFcoseLayout}
              variant="default"
              disabled={isAnimating}
            >
              ⚡ {isAnimating ? "Animating..." : "fCoSE Layout"}
            </Button>
            <Button
              onClick={handleColaLayout}
              variant="default"
              disabled={isAnimating}
            >
              🌐 {isAnimating ? "Animating..." : "Cola Layout"}
            </Button>
            <Button
              onClick={handleAvsdfLayout}
              variant="default"
              disabled={isAnimating}
            >
              🔄 {isAnimating ? "Animating..." : "AVSDF Layout"}
            </Button>
            <Button
              onClick={handleDagreTBLayout}
              variant="default"
              disabled={isAnimating}
            >
              🌳 {isAnimating ? "Animating..." : "Dagre ↓"}
            </Button>
            <Button
              onClick={handleDagreLRLayout}
              variant="default"
              disabled={isAnimating}
            >
              🌳 {isAnimating ? "Animating..." : "Dagre →"}
            </Button>
            <Button
              onClick={handleRandomLayout}
              variant="secondary"
              disabled={isAnimating}
            >
              🎲 {isAnimating ? "Animating..." : "Randomize Layout"}
            </Button>
          </div>
        )}
      </div>
      <div style={{ flex: 1, position: "relative" }}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={{ custom: CustomNode }}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onNodeDragStart={onNodeDragStart}
          onNodeDragStop={onNodeDragStop}
          selectNodesOnDrag={false}
          fitView
          attributionPosition="bottom-left"
          proOptions={{ hideAttribution: true }}
        />
      </div>
      <div
        style={{
          padding: "10px",
          background: "#333",
          color: "white",
          fontSize: "12px",
          display: "flex",
          gap: "20px",
        }}
      >
        {currentDataset === "genres" ? (
          <>
            <span>🎼 All nodes are musical genres</span>
            <span>
              → &quot;evolved into&quot; / &quot;influenced&quot; relationships
            </span>
            <span style={{ marginLeft: "auto", color: "#888" }}>
              Try Dagre → for chronological view
            </span>
          </>
        ) : (
          <>
            <span>👤 Musician</span>
            <span>👥 Collaborators</span>
            <span>🎸 Bands</span>
            <span>🎵 Songs</span>
            <span>🎹 Instruments</span>
            <span>🎼 Genres</span>
          </>
        )}
      </div>
    </div>
  );
}

export default function App({ data }) {
  return (
    <ReactFlowProvider>
      <FlowContent data={data} />
    </ReactFlowProvider>
  );
}
