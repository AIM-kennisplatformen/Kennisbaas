import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createStore } from 'jotai'
import '@xyflow/react/dist/style.css';
import './index.css'
import App from './App.jsx'
import knowledgeGraphData from '../../knowledge-graph/example-data.json'

/**
 * Read team slug from URL query params.
 * This allows E2E tests to use unique document names for test isolation.
 */
function getTeamSlugFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return params.get('team') || 'default';
}

/**
 * Jotai store instance - exported for Y.js observer access.
 *
 * Y.js observers run outside React's render cycle, so they need
 * direct access to the store to update atoms. This pattern is
 * recommended by Jotai for external integrations.
 *
 * Usage in Y.js observers:
 *   import { jotaiStore } from '../main'
 *   import { entityAtomFamily } from '../store/knowledgeGraphAtoms'
 *   jotaiStore.set(entityAtomFamily(id), newData)
 */
export const jotaiStore = createStore();

// Function to load music knowledge graph data
async function fetchDataAndRender() {
  const root = createRoot(document.getElementById('root'));

  // Show loading state
  root.render(
    <div style={{
      width: '100vw',
      height: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: '#f5f5f5'
    }}>
      <div style={{ textAlign: 'center' }}>
        <h1>Loading Music Knowledge Graph...</h1>
        <p>Reading example data...</p>
      </div>
    </div>
  );

  try {
    // Use the imported data
    const knowledgeGraph = knowledgeGraphData;

    // Transform ALL knowledge graph data for visualization
    // Create a map of all nuggets for easy lookup
    const nuggetMap = new Map(knowledgeGraph.nuggets.map(n => [n.id, n]));

    // Convert all nuggets to nodes format
    const allNodes = knowledgeGraph.nuggets.map(nugget => {
      let displayYear = 'N/A';
      if (nugget.release_year) displayYear = nugget.release_year;
      else if (nugget.formed_year) displayYear = nugget.formed_year;
      else if (nugget.birth_year) displayYear = nugget.birth_year;

      // Preserve all original properties while ensuring required fields exist
      const randomPosition = {
        x: Math.random() * 1500,
        y: Math.random() * 1500,
      };

      return {
        ...nugget, // Spread all original properties
        id: nugget.id,
        title: nugget.title,
        released: displayYear,
        type: nugget.type || 'nugget',
        description: nugget.description || '',
        position: randomPosition,
      };
    });

    // Convert all relationships to edges format
    const allEdges = knowledgeGraph.relationships.map(rel => {
      const sourceEntity = nuggetMap.get(rel.source_id);
      const targetEntity = nuggetMap.get(rel.target_id);

      return {
        id: rel.id,
        source: rel.source_id,
        target: rel.target_id,
        label_forward: rel.label_forward,
        label_backward: rel.label_backward,
        description: rel.description || '',
        // For compatibility with existing visualization
        sourceTitle: sourceEntity?.title || '',
        targetTitle: targetEntity?.title || ''
      };
    });

    // Structure data for the App component
    // Since the App expects "person", "movies", "coworkers" format,
    // we'll adapt it to show all data in a flattened structure
    const data = {
      allNodes: allNodes,
      allEdges: allEdges,
      person: null, // No central person
      movies: [], // Will be populated by App from allNodes/allEdges
      coworkers: [] // Will be populated by App from allNodes/allEdges
    };

    console.log('Fetched data:', data);

    // Get team slug from URL (allows E2E tests to use unique document names)
    const teamSlug = getTeamSlugFromUrl();
    console.log(`[Main] Using team slug: ${teamSlug}`);

    // Render app with data, passing the jotaiStore and teamSlug
    root.render(
      <StrictMode>
        <App data={data} store={jotaiStore} teamSlug={teamSlug} />
      </StrictMode>
    );

  } catch (error) {
    console.error('Error fetching data:', error);

    // Show error state
    root.render(
      <div style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#f5f5f5'
      }}>
        <div style={{ textAlign: 'center', color: '#d32f2f' }}>
          <h1>Error Loading Data</h1>
          <p>{error.message}</p>
          <button onClick={() => window.location.reload()} style={{
            padding: '10px 20px',
            fontSize: '16px',
            cursor: 'pointer',
            backgroundColor: '#333',
            color: 'white',
            border: 'none',
            borderRadius: '4px',
            marginTop: '20px'
          }}>
            Retry
          </button>
        </div>
      </div>
    );
  }
}

// Start the application
fetchDataAndRender();
