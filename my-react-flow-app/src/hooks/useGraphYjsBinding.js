import { useEffect, useCallback, useMemo, useState } from 'react';
import { useSetAtom } from 'jotai';
import {
  entityIdsAtom,
  applyEntityChangesAtom,
  edgesDataAtom,
  relationshipsAtom,
} from '../store/knowledgeGraphAtoms';
import { createEntityAndEdgeTransaction, insertGraphFragmentTransaction } from '../yjs/graphTransactions';
import { createEdgeRecordIndex } from '../utils/edgeRecordIndex';
import {
  cancelGraphLabelInput, commitGraphLabelInput, isGraphLabelInputCurrent, runGraphCommand, startGraphLabelInput,
} from '../collaboration/graphCommands';
import { canAddGraphRecords, GRAPH_CAPACITY_MESSAGE, MAX_GRAPH_RECORDS } from '../yjs/graphCapacity';
import {
  createEntityRecord, createEdgeRecord, readGraphRecord, getChangedRecordIds, getEntityIds, entityIdsChanged,
  setGraphField, setGraphPosition, replaceGraphType,
} from '../yjs/graphRecords';
export { normalizeEdgeRecord, normalizeEntityRecord } from '../utils/graphRecordNormalizers';

const fieldValue = (record, field) => record?.has?.(field) ? record.get(field) : record?.get?.('typed')?.get?.(field);
const sameFieldValue = (first, second) => Object.is(first, second)
  || (Array.isArray(first) && Array.isArray(second) && first.length === second.length
    && first.every((value, index) => Object.is(value, second[index])));
const sameTypedGroup = (first, second) => first?.size === second?.size
  && [...first].every(([field, value]) => second.has(field) && sameFieldValue(value, second.get(field)));

/** Publish immutable flat snapshots; all collaborative writes target stable record maps. */
export function useGraphYjsBinding(ydoc, userMutationGuard = null, schema = null) {
  const setEntityIds = useSetAtom(entityIdsAtom);
  const applyEntityChanges = useSetAtom(applyEntityChangesAtom);
  const setEdgesData = useSetAtom(edgesDataAtom);
  const setRelationships = useSetAtom(relationshipsAtom);
  const [capacityError, setCapacityError] = useState(null);

  const mutate = useCallback((mutation, options, command) => {
    if (!ydoc) return false;
    if (options?.entityIds || options?.edgeIds) {
      if (!canAddGraphRecords(ydoc, options.entityIds, options.edgeIds)) {
        setCapacityError(options.capacityMessage ?? GRAPH_CAPACITY_MESSAGE);
        return false;
      }
      setCapacityError(null);
    }
    // Existing guards report permission, not the operation's acceptance result.
    let accepted = false;
    const apply = () => { accepted = runGraphCommand(ydoc, command, mutation); return accepted; };
    if (typeof userMutationGuard === 'function') {
      return userMutationGuard(apply, options) !== false && accepted;
    }
    apply();
    return accepted;
  }, [ydoc, userMutationGuard]);

  const runControl = useCallback((operation) => {
    if (!ydoc) return false;
    let result = false;
    const apply = () => { result = operation(); return result; };
    if (typeof userMutationGuard === 'function') return userMutationGuard(apply) === false ? false : result;
    return apply();
  }, [ydoc, userMutationGuard]);
  const startLabelInput = useCallback((target) => (
    runControl(() => startGraphLabelInput(ydoc, target)) || null
  ), [ydoc, runControl]);
  const commitLabelInput = useCallback((handle) => (
    runControl(() => commitGraphLabelInput(ydoc, handle)) === true
  ), [ydoc, runControl]);
  const cancelLabelInput = useCallback((handle, restore) => (
    cancelGraphLabelInput(ydoc, handle, restore, (apply) => { runControl(apply); })
  ), [ydoc, runControl]);

  const { entitiesMap, edgesMap } = useMemo(() => ydoc ? {
    entitiesMap: ydoc.getMap('entities'),
    edgesMap: ydoc.getMap('edges'),
  } : { entitiesMap: null, edgesMap: null }, [ydoc]);

  useEffect(() => {
    if (!ydoc) return;
    setCapacityError(null);
    const edgeIndex = createEdgeRecordIndex(edgesMap);
    const observeEntities = (events) => {
      const changes = Array.from(getChangedRecordIds(events, entitiesMap), (id) => ({
        id, entity: readGraphRecord(entitiesMap.get(id)),
      }));
      if (changes.length > 0) applyEntityChanges(changes);
      if (entityIdsChanged(events, entitiesMap)) setEntityIds(getEntityIds(entitiesMap));
    };
    const observeEdges = (events) => {
      const edges = edgeIndex.update(events);
      setEdgesData(edges);
      setRelationships(edges);
    };
    entitiesMap.observeDeep(observeEntities);
    edgesMap.observeDeep(observeEdges);
    const initialIds = getEntityIds(entitiesMap);
    setEntityIds(initialIds);
    applyEntityChanges(initialIds.map((id) => ({ id, entity: readGraphRecord(entitiesMap.get(id)) })));
    observeEdges();
    return () => {
      entitiesMap.unobserveDeep(observeEntities);
      edgesMap.unobserveDeep(observeEdges);
    };
  }, [ydoc, entitiesMap, edgesMap, setEntityIds, applyEntityChanges, setEdgesData, setRelationships]);

  const initializeYjs = useCallback(({ entities, edges }) => {
    if (!ydoc || !schema) return false;
    if (new Set(entities.map((entity) => String(entity.concept_uuid))).size
      + new Set(edges.map((edge) => String(edge.arrow_uuid))).size > MAX_GRAPH_RECORDS) {
      setCapacityError(GRAPH_CAPACITY_MESSAGE);
      return false;
    }
    const entityRecords = entities.map((entity) => [String(entity.concept_uuid), createEntityRecord(entity, schema)]);
    const edgeRecords = edges.map((edge) => [String(edge.arrow_uuid), createEdgeRecord(edge, schema)]);
    ydoc.transact(() => {
      entitiesMap.clear();
      edgesMap.clear();
      for (const [id, record] of entityRecords) entitiesMap.set(id, record);
      for (const [id, record] of edgeRecords) edgesMap.set(id, record);
    });
    return true;
  }, [ydoc, entitiesMap, edgesMap, schema]);

  const updateField = useCallback((objectKind, map, id, field, value, options) => {
    const scoped = options != null && Object.hasOwn(options, 'labelInput');
    if (scoped && (typeof value !== 'string'
      || !isGraphLabelInputCurrent(ydoc, options.labelInput, objectKind, id, field))) return false;
    let effective = false;
    return mutate(() => {
      const record = map?.get(String(id));
      const before = fieldValue(record, field);
      const accepted = setGraphField(record, field, value, schema, options);
      effective = accepted && !Object.is(before, fieldValue(record, field));
      return accepted;
    }, undefined, {
      kind: 'set-field', targets: [String(id)], isEffective: () => effective,
      ...(scoped ? { labelInput: options.labelInput, objectKind, property: field } : {}),
    });
  }, [ydoc, mutate, schema]);
  const updateType = useCallback((map, id, typeName, initialValues) => {
    let effective = false;
    return mutate(() => {
      const record = map?.get(String(id));
      const typed = record?.get('typed');
      const before = typed ? new Map(typed.entries()) : null;
      const accepted = replaceGraphType(record, typeName, schema, initialValues);
      effective = accepted && !sameTypedGroup(before, record.get('typed'));
      return accepted;
    }, undefined, { kind: 'set-field', targets: [String(id)], isEffective: () => effective });
  }, [mutate, schema]);
  const updateEntityField = useCallback((id, field, value, options) => updateField('concept', entitiesMap, id, field, value, options), [entitiesMap, updateField]);
  const updateEdgeField = useCallback((id, field, value, options) => updateField('arrow', edgesMap, id, field, value, options), [edgesMap, updateField]);
  const updateEntityType = useCallback((id, typeName, initialValues) => updateType(entitiesMap, id, typeName, initialValues), [entitiesMap, updateType]);
  const updateEdgeType = useCallback((id, typeName, initialValues) => updateType(edgesMap, id, typeName, initialValues), [edgesMap, updateType]);
  const getEntityTypedScope = useCallback((id) => entitiesMap?.get(String(id))?.get('typed') ?? null, [entitiesMap]);
  const getEdgeTypedScope = useCallback((id) => edgesMap?.get(String(id))?.get('typed') ?? null, [edgesMap]);
  const updateEntityPosition = useCallback((id, position) => {
    let effective = false;
    return mutate(() => {
      const record = entitiesMap?.get(String(id));
      const before = record?.get('position');
      const accepted = setGraphPosition(record, position);
      effective = accepted && before !== record.get('position');
      return accepted;
    }, undefined, { kind: 'move', targets: [String(id)], isEffective: () => effective });
  }, [entitiesMap, mutate]);
  const syncAllPositions = useCallback((positions, { kind = 'move', undoable } = {}) => {
    let effective = false;
    return mutate(() => {
      if (!['move', 'layout'].includes(kind) || new Set(positions.map(({ id }) => String(id))).size !== positions.length
        || !positions.every(({ id, position }) => entitiesMap.has(String(id))
          && Number.isFinite(position?.x) && Number.isFinite(position?.y))) return false;
      ydoc.transact(() => {
        for (const { id, position } of positions) {
          const record = entitiesMap.get(String(id));
          const before = record.get('position');
          setGraphPosition(record, position);
          if (before !== record.get('position')) effective = true;
        }
      });
      return true;
    }, undefined, { kind, undoable, targets: positions.map(({ id }) => String(id)), isEffective: () => effective });
  }, [ydoc, entitiesMap, mutate]);

  const createEntity = useCallback((data) => mutate(() => {
    const id = String(data.concept_uuid);
    if (!schema || entitiesMap.has(id)) return false;
    const record = createEntityRecord(data, schema);
    entitiesMap.set(id, record);
    return true;
  }, { entityIds: [data.concept_uuid] }, { kind: 'create', targets: [String(data.concept_uuid)] }), [entitiesMap, mutate, schema]);
  const createEdge = useCallback((data) => mutate(() => {
    const id = String(data.arrow_uuid);
    if (!schema || edgesMap.has(id)) return false;
    edgesMap.set(id, createEdgeRecord(data, schema));
    return true;
  }, { edgeIds: [data.arrow_uuid] }, { kind: 'create', targets: [String(data.arrow_uuid)] }), [edgesMap, mutate, schema]);
  const createEntityAndEdge = useCallback((entity, edge, options) => mutate(() => {
    if (!schema) return false;
    return createEntityAndEdgeTransaction(ydoc, entity, edge, { ...options, schema });
  }, { entityIds: [entity.concept_uuid], edgeIds: [edge.arrow_uuid] }, {
    kind: 'create', targets: [String(entity.concept_uuid), String(edge.arrow_uuid)],
  }), [ydoc, mutate, schema]);

  const deleteEntities = useCallback((entityIds) => mutate(() => {
    const idsToDelete = new Set((Array.isArray(entityIds) ? entityIds : [entityIds]).map(String).filter(Boolean));
    if (idsToDelete.size === 0) return false;
    ydoc.transact(() => {
      for (const [id, edge] of edgesMap) {
        if (idsToDelete.has(String(edge.get('source_concept_uuid')))
          || idsToDelete.has(String(edge.get('target_concept_uuid')))) edgesMap.delete(id);
      }
      for (const id of idsToDelete) entitiesMap.delete(id);
    });
    return true;
  }, undefined, { kind: 'delete', targets: (Array.isArray(entityIds) ? entityIds : [entityIds]).map(String).filter(Boolean) }), [ydoc, entitiesMap, edgesMap, mutate]);
  const deleteEntity = useCallback((id) => deleteEntities([id]), [deleteEntities]);
  const deleteEdge = useCallback((id) => mutate(() => edgesMap.delete(String(id)), undefined, { kind: 'delete', targets: [String(id)] }), [edgesMap, mutate]);

  /**
   * Write a planned paste (concepts, relations, wikis) as one transaction and one undo step.
   * The plan must come from `planGraphPaste`, which validated every input.
   *
   * @param {{entities: object[], edges: object[], wikis: object[]}} plan
   * @param {{capacityMessage?: string}} [options] message shown when the paste does not fit
   * @returns {boolean} whether the fragment was written; false when the guard
   *   or the transaction refused it, and then nothing was written
   */
  const insertGraphFragment = useCallback((plan, { capacityMessage } = {}) => {
    const entityIds = plan.entities.map((entity) => String(entity.concept_uuid));
    const edgeIds = plan.edges.map((edge) => String(edge.arrow_uuid));
    return mutate(() => {
      if (!schema) return false;
      return insertGraphFragmentTransaction(ydoc, plan, { schema });
    }, { entityIds, edgeIds, capacityMessage }, { kind: 'create', targets: [...entityIds, ...edgeIds] });
  }, [ydoc, mutate, schema]);

  return {
    capacityError, initializeYjs,
    startLabelInput, commitLabelInput, cancelLabelInput,
    updateEntityField, updateEntityType, getEntityTypedScope,
    updateEntityPosition, syncAllPositions, createEntity, deleteEntity, deleteEntities, insertGraphFragment,
    createEdge, createEntityAndEdge, deleteEdge, updateEdgeField, updateEdgeType, getEdgeTypedScope,
    ydoc, entitiesMap, edgesMap,
  };
}
