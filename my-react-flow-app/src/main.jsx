import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@xyflow/react/dist/style.css';
import './index.css'
import App from './App.jsx'
import musicKnowledgeGraphData from '../../knowledge-graph/example-data.json'
import genreEvolutionData from '../../knowledge-graph/genre-evolution-data.json'

// Get dataset from URL parameter (e.g., ?dataset=genres)
const urlParams = new URLSearchParams(window.location.search);
const datasetParam = urlParams.get('dataset');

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
    // Select dataset based on URL parameter
    const isGenreDataset = datasetParam === 'genres';
    const knowledgeGraph = isGenreDataset ? genreEvolutionData : musicKnowledgeGraphData;
    const datasetName = isGenreDataset ? 'Genre Evolution' : 'Music Knowledge Graph';
    
    console.log(`Loading dataset: ${datasetName}`);
    
    // Transform ALL knowledge graph data for visualization
    // Create a map of all nuggets for easy lookup
    const nuggetMap = new Map(knowledgeGraph.nuggets.map(n => [n.id, n]));
    
    // Convert all nuggets to nodes format
    const allNodes = knowledgeGraph.nuggets.map(nugget => {
      let displayYear = 'N/A';
      if (nugget.emerged_year) displayYear = nugget.emerged_year;
      else if (nugget.release_year) displayYear = nugget.release_year;
      else if (nugget.formed_year) displayYear = nugget.formed_year;
      else if (nugget.birth_year) displayYear = nugget.birth_year;
      
      return {
        id: nugget.id,
        title: nugget.title,
        released: displayYear,
        type: nugget.type || 'nugget',
        description: nugget.description || ''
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
    
    // Render app with data
    root.render(
      <StrictMode>
        <App data={data} />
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
