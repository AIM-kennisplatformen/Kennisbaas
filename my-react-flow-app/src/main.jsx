import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@xyflow/react/dist/style.css';
import './index.css'
import App from './App.jsx'
import { connect, executeReadQuery } from './database.js'

// Function to execute TypeDB queries at startup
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
        <h1>Loading TypeDB Data...</h1>
        <p>Connecting to database and fetching data...</p>
      </div>
    </div>
  );
  
  try {
    // Connect to TypeDB
    const connectionResult = await connect('http://localhost:1728', 'admin', 'password');
    
    if (!connectionResult.success) {
      throw new Error(connectionResult.message);
    }
    
    const personName = 'Tom Hanks';
    
    // Get person information
    const personQuery = `
      match
        $p isa person, has name $name, has born $born;
        $name == "${personName}";
      fetch {
        "name": $name,
        "born": $born
      };
    `;
    
    const personResult = await executeReadQuery('movies', personQuery);
    const personInfo = personResult.success && personResult.data.length > 0 ? personResult.data[0] : null;
    
    // Query for movies where person acted
    const actedQuery = `
      match
        $p isa person, has name "${personName}";
        $perf (actor: $p, movie: $m) isa performance, has role-name $role;
        $m has title $title, has released $released;
      fetch {
        "title": $title,
        "released": $released,
        "role": $role,
        "relationship": "acted"
      };
    `;
    
    const actedResult = await executeReadQuery('movies', actedQuery);
    
    // Query for movies where person directed
    const directedQuery = `
      match
        $p isa person, has name "${personName}";
        (director: $p, movie: $m) isa direction;
        $m has title $title, has released $released;
      fetch {
        "title": $title,
        "released": $released,
        "relationship": "directed"
      };
    `;
    
    const directedResult = await executeReadQuery('movies', directedQuery);
    
    // Query for movies where person produced
    const producedQuery = `
      match
        $p isa person, has name "${personName}";
        (producer: $p, movie: $m) isa production;
        $m has title $title, has released $released;
      fetch {
        "title": $title,
        "released": $released,
        "relationship": "produced"
      };
    `;
    
    const producedResult = await executeReadQuery('movies', producedQuery);
    
    // Query for movies where person wrote
    const wroteQuery = `
      match
        $p isa person, has name "${personName}";
        (writer: $p, movie: $m) isa writing;
        $m has title $title, has released $released;
      fetch {
        "title": $title,
        "released": $released,
        "relationship": "wrote"
      };
    `;
    
    const wroteResult = await executeReadQuery('movies', wroteQuery);
    
    // Combine all results
    const allMovies = [
      ...(actedResult.success ? actedResult.data : []),
      ...(directedResult.success ? directedResult.data : []),
      ...(producedResult.success ? producedResult.data : []),
      ...(wroteResult.success ? wroteResult.data : [])
    ];
    
    const data = {
      person: personInfo,
      movies: allMovies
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
