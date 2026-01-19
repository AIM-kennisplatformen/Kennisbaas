import { useEffect, useCallback, useRef } from 'react';
import { useSetAtom } from 'jotai';
import { jotaiStore } from '../main';
import { ydoc, entitiesMap, entityIdsArray, edgesMap } from '../yjs/ydoc';
import {
  entityIdsAtom,
  entityAtomFamily,
  edgesDataAtom,
  relationshipsAtom
} from '../store/knowledgeGraphAtoms';

/**
 * Hook that establishes bidirectional sync between Y.js and Jotai atoms.
 *
 * Data flow:
 * 1. Y.js → Jotai: Y.js observers update Jotai atoms when remote changes arrive
 * 2. Jotai → Y.js: Local edits go through Y.js first, which then triggers Jotai updates
 *
 * This ensures Y.js is always the source of truth, enabling future
 * real-time collaboration via Hocuspocus.
 */
export function useGraphYjsBinding() {
  const setEntityIds = useSetAtom(entityIdsAtom);
  const setEdgesData = useSetAtom(edgesDataAtom);
  const setRelationships = useSetAtom(relationshipsAtom);

  // Track if we're currently syncing from Y.js to prevent loops
  const isSyncingFromYjs = useRef(false);

  // ========================================
  // Y.js → Jotai sync (for remote/initial changes)
  // ========================================
  useEffect(() => {
    // Observer for entity ID list changes (additions/removals)
    const observeEntityIds = () => {
      isSyncingFromYjs.current = true;
      try {
        const ids = entityIdsArray.toArray();
        setEntityIds(ids);
      } finally {
        isSyncingFromYjs.current = false;
      }
    };

    // Observer for individual entity changes
    const observeEntities = (event) => {
      isSyncingFromYjs.current = true;
      try {
        event.changes.keys.forEach((change, key) => {
          const entityId = parseInt(key, 10);
          if (change.action === 'add' || change.action === 'update') {
            const entityData = entitiesMap.get(key);
            // Update the specific entity atom directly via store
            jotaiStore.set(entityAtomFamily(entityId), entityData);
          } else if (change.action === 'delete') {
            // Clear the entity atom
            jotaiStore.set(entityAtomFamily(entityId), null);
          }
        });
      } finally {
        isSyncingFromYjs.current = false;
      }
    };

    // Observer for edge changes
    const observeEdges = () => {
      isSyncingFromYjs.current = true;
      try {
        const edges = Array.from(edgesMap.values());
        setEdgesData(edges);
        setRelationships(edges);
      } finally {
        isSyncingFromYjs.current = false;
      }
    };

    // Subscribe to Y.js changes
    entityIdsArray.observe(observeEntityIds);
    entitiesMap.observe(observeEntities);
    edgesMap.observe(observeEdges);

    // Initial sync from Y.js to Jotai (if Y.js already has data)
    if (entityIdsArray.length > 0) {
      observeEntityIds();
      // Also sync individual entities
      entityIdsArray.toArray().forEach(id => {
        const entityData = entitiesMap.get(String(id));
        if (entityData) {
          jotaiStore.set(entityAtomFamily(id), entityData);
        }
      });
      observeEdges();
    }

    return () => {
      entityIdsArray.unobserve(observeEntityIds);
      entitiesMap.unobserve(observeEntities);
      edgesMap.unobserve(observeEdges);
    };
  }, [setEntityIds, setEdgesData, setRelationships]);

  // ========================================
  // Jotai → Y.js sync (local changes)
  // These functions write to Y.js, which triggers observers above
  // ========================================

  /**
   * Initialize Y.js with data (used on app load).
   * This populates Y.js structures, which then sync to Jotai via observers.
   */
  const initializeYjs = useCallback(({ entities, edges }) => {
    ydoc.transact(() => {
      // Clear existing data
      entitiesMap.clear();
      entityIdsArray.delete(0, entityIdsArray.length);
      edgesMap.clear();

      // Add entities
      const ids = [];
      for (const entity of entities) {
        entitiesMap.set(String(entity.id), entity);
        ids.push(entity.id);
      }
      entityIdsArray.push(ids);

      // Add edges
      for (const edge of edges) {
        edgesMap.set(String(edge.id), edge);
      }
    });
  }, []);

  /**
   * Update a single entity's data in Y.js.
   * The Y.js observer will sync this to Jotai.
   */
  const updateEntity = useCallback((entityId, entityData) => {
    entitiesMap.set(String(entityId), entityData);
  }, []);

  /**
   * Update a single field of an entity.
   * Merges with existing data.
   */
  const updateEntityField = useCallback((entityId, field, value) => {
    const existing = entitiesMap.get(String(entityId));
    if (existing) {
      entitiesMap.set(String(entityId), { ...existing, [field]: value });
    }
  }, []);

  /**
   * Update entity position (used during node drag).
   */
  const updateEntityPosition = useCallback((entityId, position) => {
    const existing = entitiesMap.get(String(entityId));
    if (existing) {
      entitiesMap.set(String(entityId), { ...existing, position });
    }
  }, []);

  /**
   * Batch update positions for all entities (used after layout computation).
   * This syncs React Flow computed positions to Y.js so they're available
   * for collaborative sync and E2E test verification.
   *
   * @param {Array<{id: string|number, position: {x: number, y: number}}>} nodePositions
   */
  const syncAllPositions = useCallback((nodePositions) => {
    ydoc.transact(() => {
      for (const { id, position } of nodePositions) {
        const existing = entitiesMap.get(String(id));
        if (existing) {
          entitiesMap.set(String(id), { ...existing, position });
        }
      }
    });
  }, []);

  /**
   * Create a new entity.
   */
  const createEntity = useCallback((entityData) => {
    ydoc.transact(() => {
      entitiesMap.set(String(entityData.id), entityData);
      entityIdsArray.push([entityData.id]);
    });
  }, []);

  /**
   * Delete an entity.
   */
  const deleteEntity = useCallback((entityId) => {
    ydoc.transact(() => {
      entitiesMap.delete(String(entityId));
      // Remove from ID array
      const ids = entityIdsArray.toArray();
      const idx = ids.indexOf(entityId);
      if (idx !== -1) {
        entityIdsArray.delete(idx, 1);
      }
    });
  }, []);

  /**
   * Create a new edge.
   */
  const createEdge = useCallback((edgeData) => {
    edgesMap.set(String(edgeData.id), edgeData);
  }, []);

  /**
   * Delete an edge.
   */
  const deleteEdge = useCallback((edgeId) => {
    edgesMap.delete(String(edgeId));
  }, []);

  /**
   * Update an edge's data.
   */
  const updateEdge = useCallback((edgeId, edgeData) => {
    edgesMap.set(String(edgeId), edgeData);
  }, []);

  return {
    // Initialization
    initializeYjs,

    // Entity operations
    updateEntity,
    updateEntityField,
    updateEntityPosition,
    syncAllPositions,
    createEntity,
    deleteEntity,

    // Edge operations
    createEdge,
    deleteEdge,
    updateEdge,

    // For debugging
    ydoc,
    entitiesMap,
    entityIdsArray,
    edgesMap
  };
}
