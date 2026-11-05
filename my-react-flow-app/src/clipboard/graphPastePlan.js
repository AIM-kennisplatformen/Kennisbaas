/**
 * Turn a validated clipboard payload into the exact records one paste writes.
 *
 * Everything that can fail or needs a decision happens here, before the
 * Y.js transaction: Yjs has no rollback, so the transaction may only write.
 * Records are projected strictly onto the target schema, because a single
 * record the backend cannot store makes it reject every later save.
 *
 * Pure module: no DOM, no Y.js, no Lexical runtime.
 */

import { forEachSerializedNode } from './graphClipboardFormat';
import { MAX_GRAPH_RECORDS } from '../yjs/graphCapacity';

export const UNIDENTIFIED_TYPE = 'unidentified_flying_concept';
/** Screen distance between repeated pastes, and of a duplicate from its original. */
export const PASTE_CASCADE_PX = 24;

const COPY_SUFFIX = / \(copy(?: \d+)?\)$/;

function plural(count, singular, pluralForm = `${singular}s`) {
  return count === 1 ? singular : pluralForm;
}

function quoteList(names) {
  return names.map((name) => `"${name}"`).join(', ');
}

/**
 * Give every pasted concept a title no other concept in the target has
 * (case-insensitive), because wiki links fall back to titles after a reload.
 * Empty and `????` placeholder titles are left alone.
 *
 * @param {string[]} labels titles in paste order
 * @param {Iterable<string>} existingTitles every title already in the target
 */
export function assignUniqueTitles(labels, existingTitles) {
  const taken = new Set();
  for (const title of existingTitles) if (title) taken.add(String(title).toLowerCase());
  return labels.map((label) => {
    if (!label || label.includes('????')) return label;
    if (!taken.has(label.toLowerCase())) {
      taken.add(label.toLowerCase());
      return label;
    }
    const base = label.replace(COPY_SUFFIX, '');
    for (let count = 1; ; count += 1) {
      const candidate = count === 1 ? `${base} (copy)` : `${base} (copy ${count})`;
      if (!taken.has(candidate.toLowerCase())) {
        taken.add(candidate.toLowerCase());
        return candidate;
      }
    }
  });
}

/**
 * The first paste of a cut, in the knowledgebase it was cut from, puts the
 * originals back under their own ids. Every id must still be free; otherwise
 * the paste is a copy (never a mix of reused and new ids).
 */
export function decidePasteMode({ payload, cutRecord, kbSlug, hasEntity, hasEdge }) {
  if (!cutRecord || cutRecord.consumed || cutRecord.payloadId !== payload.id) return 'copy';
  if (!kbSlug || cutRecord.kbSlug !== kbSlug) return 'copy';
  if (payload.concepts.some(({ id }) => hasEntity(id))) return 'copy';
  if (payload.relations.some(({ id }) => hasEdge(id))) return 'copy';
  if ((cutRecord.boundaryRelations ?? []).some(({ id }) => hasEdge(id))) return 'copy';
  return 'restore';
}

function coerceScalar(value, valueType) {
  switch (valueType) {
    case 'integer': {
      const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
      return typeof number === 'number' && Number.isInteger(number) ? number : undefined;
    }
    case 'double': {
      const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
      return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
    }
    case 'boolean':
      if (typeof value === 'boolean') return value;
      if (value === 'true') return true;
      if (value === 'false') return false;
      return undefined;
    case 'datetime':
      return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : undefined;
    default:
      if (typeof value === 'string') return value;
      if (typeof value === 'number' || typeof value === 'boolean') return String(value);
      return undefined;
  }
}

/**
 * Fit one value to an attribute definition, or return undefined to drop it.
 * @param {{value_type?: string, multi_valued?: boolean, options?: string[]}} definition
 * @param {boolean} checkOptions
 */
function coerceAttribute(value, definition, checkOptions) {
  if (value === null || value === undefined) return undefined;
  const options = checkOptions && Array.isArray(definition.options) ? new Set(definition.options) : null;
  const fits = (item) => {
    const coerced = coerceScalar(item, definition.value_type);
    return coerced !== undefined && (!options || options.has(coerced)) ? coerced : undefined;
  };
  if (definition.multi_valued) {
    const items = Array.isArray(value) ? value : [value];
    return items.map(fits).filter((item) => item !== undefined);
  }
  if (Array.isArray(value)) return value.length === 1 ? fits(value[0]) : undefined;
  return fits(value);
}

function projectConcept(concept, { schema, graphSubset, trusted, notices }) {
  let typeName = concept.type_name;
  let typeDefinition = schema?.concept_types?.find((type) => type.type_name === typeName) ?? null;
  if (!typeDefinition && typeName !== UNIDENTIFIED_TYPE) {
    notices.missingConceptTypes.set(typeName, (notices.missingConceptTypes.get(typeName) ?? 0) + 1);
  }
  if (!typeDefinition) {
    typeName = UNIDENTIFIED_TYPE;
    typeDefinition = null;
  }

  const attributes = {};
  if (typeDefinition) {
    const definitions = new Map((typeDefinition.attributes ?? []).map((definition) => [definition.name, definition]));
    for (const [name, value] of Object.entries(concept.attributes)) {
      const definition = definitions.get(name);
      if (!definition) {
        notices.droppedFields.add(name);
        continue;
      }
      const isSubsetField = graphSubset?.fieldName === name;
      const coerced = coerceAttribute(value, definition, !(trusted && isSubsetField));
      if (coerced !== undefined) attributes[name] = coerced;
    }
    const subsetField = graphSubset?.fieldName;
    if (!trusted && subsetField && definitions.has(subsetField)) {
      const current = attributes[subsetField];
      const empty = current === undefined || (Array.isArray(current) && current.length === 0);
      if (empty) {
        const assigned = graphSubset.assignedValues ?? [];
        attributes[subsetField] = assigned.length === 1 ? [assigned[0]] : [];
      }
    }
  }
  return { typeName, attributes };
}

function projectRelation(relation, { schema, notices }) {
  const arrowTypes = schema?.arrow_types ?? [];
  let definition = arrowTypes.find((type) => type.type_name === relation.type_name) ?? null;
  if (!definition) {
    if (arrowTypes.length !== 1) {
      notices.droppedRelations += 1;
      return null;
    }
    // Untyped (legacy) relations simply take the default; nothing was lost.
    if (relation.type_name) notices.missingRelationTypes.add(relation.type_name);
    definition = arrowTypes[0];
  }
  const definitions = new Map((definition.attributes ?? []).map((attribute) => [attribute.name, attribute]));
  const attributes = {};
  for (const [name, value] of Object.entries(relation.attributes)) {
    const attribute = definitions.get(name);
    if (!attribute) {
      notices.droppedFields.add(name);
      continue;
    }
    const coerced = coerceAttribute(value, attribute, true);
    if (coerced !== undefined) attributes[name] = coerced;
  }
  return {
    type_name: definition.type_name,
    label_forward: relation.label_forward,
    label_backward: relation.label_backward,
    flipped_direction: relation.flipped_direction,
    description: relation.description,
    ...attributes,
  };
}

/**
 * Point wiki links between pasted concepts at the pasted copies, by id and
 * by title (the title is what survives in TypeDB). Links to other concepts
 * keep their id when it exists in the target, otherwise fall back to title.
 *
 * @param {object} state serialized editor state (not mutated)
 * @param {{idMap: Map<string,string>, titleByPayloadId: Map<string,string>, targetExists: (id: string) => boolean}} options
 */
export function remapWikiLinks(state, { idMap, titleByPayloadId, targetExists }) {
  const remapped = structuredClone(state);
  forEachSerializedNode(remapped, (node) => {
    if (node.type !== 'wiki-link' || node.targetId == null) return;
    const targetId = String(node.targetId);
    if (!idMap.has(targetId)) {
      if (!targetExists(targetId)) node.targetId = null;
      return;
    }
    const oldTarget = node.target;
    const newTitle = titleByPayloadId.get(targetId) ?? oldTarget;
    node.targetId = idMap.get(targetId);
    node.target = newTitle;
    if (!node.displayText || node.displayText === oldTarget) {
      node.displayText = null;
      const firstChild = node.children?.[0];
      if (firstChild?.type === 'text') firstChild.text = newTitle;
    }
  });
  return remapped;
}

/**
 * @param {object} input
 * @param {object} input.payload validated clipboard payload
 * @param {'copy'|'restore'} input.mode
 * @param {object} input.schema target knowledgebase schema
 * @param {{fieldName: string|null, assignedValues: string[]}} input.graphSubset
 * @param {Iterable<object>} input.existingEntities every entity record in the target
 * @param {{x:number, y:number}} input.topLeft flow position of the fragment's top-left
 * @param {() => string} [input.createId]
 * @param {object[]} [input.boundaryRelations] restore only: relations to concepts outside the cut
 */
export function planGraphPaste({
  payload,
  mode,
  schema,
  graphSubset,
  existingEntities,
  topLeft,
  createId = () => crypto.randomUUID(),
  boundaryRelations = [],
}) {
  const restore = mode === 'restore';
  const notices = {
    missingConceptTypes: new Map(),
    droppedFields: new Set(),
    missingRelationTypes: new Set(),
    droppedRelations: 0,
  };

  const existingIds = new Set();
  const existingTitles = [];
  for (const entity of existingEntities) {
    if (!entity || entity.concept_uuid == null) continue;
    existingIds.add(String(entity.concept_uuid));
    if (typeof entity.label === 'string') existingTitles.push(entity.label);
  }

  const idMap = new Map(payload.concepts.map(({ id }) => [id, restore ? id : createId()]));
  const labels = payload.concepts.map(({ label }) => label);
  const titles = restore ? labels : assignUniqueTitles(labels, existingTitles);
  const titleByPayloadId = new Map(payload.concepts.map(({ id }, index) => [id, titles[index]]));

  const entities = [];
  const wikis = [];
  payload.concepts.forEach((concept, index) => {
    const conceptId = idMap.get(concept.id);
    const { typeName, attributes } = projectConcept(concept, { schema, graphSubset, trusted: restore, notices });
    entities.push({
      concept_uuid: conceptId,
      type_name: typeName,
      label: titles[index],
      description: concept.description,
      position_x: topLeft.x + concept.x,
      position_y: topLeft.y + concept.y,
      has_wiki: concept.wiki ? concept.has_wiki : false,
      is_unplaced: false,
      ...attributes,
    });
    if (concept.wiki) {
      wikis.push({
        conceptId,
        keepExistingRoot: restore,
        state: remapWikiLinks(concept.wiki, {
          idMap,
          titleByPayloadId,
          targetExists: (id) => existingIds.has(id),
        }),
      });
    }
  });

  const edges = [];
  const addEdge = (relation, sourceId, targetId) => {
    const projected = projectRelation(relation, { schema, notices });
    if (!projected) return;
    edges.push({
      arrow_uuid: restore ? relation.id : createId(),
      type_name: projected.type_name,
      source_concept_uuid: sourceId,
      target_concept_uuid: targetId,
      ...projected,
    });
  };
  for (const relation of payload.relations) {
    addEdge(relation, idMap.get(relation.source), idMap.get(relation.target));
  }
  if (restore) {
    for (const relation of boundaryRelations) {
      const source = idMap.get(relation.source) ?? (existingIds.has(relation.source) ? relation.source : null);
      const target = idMap.get(relation.target) ?? (existingIds.has(relation.target) ? relation.target : null);
      if (source && target && source !== target) addEdge(relation, source, target);
    }
  }

  return {
    mode,
    entities,
    edges,
    wikis,
    idMap,
    conceptIds: entities.map(({ concept_uuid: id }) => id),
    edgeIds: edges.map(({ arrow_uuid: id }) => id),
    bounds: { x: topLeft.x, y: topLeft.y, width: payload.size.width, height: payload.size.height },
    notices: {
      missingConceptTypes: [...notices.missingConceptTypes].map(([typeName, count]) => ({ typeName, count })),
      droppedFields: [...notices.droppedFields],
      missingRelationTypes: [...notices.missingRelationTypes],
      droppedRelations: notices.droppedRelations,
    },
  };
}

/** Top-left that centres a fragment on `anchor`, shifted for repeated pastes. */
export function fragmentTopLeftForAnchor({ size, anchor, cascadeIndex = 0, zoom = 1 }) {
  const offset = (cascadeIndex * PASTE_CASCADE_PX) / zoom;
  return {
    x: anchor.x - size.width / 2 + offset,
    y: anchor.y - size.height / 2 + offset,
  };
}

/**
 * Viewport that reveals pasted bounds, or null when they are already fully
 * visible. Pans to centre them and zooms out only as far as needed.
 *
 * @param {object} input
 * @param {{x:number,y:number,width:number,height:number}} input.bounds flow coordinates
 * @param {{x:number,y:number,zoom:number}} input.viewport
 * @param {{left:number,top:number,right:number,bottom:number}} input.area visible graph area, screen coordinates of the flow pane
 */
export function getRevealViewport({ bounds, viewport, area, padding = 40, minZoom = 0 }) {
  const left = bounds.x * viewport.zoom + viewport.x;
  const top = bounds.y * viewport.zoom + viewport.y;
  const right = (bounds.x + bounds.width) * viewport.zoom + viewport.x;
  const bottom = (bounds.y + bounds.height) * viewport.zoom + viewport.y;
  if (left >= area.left && right <= area.right && top >= area.top && bottom <= area.bottom) return null;

  const availableWidth = Math.max(1, area.right - area.left - 2 * padding);
  const availableHeight = Math.max(1, area.bottom - area.top - 2 * padding);
  const fitZoom = Math.min(
    bounds.width > 0 ? availableWidth / bounds.width : Infinity,
    bounds.height > 0 ? availableHeight / bounds.height : Infinity,
  );
  const zoom = Math.max(minZoom, Math.min(viewport.zoom, fitZoom));
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  return {
    x: (area.left + area.right) / 2 - centerX * zoom,
    y: (area.top + area.bottom) / 2 - centerY * zoom,
    zoom,
  };
}

/**
 * One line for a lossy paste, or null when nothing was left out.
 * @param {ReturnType<typeof planGraphPaste>['notices']} notices
 */
export function formatPasteNotice(notices, pastedCount) {
  const parts = [];
  if (notices.missingConceptTypes.length > 0) {
    const names = notices.missingConceptTypes.map(({ typeName }) => typeName);
    const count = notices.missingConceptTypes.reduce((sum, item) => sum + item.count, 0);
    parts.push(`${plural(names.length, 'type')} ${quoteList(names)} (${count} ${plural(count, 'concept')} ${count === 1 ? 'is' : 'are'} now unidentified)`);
  }
  if (notices.droppedFields.length > 0) {
    parts.push(`${plural(notices.droppedFields.length, 'field')} ${quoteList(notices.droppedFields)}`);
  }
  if (notices.missingRelationTypes.length > 0) {
    parts.push(`${plural(notices.missingRelationTypes.length, 'relation type')} ${quoteList(notices.missingRelationTypes)}`);
  }
  if (notices.droppedRelations > 0) {
    parts.push(`${notices.droppedRelations} ${plural(notices.droppedRelations, 'relation')}`);
  }
  if (parts.length === 0) return null;
  return `Pasted ${pastedCount} ${plural(pastedCount, 'concept')}. Left out because this knowledgebase doesn't have them: ${parts.join('; ')}.`;
}

export function formatPasteCapacityMessage(conceptCount, relationCount) {
  const what = relationCount > 0
    ? `${conceptCount} ${plural(conceptCount, 'concept')} and ${relationCount} ${plural(relationCount, 'relation')}`
    : `${conceptCount} ${plural(conceptCount, 'concept')}`;
  return `Pasting ${what} would exceed this knowledgebase's limit of ${MAX_GRAPH_RECORDS.toLocaleString('en-US')} nodes and edges combined. Nothing was pasted.`;
}
