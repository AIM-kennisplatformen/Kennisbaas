import { atom } from 'jotai';
import { atomFamily } from 'jotai-family';
import { validateNode } from '../utils/nodeValidation';
import { normalizeEntityRecord } from '../utils/graphRecordNormalizers';
import { getGraphSubsetFromSchema, schemaLoadableAtom, schemaReadinessAtom } from './schemaAtom';

// ============================================
// PRIMITIVE ATOMS (Source of Truth)
// ============================================

/**
 * Array of entity IDs - only changes when entities are added/removed.
 * This is the "index" that lists which entities exist.
 */
export const entityIdsAtom = atom([]);

/**
 * atomFamily for individual entities - keyed by concept UUID string.
 * Each entity gets its own atom, enabling fine-grained updates.
 */
export const entityAtomFamily = atomFamily(() => atom(null));

/**
 * Relationships array - stored for reference.
 */
export const relationshipsAtom = atom([]);

/**
 * All edges for React Flow.
 */
export const edgesDataAtom = atom([]);

// ============================================
// DERIVED ATOMS (Computed/Aggregated State)
// ============================================

/**
 * Derived atom that reconstructs the full entities array.
 * Use sparingly - prefer entityAtomFamily for specific entities.
 */
export const allEntitiesAtom = atom((get) => {
  const ids = get(entityIdsAtom);
  return ids.map(id => get(entityAtomFamily(id))).filter(Boolean);
});

// Validation is pure for an immutable entity/schema pair. Weak entries avoid
// revalidating unrelated records without mounting another atom per concept.
const unfinishedRecords = new WeakMap();
function getUnfinishedRecord(entity, schema) {
  const cached = unfinishedRecords.get(entity);
  if (cached && cached.schema === schema) return cached.record;
  const issues = validateNode(entity, schema);
  const record = issues.length > 0 ? { entity, issues } : null;
  unfinishedRecords.set(entity, { schema, record });
  return record;
}

/**
 * Derived atom for unfinished nodes with validation issues.
 * Sorted by error count descending, then by label.
 */
export const unfinishedNodesAtom = atom((get) => {
  if (!get(schemaReadinessAtom).ready) return [];
  const ids = get(entityIdsAtom);
  const schemaResult = get(schemaLoadableAtom);
  const schema = schemaResult.state === 'hasData' ? schemaResult.data : null;
  const graphSubset = getGraphSubsetFromSchema(schema);
  const allowedSubsets = new Set(graphSubset.assignedValues);
  if (graphSubset.fieldName && allowedSubsets.size === 0) return [];
  const unfinished = [];

  for (const id of ids) {
    const entity = get(entityAtomFamily(id));
    if (entity) {
      if (graphSubset.fieldName) {
        const raw = entity[graphSubset.fieldName];
        const values = Array.isArray(raw) ? raw : raw ? [raw] : [];
        if (values.length > 0 && !values.some((value) => allowedSubsets.has(value))) {
          continue;
        }
      }
      const record = getUnfinishedRecord(entity, schema);
      if (record) unfinished.push(record);
    }
  }

   // Sort by error count descending, then by label.
  return unfinished.sort((a, b) => {
    const aErrors = a.issues.filter(i => i.severity === 'error').length;
    const bErrors = b.issues.filter(i => i.severity === 'error').length;
    if (bErrors !== aErrors) return bErrors - aErrors;
    return (a.entity.label || '').localeCompare(b.entity.label || '');
  });
});

/**
 * Count of unfinished nodes - for badge display.
 */
export const unfinishedCountAtom = atom((get) => get(unfinishedNodesAtom).length);

// ============================================
// WRITE-ONLY ACTION ATOMS
// ============================================

/**
 * Publish changed entity records together without changing the ID index.
 * Each change contains an id and an entity record, or null for deletion.
 */
export const applyEntityChangesAtom = atom(null, (_get, set, changes) => {
  for (const { id, entity } of changes) {
    set(entityAtomFamily(String(id)), normalizeEntityRecord(id, entity));
  }
});

/**
 * Action atom for bulk initialization from external data.
 */
export const initializeEntitiesAtom = atom(
  null, // read returns null (write-only)
  (get, set, { entities, relationships, edges }) => {
    // Set the ID index
    const ids = entities.map((entity) => String(entity.concept_uuid));
    set(entityIdsAtom, ids);

    // Hydrate each entity atom
    for (const entity of entities) {
      set(entityAtomFamily(String(entity.concept_uuid)), entity);
    }

    // Store relationships and edges
    if (relationships) {
      set(relationshipsAtom, relationships);
    }
    if (edges) {
      set(edgesDataAtom, edges);
    }
  }
);
