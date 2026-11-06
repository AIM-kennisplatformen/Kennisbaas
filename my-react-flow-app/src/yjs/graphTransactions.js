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
    ydoc.getArray('entityIds').push([conceptUuid]);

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
