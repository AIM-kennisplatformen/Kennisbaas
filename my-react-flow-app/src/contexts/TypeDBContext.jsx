import { createContext, useContext, useState, useCallback } from 'react';
import * as db from '../database.js';

// Create the context
const TypeDBContext = createContext(null);

/**
 * TypeDB context provider component
 * Manages TypeDB connection state and provides connection methods
 */
export function TypeDBProvider({ children }) {
  const [connection, setConnection] = useState(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState(null);

  // Connect to TypeDB
  const connect = useCallback(async (url, username, password) => {
    setIsConnecting(true);
    setError(null);
    
    try {
      const connectionResult = await db.connect(url, username, password);
      
      if (!connectionResult.success) {
        throw new Error(connectionResult.message);
      }
      
      setConnection({
        url,
        username,
        connected: true
      });
      
    } catch (err) {
      setError(err.message);
    } finally {
      setIsConnecting(false);
    }
  }, []);

  // Disconnect from TypeDB
  const disconnect = useCallback(async () => {
    if (!connection) return;
    
    try {
      await db.disconnect();
      setConnection(null);
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [connection]);

  // Execute read query
  const executeReadQuery = useCallback(async (database, query) => {
    if (!connection) {
      throw new Error('Not connected to TypeDB');
    }
    
    try {
      return await db.executeReadQuery(database, query);
    } catch (err) {
      setError(err.message);
      throw err;
    }
  }, [connection]);

  // Context value
  const value = {
    connection,
    isConnecting,
    error,
    connect,
    disconnect,
    executeReadQuery
  };

  return (
    <TypeDBContext.Provider value={value}>
      {children}
    </TypeDBContext.Provider>
  );
}

/**
 * Hook to use TypeDB context
 * @returns {Object} - TypeDB context value
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useTypeDB() {
  const context = useContext(TypeDBContext);
  
  if (!context) {
    throw new Error('useTypeDB must be used within a TypeDBProvider');
  }
  
  return context;
}

export default TypeDBContext;