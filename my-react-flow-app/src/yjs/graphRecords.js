import * as Y from 'yjs';

const ENTITY_FIELDS = new Set(['concept_uuid', 'label', 'description', 'is_unplaced', 'has_wiki']);
const EDGE_FIELDS = new Set(['arrow_uuid', 'source_concept_uuid', 'target_concept_uuid', 'label_forward', 'label_backward', 'description', 'flipped_direction']);
const METADATA_FIELDS = new Set(['created_at', 'updated_at']);
const READ_ONLY_FIELDS = new Set(['concept_uuid', 'arrow_uuid', 'has_wiki', ...METADATA_FIELDS]);
const VALUE_TYPES = new Set(['string', 'integer', 'double', 'boolean', 'datetime']);

function validateCatalogue(schema) {
  if (!Array.isArray(schema?.concept_types) || !Array.isArray(schema?.arrow_types)
    || !Array.isArray(schema?.base_attributes)) {
    throw new TypeError('The full graph schema catalogue is required');
  }
  for (const field of ['concept_uuid', 'label', 'description', 'position_x', 'position_y']) {
    const attribute = schema.base_attributes.find((candidate) => candidate.name === field);
    if (!attribute || !VALUE_TYPES.has(attribute.value_type) || typeof attribute.required !== 'boolean') {
      throw new TypeError(`Incomplete graph attribute metadata: ${field}`);
    }
  }
}

function validateDefinition(type, kind) {
  if (typeof type?.type_name !== 'string' || !type.type_name || !Array.isArray(type.attributes)) {
    throw new TypeError('Incomplete graph type metadata');
  }
  for (const attribute of type.attributes) {
    if (typeof attribute?.name !== 'string' || !VALUE_TYPES.has(attribute.value_type)
      || typeof attribute.required !== 'boolean' || typeof attribute.multi_valued !== 'boolean'
      || (kind === 'edge' && typeof attribute.persisted_required !== 'boolean')) {
      throw new TypeError(`Incomplete graph attribute metadata: ${attribute?.name}`);
    }
  }
}

export function validateGraphSchema(schema) {
  validateCatalogue(schema);
  for (const type of schema.concept_types) validateDefinition(type, 'entity');
  for (const type of schema.arrow_types) validateDefinition(type, 'edge');
  return schema;
}

function definition(schema, kind, typeName) {
  validateCatalogue(schema);
  const type = schema[kind === 'entity' ? 'concept_types' : 'arrow_types']
    .find((candidate) => candidate.type_name === typeName);
  if (!type) throw new TypeError(`Unknown graph type: ${typeName}`);
  validateDefinition(type, kind);
  return type;
}

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneValue(item)]));
  }
  return value;
}

function sameValue(left, right) {
  if (Object.is(left, right)) return true;
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length
    && left.every((value, index) => sameValue(value, right[index]));
}

function validScalar(value, valueType) {
  switch (valueType) {
    case 'string': return typeof value === 'string';
    case 'integer': return Number.isSafeInteger(value);
    case 'double': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'datetime': return typeof value === 'string' && Number.isFinite(Date.parse(value));
    default: return false;
  }
}

function persistedRequired(attribute, kind) {
  return kind === 'edge' ? attribute.persisted_required : attribute.required;
}

function validValue(value, attribute, kind) {
  if (attribute.multi_valued) {
    return Array.isArray(value) && (!persistedRequired(attribute, kind) || value.length > 0)
      && value.every((item) => validScalar(item, attribute.value_type));
  }
  return validScalar(value, attribute.value_type);
}

function commonAttribute(schema, kind, type, field) {
  if (kind === 'entity') {
    if (field === 'is_unplaced' || field === 'has_wiki') {
      return { value_type: 'boolean', required: false, multi_valued: false };
    }
    return schema.base_attributes.find((attribute) => attribute.name === field);
  }
  if (field === 'arrow_uuid' || field === 'source_concept_uuid' || field === 'target_concept_uuid') {
    return { value_type: 'string', required: true, persisted_required: true, multi_valued: false };
  }
  return type.attributes.find((attribute) => attribute.name === field);
}

function buildRecord(flat, schema, kind) {
  if (!flat || typeof flat !== 'object' || Array.isArray(flat)) throw new TypeError('A flat graph record is required');
  const identity = kind === 'entity' ? 'concept_uuid' : 'arrow_uuid';
  if (flat[identity] == null) throw new TypeError(`Missing graph identity: ${identity}`);
  const typeName = flat.type_name ?? (kind === 'entity' ? 'unidentified_flying_concept' : undefined);
  const type = definition(schema, kind, typeName);
  const commonFields = kind === 'entity' ? ENTITY_FIELDS : EDGE_FIELDS;
  const normalized = kind === 'entity' ? {
    ...flat,
    concept_uuid: String(flat.concept_uuid),
    label: flat.label ?? '',
    is_unplaced: flat.is_unplaced ?? false,
    has_wiki: flat.has_wiki ?? false,
  } : {
    ...flat,
    arrow_uuid: String(flat.arrow_uuid),
    source_concept_uuid: String(flat.source_concept_uuid ?? ''),
    target_concept_uuid: String(flat.target_concept_uuid ?? ''),
    label_forward: flat.label_forward ?? '',
    label_backward: flat.label_backward ?? '',
    flipped_direction: flat.flipped_direction ?? false,
  };
  const common = [];
  const typed = [['type_name', typeName]];
  for (const [field, value] of Object.entries(normalized)) {
    if (field === 'type_name' || field === 'wiki_content'
      || (kind === 'entity' && (field === 'position_x' || field === 'position_y'))) continue;
    if (METADATA_FIELDS.has(field)) {
      common.push([field, cloneValue(value)]);
      continue;
    }
    const attribute = commonFields.has(field)
      ? commonAttribute(schema, kind, type, field)
      : type.attributes.find((candidate) => candidate.name === field);
    if (!attribute) {
      if (value == null) continue; // Recovered source-only tombstone.
      throw new TypeError(`Unknown graph field ${field} for ${typeName}`);
    }
    if (value == null) {
      if (persistedRequired(attribute, kind)) throw new TypeError(`Cannot clear required graph field: ${field}`);
      continue;
    }
    if (!validValue(value, attribute, kind)) throw new TypeError(`Invalid graph field: ${field}`);
    (commonFields.has(field) ? common : typed).push([field, cloneValue(value)]);
  }
  if (kind === 'entity') {
    const position = { x: Number(flat.position_x ?? 0), y: Number(flat.position_y ?? 0) };
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) throw new TypeError('Invalid graph position');
    common.push(['position', position]);
  }
  common.push(['typed', new Y.Map(typed)]);
  return new Y.Map(common);
}

export function createEntityRecord(flat, schema) {
  return buildRecord(flat, schema, 'entity');
}

export function createEdgeRecord(flat, schema) {
  return buildRecord(flat, schema, 'edge');
}

export function readGraphRecord(record) {
  if (record == null) return null;
  if (!(record instanceof Y.Map)) throw new TypeError('A nested graph Y.Map is required');
  const typed = record.get('typed');
  if (!(typed instanceof Y.Map)) throw new TypeError('The graph typed scope is missing');
  const snapshot = {};
  for (const [field, value] of record.entries()) {
    if (field === 'typed') continue;
    if (field === 'position') {
      snapshot.position_x = value.x;
      snapshot.position_y = value.y;
    } else snapshot[field] = cloneValue(value);
  }
  for (const [field, value] of typed.entries()) snapshot[field] = cloneValue(value);
  return snapshot;
}

function activeKind(record) {
  if (!(record instanceof Y.Map) || !(record.parent instanceof Y.Map)) return null;
  if (record.has('concept_uuid') && record.parent.get(record.get('concept_uuid')) === record) return 'entity';
  if (record.has('arrow_uuid') && record.parent.get(record.get('arrow_uuid')) === record) return 'edge';
  return null;
}

export function setGraphField(record, field, value, schema, options = {}) {
  const kind = activeKind(record);
  if (!kind || READ_ONLY_FIELDS.has(field) || field === 'type_name'
    || field === 'typed' || field === 'position' || field === 'position_x' || field === 'position_y') return false;
  const typed = record.get('typed');
  if (!(typed instanceof Y.Map)) return false;
  let type;
  try { type = definition(schema, kind, typed.get('type_name')); } catch { return false; }
  const common = (kind === 'entity' ? ENTITY_FIELDS : EDGE_FIELDS).has(field);
  if (!common && options.expectedTypedScope !== undefined && options.expectedTypedScope !== typed) return false;
  const attribute = common ? commonAttribute(schema, kind, type, field)
    : type.attributes.find((candidate) => candidate.name === field);
  if (!attribute) return false;
  const target = common ? record : typed;
  if (value == null) {
    if (persistedRequired(attribute, kind) || attribute.multi_valued) return false;
    if (target.has(field)) target.delete(field);
    return true;
  }
  if (!validValue(value, attribute, kind)) return false;
  if (!sameValue(target.get(field), value)) target.set(field, cloneValue(value));
  return true;
}

export function setGraphPosition(record, position) {
  if (activeKind(record) !== 'entity' || !position
    || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return false;
  const current = record.get('position');
  if (current?.x !== position.x || current?.y !== position.y) {
    record.set('position', { x: position.x, y: position.y });
  }
  return true;
}

export function replaceGraphType(record, typeName, schema, initialValues = {}) {
  const kind = activeKind(record);
  const current = kind && record.get('typed');
  if (!(current instanceof Y.Map) || !initialValues || typeof initialValues !== 'object'
    || Array.isArray(initialValues)) return false;
  let source;
  let target;
  try {
    source = definition(schema, kind, current.get('type_name'));
    target = definition(schema, kind, typeName);
  } catch { return false; }
  const commonFields = kind === 'entity' ? ENTITY_FIELDS : EDGE_FIELDS;
  const targetAttributes = target.attributes.filter((attribute) => !commonFields.has(attribute.name));
  for (const field of Object.keys(initialValues)) {
    if (!targetAttributes.some((attribute) => attribute.name === field)) return false;
  }
  const values = [['type_name', typeName]];
  for (const attribute of targetAttributes) {
    const previousAttribute = source.attributes.find((candidate) => candidate.name === attribute.name);
    const compatible = previousAttribute?.value_type === attribute.value_type
      && previousAttribute?.multi_valued === attribute.multi_valued;
    const value = Object.hasOwn(initialValues, attribute.name) ? initialValues[attribute.name]
      : compatible ? current.get(attribute.name) : undefined;
    if (value == null) {
      if (persistedRequired(attribute, kind)) return false;
      continue;
    }
    if (!validValue(value, attribute, kind)) return false;
    values.push([attribute.name, cloneValue(value)]);
  }
  record.set('typed', new Y.Map(values));
  return true;
}

export function getChangedRecordIds(events, rootMap) {
  const ids = new Set();
  for (const event of events) {
    if (event.target === rootMap) {
      for (const key of event.keysChanged) ids.add(String(key));
      continue;
    }
    const id = event.path[0];
    const record = rootMap.get(id);
    if (record instanceof Y.Map
      && (event.target === record || event.target === record.get('typed'))) ids.add(String(id));
  }
  return ids;
}

/**
 * IDs of the records of `rootMap` that a finished transaction touched: added,
 * removed, or edited anywhere inside the record. Unlike `getChangedRecordIds`
 * it needs no deep-observer events, so it also works outside an observer.
 */
export function getTransactionRecordIds(transaction, rootMap) {
  const ids = new Set();
  for (const [type, keys] of transaction.changed) {
    if (type === rootMap) {
      for (const key of keys) if (key !== null) ids.add(String(key));
      continue;
    }
    let record = type;
    while (record._item && record._item.parent !== rootMap) record = record._item.parent;
    if (record._item?.parent === rootMap && record._item.parentSub !== null) ids.add(String(record._item.parentSub));
  }
  return ids;
}

/** The entity IDs are exactly the keys of the `entities` map. */
export function getEntityIds(entitiesMap) {
  return Array.from(entitiesMap.keys(), String);
}

/** True when a deep-observer batch added or removed a key of the root map, not merely edited a record. */
export function entityIdsChanged(events, rootMap) {
  for (const event of events) {
    if (event.target !== rootMap) continue;
    for (const { action } of event.changes.keys.values()) {
      if (action !== 'update') return true;
    }
  }
  return false;
}
