import * as Y from 'yjs';

import { normalizeWikiSnapshot, retitleWikiLinks, writeWikiSnapshot } from '../clipboard/wikiSnapshot';
import { createEdgeRecord, createEntityRecord } from './graphRecords';
import { canAddGraphRecords } from './graphCapacity';

/**
 * Create one entity and its connecting edge as a single collaborative change.
 * Wiki-created entities additionally register an empty deterministic wiki root.
 */
export function createEntityAndEdgeTransaction(
  ydoc,
  entityData,
  edgeData,
  { registerWiki = false, schema } = {},
) {
  if (!canAddGraphRecords(ydoc, [entityData.concept_uuid], [edgeData.arrow_uuid])) return false;
  const conceptUuid = String(entityData.concept_uuid);
  const arrowUuid = String(edgeData.arrow_uuid);
  if (ydoc.getMap('entities').has(conceptUuid) || ydoc.getMap('edges').has(arrowUuid)) return false;
  const entity = createEntityRecord(entityData, schema);
  const edge = createEdgeRecord(edgeData, schema);

  ydoc.transact(() => {
    ydoc.getMap('entities').set(
      conceptUuid,
      entity,
    );

    ydoc.getMap('edges').set(
      arrowUuid,
      edge,
    );

    if (registerWiki) {
      ydoc.getMap('wikis').set(conceptUuid, 'registered');
      ydoc.getXmlElement(`wiki-root-${conceptUuid}`);
    }
  });
  return true;
}

/**
 * Write a planned paste (see `planGraphPaste`) as one collaborative change:
 * concepts, relations, wiki registry entries and wiki content.
 *
 * Yjs has no rollback, so nothing may fail half-way: every record is built
 * against the schema first, and every wiki that will be written is imported
 * into a detached editor first, and Lexical's own export of it is what gets
 * written. A restored concept whose wiki root still has content keeps that
 * live content; re-registering it marks the wiki dirty so the server stores
 * it with the re-inserted concept.
 *
 * @returns {boolean} false when the fragment would exceed the graph capacity,
 *   an id is already taken, a record does not fit the schema or a wiki cannot
 *   be imported; nothing is written then
 */
export function insertGraphFragmentTransaction(ydoc, { entities, edges, wikis, retitled = [] }, { schema } = {}) {
  const entityIds = entities.map((entity) => String(entity.concept_uuid));
  const edgeIds = edges.map((edge) => String(edge.arrow_uuid));
  if (!canAddGraphRecords(ydoc, entityIds, edgeIds)) return false;
  const entitiesMap = ydoc.getMap('entities');
  const edgesMap = ydoc.getMap('edges');
  // A record is never replaced as a whole: its fields are what collaborators and the undo history address.
  if (entityIds.some((id) => entitiesMap.has(id)) || edgeIds.some((id) => edgesMap.has(id))) return false;

  let entityRecords;
  let edgeRecords;
  try {
    entityRecords = entities.map((entity) => createEntityRecord(entity, schema));
    edgeRecords = edges.map((edge) => createEdgeRecord(edge, schema));
  } catch {
    return false;
  }

  const wikiWrites = [];
  for (const { conceptId, state, keepExistingRoot } of wikis) {
    const id = String(conceptId);
    const rootName = `wiki-root-${id}`;
    const keepRoot = keepExistingRoot && ydoc.share.has(rootName) && ydoc.get(rootName, Y.XmlElement).length > 0;
    let normalized = null;
    if (!keepRoot) {
      try {
        normalized = normalizeWikiSnapshot(state);
      } catch {
        return false;
      }
    }
    wikiWrites.push({ id, normalized });
  }

  ydoc.transact(() => {
    const wikisMap = ydoc.getMap('wikis');

    entityRecords.forEach((record, index) => entitiesMap.set(entityIds[index], record));
    edgeRecords.forEach((record, index) => edgesMap.set(edgeIds[index], record));

    for (const { id, normalized } of wikiWrites) {
      wikisMap.set(id, 'registered');
      if (normalized) writeWikiSnapshot(ydoc, id, normalized);
    }

    // A restored concept that took a suffix: kept live wikis must follow it.
    retitleWikiLinks(ydoc, retitled, { titleOnlyRootIds: entityIds });
  });
  return true;
}
