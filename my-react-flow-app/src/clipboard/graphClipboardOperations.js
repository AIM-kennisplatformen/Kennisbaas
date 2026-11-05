/**
 * Copy and paste against a live Y.Doc, without React.
 *
 * `buildCopyFragment` snapshots concepts from the document (positions as the
 * canvas shows them); `preparePaste` decides copy vs. restore, plans the
 * records and dry-runs every wiki, so the caller can write the plan in one
 * transaction that cannot fail half-way.
 */

import {
  buildClipboardPayload,
  computeFragmentBounds,
  createLinkTargetResolver,
  serializeClipboardPayload,
  toPayloadRelation,
} from './graphClipboardFormat';
import { decidePasteMode, planGraphPaste } from './graphPastePlan';
import { assertWikiSnapshotImportable, readWikiSnapshot } from './wikiSnapshot';

const DEFAULT_NODE_SIZE = { width: 160, height: 80 };

function positiveOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

/** Entity records in `entityIds` order: the order the editor resolves titles in. */
function orderedEntities(ydoc) {
  const entities = ydoc.getMap('entities');
  const seen = new Set();
  const records = [];
  for (const id of ydoc.getArray('entityIds').toArray()) {
    const key = String(id);
    if (seen.has(key)) continue;
    seen.add(key);
    const record = entities.get(key);
    if (record && typeof record === 'object') records.push(record);
  }
  return records;
}

/**
 * Snapshot `targetIds` for the clipboard.
 *
 * @param {object} input
 * @param {import('yjs').Doc} input.ydoc
 * @param {Array<{id: string, position: {x:number,y:number}, measured?: {width?:number,height?:number}, width?: number, height?: number}>} input.nodes React Flow nodes
 * @param {string[]} input.targetIds
 * @param {object} input.schema source knowledgebase schema
 * @param {string} input.kbSlug
 * @param {() => string} [input.createId]
 * @returns {null | {payload: object, html: string, text: string, boundaryRelations: object[], origin: {x:number,y:number}}}
 */
export function buildCopyFragment({ ydoc, nodes, targetIds, schema, kbSlug, createId = () => crypto.randomUUID() }) {
  const wanted = new Set(targetIds.map(String));
  const nodesById = new Map(nodes.map((node) => [String(node.id), node]));
  const entities = orderedEntities(ydoc);
  const concepts = entities
    .filter((record) => wanted.has(String(record.concept_uuid)))
    .map((record) => {
      const id = String(record.concept_uuid);
      const node = nodesById.get(id);
      return {
        record,
        position: node?.position
          ? { x: node.position.x, y: node.position.y }
          : { x: Number(record.position_x ?? 0), y: Number(record.position_y ?? 0) },
        size: {
          width: positiveOr(node?.measured?.width ?? node?.width, DEFAULT_NODE_SIZE.width),
          height: positiveOr(node?.measured?.height ?? node?.height, DEFAULT_NODE_SIZE.height),
        },
        wiki: readWikiSnapshot(ydoc, id),
      };
    });
  if (concepts.length === 0) return null;

  const edges = [...ydoc.getMap('edges').values()].filter((edge) => edge && typeof edge === 'object');
  const payload = buildClipboardPayload({
    id: createId(),
    source: { kbSlug, schemaName: schema?.schema_name ?? '' },
    schema,
    concepts,
    relations: edges,
    resolveLinkTarget: createLinkTargetResolver(entities),
  });
  const conceptIds = new Set(concepts.map(({ record }) => String(record.concept_uuid)));
  const boundaryRelations = edges
    .filter((edge) => conceptIds.has(String(edge.source_concept_uuid)) !== conceptIds.has(String(edge.target_concept_uuid)))
    .map((edge) => toPayloadRelation(edge, schema));
  const bounds = computeFragmentBounds(concepts);
  return {
    payload,
    ...serializeClipboardPayload(payload),
    boundaryRelations,
    origin: { x: bounds.x, y: bounds.y },
  };
}

/**
 * Everything a paste needs before its transaction.
 *
 * @param {object} input
 * @param {import('yjs').Doc} input.ydoc target document
 * @param {object} input.payload validated (or in-memory) payload
 * @param {object|null} input.cutRecord the tab's cut record, if any
 * @param {string} input.kbSlug target knowledgebase
 * @param {object} input.schema target schema
 * @param {{fieldName: string|null, assignedValues: string[]}} input.graphSubset
 * @param {{x:number,y:number}} input.topLeft
 * @param {() => string} [input.createId]
 * @param {'copy'} [input.forceMode] duplicate always copies
 * @returns {{ok: true, plan: object} | {ok: false, reason: string}}
 */
export function preparePaste({ ydoc, payload, cutRecord, kbSlug, schema, graphSubset, topLeft, createId, forceMode }) {
  const entities = ydoc.getMap('entities');
  const edges = ydoc.getMap('edges');
  const mode = forceMode ?? decidePasteMode({
    payload,
    cutRecord,
    kbSlug,
    hasEntity: (id) => entities.has(String(id)),
    hasEdge: (id) => edges.has(String(id)),
  });
  const plan = planGraphPaste({
    payload,
    mode,
    schema,
    graphSubset,
    existingEntities: orderedEntities(ydoc),
    topLeft,
    ...(createId ? { createId } : {}),
    boundaryRelations: mode === 'restore' ? cutRecord?.boundaryRelations ?? [] : [],
  });
  for (const { state } of plan.wikis) {
    try {
      assertWikiSnapshotImportable(state);
    } catch {
      return { ok: false, reason: 'invalid-wiki' };
    }
  }
  return { ok: true, plan };
}

