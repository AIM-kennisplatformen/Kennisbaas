import { createContext, useContext, useState, useCallback, useMemo } from 'react';

const KnowledgeGraphContext = createContext(null);

function generateId(items) {
  if (!items || items.length === 0) return 1;
  return Math.max(...items.map(i => i.id)) + 1;
}

export function KnowledgeGraphProvider({ initialData, children }) {
  const [entities, setEntities] = useState(() => {
    return initialData?.nuggets || [];
  });

  const [relationships, setRelationships] = useState(() => {
    return (initialData?.relationships || []).map(r => ({
      id: r.id,
      sourceId: r.source_id ?? r.sourceId,
      targetId: r.target_id ?? r.targetId,
      labelForward: r.label_forward ?? r.labelForward ?? '',
      labelBackward: r.label_backward ?? r.labelBackward ?? '',
      description: r.description || '',
    }));
  });

  // --- Entity operations ---

  const getEntityById = useCallback((id) => {
    return entities.find(e => e.id === parseInt(id));
  }, [entities]);

  const updateEntity = useCallback((id, updates) => {
    setEntities(prev => prev.map(e =>
      e.id === parseInt(id) ? { ...e, ...updates } : e
    ));
  }, []);

  const addEntity = useCallback(({ title, type = 'nugget', description = '', ...rest }) => {
    const newEntity = {
      id: generateId(entities),
      title,
      type,
      description,
      ...rest,
    };
    setEntities(prev => [...prev, newEntity]);
    return newEntity;
  }, [entities]);

  const deleteEntity = useCallback((id) => {
    const numId = parseInt(id);
    setEntities(prev => prev.filter(e => e.id !== numId));
    setRelationships(prev => prev.filter(r =>
      r.sourceId !== numId && r.targetId !== numId
    ));
  }, []);

  // --- Relationship operations ---

  const getRelationshipById = useCallback((id) => {
    return relationships.find(r => r.id === parseInt(id));
  }, [relationships]);

  const addRelationship = useCallback(({ sourceId, targetId, labelForward, labelBackward = '', description = '' }) => {
    const numSource = parseInt(sourceId);
    const numTarget = parseInt(targetId);

    if (numSource === numTarget) return null;

    const duplicate = relationships.find(r =>
      r.sourceId === numSource &&
      r.targetId === numTarget &&
      r.labelForward === labelForward
    );
    if (duplicate) return null;

    const newRel = {
      id: generateId(relationships),
      sourceId: numSource,
      targetId: numTarget,
      labelForward,
      labelBackward,
      description,
    };
    setRelationships(prev => [...prev, newRel]);
    return newRel;
  }, [relationships]);

  const updateRelationship = useCallback((id, updates) => {
    setRelationships(prev => prev.map(r =>
      r.id === parseInt(id) ? { ...r, ...updates } : r
    ));
  }, []);

  const reconnectRelationship = useCallback((id, { newSourceId, newTargetId }) => {
    setRelationships(prev => prev.map(r => {
      if (r.id !== parseInt(id)) return r;
      return {
        ...r,
        ...(newSourceId !== undefined && { sourceId: parseInt(newSourceId) }),
        ...(newTargetId !== undefined && { targetId: parseInt(newTargetId) }),
      };
    }));
  }, []);

  const deleteRelationship = useCallback((id) => {
    setRelationships(prev => prev.filter(r => r.id !== parseInt(id)));
  }, []);

  // --- JSON I/O ---

  const exportGraph = useCallback(() => {
    return {
      nuggets: entities,
      relationships: relationships.map(r => ({
        id: r.id,
        source_id: r.sourceId,
        target_id: r.targetId,
        label_forward: r.labelForward,
        label_backward: r.labelBackward,
        description: r.description || undefined,
      })),
    };
  }, [entities, relationships]);

  const importGraph = useCallback((json) => {
    if (json?.nuggets) {
      setEntities(json.nuggets);
    }
    if (json?.relationships) {
      setRelationships(json.relationships.map(r => ({
        id: r.id,
        sourceId: r.source_id ?? r.sourceId,
        targetId: r.target_id ?? r.targetId,
        labelForward: r.label_forward ?? r.labelForward ?? '',
        labelBackward: r.label_backward ?? r.labelBackward ?? '',
        description: r.description || '',
      })));
    }
  }, []);

  const value = useMemo(() => ({
    entities,
    relationships,
    getEntityById,
    updateEntity,
    addEntity,
    deleteEntity,
    getRelationshipById,
    addRelationship,
    updateRelationship,
    reconnectRelationship,
    deleteRelationship,
    exportGraph,
    importGraph,
  }), [
    entities, relationships,
    getEntityById, updateEntity, addEntity, deleteEntity,
    getRelationshipById, addRelationship, updateRelationship,
    reconnectRelationship, deleteRelationship,
    exportGraph, importGraph,
  ]);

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
