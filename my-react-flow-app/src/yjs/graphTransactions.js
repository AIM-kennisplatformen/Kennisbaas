import * as Y from 'yjs';

import { normalizeEdgeRecord, normalizeEntityRecord } from '../utils/graphRecordNormalizers';
import { writeWikiSnapshot } from '../clipboard/wikiSnapshot';
import { canAddGraphRecords } from './graphCapacity';

/**
 * Create one entity and its connecting edge as a single collaborative change.
 * Wiki-created entities additionally register an empty deterministic wiki root.
 */
export function createEntityAndEdgeTransaction(
  ydoc,
  entityData,
  edgeData,
  { registerWiki = false } = {},
) {
  if (!canAddGraphRecords(ydoc, [entityData.concept_uuid], [edgeData.arrow_uuid])) return false;

  ydoc.transact(() => {
    const conceptUuid = String(entityData.concept_uuid);
    ydoc.getMap('entities').set(
      conceptUuid,
      normalizeEntityRecord(conceptUuid, entityData),
    );
    ydoc.getArray('entityIds').push([conceptUuid]);

    const arrowUuid = String(edgeData.arrow_uuid);
    ydoc.getMap('edges').set(
      arrowUuid,
      normalizeEdgeRecord(arrowUuid, edgeData),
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
 * concepts, `entityIds`, relations, wiki registry entries and wiki content.
 *
 * Every input must already be validated: Yjs has no rollback, so nothing in
 * here may fail half-way. A restored concept whose wiki root still has
 * content keeps that live content; re-registering it marks the wiki dirty so
 * the server stores it with the re-inserted concept.
 *
 * @returns {boolean} false when the fragment would exceed the graph capacity
 */
export function insertGraphFragmentTransaction(ydoc, { entities, edges, wikis }) {
  const entityIds = entities.map((entity) => String(entity.concept_uuid));
  const edgeIds = edges.map((edge) => String(edge.arrow_uuid));
  if (!canAddGraphRecords(ydoc, entityIds, edgeIds)) return false;

  ydoc.transact(() => {
    const entitiesMap = ydoc.getMap('entities');
    const entityIdsArray = ydoc.getArray('entityIds');
    const edgesMap = ydoc.getMap('edges');
    const wikisMap = ydoc.getMap('wikis');

    const listed = new Set(entityIdsArray.toArray().map(String));
    entities.forEach((entity, index) => {
      entitiesMap.set(entityIds[index], normalizeEntityRecord(entityIds[index], entity));
    });
    const unlisted = entityIds.filter((id) => !listed.has(id));
    if (unlisted.length > 0) entityIdsArray.push(unlisted);

    edges.forEach((edge, index) => {
      edgesMap.set(edgeIds[index], normalizeEdgeRecord(edgeIds[index], edge));
    });

    for (const { conceptId, state, keepExistingRoot } of wikis) {
      const id = String(conceptId);
      wikisMap.set(id, 'registered');
      const rootName = `wiki-root-${id}`;
      if (keepExistingRoot && ydoc.share.has(rootName) && ydoc.get(rootName, Y.XmlElement).length > 0) continue;
      writeWikiSnapshot(ydoc, id, state);
    }
  });
  return true;
}
