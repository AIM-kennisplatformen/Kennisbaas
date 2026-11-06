import * as Y from 'yjs';

/**
 * Singleton Y.Doc instance for the knowledge graph.
 *
 * This document structure mirrors the Jotai atom architecture:
 * - entitiesMap: Y.Map<string, Y.Map> → flat snapshots in entityAtomFamily
 * - entityIdsArray: Y.Array<string> → corresponds to entityIdsAtom
 * - edgesMap: Y.Map<string, Y.Map> → flat snapshots in edgesDataAtom
 *
 * In Phase 0, this runs entirely locally (no network sync).
 * In Phase 1+, the HocuspocusProvider will manage this document.
 */
export const ydoc = new Y.Doc();

/**
 * Entity data storage - keyed by entity ID (as string).
 * Stable record maps contain common fields, one atomic position and a replaceable typed map.
 *
 * @type {Y.Map<Y.Map>}
 */
export const entitiesMap = ydoc.getMap('entities');

/**
 * Array of entity IDs - determines which entities exist.
 * Changes to this array trigger entityIdsAtom updates.
 *
 * @type {Y.Array<string>}
 */
export const entityIdsArray = ydoc.getArray('entityIds');

/**
 * Edge/relationship data storage - keyed by edge ID (as string).
 * Stable record maps contain common fields and a replaceable typed map.
 *
 * @type {Y.Map<Y.Map>}
 */
export const edgesMap = ydoc.getMap('edges');

/**
 * Wiki content storage - keyed by entity ID (as string).
 * Each entry contains Y.Text for rich text collaboration.
 * (Reserved for Phase 6 - Lexical integration)
 *
 * @type {Y.Map<Y.Text>}
 */
export const wikisMap = ydoc.getMap('wikis');

// Expose ydoc globally for debugging in Phase 0
// This allows console inspection: window.ydoc.getMap('entities').toJSON()
if (typeof window !== 'undefined') {
  window.ydoc = ydoc;
  window.Y = Y;
  // Expose provider for test assertions when available
  if (typeof window.yjsProvider === 'undefined') {
    window.yjsProvider = null;
  }
}
