import { createContext, useContext, useState, useCallback, useEffect } from 'react';

const KnowledgeGraphContext = createContext(null);

export function KnowledgeGraphProvider({ initialData, children }) {
  const [entities, setEntities] = useState([]);
  const [relationships, setRelationships] = useState([]);

  // Initialize state from props
  useEffect(() => {
    if (initialData) {
      setEntities(initialData.nuggets || []);
      setRelationships(initialData.relationships || []);
    }
  }, [initialData]);

  const getEntityById = useCallback((id) => {
    return entities.find(e => e.id === parseInt(id));
  }, [entities]);

  const updateEntity = useCallback((id, updates) => {
    setEntities(prev => prev.map(e => 
      e.id === parseInt(id) ? { ...e, ...updates } : e
    ));
  }, []);

  const value = {
    entities,
    relationships,
    getEntityById,
    updateEntity
  };

  return (
    <KnowledgeGraphContext.Provider value={value}>
      {children}
    </KnowledgeGraphContext.Provider>
  );
}

export function useKnowledgeGraph() {
  const context = useContext(KnowledgeGraphContext);
  if (!context) {
    throw new Error('useKnowledgeGraph must be used within a KnowledgeGraphProvider');
  }
  return context;
}