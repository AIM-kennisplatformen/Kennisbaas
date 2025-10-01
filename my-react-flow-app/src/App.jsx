import { useState, useCallback, useEffect } from 'react';
import { ReactFlow, ReactFlowProvider, applyNodeChanges, applyEdgeChanges, addEdge, Position } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Button } from './components/ui/button';
import * as db from './database.js';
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

function FlowContent() {
  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [loading, setLoading] = useState(true);

  // Query TypeDB for Tom Hanks movies on component mount
  useEffect(() => {
    async function queryTomHanksMovies() {
      console.log('=== Querying TypeDB for Tom Hanks movies ===');
      
      try {
        // Connect to the database
        const connectionResult = await db.connect('http://localhost:1728', 'admin', 'password');
        
        if (!connectionResult.success) {
          console.error('Failed to connect to database:', connectionResult.message);
          setLoading(false);
          return;
        }
        
        console.log('Successfully connected to database');
        
        // First, get Tom Hanks' information
        const tomHanksQuery = `
          match
            $p isa person, has name $name, has born $born;
            $name == "Tom Hanks";
          fetch {
            "name": $name,
            "born": $born
          };
        `;
        
        const tomHanksResult = await db.executeReadQuery('movies', tomHanksQuery);
        
        let tomHanksInfo = null;
        if (tomHanksResult.success && tomHanksResult.data && tomHanksResult.data.length > 0) {
          console.log('\n=== Tom Hanks Information ===');
          tomHanksInfo = tomHanksResult.data[0];
          console.log('Name:', tomHanksInfo.name);
          console.log('Born:', tomHanksInfo.born);
        }
        
        // Query for all movies where Tom Hanks acted
        const actedQuery = `
          match
            $p isa person, has name "Tom Hanks";
            $perf (actor: $p, movie: $m) isa performance, has role-name $role;
            $m has title $title, has released $released;
          fetch {
            "title": $title,
            "released": $released,
            "role": $role,
            "relationship": "acted"
          };
        `;
        
        const actedResult = await db.executeReadQuery('movies', actedQuery);
        
        // Query for movies where Tom Hanks directed
        const directedQuery = `
          match
            $p isa person, has name "Tom Hanks";
            (director: $p, movie: $m) isa direction;
            $m has title $title, has released $released;
          fetch {
            "title": $title,
            "released": $released,
            "relationship": "directed"
          };
        `;
        
        const directedResult = await db.executeReadQuery('movies', directedQuery);
        
        // Query for movies where Tom Hanks produced
        const producedQuery = `
          match
            $p isa person, has name "Tom Hanks";
            (producer: $p, movie: $m) isa production;
            $m has title $title, has released $released;
          fetch {
            "title": $title,
            "released": $released,
            "relationship": "produced"
          };
        `;
        
        const producedResult = await db.executeReadQuery('movies', producedQuery);
        
        // Query for movies where Tom Hanks wrote
        const wroteQuery = `
          match
            $p isa person, has name "Tom Hanks";
            (writer: $p, movie: $m) isa writing;
            $m has title $title, has released $released;
          fetch {
            "title": $title,
            "released": $released,
            "relationship": "wrote"
          };
        `;
        
        const wroteResult = await db.executeReadQuery('movies', wroteQuery);
        
        // Combine all results
        const allMovies = [
          ...(actedResult.success ? actedResult.data : []),
          ...(directedResult.success ? directedResult.data : []),
          ...(producedResult.success ? producedResult.data : []),
          ...(wroteResult.success ? wroteResult.data : [])
        ];
        
        console.log('\n=== Movies Related to Tom Hanks ===');
        console.log(`Total movies found: ${allMovies.length}`);
        
        // Group by relationship type
        const groupedMovies = {
          acted: allMovies.filter(m => m.relationship === 'acted'),
          directed: allMovies.filter(m => m.relationship === 'directed'),
          produced: allMovies.filter(m => m.relationship === 'produced'),
          wrote: allMovies.filter(m => m.relationship === 'wrote')
        };
        
        if (groupedMovies.acted.length > 0) {
          console.log(`\n📽️ Movies where Tom Hanks ACTED (${groupedMovies.acted.length}):`);
          groupedMovies.acted.forEach((movie, index) => {
            console.log(`  ${index + 1}. "${movie.title}" (${movie.released}) - Role: ${movie.role}`);
          });
        }
        
        if (groupedMovies.directed.length > 0) {
          console.log(`\n🎬 Movies Tom Hanks DIRECTED (${groupedMovies.directed.length}):`);
          groupedMovies.directed.forEach((movie, index) => {
            console.log(`  ${index + 1}. "${movie.title}" (${movie.released})`);
          });
        }
        
        if (groupedMovies.produced.length > 0) {
          console.log(`\n🎥 Movies Tom Hanks PRODUCED (${groupedMovies.produced.length}):`);
          groupedMovies.produced.forEach((movie, index) => {
            console.log(`  ${index + 1}. "${movie.title}" (${movie.released})`);
          });
        }
        
        if (groupedMovies.wrote.length > 0) {
          console.log(`\n✍️ Movies Tom Hanks WROTE (${groupedMovies.wrote.length}):`);
          groupedMovies.wrote.forEach((movie, index) => {
            console.log(`  ${index + 1}. "${movie.title}" (${movie.released})`);
          });
        }
        
        console.log('\nFull data:', allMovies);
        
        // Convert data to React Flow nodes and edges
        const newNodes = [];
        const newEdges = [];
        
        // Create Tom Hanks node in the center (centered in 1500x1500 area)
        const centerX = 750;
        const centerY = 750;
        
        const tomHanksNode = {
          id: 'tom-hanks',
          type: 'custom',
          position: { x: centerX, y: centerY },
          data: {
            label: `👤 ${tomHanksInfo?.name || 'Tom Hanks'}\n(Born: ${tomHanksInfo?.born || 'N/A'})`,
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
        newNodes.push(tomHanksNode);
        
        // Position movies in a circular layout around Tom Hanks (radius increased by 20%)
        const radius = 360;
        const angleStep = (2 * Math.PI) / allMovies.length;
        
        allMovies.forEach((movie, index) => {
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
          
          // Create edge from Tom Hanks to movie with smart handle positioning
          const { sourceHandle, targetHandle } = getEdgeHandles(
            centerX, centerY, x, y
          );
          
          const edge = {
            id: `edge-${index}`,
            source: 'tom-hanks',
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
        
        console.log(`Created ${newNodes.length} nodes and ${newEdges.length} edges`);
        
        // Update React Flow state
        setNodes(newNodes);
        setEdges(newEdges);
        setLoading(false);
        
      } catch (error) {
        console.error('Error querying Tom Hanks movies:', error);
        setLoading(false);
      } finally {
        // Disconnect from database
        db.disconnect();
        console.log('Disconnected from database');
      }
    }
    
    queryTomHanksMovies();
    return () => { db.disconnect(); }

  }, []); // Empty dependency array means this runs once on mount

  // Function to update edge handles based on node positions
  const updateEdgePositions = useCallback((currentNodes, currentEdges) => {
    const tomHanksNode = currentNodes.find(n => n.id === 'tom-hanks');
    if (!tomHanksNode) return currentEdges;

    return currentEdges.map((edge) => {
      const targetNode = currentNodes.find(n => n.id === edge.target);
      if (!targetNode) return edge;

      const { sourceHandle, targetHandle } = getEdgeHandles(
        tomHanksNode.position.x,
        tomHanksNode.position.y,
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
      backgroundImage: 'url(/background.jpg)',
      backgroundSize: 'cover',
      backgroundPosition: 'center',
      backgroundRepeat: 'no-repeat',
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
    <ReactFlowProvider>
      <FlowContent />
    </ReactFlowProvider>
  );
}

