import { useEffect, useCallback, useRef, useMemo, useState } from 'react';
import { useSetAtom } from 'jotai';
import {
  entityIdsAtom,
  applyEntityChangesAtom,
  edgesDataAtom,
  relationshipsAtom
} from '../store/knowledgeGraphAtoms';
import { normalizeEdgeRecord, normalizeEntityRecord } from '../utils/graphRecordNormalizers';
import { createEntityAndEdgeTransaction, insertGraphFragmentTransaction } from '../yjs/graphTransactions';
import { createEdgeRecordIndex } from '../utils/edgeRecordIndex';
import { canAddGraphRecords, GRAPH_CAPACITY_MESSAGE, MAX_GRAPH_RECORDS } from '../yjs/graphCapacity';
export { normalizeEdgeRecord, normalizeEntityRecord } from '../utils/graphRecordNormalizers';


const DEBUG_GRAPH_BINDING = import.meta.env.DEV && import.meta.env.VITE_DEBUG_GRAPH_PROJECTION === 'true';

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
export function useGraphYjsBinding(ydoc, userMutationGuard = null) {
  const setEntityIds = useSetAtom(entityIdsAtom);
  const applyEntityChanges = useSetAtom(applyEntityChangesAtom);
  const setEdgesData = useSetAtom(edgesDataAtom);
  const setRelationships = useSetAtom(relationshipsAtom);

  const [capacityError, setCapacityError] = useState(null);
  // Track if we're currently syncing from Y.js to prevent loops
  const isSyncingFromYjs = useRef(false);
  const mutate = useCallback((mutation, options) => {
    if (options?.entityIds || options?.edgeIds) {
      if (!canAddGraphRecords(ydoc, options.entityIds, options.edgeIds)) {
        setCapacityError(options.capacityMessage ?? GRAPH_CAPACITY_MESSAGE);
        return false;
      }
      setCapacityError(null);
    }
    if (typeof userMutationGuard === 'function') {
      return userMutationGuard(mutation, options);
    }
    mutation();
    return true;
  }, [ydoc, userMutationGuard]);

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
    setCapacityError(null);

    const edgeIndex = createEdgeRecordIndex(edgesMap);
    if (DEBUG_GRAPH_BINDING) {
      console.debug('[GraphYjsBinding] bind', { entities: entitiesMap.size, edges: edgesMap.size });
    }

    // Observer for entity ID list changes (additions/removals)
    const observeEntityIds = () => {
      isSyncingFromYjs.current = true;
      try {
        const ids = entityIdsArray.toArray().map((id) => String(id));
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
        if (DEBUG_GRAPH_BINDING) {
          console.debug('[GraphYjsBinding] changed entities', { count: event.changes.keys.size });
        }
        const changes = [];
        event.changes.keys.forEach((change, key) => {
          if (change.action === 'add' || change.action === 'update') {
            changes.push({ id: key, entity: entitiesMap.get(key) });
          } else if (change.action === 'delete') {
            changes.push({ id: key, entity: null });
          }
        });
        applyEntityChanges(changes);
      } finally {
        isSyncingFromYjs.current = false;
      }
    };

    // Observer for edge changes
    const observeEdges = (event) => {
      isSyncingFromYjs.current = true;
      try {
        const edges = edgeIndex.update(event);
        if (DEBUG_GRAPH_BINDING) {
          console.debug('[GraphYjsBinding] changed edges', { count: event?.changes.keys.size ?? edges.length });
        }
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
    observeEntityIds();
    const initialChanges = [];
    entityIdsArray.toArray().forEach((id) => {
      const normalizedId = String(id);
      const entity = entitiesMap.get(normalizedId);
      // Match the normalizer's validity check: missing/invalid records do not
      // clear existing atoms during hydration. Normalize once in the action.
      if (entity && typeof entity === 'object') {
        initialChanges.push({ id: normalizedId, entity });
      }
    });
    applyEntityChanges(initialChanges);
    observeEdges();


    return () => {
      entityIdsArray.unobserve(observeEntityIds);
      entitiesMap.unobserve(observeEntities);
      edgesMap.unobserve(observeEdges);
    };
  }, [ydoc, entitiesMap, entityIdsArray, edgesMap, setEntityIds, applyEntityChanges, setEdgesData, setRelationships]);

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
    if (new Set(entities.map((entity) => String(entity.concept_uuid))).size
      + new Set(edges.map((edge) => String(edge.arrow_uuid))).size > MAX_GRAPH_RECORDS) {
      setCapacityError(GRAPH_CAPACITY_MESSAGE);
      return false;
    }

    ydoc.transact(() => {
      // Clear existing data
      entitiesMap.clear();
      entityIdsArray.delete(0, entityIdsArray.length);
      edgesMap.clear();

      // Add entities
      const ids = [];
      for (const entity of entities) {
        const conceptUuid = String(entity.concept_uuid);
        entitiesMap.set(conceptUuid, normalizeEntityRecord(conceptUuid, entity));
        ids.push(conceptUuid);
      }
      entityIdsArray.push(ids);

      // Add edges
      for (const edge of edges) {
        const arrowUuid = String(edge.arrow_uuid);
        edgesMap.set(arrowUuid, normalizeEdgeRecord(arrowUuid, edge));
      }
    });
    return true;
  }, [ydoc, entitiesMap, entityIdsArray, edgesMap]);

  /**
   * Update a single entity's data in Y.js.
   * The Y.js observer will sync this to Jotai.
   */
  const updateEntity = useCallback((entityId, entityData) => mutate(() => {
    if (!entitiesMap) return;
    const normalizedId = String(entityId);
    entitiesMap.set(normalizedId, normalizeEntityRecord(normalizedId, entityData));
  }, { entityIds: [entityId] }), [entitiesMap, mutate]);

  /**
   * Update a single field of an entity.
   * Merges with existing data.
   */
  const updateEntityField = useCallback((entityId, field, value) => mutate(() => {
    if (!entitiesMap) return;
    const normalizedId = String(entityId);
    const existing = normalizeEntityRecord(normalizedId, entitiesMap.get(normalizedId));
    if (existing) {
      entitiesMap.set(normalizedId, { ...existing, [field]: value });
    }
  }), [entitiesMap, mutate]);

  /**
   * Update entity position (used during node drag).
   */
  const updateEntityPosition = useCallback((entityId, position) => mutate(() => {
    const normalizedId = String(entityId);
    const nextPosition = {
      x: Number(position?.x ?? 0),
      y: Number(position?.y ?? 0),
    };

    if (!entitiesMap) return;
    const existing = normalizeEntityRecord(normalizedId, entitiesMap.get(normalizedId));
    if (existing) {
      entitiesMap.set(normalizedId, {
        ...existing,
        position_x: nextPosition.x,
        position_y: nextPosition.y,
      });
    }
  }), [entitiesMap, mutate]);

  /**
   * Batch update positions for all entities (used after layout computation).
   * This syncs React Flow computed positions to Y.js so they're available
   * for collaborative sync and E2E test verification.
   *
   * @param {Array<{id: string|number, position: {x: number, y: number}}>} nodePositions
   */
  const syncAllPositions = useCallback((nodePositions) => mutate(() => {
    if (!ydoc || !entitiesMap) return;
    ydoc.transact(() => {
      for (const { id, position } of nodePositions) {
        const normalizedId = String(id);
        const existing = normalizeEntityRecord(normalizedId, entitiesMap.get(normalizedId));
        if (existing) {
          entitiesMap.set(normalizedId, {
            ...existing,
            position_x: Number(position?.x ?? 0),
            position_y: Number(position?.y ?? 0),
          });
        }
      }
    });
  }), [ydoc, entitiesMap, mutate]);

  /**
   * Create a new entity.
   */
  const createEntity = useCallback((entityData) => mutate(() => {
    if (!ydoc || !entitiesMap || !entityIdsArray) return;
    ydoc.transact(() => {
      const conceptUuid = String(entityData.concept_uuid);
      entitiesMap.set(conceptUuid, normalizeEntityRecord(conceptUuid, entityData));
      entityIdsArray.push([conceptUuid]);
    });
  }, { entityIds: [entityData.concept_uuid] }), [ydoc, entitiesMap, entityIdsArray, mutate]);

  /**
   * Delete one or more entities and cascade-delete all connected edges.
   *
   * The entire cascade executes within a single Y.js transaction so all
   * collaborators receive the deletion atomically (story 012, AC-6).
   */
  const deleteEntities = useCallback((entityIds) => mutate(() => {
    if (!ydoc || !entitiesMap || !entityIdsArray || !edgesMap) return;
    const normalizedIds = [...new Set(
      (Array.isArray(entityIds) ? entityIds : [entityIds])
        .map((id) => String(id))
        .filter((id) => id.length > 0),
    )];
    if (normalizedIds.length === 0) return;
    const idsToDelete = new Set(normalizedIds);
    ydoc.transact(() => {
      for (const [key, edge] of edgesMap.entries()) {
        if (
          idsToDelete.has(String(edge?.source_concept_uuid ?? ''))
          || idsToDelete.has(String(edge?.target_concept_uuid ?? ''))
        ) {
          edgesMap.delete(key);
        }
      }
      for (const entityId of idsToDelete) entitiesMap.delete(entityId);
      const remainingIds = entityIdsArray.toArray()
        .map((id) => String(id))
        .filter((id) => !idsToDelete.has(id));
      if (remainingIds.length !== entityIdsArray.length) {
        entityIdsArray.delete(0, entityIdsArray.length);
        if (remainingIds.length > 0) entityIdsArray.push(remainingIds);
      }
    });
  }), [ydoc, entitiesMap, entityIdsArray, edgesMap, mutate]);

  /**
   * Delete a single entity and cascade-delete connected edges.
   */
  const deleteEntity = useCallback((entityId) => deleteEntities([entityId]), [deleteEntities]);

  /**
   * Create a new edge.
   */
  const createEdge = useCallback((edgeData) => mutate(() => {
    if (!edgesMap) return;
    const arrowUuid = String(edgeData.arrow_uuid);
    edgesMap.set(arrowUuid, normalizeEdgeRecord(arrowUuid, edgeData));
  }, { edgeIds: [edgeData.arrow_uuid] }), [edgesMap, mutate]);

  /**
   * Atomically create a new entity and edge. Wiki-created concepts may also
   * register their empty collaborative root in the same Y.js transaction.
   */
  const createEntityAndEdge = useCallback((entityData, edgeData, options) => mutate(() => {
    if (!ydoc || !entitiesMap || !entityIdsArray || !edgesMap) return;
    createEntityAndEdgeTransaction(ydoc, entityData, edgeData, options);
  }, { entityIds: [entityData.concept_uuid], edgeIds: [edgeData.arrow_uuid] }), [ydoc, entitiesMap, entityIdsArray, edgesMap, mutate]);

  /**
   * Write a planned paste (concepts, relations, wikis) as one transaction.
   * The plan must come from `planGraphPaste`, which validated every input.
   *
   * @param {{entities: object[], edges: object[], wikis: object[]}} plan
   * @param {{capacityMessage?: string}} [options] message shown when the paste does not fit
   * @returns {boolean} whether the fragment was written; false when the guard
   *   or the transaction refused it, and then nothing was written
   */
  const insertGraphFragment = useCallback((plan, { capacityMessage } = {}) => {
    let written = false;
    const allowed = mutate(() => {
      if (!ydoc) return;
      written = insertGraphFragmentTransaction(ydoc, plan);
    }, {
      entityIds: plan.entities.map((entity) => entity.concept_uuid),
      edgeIds: plan.edges.map((edge) => edge.arrow_uuid),
      capacityMessage,
    });
    return allowed && written;
  }, [ydoc, mutate]);

  /**
   * Delete an edge.
   */
  const deleteEdge = useCallback((edgeId) => mutate(() => {
    if (!edgesMap) return;
    edgesMap.delete(String(edgeId));
  }), [edgesMap, mutate]);

  /**
   * Update an edge's data.
   */
  const updateEdge = useCallback((edgeId, edgeData) => mutate(() => {
    if (!edgesMap) return;
    const normalizedId = String(edgeId);
    edgesMap.set(normalizedId, normalizeEdgeRecord(normalizedId, edgeData));
  }, { edgeIds: [edgeId] }), [edgesMap, mutate]);

  /**
   * Update a single field of an edge.
   * Merges with existing data.
   */
  const updateEdgeField = useCallback((edgeId, field, value) => mutate(() => {
    if (!edgesMap) return;
    const normalizedId = String(edgeId);
    const existing = normalizeEdgeRecord(normalizedId, edgesMap.get(normalizedId));
    if (existing) {
      edgesMap.set(normalizedId, { ...existing, [field]: value });
    }
  }), [edgesMap, mutate]);

  return {
    capacityError,
    // Initialization
    initializeYjs,

    // Entity operations
    updateEntity,
    updateEntityField,
    updateEntityPosition,
    syncAllPositions,
    createEntity,
    deleteEntity,
    deleteEntities,

    // Edge operations
    createEdge,
    createEntityAndEdge,
    insertGraphFragment,
    deleteEdge,
    updateEdge,
    updateEdgeField,

    // For debugging
    ydoc,
    entitiesMap,
    entityIdsArray,
    edgesMap
  };
}
