import { useState, useCallback, useEffect } from 'react';
import { ReactFlow, ReactFlowProvider, applyNodeChanges, applyEdgeChanges, addEdge, Position } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Button } from './components/ui/button';
import { CustomNode } from './components/CustomNode';
import { useFlowAnimation } from './hooks/useFlowAnimation';
import { useTypeDBData } from './hooks/useTypeDBData';
import { TypeDBProvider } from './contexts/TypeDBContext';

// Helper function to calculate which handles to connect to
function getEdgeHandles(sourceX, sourceY, targetX, targetY) {
  const dx = targetX - sourceX;
  const dy = targetY - sourceY;
  
  // Calculate source handle (from Tom Hanks node)
  let sourceHandle;
  if (Math.abs(dx) > Math.abs(dy)) {
    sourceHandle = dx > 0 ? 'right' : 'left';
  } else {
    sourceHandle = dy > 0 ? 'bottom' : 'top';
  }
  
  // Calculate target handle (on movie node) - opposite direction
  let targetHandle;
  if (Math.abs(dx) > Math.abs(dy)) {
    targetHandle = dx > 0 ? 'target-left' : 'target-right';
  } else {
    targetHandle = dy > 0 ? 'target-top' : 'target-bottom';
  }
  
  return { sourceHandle, targetHandle };
}

function FlowContent() {
  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  
  // Use the custom TypeDB data hook
  const { data, loading, error } = useTypeDBData('Tom Hanks');
  
  // Convert TypeDB data to React Flow nodes and edges when data changes
  useEffect(() => {
    if (!data) return;
    
    const newNodes = [];
    const newEdges = [];
    
    // Create person node in the center (centered in 1500x1500 area)
    const centerX = 750;
    const centerY = 750;
    
    const personNode = {
      id: 'person',
      type: 'custom',
      position: { x: centerX, y: centerY },
      data: {
        label: `👤 ${data.person?.name || 'Tom Hanks'}\n(Born: ${data.person?.born || 'N/A'})`,
        background: '#E8F5E9', // Very light green (matching border #4CAF50)
        color: '#333',
        border: '2px solid #4CAF50',
        borderRadius: '8px',
        padding: '10px',
        fontSize: '14px',
        fontWeight: 'bold',
        width: 180,
        boxShadow: '0 6px 12px rgba(0, 0, 0, 0.15)',
      }
    };
    newNodes.push(personNode);
    
    // Position movies in a circular layout around the person
    const radius = 360;
    const angleStep = (2 * Math.PI) / data.movies.length;
    
    data.movies.forEach((movie, index) => {
      const angle = index * angleStep;
      const x = centerX + radius * Math.cos(angle);
      const y = centerY + radius * Math.sin(angle);
      
      // Determine color based on relationship type
      let borderColor = '#2196F3'; // acted (blue)
      let lightBgColor = '#E3F2FD'; // very light blue
      let emoji = '📽️';
      if (movie.relationship === 'directed') {
        borderColor = '#FF9800'; // directed (orange)
        lightBgColor = '#FFF3E0'; // very light orange
        emoji = '🎬';
      } else if (movie.relationship === 'produced') {
        borderColor = '#9C27B0'; // produced (purple)
        lightBgColor = '#F3E5F5'; // very light purple
        emoji = '🎥';
      } else if (movie.relationship === 'wrote') {
        borderColor = '#F44336'; // wrote (red)
        lightBgColor = '#FFEBEE'; // very light red
        emoji = '✍️';
      }
      
      const movieId = `movie-${index}`;
      const movieNode = {
        id: movieId,
        type: 'custom',
        position: { x, y },
        data: {
          label: `${emoji} ${movie.title}\n(${movie.released})${movie.role ? `\nRole: ${movie.role}` : ''}`,
          background: lightBgColor,
          color: '#333',
          border: `2px solid ${borderColor}`,
          borderRadius: '8px',
          padding: '8px',
          fontSize: '12px',
          width: 160,
          whiteSpace: 'pre-wrap',
          boxShadow: '0 6px 12px rgba(0, 0, 0, 0.15)',
        }
      };
      newNodes.push(movieNode);
      
      // Create edge from person to movie with smart handle positioning
      const { sourceHandle, targetHandle } = getEdgeHandles(
        centerX, centerY, x, y
      );
      
      const edge = {
        id: `edge-${index}`,
        source: 'person',
        target: movieId,
        label: movie.relationship,
        type: 'default',
        animated: true,
        sourceHandle,
        targetHandle,
        style: { stroke: borderColor, strokeWidth: 2 },
        labelStyle: {
          fill: borderColor,
          fontWeight: 'bold',
          fontSize: '10px',
          filter: 'drop-shadow(0 0 4px white) drop-shadow(0 0 8px white) drop-shadow(0 0 12px white)',
        },
        labelBgStyle: { fill: 'transparent' },
      };
      newEdges.push(edge);
    });
    
    // Update React Flow state
    setNodes(newNodes);
    setEdges(newEdges);
    
  }, [data]);

  // Function to update edge handles based on node positions
  const updateEdgePositions = useCallback((currentNodes, currentEdges) => {
    const personNode = currentNodes.find(n => n.id === 'person');
    if (!personNode) return currentEdges;

    return currentEdges.map((edge) => {
      const targetNode = currentNodes.find(n => n.id === edge.target);
      if (!targetNode) return edge;

      const { sourceHandle, targetHandle } = getEdgeHandles(
        personNode.position.x,
        personNode.position.y,
        targetNode.position.x,
        targetNode.position.y
      );

      return {
        ...edge,
        sourceHandle,
        targetHandle,
      };
    });
  }, []);
 
  const onNodesChange = useCallback(
    (changes) => {
      setNodes((nodesSnapshot) => {
        const updatedNodes = applyNodeChanges(changes, nodesSnapshot);
        
        // Update edge positions when nodes move
        setEdges((edgesSnapshot) => updateEdgePositions(updatedNodes, edgesSnapshot));
        
        return updatedNodes;
      });
    },
    [updateEdgePositions],
  );
  const onEdgesChange = useCallback(
    (changes) => setEdges((edgesSnapshot) => applyEdgeChanges(changes, edgesSnapshot)),
    [],
  );
  const onConnect = useCallback(
    (params) => setEdges((edgesSnapshot) => addEdge(params, edgesSnapshot)),
    [],
  );

  // Use the custom animation hook
  const { randomizePositions, isAnimating } = useFlowAnimation(nodes, setNodes, setEdges, updateEdgePositions);

  return (
    <div style={{
      width: '100vw',
      height: '100vh',
      display: 'flex',
      flexDirection: 'column',
      backgroundColor: '#f5f5f5',
    }}>
      <div style={{
        padding: '10px',
        background: '#333',
        color: 'white',
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        justifyContent: 'space-between'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <h1 style={{ margin: 0, fontSize: '20px' }}>TypeDB Graafkijkert</h1>
          {loading && <span style={{ fontSize: '14px' }}>Loading data from TypeDB...</span>}
          {error && <span style={{ fontSize: '14px', color: '#ff6b6b' }}>Error: {error}</span>}
          {!loading && nodes.length > 0 && (
            <span style={{ fontSize: '14px' }}>
              Showing {nodes.length - 1} movies
            </span>
          )}
        </div>
        {!loading && nodes.length > 0 && (
          <Button onClick={randomizePositions} variant="secondary" disabled={isAnimating}>
            🎲 {isAnimating ? 'Animating...' : 'Randomize Layout'}
          </Button>
        )}
      </div>
      <div style={{ flex: 1 }}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={{ custom: CustomNode }}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          fitView
          attributionPosition="bottom-left"
          proOptions={{ hideAttribution: true }}
        />
      </div>
      <div style={{
        padding: '10px',
        background: '#333',
        color: 'white',
        fontSize: '12px',
        display: 'flex',
        gap: '20px'
      }}>
        <span>📽️ Acted</span>
        <span>🎬 Directed</span>
        <span>🎥 Produced</span>
        <span>✍️ Wrote</span>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <TypeDBProvider>
      <ReactFlowProvider>
        <FlowContent />
      </ReactFlowProvider>
    </TypeDBProvider>
  );
}

