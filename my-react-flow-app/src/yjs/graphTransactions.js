import { normalizeEdgeRecord, normalizeEntityRecord } from '../utils/graphRecordNormalizers';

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
  if (!ydoc) return;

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
}
