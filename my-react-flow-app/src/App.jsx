import { useState, useCallback, useEffect, useRef } from 'react';
import { ReactFlow, ReactFlowProvider, applyNodeChanges, applyEdgeChanges, addEdge } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Button } from './components/ui/button';
import { CustomNode } from './components/CustomNode';
import { useFlowAnimation } from './hooks/useFlowAnimation';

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

function FlowContent({ data }) {
  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [showCoworkers, setShowCoworkers] = useState(true);
  const [currentLayout, setCurrentLayout] = useState(null); // Track active layout: 'cola', 'avsdf', 'random', or null
  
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
    const movieRadius = 360;
    const movieAngleStep = (2 * Math.PI) / data.movies.length;
    
    // Create a map to store movie IDs by title for connecting coworkers
    const movieIdMap = {};
    
    data.movies.forEach((movie, index) => {
      const angle = index * movieAngleStep;
      const x = centerX + movieRadius * Math.cos(angle);
      const y = centerY + movieRadius * Math.sin(angle);
      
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
      movieIdMap[movie.title] = movieId;
      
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
        id: `edge-tom-${index}`,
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
    
    // Add co-workers if available and toggle is enabled
    if (showCoworkers && data.coworkers && data.coworkers.length > 0) {
      // Group coworkers by person to get unique people
      const uniqueCoworkers = {};
      data.coworkers.forEach(coworker => {
        if (!uniqueCoworkers[coworker.name]) {
          uniqueCoworkers[coworker.name] = {
            name: coworker.name,
            born: coworker.born,
            movies: []
          };
        }
        uniqueCoworkers[coworker.name].movies.push({
          title: coworker.movie,
          relationship: coworker.relationship,
          role: coworker.role
        });
      });
      
      const coworkerArray = Object.values(uniqueCoworkers);
      const coworkerRadius = 600;
      const coworkerAngleStep = (2 * Math.PI) / coworkerArray.length;
      
      coworkerArray.forEach((coworker, index) => {
        const angle = index * coworkerAngleStep;
        const x = centerX + coworkerRadius * Math.cos(angle);
        const y = centerY + coworkerRadius * Math.sin(angle);
        
        const coworkerId = `coworker-${index}`;
        const coworkerNode = {
          id: coworkerId,
          type: 'custom',
          position: { x, y },
          data: {
            label: `👥 ${coworker.name}\n(Born: ${coworker.born || 'N/A'})`,
            background: '#FFF9C4', // Very light yellow
            color: '#333',
            border: '2px solid #FBC02D',
            borderRadius: '8px',
            padding: '8px',
            fontSize: '11px',
            width: 140,
            whiteSpace: 'pre-wrap',
            boxShadow: '0 4px 8px rgba(0, 0, 0, 0.1)',
          }
        };
        newNodes.push(coworkerNode);
        
        // Create edges from coworker to their movies
        coworker.movies.forEach((movie, movieIdx) => {
          const movieId = movieIdMap[movie.title];
          if (movieId) {
            let borderColor = '#2196F3'; // acted (blue)
            if (movie.relationship === 'directed') {
              borderColor = '#FF9800'; // directed (orange)
            } else if (movie.relationship === 'produced') {
              borderColor = '#9C27B0'; // produced (purple)
            } else if (movie.relationship === 'wrote') {
              borderColor = '#F44336'; // wrote (red)
            }
            
            const edge = {
              id: `edge-coworker-${index}-${movieIdx}`,
              source: coworkerId,
              target: movieId,
              label: movie.relationship,
              type: 'default',
              animated: false,
              style: { stroke: borderColor, strokeWidth: 1, strokeDasharray: '5,5' },
              labelStyle: {
                fill: borderColor,
                fontSize: '9px',
                filter: 'drop-shadow(0 0 2px white)',
              },
              labelBgStyle: { fill: 'transparent' },
            };
            newEdges.push(edge);
          }
        });
      });
    }
    
    // Update React Flow state
    setNodes(newNodes);
    setEdges(newEdges);
    
  }, [data, showCoworkers]);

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
  const { randomizePositions, applyAvsdfPositions, applyColaPositions, isAnimating } = useFlowAnimation(nodes, edges, setNodes, setEdges, updateEdgePositions);

  // Wrapper functions that track which layout was applied
  const handleColaLayout = useCallback(() => {
    setCurrentLayout('cola');
    applyColaPositions();
  }, [applyColaPositions]);

  const handleAvsdfLayout = useCallback(() => {
    setCurrentLayout('avsdf');
    applyAvsdfPositions();
  }, [applyAvsdfPositions]);

  const handleRandomLayout = useCallback(() => {
    setCurrentLayout('random');
    randomizePositions();
  }, [randomizePositions]);

  // Re-apply current layout when showCoworkers changes (but not on initial mount)
  const isInitialMount = useRef(true);
  const previousShowCoworkers = useRef(showCoworkers);
  
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      previousShowCoworkers.current = showCoworkers;
      return;
    }
    
    // Only re-apply layout if showCoworkers actually changed
    if (previousShowCoworkers.current !== showCoworkers && currentLayout) {
      previousShowCoworkers.current = showCoworkers;
      
      // Use setTimeout to ensure nodes are updated first
      setTimeout(() => {
        switch (currentLayout) {
          case 'cola':
            applyColaPositions();
            break;
          case 'avsdf':
            applyAvsdfPositions();
            break;
          case 'random':
            randomizePositions();
            break;
        }
      }, 50);
    }
  }, [showCoworkers, currentLayout, applyColaPositions, applyAvsdfPositions, randomizePositions]);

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
          {nodes.length > 0 && (
            <span style={{ fontSize: '14px' }}>
              Showing {data.movies?.length || 0} movies
              {showCoworkers && data.coworkers && data.coworkers.length > 0 &&
                ` & ${Object.keys(data.coworkers.reduce((acc, c) => ({ ...acc, [c.name]: true }), {})).length} co-workers`
              }
            </span>
          )}
        </div>
        {nodes.length > 0 && (
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            {data.coworkers && data.coworkers.length > 0 && (
              <Button
                onClick={() => setShowCoworkers(!showCoworkers)}
                variant={showCoworkers ? "default" : "secondary"}
                disabled={isAnimating}
              >
                👥 {showCoworkers ? 'Hide' : 'Show'} Co-workers
              </Button>
            )}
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
        <span>👤 Tom Hanks</span>
        <span>👥 Co-workers</span>
        <span>📽️ Acted</span>
        <span>🎬 Directed</span>
        <span>🎥 Produced</span>
        <span>✍️ Wrote</span>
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

