import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createStore } from 'jotai'
import { BrowserRouter } from 'react-router-dom'
import '@xyflow/react/dist/style.css';
import './index.css'
import App from './App.jsx'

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

// Function to initialize and render the application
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
        <h1>Opening knowledge base…</h1>
        <p>This may take a moment.</p>
      </div>
    </div>
  );

  try {
    root.render(
      <StrictMode>
        <BrowserRouter>
          <App store={jotaiStore} />
        </BrowserRouter>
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
