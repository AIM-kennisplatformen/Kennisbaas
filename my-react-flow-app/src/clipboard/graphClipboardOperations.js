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
  extractClipboardPayload,
  serializeClipboardPayload,
  toPayloadRelation,
} from './graphClipboardFormat';
import { decidePasteMode, planGraphPaste } from './graphPastePlan';
import { normalizeWikiSnapshot, readWikiSnapshot } from './wikiSnapshot';
import { getEntityIds, readGraphRecord } from '../yjs/graphRecords';

const DEFAULT_NODE_SIZE = { width: 160, height: 80 };

function positiveOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

/** Flat entity snapshots in the order of the `entities` map: the order the editor resolves titles in. */
function orderedEntities(ydoc) {
  const entities = ydoc.getMap('entities');
  return getEntityIds(entities).map((id) => readGraphRecord(entities.get(id)));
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
 * @returns {null | {payload: object, html: string, text: string, boundaryRelations: object[],
 *   createdAt: {concepts: object, relations: object}, origin: {x:number,y:number}, travels: boolean}}
 *   `boundaryRelations` and `createdAt` are for a cut's restore and stay in memory.
 *   `travels` says the clipboard HTML pastes back intact through the incoming
 *   validation; a cut must not delete anything that cannot.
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

  const edges = Array.from(ydoc.getMap('edges').values(), readGraphRecord);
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
  const createdAt = { concepts: {}, relations: {} };
  for (const { record } of concepts) {
    if (typeof record.created_at === 'string') createdAt.concepts[String(record.concept_uuid)] = record.created_at;
  }
  for (const edge of edges) {
    const touches = conceptIds.has(String(edge.source_concept_uuid)) || conceptIds.has(String(edge.target_concept_uuid));
    if (touches && typeof edge.created_at === 'string') createdAt.relations[String(edge.arrow_uuid)] = edge.created_at;
  }
  const bounds = computeFragmentBounds(concepts);
  const serialized = serializeClipboardPayload(payload);
  return {
    payload,
    ...serialized,
    boundaryRelations,
    createdAt,
    origin: { x: bounds.x, y: bounds.y },
    travels: extractClipboardPayload(serialized.html).status === 'ok',
  };
}

/**
 * What a cut deletes and its restore must bring back: the concepts' records,
 * every relation touching them, and their wiki registration. Equal signatures
 * mean none of that changed in between. Wiki text is left out on purpose: a
 * cut leaves the wiki root alone and a restore keeps a live root as it is.
 *
 * @param {import('yjs').Doc} ydoc
 * @param {string[]} conceptIds
 * @returns {string}
 */
export function cutSourceSignature(ydoc, conceptIds) {
  const ids = [...new Set(conceptIds.map(String))].sort();
  const wanted = new Set(ids);
  const entities = ydoc.getMap('entities');
  const wikis = ydoc.getMap('wikis');
  const relations = Array.from(ydoc.getMap('edges').entries(), ([id, edge]) => [id, readGraphRecord(edge)])
    .filter(([, edge]) => wanted.has(String(edge.source_concept_uuid)) || wanted.has(String(edge.target_concept_uuid)))
    .sort(([a], [b]) => (a < b ? -1 : Number(a > b)));
  return JSON.stringify({
    concepts: ids.map((id) => [id, readGraphRecord(entities.get(id)), wikis.get(id) ?? null]),
    relations,
  });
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
 * @param {boolean} [input.fileImport] a file's records must fit the schema exactly: nothing is projected, dropped or retyped
 * @returns {{ok: true, plan: object} | {ok: false, reason: string}}
 */
export function preparePaste({ ydoc, payload, cutRecord, kbSlug, schema, graphSubset, topLeft, createId, forceMode, fileImport = false }) {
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
    ...(fileImport ? { fileImport } : {}),
    ...(createId ? { createId } : {}),
    boundaryRelations: mode === 'restore' ? cutRecord?.boundaryRelations ?? [] : [],
    createdAt: mode === 'restore' ? cutRecord?.createdAt ?? null : null,
  });
  // Dry-run the remapped wikis and keep the editor's own export of each.
  const wikis = [];
  for (const wiki of plan.wikis) {
    try {
      wikis.push({ ...wiki, state: normalizeWikiSnapshot(wiki.state) });
    } catch {
      return { ok: false, reason: 'invalid-wiki' };
    }
  }
  return { ok: true, plan: { ...plan, wikis } };
}

