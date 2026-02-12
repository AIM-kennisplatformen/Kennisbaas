import { atom } from 'jotai';
import { atomFamily } from 'jotai-family';
import { validateNode } from '../utils/nodeValidation';

// ============================================
// PRIMITIVE ATOMS (Source of Truth)
// ============================================

/**
 * Array of entity IDs - only changes when entities are added/removed.
 * This is the "index" that lists which entities exist.
 */
export const entityIdsAtom = atom([]);

/**
 * atomFamily for individual entities - keyed by ID.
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

/**
 * Derived atom for unfinished nodes with validation issues.
 * Sorted by error count descending, then by title.
 */
export const unfinishedNodesAtom = atom((get) => {
  const ids = get(entityIdsAtom);
  const unfinished = [];

  for (const id of ids) {
    const entity = get(entityAtomFamily(id));
    if (entity) {
      const issues = validateNode(entity);
      if (issues.length > 0) {
        unfinished.push({ entity, issues });
      }
    }
  }

  // Sort by error count descending, then by title
  return unfinished.sort((a, b) => {
    const aErrors = a.issues.filter(i => i.severity === 'error').length;
    const bErrors = b.issues.filter(i => i.severity === 'error').length;
    if (bErrors !== aErrors) return bErrors - aErrors;
    return (a.entity.title || '').localeCompare(b.entity.title || '');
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
 * Action atom for bulk initialization from external data.
 */
export const initializeEntitiesAtom = atom(
  null, // read returns null (write-only)
  (get, set, { entities, relationships, edges }) => {
    // Set the ID index
    const ids = entities.map(e => e.id);
    set(entityIdsAtom, ids);

    // Hydrate each entity atom
    for (const entity of entities) {
      set(entityAtomFamily(entity.id), entity);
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
