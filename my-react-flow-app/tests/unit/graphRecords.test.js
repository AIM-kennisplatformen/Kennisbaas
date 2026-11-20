import { test } from 'vitest';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import * as Y from 'yjs';
import { createEntityRecord, createEdgeRecord, readGraphRecord, setGraphField, setGraphPosition, replaceGraphType, getChangedRecordIds, getTransactionRecordIds, getEntityIds, entityIdsChanged, validateGraphSchema } from '../../src/yjs/graphRecords.js';

const schema = {
  concept_types: [
    { type_name: 'musician', attributes: [{ name: 'birth_year', value_type: 'integer', required: false, multi_valued: false }] },
    { type_name: 'band', attributes: [{ name: 'formed_year', value_type: 'integer', required: false, multi_valued: false }] },
  ],
  arrow_types: [{ type_name: 'generic_arrow', attributes: [
    { name: 'label_forward', value_type: 'string', required: true, persisted_required: true, multi_valued: false },
    { name: 'label_backward', value_type: 'string', required: true, persisted_required: true, multi_valued: false },
    { name: 'description', value_type: 'string', required: false, persisted_required: true, multi_valued: false },
    { name: 'flipped_direction', value_type: 'boolean', required: false, persisted_required: false, multi_valued: false },
  ] }],
  base_attributes: [
    { name: 'concept_uuid', value_type: 'string', required: true },
    { name: 'label', value_type: 'string', required: true },
    { name: 'description', value_type: 'string', required: false },
    { name: 'position_x', value_type: 'double', required: true },
    { name: 'position_y', value_type: 'double', required: true },
  ],
};

test('edge description cannot be cleared when persistence requires it despite optional UI completion', () => {
  const doc = graph();
  try {
    const edge = doc.getMap('edges').get('e');
    assert.equal(setGraphField(edge, 'description', 'Persisted description', schema), true);
    const updates = [];
    doc.on('update', (update) => updates.push(update));
    assert.equal(setGraphField(edge, 'description', null, schema), false);
    assert.equal(readGraphRecord(edge).description, 'Persisted description');
    assert.equal(updates.length, 0);
    assert.equal(schema.arrow_types[0].attributes[2].required, false);
  } finally { doc.destroy(); }
});

test('schema validation rejects arrow descriptors without explicit persisted requiredness', () => {
  const missingMetadata = {
    ...schema,
    arrow_types: [{ type_name: 'generic_arrow', attributes: [
      { name: 'description', value_type: 'string', required: false, multi_valued: false },
    ] }],
  };
  assert.throws(() => validateGraphSchema(missingMetadata), /metadata/);
});

function graph() {
  const doc = new Y.Doc();
  doc.getMap('entities').set('n', createEntityRecord({ concept_uuid: 'n', type_name: 'musician', label: 'Miles', birth_year: 1926 }, schema));
  doc.getMap('edges').set('e', createEdgeRecord({ arrow_uuid: 'e', type_name: 'generic_arrow', source_concept_uuid: 'n', target_concept_uuid: 'other', label_forward: 'plays' }, schema));
  return doc;
}

function fork(doc) {
  const replica = new Y.Doc();
  Y.applyUpdate(replica, Y.encodeStateAsUpdate(doc));
  return replica;
}

function merge(left, right) {
  const leftUpdate = Y.encodeStateAsUpdate(left);
  const rightUpdate = Y.encodeStateAsUpdate(right);
  Y.applyUpdate(left, rightUpdate);
  Y.applyUpdate(right, leftUpdate);
}

test('independent node and edge fields survive replica merge without replacing their records', () => {
  const left = graph();
  const right = fork(left);
  try {
    const node = left.getMap('entities').get('n');
    const edge = left.getMap('edges').get('e');
    assert.equal(setGraphField(node, 'label', 'Miles Davis', schema), true);
    assert.equal(setGraphField(right.getMap('entities').get('n'), 'birth_year', 1927, schema), true);
    assert.equal(setGraphField(edge, 'label_forward', 'performs', schema), true);
    assert.equal(setGraphField(right.getMap('edges').get('e'), 'description', 'Independent description', schema), true);
    merge(left, right);
    assert.equal(left.getMap('entities').get('n'), node);
    assert.equal(left.getMap('edges').get('e'), edge);
    assert.equal(readGraphRecord(node).label, 'Miles Davis');
    assert.equal(readGraphRecord(node).birth_year, 1927);
    assert.equal(readGraphRecord(edge).label_forward, 'performs');
    assert.equal(readGraphRecord(edge).description, 'Independent description');
    assert.deepEqual(readGraphRecord(right.getMap('entities').get('n')), readGraphRecord(node));
    assert.deepEqual(readGraphRecord(right.getMap('edges').get('e')), readGraphRecord(edge));
  } finally { left.destroy(); right.destroy(); }
});

test('type replacement preserves concurrent common fields and fences the original A scope after A-B-A', () => {
  const left = graph();
  const right = fork(left);
  try {
    const node = left.getMap('entities').get('n');
    const oldScope = node.get('typed');
    const remoteNode = right.getMap('entities').get('n');
    const remoteOldScope = remoteNode.get('typed');
    assert.equal(replaceGraphType(node, 'band', schema, { formed_year: 1959 }), true);
    assert.equal(readGraphRecord(node).type_name, 'band');
    assert.equal(readGraphRecord(node).formed_year, 1959);
    assert.equal(Object.hasOwn(readGraphRecord(node), 'birth_year'), false);
    assert.equal(replaceGraphType(node, 'musician', schema, { birth_year: 1930 }), true);
    assert.equal(readGraphRecord(node).type_name, 'musician');
    assert.notEqual(node.get('typed'), oldScope);
    assert.equal(setGraphField(node, 'birth_year', 2000, schema, { expectedTypedScope: oldScope }), false);
    assert.equal(setGraphField(remoteNode, 'birth_year', 1927, schema, { expectedTypedScope: remoteOldScope }), true);
    assert.equal(setGraphField(remoteNode, 'label', 'Concurrent label', schema), true);
    assert.equal(setGraphPosition(remoteNode, { x: 20, y: 30 }), true);
    merge(left, right);
    assert.equal(left.getMap('entities').get('n'), node);
    assert.equal(readGraphRecord(node).type_name, 'musician');
    assert.equal(readGraphRecord(node).birth_year, 1930);
    assert.equal(readGraphRecord(node).label, 'Concurrent label');
    assert.equal(readGraphRecord(node).position_x, 20);
    assert.equal(readGraphRecord(node).position_y, 30);
    assert.deepEqual(readGraphRecord(remoteNode), readGraphRecord(node));
    assert.equal(setGraphField(remoteNode, 'birth_year', 2001, schema, { expectedTypedScope: remoteOldScope }), false);
  } finally { left.destroy(); right.destroy(); }
});

test('deep changes identify active records and root membership without reporting superseded scopes', () => {
  const doc = graph();
  try {
    const root = doc.getMap('entities');
    const node = root.get('n');
    const batches = [];
    root.observeDeep((events) => batches.push(events));
    setGraphField(node, 'birth_year', 1927, schema);
    const originalScopeEvents = batches[0];
    assert.deepEqual([...getChangedRecordIds(originalScopeEvents, root)], ['n']);
    replaceGraphType(node, 'band', schema, { formed_year: 1959 });
    assert.deepEqual([...getChangedRecordIds(originalScopeEvents, root)], []);
    assert.deepEqual([...getChangedRecordIds(batches[1], root)], ['n']);
    doc.transact(() => {
      setGraphField(node, 'label', 'Active edit', schema);
      root.set('new', createEntityRecord({ concept_uuid: 'new', type_name: 'musician', label: 'New' }, schema));
    });
    assert.deepEqual(new Set(getChangedRecordIds(batches[2], root)), new Set(['n', 'new']));
    root.delete('n');
    assert.deepEqual([...getChangedRecordIds(batches[3], root)], ['n']);
    assert.deepEqual([...getChangedRecordIds(batches[1], root)], []);
  } finally { doc.destroy(); }
});

test('same-field edits converge and concurrent positions remain complete pairs', () => {
  const left = graph();
  const right = fork(left);
  try {
    const node = left.getMap('entities').get('n');
    const remote = right.getMap('entities').get('n');
    setGraphField(node, 'label', 'Left label', schema);
    setGraphField(remote, 'label', 'Right label', schema);
    setGraphPosition(node, { x: 10, y: 11 });
    setGraphPosition(remote, { x: 20, y: 21 });
    merge(left, right);
    const result = readGraphRecord(node);
    assert.ok(result.label === 'Left label' || result.label === 'Right label');
    assert.ok((result.position_x === 10 && result.position_y === 11)
      || (result.position_x === 20 && result.position_y === 21));
    assert.deepEqual(readGraphRecord(remote), result);
  } finally { left.destroy(); right.destroy(); }
});

test('parent deletion wins child edits and deleted setters never recreate the record', () => {
  const left = graph();
  const right = fork(left);
  try {
    const node = left.getMap('entities').get('n');
    const edge = left.getMap('edges').get('e');
    left.getMap('entities').delete('n');
    left.getMap('edges').delete('e');
    setGraphField(right.getMap('entities').get('n'), 'birth_year', 2000, schema);
    setGraphField(right.getMap('edges').get('e'), 'label_forward', 'Edited', schema);
    merge(left, right);
    assert.equal(left.getMap('entities').has('n'), false);
    assert.equal(right.getMap('entities').has('n'), false);
    assert.equal(left.getMap('edges').has('e'), false);
    assert.equal(right.getMap('edges').has('e'), false);
    assert.equal(setGraphField(node, 'label', 'Resurrect', schema), false);
    assert.equal(setGraphField(edge, 'label_forward', 'Resurrect', schema), false);
    assert.equal(setGraphPosition(node, { x: 1, y: 2 }), false);
    assert.equal(replaceGraphType(node, 'band', schema), false);
    assert.equal(setGraphField(undefined, 'label', 'Missing', schema), false);
  } finally { left.destroy(); right.destroy(); }
});

test('optional scalar clears remove the field and required or invalid field operations are rejected without updates', () => {
  const doc = graph();
  try {
    const node = doc.getMap('entities').get('n');
    assert.equal(setGraphField(node, 'birth_year', null, schema), true);
    assert.equal(Object.hasOwn(readGraphRecord(node), 'birth_year'), false);
    const updates = [];
    doc.on('update', (update) => updates.push(update));
    assert.equal(setGraphField(node, 'birth_year', null, schema), true);
    assert.equal(setGraphField(node, 'label', 'Miles', schema), true);
    assert.equal(setGraphPosition(node, { x: 0, y: 0 }), true);
    assert.equal(setGraphField(node, 'label', null, schema), false);
    assert.equal(setGraphField(node, 'concept_uuid', 'changed', schema), false);
    assert.equal(setGraphField(node, 'type_name', 'band', schema), false);
    assert.equal(setGraphField(node, 'created_at', '2026-01-01', schema), false);
    assert.equal(setGraphField(node, 'has_wiki', true, schema), false);
    assert.equal(setGraphField(node, 'position_x', 3, schema), false);
    assert.equal(setGraphField(node, 'unknown', 'value', schema), false);
    assert.equal(setGraphField(node, 'birth_year', '1926', schema), false);
    assert.equal(setGraphField(node, 'birth_year', NaN, schema), false);
    assert.equal(setGraphPosition(node, { x: Infinity, y: 2 }), false);
    assert.equal(setGraphPosition(node, { x: 1 }), false);
    assert.equal(setGraphPosition(doc.getMap('edges').get('e'), { x: 1, y: 2 }), false);
    assert.equal(updates.length, 0);
  } finally { doc.destroy(); }
});

const listSchema = {
  ...schema,
  concept_types: [{ type_name: 'song', attributes: [
    { name: 'composers', value_type: 'string', required: false, multi_valued: true },
    { name: 'catalogue_codes', value_type: 'string', required: true, multi_valued: true },
  ] }],
};

test('lists replace prior members and order, optional clears are empty lists, and inputs and snapshots stay isolated', () => {
  const doc = new Y.Doc();
  const input = ['Miles', 'Bill', 'John'];
  doc.getMap('entities').set('n', createEntityRecord({ concept_uuid: 'n', type_name: 'song', label: 'So What', composers: input, catalogue_codes: ['KOB-1'], created_at: '2026-01-01' }, listSchema));
  try {
    const node = doc.getMap('entities').get('n');
    input.push('Not inserted');
    const snapshot = readGraphRecord(node);
    snapshot.composers.push('Not stored');
    assert.deepEqual(readGraphRecord(node).composers, ['Miles', 'Bill', 'John']);
    assert.equal(snapshot.created_at, '2026-01-01');
    const replacement = ['John', 'Miles'];
    assert.equal(setGraphField(node, 'composers', replacement, listSchema), true);
    replacement.push('Not inserted either');
    assert.deepEqual(readGraphRecord(node).composers, ['John', 'Miles']);
    const replacedSnapshot = readGraphRecord(node);
    replacedSnapshot.composers.reverse();
    assert.deepEqual(readGraphRecord(node).composers, ['John', 'Miles']);
    assert.deepEqual(snapshot.composers, ['Miles', 'Bill', 'John', 'Not stored']);
    assert.equal(setGraphField(node, 'composers', null, listSchema), false);
    assert.deepEqual(readGraphRecord(node).composers, ['John', 'Miles']);
    assert.equal(setGraphField(node, 'composers', [], listSchema), true);
    assert.deepEqual(readGraphRecord(node).composers, []);
    const beforeRejection = readGraphRecord(node);
    assert.equal(setGraphField(node, 'catalogue_codes', null, listSchema), false);
    assert.deepEqual(readGraphRecord(node), beforeRejection);
    assert.equal(setGraphField(node, 'catalogue_codes', [], listSchema), false);
    assert.deepEqual(readGraphRecord(node), beforeRejection);
    const updates = [];
    doc.on('update', (update) => updates.push(update));
    assert.equal(setGraphField(node, 'composers', [], listSchema), true);
    assert.equal(updates.length, 0);
  } finally { doc.destroy(); }
});

test('concurrent list replacements converge to one whole submitted list without union or interleaving', () => {
  const left = new Y.Doc();
  left.getMap('entities').set('n', createEntityRecord({ concept_uuid: 'n', type_name: 'song', label: 'So What', composers: ['Miles', 'Bill', 'John'], catalogue_codes: ['KOB-1'] }, listSchema));
  const right = fork(left);
  try {
    const node = left.getMap('entities').get('n');
    const remote = right.getMap('entities').get('n');
    const leftValues = ['Bill', 'Miles'];
    const rightValues = ['John', 'Gil'];
    assert.equal(setGraphField(node, 'composers', leftValues, listSchema), true);
    assert.equal(setGraphField(remote, 'composers', rightValues, listSchema), true);
    assert.deepEqual(readGraphRecord(node).composers, leftValues);
    assert.deepEqual(readGraphRecord(remote).composers, rightValues);
    merge(left, right);
    const result = readGraphRecord(node).composers;
    assert.ok(isDeepStrictEqual(result, leftValues) || isDeepStrictEqual(result, rightValues));
    assert.deepEqual(readGraphRecord(remote).composers, result);
  } finally { left.destroy(); right.destroy(); }
});

test('hydration rejects unknown non-null fields and missing structural metadata but omits recovered source tombstones', () => {
  const flat = { concept_uuid: 'n', type_name: 'band', label: 'Band', birth_year: null, formed_year: 1959, wiki_content: 'Separate wiki' };
  assert.throws(() => createEntityRecord({ ...flat, birth_year: 1926 }, schema), /Unknown graph field/);
  assert.throws(() => createEntityRecord(flat, null), /schema catalogue/);
  assert.throws(() => createEntityRecord({ ...flat, type_name: 'missing' }, schema), /Unknown graph type/);
  assert.throws(() => createEntityRecord({ ...flat, formed_year: '1959' }, schema), /Invalid graph field/);
  assert.throws(() => createEntityRecord(flat, { ...schema, concept_types: [{ type_name: 'band', attributes: [{ name: 'formed_year', value_type: 'integer', required: false }] }] }), /metadata/);
  assert.throws(() => readGraphRecord(flat), /Y.Map/);
  const doc = new Y.Doc();
  try {
    doc.getMap('entities').set('n', createEntityRecord(flat, schema));
    const snapshot = readGraphRecord(doc.getMap('entities').get('n'));
    assert.equal(snapshot.formed_year, 1959);
    assert.equal(Object.hasOwn(snapshot, 'birth_year'), false);
    assert.equal(Object.hasOwn(snapshot, 'wiki_content'), false);
    assert.equal(readGraphRecord(null), null);
    assert.equal(readGraphRecord(undefined), null);
  } finally { doc.destroy(); }
});

test('type replacement retains only compatible typed attributes and rejects missing required values atomically', () => {
  const typeSchema = {
    ...schema,
    concept_types: [
      { type_name: 'source', attributes: [
        { name: 'shared', value_type: 'string', required: false, multi_valued: false },
        { name: 'changed', value_type: 'string', required: false, multi_valued: false },
        { name: 'source_only', value_type: 'integer', required: false, multi_valued: false },
      ] },
      { type_name: 'target', attributes: [
        { name: 'shared', value_type: 'string', required: false, multi_valued: false },
        { name: 'changed', value_type: 'integer', required: false, multi_valued: false },
        { name: 'required_code', value_type: 'string', required: true, multi_valued: false },
      ] },
    ],
  };
  const doc = new Y.Doc();
  doc.getMap('entities').set('n', createEntityRecord({ concept_uuid: 'n', type_name: 'source', label: 'Original', shared: 'Keep', changed: 'Incompatible', source_only: 9 }, typeSchema));
  try {
    const node = doc.getMap('entities').get('n');
    const original = node.get('typed');
    const before = readGraphRecord(node);
    const updates = [];
    doc.on('update', (update) => updates.push(update));
    assert.equal(replaceGraphType(node, 'target', typeSchema), false);
    assert.deepEqual(readGraphRecord(node), before);
    assert.equal(doc.getMap('entities').get('n'), node);
    assert.equal(node.get('typed'), original);
    assert.equal(updates.length, 0);
    assert.equal(replaceGraphType(node, 'target', typeSchema, { required_code: 'R', unknown: 3 }), false);
    assert.equal(node.get('typed'), original);
    assert.deepEqual(readGraphRecord(node), before);
    assert.equal(doc.getMap('entities').get('n'), node);
    assert.equal(updates.length, 0);
    assert.equal(replaceGraphType(node, 'target', typeSchema, { required_code: 'R' }), true);
    assert.notEqual(node.get('typed'), original);
    const result = readGraphRecord(node);
    assert.equal(result.type_name, 'target');
    assert.equal(result.shared, 'Keep');
    assert.equal(result.required_code, 'R');
    assert.equal(Object.hasOwn(result, 'changed'), false);
    assert.equal(Object.hasOwn(result, 'source_only'), false);
    assert.equal(result.label, 'Original');
    assert.equal(setGraphField(node, 'required_code', null, typeSchema), false);
  } finally { doc.destroy(); }
});

test('edge typed edits merge independently and type replacement preserves endpoints and common edits', () => {
  const edgeSchema = {
    ...schema,
    arrow_types: [
      { type_name: 'generic_arrow', attributes: [...schema.arrow_types[0].attributes, { name: 'weight', value_type: 'double', required: false, persisted_required: false, multi_valued: false }] },
      { type_name: 'other_arrow', attributes: [...schema.arrow_types[0].attributes, { name: 'reason', value_type: 'string', required: false, persisted_required: false, multi_valued: false }] },
    ],
  };
  const left = new Y.Doc();
  left.getMap('edges').set('e', createEdgeRecord({ arrow_uuid: 'e', type_name: 'generic_arrow', source_concept_uuid: 'n', target_concept_uuid: 'other', label_forward: 'Before', weight: 1 }, edgeSchema));
  const right = fork(left);
  try {
    const edge = left.getMap('edges').get('e');
    const remote = right.getMap('edges').get('e');
    setGraphField(edge, 'weight', 2, edgeSchema);
    setGraphField(remote, 'label_backward', 'Independent', edgeSchema);
    merge(left, right);
    assert.equal(readGraphRecord(edge).weight, 2);
    assert.equal(readGraphRecord(edge).label_backward, 'Independent');
    const oldScope = remote.get('typed');
    assert.equal(replaceGraphType(edge, 'other_arrow', edgeSchema, { reason: 'New scope' }), true);
    assert.equal(readGraphRecord(edge).type_name, 'other_arrow');
    setGraphField(remote, 'weight', 3, edgeSchema, { expectedTypedScope: oldScope });
    setGraphField(remote, 'flipped_direction', true, edgeSchema);
    merge(left, right);
    const result = readGraphRecord(edge);
    assert.equal(result.type_name, 'other_arrow');
    assert.equal(result.reason, 'New scope');
    assert.equal(Object.hasOwn(result, 'weight'), false);
    assert.equal(result.source_concept_uuid, 'n');
    assert.equal(result.target_concept_uuid, 'other');
    assert.equal(result.flipped_direction, true);
    assert.equal(result.label_backward, 'Independent');
    assert.deepEqual(readGraphRecord(remote), result);
  } finally { left.destroy(); right.destroy(); }
});

const entity = (id) => createEntityRecord({ concept_uuid: id, type_name: 'musician', label: id }, schema);

test('entity ID list derives from the entities map after concurrent create and delete', () => {
  const left = graph();
  left.getMap('entities').set('keep', entity('keep'));
  const right = fork(left);
  try {
    left.transact(() => {
      left.getMap('entities').set('left-new', entity('left-new'));
      left.getMap('entities').set('both-new', entity('both-new'));
      left.getMap('entities').delete('n');
    });
    right.transact(() => {
      right.getMap('entities').set('right-new', entity('right-new'));
      right.getMap('entities').set('both-new', entity('both-new'));
      right.getMap('entities').delete('n');
      right.getMap('entities').delete('keep');
    });
    merge(left, right);
    for (const doc of [left, right]) {
      const entities = doc.getMap('entities');
      const ids = getEntityIds(entities);
      assert.deepEqual([...ids].sort(), ['both-new', 'left-new', 'right-new']);
      assert.equal(new Set(ids).size, ids.length);
      assert.ok(ids.every((id) => entities.has(id)));
    }
    assert.deepEqual(getEntityIds(left.getMap('entities')).sort(), getEntityIds(right.getMap('entities')).sort());
  } finally { left.destroy(); right.destroy(); }
});

test('entity ID membership events fire for added or removed entities and not for field edits', () => {
  const doc = graph();
  const entities = doc.getMap('entities');
  const observed = [];
  entities.observeDeep((events) => observed.push(entityIdsChanged(events, entities)));
  try {
    setGraphField(entities.get('n'), 'label', 'Renamed', schema);
    setGraphPosition(entities.get('n'), { x: 1, y: 2 });
    assert.deepEqual(observed, [false, false]);
    entities.set('n', entity('n'));
    assert.deepEqual(observed, [false, false, false]);
    entities.set('m', entity('m'));
    entities.delete('m');
    doc.transact(() => { entities.set('p', entity('p')); entities.delete('p'); });
    assert.deepEqual(observed.slice(3), [true, true, false]);
    assert.deepEqual(getEntityIds(entities), ['n']);
  } finally { doc.destroy(); }
});

test('a document that still carries a legacy entityIds array loads and the array is ignored', () => {
  const legacy = graph();
  legacy.getArray('entityIds').push(['n', 'n', 'ghost']);
  const replica = fork(legacy);
  try {
    assert.deepEqual(getEntityIds(replica.getMap('entities')), ['n']);
    replica.getMap('entities').set('m', entity('m'));
    assert.deepEqual(getEntityIds(replica.getMap('entities')).sort(), ['m', 'n']);
  } finally { legacy.destroy(); replica.destroy(); }
});

test('transaction record IDs name the records a finished transaction touched, whatever the depth', () => {
  const doc = graph();
  const entities = doc.getMap('entities');
  entities.set('other', entity('other'));
  const touched = [];
  doc.on('afterTransaction', (transaction) => touched.push([...getTransactionRecordIds(transaction, entities)].sort()));
  try {
    entities.get('n').set('label', 'Renamed');
    entities.get('n').get('typed').set('birth_year', 1930);
    setGraphPosition(entities.get('n'), { x: 3, y: 4 });
    entities.delete('other');
    entities.set('added', entity('added'));
    doc.transact(() => {
      entities.get('n').set('label', 'Again');
      entities.delete('added');
    });
    assert.deepEqual(touched, [['n'], ['n'], ['n'], ['other'], ['added'], ['added', 'n']]);
    // The edges map is another root: its records are never reported for entities.
    doc.getMap('edges').get('e').set('label_forward', 'plays on');
    assert.deepEqual(touched.at(-1), []);
  } finally { doc.destroy(); }
});
