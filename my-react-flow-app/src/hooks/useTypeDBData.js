import { useState, useEffect, useCallback } from 'react';
import { useTypeDB } from '../contexts/TypeDBContext';

/**
 * Custom hook to handle TypeDB queries and data transformation
 * @param {string} personName - Name of the person to query for
 * @returns {Object} - Data, loading state, and error information
 */
export function useTypeDBData(personName = 'Tom Hanks') {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  
  const { connect, executeReadQuery, connection, isConnecting, error: dbError } = useTypeDB();

  const queryPersonData = useCallback(async (name) => {
    setLoading(true);   
    setError(null);
    
    // Wait for connection if connecting
    if (isConnecting) {
      return; // Will retry when connection state changes
    }
    
    // Only proceed if connected
    if (!connection) {
      setError('Not connected to database');
      setLoading(false);
      return;
    }
    
    try {
      // Get person information
      const personQuery = `
        match
          $p isa person, has name $name, has born $born;
          $name == "${name}";
        fetch {
          "name": $name,
          "born": $born
        };
      `;
      
      const personResult = await executeReadQuery('movies', personQuery);
      let personInfo = null;
      
      if (personResult.success && personResult.data && personResult.data.length > 0) {
        personInfo = personResult.data[0];
      }
      
      // Query for movies where person acted
      const actedQuery = `
        match
          $p isa person, has name "${name}";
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
          $p isa person, has name "${name}";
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
          $p isa person, has name "${name}";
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
          $p isa person, has name "${name}";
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
      
      console.log('Raw TypeDB response:', allMovies);
      
      const result = {
        person: personInfo,
        movies: allMovies
      };
      
      setData(result);
      
    } catch (err) {
      console.error('Error querying person data:', err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [executeReadQuery, connection, isConnecting]);

  // Initialize connection on mount
  useEffect(() => {
    connect('http://localhost:1728', 'admin', 'password');
  }, [connect]);

  // Query data when connection is ready or person name changes
  useEffect(() => {
    if (connection && !isConnecting) {
      queryPersonData(personName);
    }
  }, [personName, connection, isConnecting, queryPersonData]);

  // Update error state based on database error
  useEffect(() => {
    if (dbError) {
      setError(dbError);
      setLoading(false);
    }
  }, [dbError]);

  return {
    data,
    loading,
    error,
    refetch: () => queryPersonData(personName)
  };
}