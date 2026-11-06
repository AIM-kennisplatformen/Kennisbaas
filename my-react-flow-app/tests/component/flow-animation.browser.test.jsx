import { useEffect, useState } from 'react';
import { act } from './react-act';
import { ReactFlow, ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { afterEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import * as Y from 'yjs';
import '@xyflow/react/dist/style.css';

import { YjsProvider } from '../../src/contexts/YjsContext';
import { useFlowAnimation } from '../../src/hooks/useFlowAnimation';
import { applyFcoseLayout } from '../../src/utils/cytoscapeLayout';
import { createEntityRecord, createEdgeRecord, getChangedRecordIds, readGraphRecord, setGraphField, setGraphPosition } from '../../src/yjs/graphRecords';
import schema from '../fixtures/musicSchema.json';

vi.mock('../../src/utils/cytoscapeLayout', () => ({
  applyFcoseLayout: vi.fn(),
  applyAvsdfLayout: vi.fn(),
  applyColaLayout: vi.fn(),
}));

const START = { a: { x: 0, y: 0 }, b: { x: 100, y: 100 } };
const TARGET = { a: { x: 1000, y: 100 }, b: { x: 100, y: 1100 } };
const EDGE = { id: 'ab', source: 'a', target: 'b' };
const documents = [];

function makeDocument(positions = START) {
  const doc = new Y.Doc();
  documents.push(doc);
  doc.transact(() => {
    doc.getArray('entityIds').push(['a', 'b']);
    doc.getMap('entities').set('a', createEntityRecord({ concept_uuid: 'a', type_name: 'musician', label: 'A', position_x: positions.a.x, position_y: positions.a.y }, schema));
    doc.getMap('entities').set('b', createEntityRecord({ concept_uuid: 'b', type_name: 'band', label: 'B', position_x: positions.b.x, position_y: positions.b.y }, schema));
    doc.getMap('edges').set('ab', createEdgeRecord({ arrow_uuid: 'ab', type_name: 'generic_arrow', source_concept_uuid: 'a', target_concept_uuid: 'b', label_forward: 'connects' }, schema));
  });
  return doc;
}

function makeNodes(positions = START) {
  return ['a', 'b'].map((id) => ({
    id, position: { ...positions[id] }, measured: { width: 200, height: 120 },
    style: { width: 200, height: 120 },
    data: { label: id, subtitleSchemaKey: 'schema', subtitleMeasurementKey: 'measured', subtitleMeasurementRequestKey: 'requested' },
  }));
}

function readPositions(doc) {
  const entities = doc.getMap('entities');
  return Object.fromEntries(Array.from(entities, ([id, record]) => {
    const entity = readGraphRecord(record);
    return [id, { x: entity.position_x, y: entity.position_y }];
  }));
}

function localPositions(nodes) {
  return Object.fromEntries(nodes.map(({ id, position }) => [id, position]));
}

function Probe({ initialNodes, initialEdges, capture }) {
  const [nodes, setNodes] = useState(initialNodes);
  const [edges, setEdges] = useState(initialEdges);
  const animation = useFlowAnimation(nodes, edges, setNodes);
  const flow = useReactFlow();
  capture({ ...animation, nodes, edges, setNodes, setEdges, flow });
  useEffect(() => { capture({ ...animation, nodes, edges, setNodes, setEdges, flow }); }, [animation, capture, nodes, edges, flow]);
  return <div style={{ width: 800, height: 600 }}><ReactFlow nodes={nodes} edges={edges} /></div>;
}

async function fixture({ reducedMotion = false, blockedPublication = false } = {}) {
  const doc = makeDocument();
  const publications = [];
  doc.getMap('entities').observeDeep((events, transaction) => {
    if (transaction.origin === 'layout-contract') publications.push({ keys: [...getChangedRecordIds(events, doc.getMap('entities'))], positions: readPositions(doc) });
  });
  function context(document) {
    return {
      ydoc: document,
      syncAllPositions(finalPositions) {
        if (blockedPublication) return false;
        document.transact(() => {
          for (const { id, position } of finalPositions) {
            const entity = document.getMap('entities').get(id);
            if (entity) setGraphPosition(entity, position);
          }
        }, 'layout-contract');
        return true;
      },
    };
  }
  const state = { api: null };
  const capture = (api) => { state.api = api; };
  const tree = (document) => <YjsProvider value={context(document)}><ReactFlowProvider><Probe initialNodes={makeNodes()} initialEdges={[EDGE]} capture={capture} /></ReactFlowProvider></YjsProvider>;
  const screen = await render(tree(doc));
  await expect.poll(() => state.api.flow.getNodes().length).toBe(2);
  const media = window.matchMedia('(prefers-reduced-motion: reduce)');
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => query === '(prefers-reduced-motion: reduce)' ? { ...media, matches: reducedMotion } : media);
  let now = 10_000;
  let nextFrame = 0;
  const frames = new Map();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (callback) => { frames.set(++nextFrame, callback); return nextFrame; });
  vi.stubGlobal('cancelAnimationFrame', (id) => frames.delete(id));
  applyFcoseLayout.mockReturnValue(TARGET);
  async function advance(milliseconds) {
    now += milliseconds;
    const callbacks = [...frames.values()];
    frames.clear();
    await act(async () => { callbacks.forEach((callback) => callback(now)); });
  }
  return {
    doc, state, publications, screen, advance,
    start: async (options = {}) => act(async () => state.api.applyFcosePositions(options)),
    edit: async (edit) => act(async () => edit(state.api)),
    replaceDocument: async (document) => screen.rerender(tree(document)),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  applyFcoseLayout.mockReset();
  documents.splice(0).forEach((document) => document.destroy());
});

test('intermediate frames stay local and one final coordinate transaction matches node IDs after reorder', async () => {
  const f = await fixture();
  const complete = vi.fn();
  const cancel = vi.fn();
  await f.start({ onComplete: complete, onCancel: cancel });
  await f.advance(250);
  expect(localPositions(f.state.api.nodes)).toEqual({ a: { x: 578.125, y: 57.8125 }, b: { x: 100, y: 678.125 } });
  expect(readPositions(f.doc)).toEqual(START);
  expect(f.publications).toHaveLength(0);
  await f.edit(({ setNodes }) => setNodes((nodes) => [nodes[1], nodes[0]]));
  await f.advance(750);
  expect(f.state.api.nodes.map((node) => node.id)).toEqual(['b', 'a']);
  expect(localPositions(f.state.api.nodes)).toEqual(TARGET);
  expect(readPositions(f.doc)).toEqual(TARGET);
  expect(f.publications).toEqual([{ keys: ['a', 'b'], positions: TARGET }]);
  expect(complete).toHaveBeenCalledTimes(1);
  expect(cancel).not.toHaveBeenCalled();
  await f.advance(1000);
  expect(f.publications).toHaveLength(1);
});

test('a superseded request cannot move or publish and restores unchanged local nodes', async () => {
  const f = await fixture();
  let current = true;
  const cancel = vi.fn();
  const complete = vi.fn();
  await f.start({ isCurrent: () => current, onCancel: cancel, onComplete: complete });
  await f.advance(250);
  current = false;
  await f.advance(750);
  expect(localPositions(f.state.api.nodes)).toEqual(START);
  expect(readPositions(f.doc)).toEqual(START);
  expect(f.state.api.isAnimating).toBe(false);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(complete).not.toHaveBeenCalled();
  expect(f.publications).toHaveLength(0);
});

test('a stale request is rejected before synchronous calculation', async () => {
  const f = await fixture();
  const cancel = vi.fn();
  await f.start({ isCurrent: () => false, onCancel: cancel });
  expect(applyFcoseLayout).not.toHaveBeenCalled();
  expect(f.state.api.isAnimating).toBe(false);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(f.publications).toHaveLength(0);
});

test('a replacement document cannot receive or publish an outgoing layout', async () => {
  const f = await fixture();
  const incomingPositions = { a: { x: 400, y: 500 }, b: { x: 600, y: 700 } };
  const incoming = makeDocument(incomingPositions);
  const cancel = vi.fn();
  const complete = vi.fn();
  await f.start({ onCancel: cancel, onComplete: complete });
  await f.advance(250);
  await f.replaceDocument(incoming);
  await f.edit(({ setNodes }) => setNodes(makeNodes(incomingPositions)));
  await f.advance(750);
  expect(localPositions(f.state.api.nodes)).toEqual(incomingPositions);
  expect(readPositions(f.doc)).toEqual(START);
  expect(readPositions(incoming)).toEqual(incomingPositions);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledWith({ source: 'fcose', reason: 'document-changed' });
  expect(complete).not.toHaveBeenCalled();
});

test('an authoritative coordinate edit before projection restores unaffected nodes without overwriting the edit', async () => {
  const f = await fixture();
  const cancel = vi.fn();
  await f.start({ onCancel: cancel });
  await f.advance(250);
  await f.edit(() => setGraphPosition(f.doc.getMap('entities').get('a'), { x: 901, y: 902 }));
  await f.advance(750);
  expect(localPositions(f.state.api.nodes)).toEqual({ a: { x: 901, y: 902 }, b: START.b });
  expect(readPositions(f.doc)).toEqual({ a: { x: 901, y: 902 }, b: START.b });
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(f.publications).toHaveLength(0);
});

test.each([
  ['dragging flag', (api) => api.setNodes((nodes) => nodes.map((node) => node.id === 'a' ? { ...node, dragging: true, selected: true } : node))],
  ['local coordinate', (api) => api.setNodes((nodes) => nodes.map((node) => node.id === 'a' ? { ...node, position: { x: 901, y: 902 }, selected: true } : node))],
])('an active %s cancels and retains newer local presentation', async (_name, edit) => {
  const f = await fixture();
  const cancel = vi.fn();
  await f.start({ onCancel: cancel });
  await f.advance(250);
  const positionAtEdit = f.state.api.nodes[0].position;
  await f.edit(edit);
  const positionAfterEdit = f.state.api.nodes[0].position;
  await f.advance(750);
  expect(f.state.api.nodes[0].position).toEqual(positionAfterEdit);
  expect(f.state.api.nodes[0].selected).toBe(true);
  expect(f.state.api.nodes[1].position).toEqual(START.b);
  expect(readPositions(f.doc)).toEqual(START);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(f.publications).toHaveLength(0);
  expect(positionAtEdit.x).toBeGreaterThan(0);
});

test.each([
  ['node addition', (api) => api.setNodes((nodes) => [...nodes, { id: 'c', position: { x: 20, y: 30 }, data: {} }])],
  ['node removal', (api) => api.setNodes((nodes) => nodes.filter((node) => node.id !== 'a'))],
  ['edge endpoint', (api) => api.setEdges([{ ...EDGE, target: 'a' }])],
  ['measured footprint', (api) => api.setNodes((nodes) => nodes.map((node) => node.id === 'a' ? { ...node, measured: { width: 300, height: 120 } } : node))],
  ['subtitle measurement request', (api) => api.setNodes((nodes) => nodes.map((node) => node.id === 'a' ? { ...node, data: { ...node.data, subtitleMeasurementRequestKey: 'new-request' } } : node))],
  ['subtitle measured version', (api) => api.setNodes((nodes) => nodes.map((node) => node.id === 'a' ? { ...node, data: { ...node.data, subtitleMeasurementKey: 'new-measurement' } } : node))],
])('a newer %s invalidates interpolation and final publication', async (_name, edit) => {
  const f = await fixture();
  const cancel = vi.fn();
  await f.start({ onCancel: cancel });
  await f.advance(250);
  await f.edit(edit);
  await f.advance(750);
  expect(f.state.api.nodes.find((node) => node.id === 'b').position).toEqual(START.b);
  expect(readPositions(f.doc)).toEqual(START);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(f.publications).toHaveLength(0);
});

test.each(['edge addition', 'edge removal', 'edge endpoint', 'entity membership'])('authoritative %s invalidates before React projection', async (change) => {
  const f = await fixture();
  const cancel = vi.fn();
  await f.start({ onCancel: cancel });
  await f.advance(250);
  await f.edit(() => {
    if (change === 'edge addition') f.doc.getMap('edges').set('ba', createEdgeRecord({ arrow_uuid: 'ba', type_name: 'generic_arrow', source_concept_uuid: 'b', target_concept_uuid: 'a' }, schema));
    if (change === 'edge removal') f.doc.getMap('edges').delete('ab');
    if (change === 'edge endpoint') setGraphField(f.doc.getMap('edges').get('ab'), 'target_concept_uuid', 'a', schema);
    if (change === 'entity membership') f.doc.getMap('entities').delete('a');
  });
  await f.advance(750);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(f.state.api.nodes.find((node) => node.id === 'b').position).toEqual(START.b);
  expect(f.publications).toHaveLength(0);
});

test('unrelated entity fields, edge labels and selection do not invalidate a result', async () => {
  const f = await fixture();
  const cancel = vi.fn();
  await f.start({ onCancel: cancel });
  await f.advance(250);
  await f.edit(({ setNodes, setEdges }) => {
    setGraphField(f.doc.getMap('entities').get('a'), 'label', 'new title', schema);
    setGraphField(f.doc.getMap('edges').get('ab'), 'label_forward', 'renamed', schema);
    setNodes((nodes) => nodes.map((node) => ({ ...node, selected: true })));
    setEdges([{ ...EDGE, label: 'renamed' }]);
  });
  await f.advance(750);
  expect(localPositions(f.state.api.nodes)).toEqual(TARGET);
  expect(readPositions(f.doc)).toEqual(TARGET);
  expect(readGraphRecord(f.doc.getMap('entities').get('a')).label).toBe('new title');
  expect(readGraphRecord(f.doc.getMap('edges').get('ab')).label_forward).toBe('renamed');
  expect(cancel).not.toHaveBeenCalled();
});

test('explicit stop restores only owned positions and never publishes', async () => {
  const f = await fixture();
  const cancel = vi.fn();
  await f.start({ onCancel: cancel });
  await f.advance(250);
  await f.edit(({ setNodes }) => setNodes((nodes) => nodes.map((node) => node.id === 'a' ? { ...node, position: { x: 901, y: 902 } } : node)));
  await f.edit(({ stopAnimation }) => stopAnimation('drag-start'));
  await f.advance(1000);
  expect(localPositions(f.state.api.nodes)).toEqual({ a: { x: 901, y: 902 }, b: START.b });
  expect(f.state.api.isAnimating).toBe(false);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(readPositions(f.doc)).toEqual(START);
});

test('starting another layout cancels the old request before the new calculation', async () => {
  const f = await fixture();
  const cancel = vi.fn();
  const oldComplete = vi.fn();
  await f.start({ onCancel: cancel, onComplete: oldComplete });
  await f.advance(250);
  const newerTarget = { a: { x: 300, y: 500 }, b: { x: 600, y: 800 } };
  applyFcoseLayout.mockReturnValue(newerTarget);
  await f.start();
  await f.advance(1000);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(oldComplete).not.toHaveBeenCalled();
  expect(localPositions(f.state.api.nodes)).toEqual(newerTarget);
  expect(readPositions(f.doc)).toEqual(newerTarget);
  expect(f.publications).toHaveLength(1);
});

test('reduced motion bypasses node and viewport interpolation but publishes exact coordinates once', async () => {
  const f = await fixture({ reducedMotion: true });
  const complete = vi.fn();
  const initialViewport = f.state.api.flow.getViewport();
  await f.start({ onComplete: complete });
  expect(localPositions(f.state.api.nodes)).toEqual(TARGET);
  expect(readPositions(f.doc)).toEqual(TARGET);
  expect(f.state.api.isAnimating).toBe(false);
  expect(f.state.api.flow.getViewport()).not.toEqual(initialViewport);
  expect(f.publications).toHaveLength(1);
  expect(complete).toHaveBeenCalledTimes(1);
  await f.advance(1000);
  expect(f.publications).toHaveLength(1);
});

test.each(['coordinate', 'topology'])('a newer queued %s edit in the final React batch cannot be published over', async (change) => {
  const f = await fixture();
  const cancel = vi.fn();
  const complete = vi.fn();
  await f.start({ onCancel: cancel, onComplete: complete });
  await f.advance(250);
  await act(async () => {
    if (change === 'coordinate') f.state.api.setNodes((nodes) => nodes.map((node) => node.id === 'a' ? { ...node, position: { x: 901, y: 902 } } : node));
    if (change === 'topology') f.state.api.setEdges([{ ...EDGE, target: 'a' }]);
    await f.advance(750);
  });
  expect(readPositions(f.doc)).toEqual(START);
  expect(f.publications).toHaveLength(0);
  expect(complete).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledTimes(1);
  if (change === 'coordinate') expect(f.state.api.nodes[0].position).toEqual({ x: 901, y: 902 });
  expect(f.state.api.nodes[1].position).toEqual(START.b);
});

test('unmount cancels its request and cannot publish from an already scheduled frame', async () => {
  const f = await fixture();
  const cancel = vi.fn();
  const complete = vi.fn();
  await f.start({ onCancel: cancel, onComplete: complete });
  await f.advance(250);
  await f.screen.unmount();
  await f.advance(1000);
  expect(readPositions(f.doc)).toEqual(START);
  expect(f.publications).toHaveLength(0);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(complete).not.toHaveBeenCalled();
});

test('a blocked final writer cancels rather than reporting layout success', async () => {
  const f = await fixture({ blockedPublication: true });
  const cancel = vi.fn();
  const complete = vi.fn();
  await f.start({ onCancel: cancel, onComplete: complete });
  await f.advance(1000);
  expect(readPositions(f.doc)).toEqual(START);
  expect(localPositions(f.state.api.nodes)).toEqual(START);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(complete).not.toHaveBeenCalled();
  expect(f.state.api.isAnimating).toBe(false);
});
