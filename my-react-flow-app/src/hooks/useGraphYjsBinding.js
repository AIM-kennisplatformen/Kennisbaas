import { useEffect, useCallback, useRef, useMemo } from 'react';
import { useSetAtom } from 'jotai';
import { jotaiStore } from '../main';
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
 * This ensures Y.js is always the source of truth, enabling
 * real-time collaboration via Hocuspocus.
 *
 * @param {Y.Doc} ydoc - The Y.js document (from useYjsProvider or local ydoc.js)
 */
export function useGraphYjsBinding(ydoc) {
  const setEntityIds = useSetAtom(entityIdsAtom);
  const setEdgesData = useSetAtom(edgesDataAtom);
  const setRelationships = useSetAtom(relationshipsAtom);

  // Track if we're currently syncing from Y.js to prevent loops
  const isSyncingFromYjs = useRef(false);

  // Get Y.js shared types from the document
  // Memoize to avoid recreating on every render
  const { entitiesMap, entityIdsArray, edgesMap } = useMemo(() => {
    if (!ydoc) {
      return { entitiesMap: null, entityIdsArray: null, edgesMap: null };
    }
    return {
      entitiesMap: ydoc.getMap('entities'),
      entityIdsArray: ydoc.getArray('entityIds'),
      edgesMap: ydoc.getMap('edges'),
    };
  }, [ydoc]);

  // ========================================
  // Y.js → Jotai sync (for remote/initial changes)
  // ========================================
  useEffect(() => {
    if (!ydoc || !entitiesMap || !entityIdsArray || !edgesMap) return;

    // Observer for entity ID list changes (additions/removals)
    const observeEntityIds = () => {
      isSyncingFromYjs.current = true;
      try {
        const ids = entityIdsArray.toArray();
        // Deduplicate IDs to prevent duplicate key warnings in React
        // This can happen when Y.js sync merges data from server or during React Strict Mode
        const uniqueIds = [...new Set(ids)];
        setEntityIds(uniqueIds);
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
  }, [ydoc, entitiesMap, entityIdsArray, edgesMap, setEntityIds, setEdgesData, setRelationships]);

  // ========================================
  // Jotai → Y.js sync (local changes)
  // These functions write to Y.js, which triggers observers above
  // ========================================

  /**
   * Initialize Y.js with data (used on app load).
   * This populates Y.js structures, which then sync to Jotai via observers.
   */
  const initializeYjs = useCallback(({ entities, edges }) => {
    if (!ydoc || !entitiesMap || !entityIdsArray || !edgesMap) return;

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
  }, [ydoc, entitiesMap, entityIdsArray, edgesMap]);

  /**
   * Update a single entity's data in Y.js.
   * The Y.js observer will sync this to Jotai.
   */
  const updateEntity = useCallback((entityId, entityData) => {
    if (!entitiesMap) return;
    entitiesMap.set(String(entityId), entityData);
  }, [entitiesMap]);

  /**
   * Update a single field of an entity.
   * Merges with existing data.
   */
  const updateEntityField = useCallback((entityId, field, value) => {
    if (!entitiesMap) return;
    const existing = entitiesMap.get(String(entityId));
    if (existing) {
      entitiesMap.set(String(entityId), { ...existing, [field]: value });
    }
  }, [entitiesMap]);

  /**
   * Update entity position (used during node drag).
   */
  const updateEntityPosition = useCallback((entityId, position) => {
    if (!entitiesMap) return;
    const existing = entitiesMap.get(String(entityId));
    if (existing) {
      console.log('[Yjs] updateEntityPosition', {
        id: entityId,
        position,
        existingHasPosition: Boolean(existing?.position),
      });
      entitiesMap.set(String(entityId), { ...existing, position });
      console.log('[Yjs] updateEntityPosition set', {
        id: entityId,
        position,
      });
    }
  }, [entitiesMap]);

  /**
   * Batch update positions for all entities (used after layout computation).
   * This syncs React Flow computed positions to Y.js so they're available
   * for collaborative sync and E2E test verification.
   *
   * @param {Array<{id: string|number, position: {x: number, y: number}}>} nodePositions
   */
  const syncAllPositions = useCallback((nodePositions) => {
    if (!ydoc || !entitiesMap) return;
    ydoc.transact(() => {
      for (const { id, position } of nodePositions) {
        const existing = entitiesMap.get(String(id));
        if (existing) {
          entitiesMap.set(String(id), { ...existing, position });
        }
      }
    });
  }, [ydoc, entitiesMap]);

  /**
   * Create a new entity.
   */
  const createEntity = useCallback((entityData) => {
    if (!ydoc || !entitiesMap || !entityIdsArray) return;
    ydoc.transact(() => {
      entitiesMap.set(String(entityData.id), entityData);
      entityIdsArray.push([entityData.id]);
    });
  }, [ydoc, entitiesMap, entityIdsArray]);

  /**
   * Delete an entity.
   */
  const deleteEntity = useCallback((entityId) => {
    if (!ydoc || !entitiesMap || !entityIdsArray) return;
    ydoc.transact(() => {
      entitiesMap.delete(String(entityId));
      // Remove from ID array
      const ids = entityIdsArray.toArray();
      const idx = ids.indexOf(entityId);
      if (idx !== -1) {
        entityIdsArray.delete(idx, 1);
      }
    });
  }, [ydoc, entitiesMap, entityIdsArray]);

  /**
   * Create a new edge.
   */
  const createEdge = useCallback((edgeData) => {
    if (!edgesMap) return;
    edgesMap.set(String(edgeData.id), edgeData);
  }, [edgesMap]);

  /**
   * Delete an edge.
   */
  const deleteEdge = useCallback((edgeId) => {
    if (!edgesMap) return;
    edgesMap.delete(String(edgeId));
  }, [edgesMap]);

  /**
   * Update an edge's data.
   */
  const updateEdge = useCallback((edgeId, edgeData) => {
    if (!edgesMap) return;
    edgesMap.set(String(edgeId), edgeData);
  }, [edgesMap]);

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
