import { describe, expect, it } from 'vitest';
import { applyNodeChanges } from '@xyflow/react';
import * as Y from 'yjs';
import { createEntityRecord, readGraphRecord } from '../../src/yjs/graphRecords';
import recordSchema from '../fixtures/musicSchema.json';
import { getStyleFromSchema, getSubtitleAttributesFromSchema } from '../../src/store/schemaAtom';
import { applyNodeDistances, createGraphProjection, getEdgeHandles } from '../../src/utils/graphProjection';
import { applyFlowNodeChanges, applyNodeSelection, restoreNodePositions } from '../../src/utils/flowNodeChanges';

const schema = {
  concept_types: [{
    type_name: 'concept',
    display: { bg_color: '#fafafa', color: '#123456', icon: 'Circle' },
    needed_attributes: ['summary'],
    attributes: [{ name: 'summary', label: 'Summary' }],
    subtitle_attributes: ['summary'],
  }],
};
const authoritySchema = {
  ...recordSchema,
  concept_types: [{
    type_name: 'concept',
    attributes: [{ name: 'summary', value_type: 'string', required: false, multi_valued: false }],
  }],
};
const getEntityStyle = (type) => getStyleFromSchema(schema, type);
const getSubtitleAttributes = (type) => getSubtitleAttributesFromSchema(schema, type);
const onSubtitleMeasured = () => {};
const unrestricted = { fieldName: null, assignedValues: [] };

function entity(id, x, y, fields = {}) {
  return { concept_uuid: id, type_name: 'concept', label: id.toUpperCase(), has_wiki: true,
    summary: `${id} subtitle`, position_x: x, position_y: y, ...fields };
}

function arrow(id, source, target, fields = {}) {
  return { arrow_uuid: id, source_concept_uuid: source, target_concept_uuid: target,
    label_forward: 'forward', label_backward: 'backward', flipped_direction: false, ...fields };
}

function sources(cache, entities, graphEdges, overrides = {}) {
  return cache.prepare({ entities, graphEdges, schema, schemaReady: true,
    graphSubset: unrestricted, getEntityStyle, getSubtitleAttributes, ...overrides });
}

function render(cache, input, currentNodes = [], selectedId = null) {
  const distances = cache.getDistances(input, selectedId);
  const projected = cache.projectNodes(input, currentNodes, onSubtitleMeasured);
  const nodes = applyNodeDistances(projected, distances);
  return { nodes, distances, edges: cache.projectEdges(input, nodes, distances, selectedId) };
}

function localDrag(nodes, id, position) {
  return applyNodeChanges([
    { type: 'position', id, position, dragging: true },
    { type: 'select', id, selected: true },
    { type: 'dimensions', id, dimensions: { width: 200, height: 95 } },
  ], nodes);
}

describe('canvas-scoped graph projection', () => {
  it('rolls back only rejected movement to current authority without losing measurements or selection', () => {
    const cache = createGraphProjection();
    const a = entity('a', 0, 0), b = entity('b', 300, 0), c = entity('c', 600, 0);
    const initial = sources(cache, [a, b, c], []);
    const first = render(cache, initial);
    const dragged = localDrag(localDrag(first.nodes, 'a', { x: 100, y: 100 }), 'b', { x: 400, y: 100 });
    const unrelatedDrag = localDrag(dragged, 'c', { x: 700, y: 100 });
    const document = new Y.Doc();
    try {
      const authority = document.getMap('entities');
      const currentA = { ...a, position_x: 90, position_y: 90 };
      document.transact(() => {
        for (const current of [currentA, b, c]) {
          authority.set(current.concept_uuid, createEntityRecord(current, authoritySchema));
        }
      });
      const restored = restoreNodePositions(unrelatedDrag, new Set(['a', 'b']), authority);
      expect(restored[0]).toMatchObject({ position: { x: 90, y: 90 }, dragging: false, selected: true, measured: { width: 200, height: 95 } });
      expect(restored[0].data).toBe(unrelatedDrag[0].data);
      expect(restored[1].position).toEqual({ x: 300, y: 0 });
      expect(restored[1].dragging).toBe(false);
      expect(restored[2]).toBe(unrelatedDrag[2]);
      const metadataEdit = sources(cache, [readGraphRecord(authority.get('a')), { ...b, label: 'Remote metadata' }, c], []);
      const next = render(cache, metadataEdit, restored);
      expect(next.nodes[1].position).toEqual({ x: 300, y: 0 });
      expect(next.nodes[1].data.label).toBe('Remote metadata');
      expect(next.nodes[2]).toBe(unrelatedDrag[2]);
    } finally {
      document.destroy();
    }
  });

  it('preserves untouched local drag, selection, measurement and distance references on a remote field edit', () => {
    const cache = createGraphProjection();
    const a = entity('a', 0, 0);
    const b = entity('b', 300, 0);
    const c = entity('c', 600, 0);
    const arrows = [arrow('ab', 'a', 'b'), arrow('bc', 'b', 'c')];
    const initial = sources(cache, [a, b, c], arrows);
    const first = render(cache, initial, [], 'a');
    const localNodes = localDrag(first.nodes, 'c', { x: 725, y: 40 });
    const edited = sources(cache, [a, { ...b, label: 'Remote B' }, c], arrows);
    const next = render(cache, edited, localNodes, 'a');

    expect(edited.subsetEntityIds).toBe(initial.subsetEntityIds);
    expect(edited.shownEntityIds).toBe(initial.shownEntityIds);
    expect(edited.topologyNodes).toBe(initial.topologyNodes);
    expect(edited.topologyEdges).toBe(initial.topologyEdges);
    expect(edited.normalizedGraphEdges).toBe(initial.normalizedGraphEdges);
    expect(next.distances).toBe(first.distances);
    expect(next.nodes[0]).toBe(localNodes[0]);
    expect(next.nodes[1].data.label).toBe('Remote B');
    expect(next.nodes[1].position).toBe(localNodes[1].position);
    expect(next.nodes[1].data.distance).toBe(1);
    expect(next.nodes[2]).toBe(localNodes[2]);
    expect(next.nodes[2].data).toBe(localNodes[2].data);
    expect(next.nodes[2]).toMatchObject({ dragging: true, selected: true,
      position: { x: 725, y: 40 }, measured: { width: 200, height: 95 }, data: { distance: 2 } });
    expect(cache.prepare({ entities: edited.shownEntities, graphEdges: arrows, schema, schemaReady: true,
      graphSubset: unrestricted, getEntityStyle, getSubtitleAttributes }).shownEntityIds)
      .toBe(initial.shownEntityIds);
  });

  it('applies only changed authoritative coordinates and retains node.data for a coordinate-only edit', () => {
    const cache = createGraphProjection();
    const a = entity('a', 0, 0);
    const b = entity('b', 300, 0);
    const arrows = [arrow('ab', 'a', 'b')];
    const initial = sources(cache, [a, b], arrows);
    const first = render(cache, initial, [], 'a');
    const localNodes = localDrag(first.nodes, 'b', { x: 410, y: 65 });
    const remote = sources(cache, [{ ...a, position_x: -50, position_y: 80 }, b], arrows);
    const next = render(cache, remote, localNodes, 'a');

    expect(next.nodes[0].position).toEqual({ x: -50, y: 80 });
    expect(next.nodes[0].data).toBe(first.nodes[0].data);
    expect(next.nodes[1]).toBe(localNodes[1]);
    expect(next.distances).toBe(first.distances);
    expect(cache.projectNodes(remote, localNodes)[0].position).toEqual({ x: -50, y: 80 });
  });

  it('reuses all nodes and edges for changes to fields with no rendered projection effect', () => {
    const cache = createGraphProjection();
    const a = entity('a', 0, 0);
    const b = entity('b', 300, 0);
    const arrows = [arrow('ab', 'a', 'b')];
    const first = render(cache, sources(cache, [a, b], arrows), [], 'a');
    const next = render(cache, sources(cache, [{ ...a, unrelated: 'changed' }, b], arrows), first.nodes, 'a');

    expect(next.nodes).toBe(first.nodes);
    expect(next.edges).toBe(first.edges);
    expect(next.distances).toBe(first.distances);
    expect(next.nodes[0].data.border).toBe('2px solid #123456');
    expect(next.nodes[0].data.isUnfinished).toBe(false);
  });

  it('validates only the touched entity and reuses type styling on a one-field update', () => {
    const cache = createGraphProjection();
    let validationReads = 0;
    let styleReads = 0;
    const countedSchema = { concept_types: [{ ...schema.concept_types[0],
      get attributes() { validationReads += 1; return schema.concept_types[0].attributes; },
    }] };
    const countedStyle = (type) => { styleReads += 1; return getStyleFromSchema(countedSchema, type); };
    const a = entity('a', 0, 0);
    const b = entity('b', 300, 0);
    const c = entity('c', 600, 0);
    const options = { schema: countedSchema, getEntityStyle: countedStyle };
    const first = render(cache, sources(cache, [a, b, c], [], options));
    expect(validationReads).toBe(3);
    expect(styleReads).toBe(1);
    const next = render(cache, sources(cache, [a, { ...b, label: '' }, c], [], options), first.nodes);
    expect(validationReads).toBe(4);
    expect(styleReads).toBe(1);
    expect(next.nodes[1].data).toMatchObject({ isUnfinished: true, border: '2px solid #123456' });
    expect(next.nodes[0]).toBe(first.nodes[0]);
    expect(next.nodes[2]).toBe(first.nodes[2]);
  });

  it('fails closed during schema loading and correctly updates restricted membership', () => {
    const cache = createGraphProjection();
    const a = entity('a', 0, 0, { domains: ['one'] });
    const b = entity('b', 300, 0, { domains: ['two'] });
    const c = entity('c', 600, 0, { domains: [] });
    const arrows = [arrow('ab', 'a', 'b'), arrow('ac', 'a', 'c')];
    const subset = { fieldName: 'domains', assignedValues: ['one'] };
    const firstInput = sources(cache, [a, b, c], arrows, { graphSubset: subset });
    const first = render(cache, firstInput, [], 'a');
    expect(first.nodes.map((node) => node.id)).toEqual(['a', 'c']);
    expect(first.edges.map((edge) => edge.id)).toEqual(['ac']);

    const changed = sources(cache, [a, { ...b, domains: ['one'] }, c], arrows, { graphSubset: subset });
    const next = render(cache, changed, first.nodes, 'a');
    expect(next.nodes.map((node) => node.id)).toEqual(['a', 'b', 'c']);
    expect(next.distances.get('b')).toBe(1);
    expect(next.distances).not.toBe(first.distances);
    expect(render(cache, sources(cache, [a, b, c], arrows, { schemaReady: false }), next.nodes, 'a'))
      .toMatchObject({ nodes: [], edges: [] });
    expect(render(cache, sources(cache, [a, b, c], arrows,
      { graphSubset: { fieldName: 'domains', assignedValues: [] } })).nodes).toEqual([]);
  });

  it('invalidates subtitle signatures and schema styling without discarding measured freshness markers', () => {
    const cache = createGraphProjection();
    const a = entity('a', 0, 0);
    const b = entity('b', 300, 0);
    const arrows = [arrow('ab', 'a', 'b')];
    const initial = sources(cache, [a, b], arrows);
    const first = render(cache, initial, [], 'a');
    const measuredNodes = [{ ...first.nodes[0], measured: { width: 210, height: 120 }, data: {
      ...first.nodes[0].data, subtitleMeasurementKey: initial.subtitleMeasurementKeysById.get('a'),
      subtitleSchemaKey: initial.subtitleSchemaKey,
    } }, first.nodes[1]];
    const subtitleEdit = sources(cache, [{ ...a, summary: '' }, b], arrows);
    const next = render(cache, subtitleEdit, measuredNodes, 'a');

    expect(next.nodes[0].measured).toBe(measuredNodes[0].measured);
    expect(next.nodes[0].data.subtitleMeasurementKey).toBe(measuredNodes[0].data.subtitleMeasurementKey);
    expect(next.nodes[0].data.subtitleMeasurementRequestKey).not.toBe(measuredNodes[0].data.subtitleMeasurementRequestKey);
    expect(next.nodes[0].data.isUnfinished).toBe(true);
    expect(next.nodes[1]).toBe(measuredNodes[1]);

    const nextSchema = { concept_types: [{ ...schema.concept_types[0], subtitle_attributes: [],
      display: { bg_color: '#fff', color: '#654321', icon: 'Star' } }] };
    const schemaEdit = sources(cache, subtitleEdit.shownEntities, arrows, { schema: nextSchema,
      getEntityStyle: (type) => getStyleFromSchema(nextSchema, type),
      getSubtitleAttributes: (type) => getSubtitleAttributesFromSchema(nextSchema, type) });
    const restyled = render(cache, schemaEdit, next.nodes, 'a');
    expect(restyled.nodes[0].data).toMatchObject({ border: '2px solid #654321', icon: 'Star',
      subtitleSchemaKey: initial.subtitleSchemaKey });
    expect(restyled.nodes[0].data.subtitleMeasurementRequestKey).not.toBe(next.nodes[0].data.subtitleMeasurementRequestKey);
    expect(restyled.distances).toBe(first.distances);
  });

  it('scopes source coordinate history and derived object caches to each canvas and prunes deleted records', () => {
    const firstCache = createGraphProjection();
    const secondCache = createGraphProjection();
    const a = entity('a', 0, 0);
    const b = entity('b', 300, 0);
    const arrows = [arrow('ab', 'a', 'b')];
    const initial = sources(firstCache, [a, b], arrows);
    const first = render(firstCache, initial, [], 'a');
    const second = render(secondCache, sources(secondCache, [a, b], arrows), [], 'a');
    expect(second.distances).not.toBe(first.distances);
    expect(second.nodes[0]).not.toBe(first.nodes[0]);
    expect(second.edges[0]).not.toBe(first.edges[0]);

    render(firstCache, sources(firstCache, [b], arrows), first.nodes, 'a');
    const replacement = entity('a', 90, 110, { label: 'Replacement' });
    const restored = render(firstCache, sources(firstCache, [replacement, b], arrows), [], 'a');
    expect(restored.nodes[0]).toMatchObject({ position: { x: 90, y: 110 }, data: { label: 'Replacement' } });
    expect(restored.nodes[0]).not.toBe(first.nodes[0]);
    expect(restored.edges[0]).not.toBe(first.edges[0]);
  });
});

describe('the team subset and the filter are two sets', () => {
  const a = entity('a', 0, 0, { domains: ['one'] });
  const b = entity('b', 300, 0, { domains: ['one'] });
  const c = entity('c', 600, 0, { domains: ['two'] });
  const d = entity('d', 900, 0, { domains: ['one'] });
  const arrows = [arrow('ab', 'a', 'b'), arrow('bd', 'b', 'd'), arrow('ac', 'a', 'c')];
  const subset = { fieldName: 'domains', assignedValues: ['one'] };

  it('keeps every concept of the subset in subsetEntityIds while the cards come from the shown ones', () => {
    const cache = createGraphProjection();
    const snapshot = sources(cache, [a, b, c, d], arrows, { graphSubset: subset, shownEntityIds: new Set(['a', 'b']) });
    expect([...snapshot.subsetEntityIds]).toEqual(['a', 'b', 'd']);
    expect([...snapshot.shownEntityIds]).toEqual(['a', 'b']);
    const drawn = render(cache, snapshot, [], 'a');
    expect(drawn.nodes.map((node) => node.id)).toEqual(['a', 'b']);
    expect(drawn.edges.map((edge) => edge.id)).toEqual(['ab']);
  });

  it('never shows a concept outside the subset, even when the filter names it', () => {
    const cache = createGraphProjection();
    const snapshot = sources(cache, [a, b, c, d], arrows, { graphSubset: subset, shownEntityIds: new Set(['a', 'c']) });
    expect([...snapshot.shownEntityIds]).toEqual(['a']);
    expect(snapshot.shownEntities.map((shown) => shown.concept_uuid)).toEqual(['a']);
  });

  it('counts distances over the shown concepts and drawn relations only', () => {
    const cache = createGraphProjection();
    const snapshot = sources(cache, [a, b, c, d], arrows, { graphSubset: subset, shownEntityIds: new Set(['a', 'd']) });
    const distances = render(cache, snapshot, [], 'a').distances;
    expect(Number.isFinite(distances.get('d') ?? Infinity)).toBe(false);
    const all = sources(cache, [a, b, c, d], arrows, { graphSubset: subset });
    expect(render(cache, all, [], 'a').distances.get('d')).toBe(2);
  });

  it('shows the whole subset without a filter and keeps the sets and their identity when only a field changes', () => {
    const cache = createGraphProjection();
    const first = sources(cache, [a, b, c, d], arrows, { graphSubset: subset });
    expect(first.shownEntityIds).toBe(first.subsetEntityIds);
    const edited = sources(cache, [a, { ...b, label: 'Edited' }, c, d], arrows, { graphSubset: subset });
    expect(edited.shownEntityIds).toBe(first.shownEntityIds);
    const hidden = sources(cache, [a, { ...b, label: 'Edited' }, c, d], arrows, { graphSubset: subset, shownEntityIds: new Set(['a']) });
    expect(hidden.subsetEntityIds).toBe(first.subsetEntityIds);
    expect([...hidden.shownEntityIds]).toEqual(['a']);
    const sameFilter = sources(cache, [a, { ...b, label: 'Edited again' }, c, d], arrows, { graphSubset: subset, shownEntityIds: new Set(['a']) });
    expect(sameFilter.shownEntityIds).toBe(hidden.shownEntityIds);
  });
});

describe('hidden related concepts of shown concepts', () => {
  const a = entity('a', 0, 0, { domains: ['one'] });
  const b = entity('b', 300, 0, { domains: ['one'] });
  const c = entity('c', 600, 0, { domains: ['two'] });
  const d = entity('d', 900, 0, { domains: ['one'] });
  const e = entity('e', 1200, 0, { domains: ['one'] });
  const arrows = [arrow('ab', 'a', 'b'), arrow('da', 'd', 'a'), arrow('ad', 'a', 'd'), arrow('ac', 'a', 'c'),
    arrow('de', 'd', 'e'), arrow('be', 'b', 'e')];
  const subset = { fieldName: 'domains', assignedValues: ['one'] };
  const counts = (snapshot) => Object.fromEntries([...snapshot.hiddenNeighbours].map(([id, ids]) => [id, ids]));

  it('lists, per shown concept, the hidden concepts related to it by any relation, each once', () => {
    const snapshot = sources(createGraphProjection(), [a, b, d, e], arrows, { shownEntityIds: new Set(['a', 'e']) });
    // a: b and d (d through two relations, in both directions); e: d and b. Relations between hidden concepts add nothing.
    expect(counts(snapshot)).toEqual({ a: ['b', 'd'], e: ['d', 'b'] });
  });

  it('does not count a concept outside the team subset', () => {
    const snapshot = sources(createGraphProjection(), [a, b, c, d, e], arrows, { graphSubset: subset, shownEntityIds: new Set(['a']) });
    expect(counts(snapshot)).toEqual({ a: ['b', 'd'] });
  });

  it('has none without a filter, and none for concepts whose neighbours are all shown', () => {
    const cache = createGraphProjection();
    expect(sources(cache, [a, b, d, e], arrows).hiddenNeighbours.size).toBe(0);
    const all = sources(cache, [a, b, d, e], arrows, { shownEntityIds: new Set(['a', 'b', 'd', 'e']) });
    expect(all.hiddenNeighbours.size).toBe(0);
  });

  it('follows the relations and the shown set, and keeps its identity when only a field changes', () => {
    const cache = createGraphProjection();
    const shown = new Set(['a']);
    const first = sources(cache, [a, b, d, e], arrows, { shownEntityIds: shown });
    const edited = sources(cache, [a, { ...b, label: 'Edited' }, d, e], arrows, { shownEntityIds: shown });
    expect(edited.hiddenNeighbours).toBe(first.hiddenNeighbours);
    const fewer = sources(cache, [a, b, d, e], [arrows[0]], { shownEntityIds: shown });
    expect(counts(fewer)).toEqual({ a: ['b'] });
    const held = sources(cache, [a, b, d, e], arrows, { shownEntityIds: new Set(['a', 'b']) });
    expect(counts(held)).toEqual({ a: ['d'], b: ['e'] });
  });
});

describe('topology-only distances and rendered edge derivation', () => {
  it('retains equal distance data and only changes rendered selection semantics when the CCN changes', () => {
    const cache = createGraphProjection();
    const input = sources(cache, [entity('a', 0, 0), entity('b', 300, 0), entity('c', 600, 0), entity('d', 900, 0)],
      [arrow('ab', 'a', 'b'), arrow('bc', 'b', 'c')]);
    const first = render(cache, input, [], 'a');
    expect(first.nodes.map((node) => node.data.distance)).toEqual([0, 1, 2, Infinity]);
    expect(first.edges[0]).toMatchObject({ style: { stroke: '#6b5e54', strokeWidth: 2 }, labelStyle: { opacity: 1 } });
    const selected = applyNodeDistances(first.nodes, cache.getDistances(input, 'c'));
    expect(selected[1]).toBe(first.nodes[1]);
    expect(selected[3]).toBe(first.nodes[3]);
    expect(selected.map((node) => node.data.distance)).toEqual([2, 1, 0, Infinity]);
    expect(applyNodeDistances(selected, cache.getDistances(input, 'c'))).toBe(selected);
    const cleared = applyNodeDistances(selected, cache.getDistances(input, null));
    expect(cleared.map((node) => node.data.distance)).toEqual([null, null, null, null]);
    expect(applyNodeDistances(cleared, null)).toBe(cleared);
  });

  it('updates labels, direction markers, endpoints and deletion without invalidating label-only topology', () => {
    const cache = createGraphProjection();
    const entities = [entity('a', 0, 0), entity('b', 300, 0), entity('c', 600, 0), entity('d', 900, 0)];
    const ab = arrow('ab', 'a', 'b');
    const cd = arrow('cd', 'c', 'd');
    const firstInput = sources(cache, entities, [ab, cd]);
    const first = render(cache, firstInput, [], 'a');
    expect(first.edges[1]).toMatchObject({ style: { stroke: 'var(--distant-edge-color)' },
      labelStyle: { opacity: 0 }, labelBgStyle: { fillOpacity: 0 } });
    const relabeledInput = sources(cache, entities, [{ ...ab, label_forward: 'edited' }, cd]);
    const relabeled = render(cache, relabeledInput, first.nodes, 'a');
    expect(relabeled.edges[0].label).toBe('edited');
    expect(relabeled.edges[1]).toBe(first.edges[1]);
    expect(relabeled.distances).toBe(first.distances);
    expect(relabeledInput.topologyEdges).toBe(firstInput.topologyEdges);
    const flipped = render(cache, sources(cache, entities, [{ ...ab, flipped_direction: true }, cd]), relabeled.nodes, 'a');
    expect(flipped.edges[0]).toMatchObject({ label: 'backward', markerEnd: undefined,
      markerStart: { type: 'arrowclosed', color: '#6b5e54' } });
    expect(flipped.distances).toBe(first.distances);
    const endpointInput = sources(cache, entities, [arrow('ab', 'a', 'c'), cd]);
    const endpoint = render(cache, endpointInput, flipped.nodes, 'a');
    expect(endpoint.edges[0]).toMatchObject({ source: 'a', target: 'c', label: 'forward' });
    expect(endpoint.nodes.map((node) => node.data.distance)).toEqual([0, Infinity, 1, 2]);
    expect(endpoint.distances).not.toBe(first.distances);
    expect(render(cache, sources(cache, entities, [cd]), endpoint.nodes, 'a').edges.map((edge) => edge.id)).toEqual(['cd']);
  });

  it('updates incident handle geometry for moved and measured endpoints while retaining unrelated edge objects', () => {
    const cache = createGraphProjection();
    const input = sources(cache, [entity('a', 0, 0), entity('b', 300, 0), entity('c', 0, 400), entity('d', 300, 400)],
      [arrow('ab', 'a', 'b'), arrow('cd', 'c', 'd')]);
    const first = render(cache, input);
    let unrelatedEndpointReads = 0;
    Object.defineProperty(input.normalizedGraphEdges[1], 'source', {
      get() { unrelatedEndpointReads += 1; return 'c'; },
    });
    expect(first.edges[0]).toMatchObject({ sourceHandle: 'right', targetHandle: 'target-left' });
    const nearbyNodes = applyNodeChanges([{ type: 'position', id: 'a', position: { x: 10, y: 0 }, dragging: true }], first.nodes);
    expect(cache.projectEdges(input, nearbyNodes, null, null)).toBe(first.edges);
    const movedNodes = applyNodeChanges([{ type: 'position', id: 'a', position: { x: 300, y: -200 }, dragging: true }], first.nodes);
    const movedEdges = cache.projectEdges(input, movedNodes, null, null);
    expect(movedEdges[0]).toMatchObject({ sourceHandle: 'bottom', targetHandle: 'target-top' });
    expect(movedEdges[0].style).toBe(first.edges[0].style);
    expect(movedEdges[0].labelStyle).toBe(first.edges[0].labelStyle);
    expect(movedEdges[0].markerEnd).toBe(first.edges[0].markerEnd);
    expect(movedEdges[1]).toBe(first.edges[1]);
    expect(unrelatedEndpointReads).toBe(0);
    const measuredNodes = applyNodeChanges([{ type: 'dimensions', id: 'a', dimensions: { width: 160, height: 400 } }], movedNodes);
    const measuredEdges = cache.projectEdges(input, measuredNodes, null, null);
    expect(measuredEdges[0]).toMatchObject({ sourceHandle: 'left', targetHandle: 'target-left' });
    expect(measuredEdges[1]).toBe(first.edges[1]);
    expect(cache.projectEdges(input, measuredNodes, null, null)).toBe(measuredEdges);
    expect(unrelatedEndpointReads).toBe(0);
  });

  it('retains view-only arrow selection through geometry and current-data updates and clears the old selection', () => {
    const cache = createGraphProjection();
    const entities = [entity('a', 0, 0), entity('b', 300, 0), entity('c', 600, 0), entity('d', 900, 0)];
    const ab = arrow('ab', 'a', 'b'), bc = arrow('bc', 'b', 'c'), cd = arrow('cd', 'c', 'd');
    const graphEdges = [ab, bc, cd];
    const before = structuredClone({ entities, graphEdges });
    const input = sources(cache, entities, graphEdges);
    const first = render(cache, input);
    const selected = cache.projectEdges(input, first.nodes, first.distances, null, null, 'ab');
    expect(selected.filter((edge) => edge.selected).map((edge) => edge.id)).toEqual(['ab']);
    expect(selected[2]).toBe(first.edges[2]);
    expect(first.edges.filter((edge) => edge.selected)).toEqual([]);

    const movedNodes = applyNodeChanges([{ type: 'position', id: 'a', position: { x: 300, y: -200 }, dragging: true }], first.nodes);
    const moved = cache.projectEdges(input, movedNodes, first.distances, null, null, 'ab');
    expect(moved.filter((edge) => edge.selected).map((edge) => edge.id)).toEqual(['ab']);
    expect(moved[2]).toBe(selected[2]);

    const currentInput = sources(cache, entities, [ab, { ...bc, label_forward: 'Current arrow label' }, cd]);
    const currentNodes = cache.projectNodes(currentInput, movedNodes, onSubtitleMeasured);
    const distances = cache.getDistances(currentInput, null);
    const current = cache.projectEdges(currentInput, currentNodes, distances, null, null, 'ab');
    expect(current.filter((edge) => edge.selected).map((edge) => edge.id)).toEqual(['ab']);
    expect(current[1].label).toBe('Current arrow label');
    const next = cache.projectEdges(currentInput, currentNodes, distances, null, null, 'bc');
    expect(next.filter((edge) => edge.selected).map((edge) => edge.id)).toEqual(['bc']);
    expect(next[2]).toBe(current[2]);
    const cleared = cache.projectEdges(currentInput, currentNodes, distances, null, null, null);
    expect(cleared.filter((edge) => edge.selected)).toEqual([]);
    expect(cache.projectEdges(currentInput, currentNodes, distances, null, null, null)).toBe(cleared);
    expect({ entities, graphEdges }).toEqual(before);
  });

  it('uses measured card boundaries rather than fixed dimensions for closest handle choice', () => {
    expect(getEdgeHandles({ position: { x: 300, y: -200 }, measured: { width: 160, height: 400 } },
      { position: { x: 300, y: 0 }, measured: { width: 160, height: 80 } }))
      .toEqual({ sourceHandle: 'left', targetHandle: 'target-left' });
  });
});

describe('controlled node selection changes', () => {
  const a = { id: 'a', position: { x: 0, y: 0 }, selected: false, data: { label: 'A' } };
  const b = { id: 'b', position: { x: 100, y: 0 }, selected: true, data: { label: 'B' } };
  const c = { id: 'c', position: { x: 200, y: 0 }, selected: false, data: { label: 'C' } };

  it('preserves the controlled array for redundant selection notifications', () => {
    const nodes = [a, b, c];
    expect(applyFlowNodeChanges([
      { type: 'select', id: 'a', selected: false },
      { type: 'select', id: 'b', selected: true },
      { type: 'select', id: 'c', selected: false },
    ], nodes)).toBe(nodes);
  });

  it('keeps positions and real selection transitions while skipping unrelated records', () => {
    const nodes = [a, b, c];
    const next = applyFlowNodeChanges([
      { type: 'select', id: 'a', selected: false },
      { type: 'position', id: 'a', position: { x: 40, y: 60 }, dragging: true },
      { type: 'select', id: 'b', selected: false },
      { type: 'select', id: 'b', selected: true },
    ], nodes);
    expect(next[0]).toMatchObject({ position: { x: 40, y: 60 }, dragging: true, selected: false });
    expect(next[0].data).toBe(a.data);
    expect(next[1].selected).toBe(true);
    expect(next[2]).toBe(c);
  });

  it('preserves structural replacements even when the old selection flag was equal', () => {
    const replacement = { ...a, data: { label: 'Replacement' } };
    const next = applyFlowNodeChanges([{ type: 'replace', id: 'a', item: replacement }], [a, b]);
    expect(next[0]).toEqual(replacement);
    expect(next[1]).toBe(b);
  });

  it('changes only affected single-selection flags and reuses repeated resets', () => {
    const nodes = [a, b, c];
    expect(applyNodeSelection(nodes, 'b')).toBe(nodes);
    const selected = applyNodeSelection(nodes, 'a');
    expect(selected.map((node) => node.selected)).toEqual([true, false, false]);
    expect(selected[2]).toBe(c);
    const cleared = applyNodeSelection(selected);
    expect(cleared.map((node) => node.selected)).toEqual([false, false, false]);
    expect(cleared[1]).toBe(selected[1]);
    expect(applyNodeSelection(cleared)).toBe(cleared);
  });
});
