import { useEffect, useCallback, useRef, useMemo } from 'react';
import { useSetAtom } from 'jotai';
import { jotaiStore } from '../main';
import {
  entityIdsAtom,
  entityAtomFamily,
  edgesDataAtom,
  relationshipsAtom
} from '../store/knowledgeGraphAtoms';

function normalizeEntityRecord(key, entityData) {
  if (!entityData || typeof entityData !== 'object') {
    return null;
  }

  return {
    ...entityData,
    concept_uuid: String(entityData.concept_uuid ?? key),
    label: entityData.label ?? '',
    type_name: entityData.type_name ?? 'unidentified_flying_concept',
    position_x: Number(entityData.position_x ?? 0),
    position_y: Number(entityData.position_y ?? 0),
    has_wiki: entityData.has_wiki ?? false,
    is_unplaced: entityData.is_unplaced ?? false,
  };
}

function normalizeEdgeRecord(key, edgeData) {
  if (!edgeData || typeof edgeData !== 'object') {
    return null;
  }

  return {
    ...edgeData,
    arrow_uuid: String(edgeData.arrow_uuid ?? key),
    source_concept_uuid: String(edgeData.source_concept_uuid ?? ''),
    target_concept_uuid: String(edgeData.target_concept_uuid ?? ''),
    label_forward: edgeData.label_forward ?? '',
    label_backward: edgeData.label_backward ?? '',
    flipped_direction: edgeData.flipped_direction ?? false,
  };
}

function summarizePosition(positionLike) {
  const x = Number(positionLike?.position_x ?? positionLike?.x);
  const y = Number(positionLike?.position_y ?? positionLike?.y);

  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }

  return { x, y };
}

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

    console.log('[GraphYjsBinding] bind observers', {
      ydocClientId: ydoc.clientID,
      entityIdsLength: entityIdsArray.length,
      entitiesMapSize: entitiesMap.size,
      edgesMapSize: edgesMap.size,
    });

    // Observer for entity ID list changes (additions/removals)
    const observeEntityIds = () => {
      isSyncingFromYjs.current = true;
      try {
        const ids = entityIdsArray.toArray().map((id) => String(id));
        // Deduplicate IDs to prevent duplicate key warnings in React
        // This can happen when Y.js sync merges data from server or during React Strict Mode
        const uniqueIds = [...new Set(ids)];
        console.log('[GraphYjsBinding] observeEntityIds', {
          ydocClientId: ydoc.clientID,
          rawCount: ids.length,
          uniqueCount: uniqueIds.length,
          ids: uniqueIds,
        });
        setEntityIds(uniqueIds);
      } finally {
        isSyncingFromYjs.current = false;
      }
    };

    // Observer for individual entity changes
    const observeEntities = (event) => {
      isSyncingFromYjs.current = true;
      try {
        const changeSummaries = Array.from(event.changes.keys.entries()).map(([key, change]) => {
          const entityId = String(key);
          const previousEntity = normalizeEntityRecord(entityId, change.oldValue);
          const nextEntity = normalizeEntityRecord(entityId, entitiesMap.get(key));
          const positionXChanged = previousEntity?.position_x !== nextEntity?.position_x;
          const positionYChanged = previousEntity?.position_y !== nextEntity?.position_y;

          return {
            entityId,
            action: change.action,
            changedFields: [
              ...(positionXChanged ? ['position_x'] : []),
              ...(positionYChanged ? ['position_y'] : []),
            ],
            positionChanged: positionXChanged || positionYChanged,
            previousPosition: summarizePosition(previousEntity),
            nextPosition: summarizePosition(nextEntity),
          };
        });

        console.log('[GraphYjsBinding] observeEntities', {
          ydocClientId: ydoc.clientID,
          changedKeys: changeSummaries.map((change) => change.entityId),
          changes: changeSummaries,
          entitiesMapSize: entitiesMap.size,
        });
        event.changes.keys.forEach((change, key) => {
          const entityId = String(key);
          if (change.action === 'add' || change.action === 'update') {
            const entityData = normalizeEntityRecord(key, entitiesMap.get(key));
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
        const edges = Array.from(edgesMap.entries())
          .map(([key, edge]) => normalizeEdgeRecord(key, edge))
          .filter(Boolean);
        console.log('[GraphYjsBinding] observeEdges', {
          ydocClientId: ydoc.clientID,
          edgeCount: edges.length,
        });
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
    entityIdsArray.toArray().forEach((id) => {
      const normalizedId = String(id);
      const entityData = normalizeEntityRecord(normalizedId, entitiesMap.get(normalizedId));
      if (entityData) {
        jotaiStore.set(entityAtomFamily(normalizedId), entityData);
      }
    });
    observeEdges();

    console.log('[GraphYjsBinding] initial sync complete', {
      ydocClientId: ydoc.clientID,
      entityIdsLength: entityIdsArray.length,
      entitiesMapSize: entitiesMap.size,
      edgesMapSize: edgesMap.size,
    });

    return () => {
      console.log('[GraphYjsBinding] unbind observers', {
        ydocClientId: ydoc.clientID,
      });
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
  }, [ydoc, entitiesMap, entityIdsArray, edgesMap]);

  /**
   * Update a single entity's data in Y.js.
   * The Y.js observer will sync this to Jotai.
   */
  const updateEntity = useCallback((entityId, entityData) => {
    if (!entitiesMap) return;
    const normalizedId = String(entityId);
    entitiesMap.set(normalizedId, normalizeEntityRecord(normalizedId, entityData));
  }, [entitiesMap]);

  /**
   * Update a single field of an entity.
   * Merges with existing data.
   */
  const updateEntityField = useCallback((entityId, field, value) => {
    if (!entitiesMap) return;
    const normalizedId = String(entityId);
    const existing = normalizeEntityRecord(normalizedId, entitiesMap.get(normalizedId));
    if (existing) {
      entitiesMap.set(normalizedId, { ...existing, [field]: value });
    }
  }, [entitiesMap]);

  /**
   * Update entity position (used during node drag).
   */
  const updateEntityPosition = useCallback((entityId, position) => {
    const normalizedId = String(entityId);
    const nextPosition = {
      x: Number(position?.x ?? 0),
      y: Number(position?.y ?? 0),
    };

    if (!entitiesMap) {
      console.warn('[GraphYjsBinding] updateEntityPosition skipped', {
        ydocClientId: ydoc?.clientID ?? null,
        entityId: normalizedId,
        reason: 'entitiesMap-unavailable',
        nextPosition,
      });
      return;
    }

    const existing = normalizeEntityRecord(normalizedId, entitiesMap.get(normalizedId));
    console.log('[GraphYjsBinding] updateEntityPosition called', {
      ydocClientId: ydoc?.clientID ?? null,
      entityId: normalizedId,
      previousPosition: summarizePosition(existing),
      nextPosition,
      entityExists: Boolean(existing),
    });

    if (existing) {
      entitiesMap.set(normalizedId, {
        ...existing,
        position_x: nextPosition.x,
        position_y: nextPosition.y,
      });
      console.log('[GraphYjsBinding] updateEntityPosition wrote', {
        ydocClientId: ydoc?.clientID ?? null,
        entityId: normalizedId,
        previousPosition: summarizePosition(existing),
        nextPosition,
      });
    }
  }, [entitiesMap, ydoc]);

  /**
   * Batch update positions for all entities (used after layout computation).
   * This syncs React Flow computed positions to Y.js so they're available
   * for collaborative sync and E2E test verification.
   *
   * @param {Array<{id: string|number, position: {x: number, y: number}}>} nodePositions
   */
  const syncAllPositions = useCallback((nodePositions) => {
    const positionSummaries = nodePositions.map(({ id, position }) => ({
      id: String(id),
      position: summarizePosition(position),
    }));

    console.log('[GraphYjsBinding] syncAllPositions called', {
      ydocClientId: ydoc?.clientID ?? null,
      nodeCount: nodePositions.length,
      positions: positionSummaries,
    });

    if (!ydoc || !entitiesMap) {
      console.warn('[GraphYjsBinding] syncAllPositions skipped', {
        ydocClientId: ydoc?.clientID ?? null,
        hasYdoc: Boolean(ydoc),
        hasEntitiesMap: Boolean(entitiesMap),
        nodeCount: nodePositions.length,
      });
      return;
    }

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

    console.log('[GraphYjsBinding] syncAllPositions wrote', {
      ydocClientId: ydoc.clientID,
      nodeCount: nodePositions.length,
      positions: positionSummaries,
    });
  }, [ydoc, entitiesMap]);

  /**
   * Create a new entity.
   */
  const createEntity = useCallback((entityData) => {
    if (!ydoc || !entitiesMap || !entityIdsArray) return;
    ydoc.transact(() => {
      const conceptUuid = String(entityData.concept_uuid);
      entitiesMap.set(conceptUuid, normalizeEntityRecord(conceptUuid, entityData));
      entityIdsArray.push([conceptUuid]);
    });
  }, [ydoc, entitiesMap, entityIdsArray]);

  /**
   * Delete one or more entities and cascade-delete all connected edges.
   *
   * The entire cascade executes within a single Y.js transaction so all
   * collaborators receive the deletion atomically (story 012, AC-6).
   */
  const deleteEntities = useCallback((entityIds) => {
    if (!ydoc || !entitiesMap || !entityIdsArray || !edgesMap) return;
    const normalizedIds = [...new Set(
      (Array.isArray(entityIds) ? entityIds : [entityIds])
        .map((id) => String(id))
        .filter((id) => id.length > 0),
    )];

    if (normalizedIds.length === 0) {
      return;
    }

    const idsToDelete = new Set(normalizedIds);

    ydoc.transact(() => {
      // 1. Cascade-delete connected edges
      const edgeKeysToDelete = [];
      for (const [key, edge] of edgesMap.entries()) {
        if (
          idsToDelete.has(String(edge?.source_concept_uuid ?? '')) ||
          idsToDelete.has(String(edge?.target_concept_uuid ?? ''))
        ) {
          edgeKeysToDelete.push(key);
        }
      }
      for (const key of edgeKeysToDelete) {
        edgesMap.delete(key);
      }

      // 2. Delete entity data
      for (const entityId of idsToDelete) {
        entitiesMap.delete(entityId);
      }

      // 3. Remove from ID array
      const remainingIds = entityIdsArray
        .toArray()
        .map((id) => String(id))
        .filter((id) => !idsToDelete.has(id));

      if (remainingIds.length !== entityIdsArray.length) {
        entityIdsArray.delete(0, entityIdsArray.length);
        if (remainingIds.length > 0) {
          entityIdsArray.push(remainingIds);
        }
      }
    });
  }, [ydoc, entitiesMap, entityIdsArray, edgesMap]);

  /**
   * Delete a single entity and cascade-delete connected edges.
   */
  const deleteEntity = useCallback((entityId) => {
    deleteEntities([entityId]);
  }, [deleteEntities]);

  /**
   * Create a new edge.
   */
  const createEdge = useCallback((edgeData) => {
    if (!edgesMap) return;
    const arrowUuid = String(edgeData.arrow_uuid);
    edgesMap.set(arrowUuid, normalizeEdgeRecord(arrowUuid, edgeData));
  }, [edgesMap]);

  /**
   * Atomically create a new entity AND a new edge in a single Y.js transaction.
   * Used by story 010 (drop-on-empty-canvas) so both appear together for collaborators.
   */
  const createEntityAndEdge = useCallback((entityData, edgeData) => {
    if (!ydoc || !entitiesMap || !entityIdsArray || !edgesMap) return;
    ydoc.transact(() => {
      const conceptUuid = String(entityData.concept_uuid);
      entitiesMap.set(conceptUuid, normalizeEntityRecord(conceptUuid, entityData));
      entityIdsArray.push([conceptUuid]);

      const arrowUuid = String(edgeData.arrow_uuid);
      edgesMap.set(arrowUuid, normalizeEdgeRecord(arrowUuid, edgeData));
    });
  }, [ydoc, entitiesMap, entityIdsArray, edgesMap]);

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
    const normalizedId = String(edgeId);
    edgesMap.set(normalizedId, normalizeEdgeRecord(normalizedId, edgeData));
  }, [edgesMap]);

  /**
   * Update a single field of an edge.
   * Merges with existing data.
   */
  const updateEdgeField = useCallback((edgeId, field, value) => {
    if (!edgesMap) return;
    const normalizedId = String(edgeId);
    const existing = normalizeEdgeRecord(normalizedId, edgesMap.get(normalizedId));
    if (existing) {
      edgesMap.set(normalizedId, { ...existing, [field]: value });
    }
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
    deleteEntities,

    // Edge operations
    createEdge,
    createEntityAndEdge,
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
