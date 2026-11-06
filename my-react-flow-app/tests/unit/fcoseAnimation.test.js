import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createFcoseAnimation } from '../../src/utils/fcoseAnimation';
import { createEntityRecord, createEdgeRecord, readGraphRecord, setGraphField, setGraphPosition } from '../../src/yjs/graphRecords';
import schema from '../fixtures/musicSchema.json';

const entityRecord = (id, x, y) => createEntityRecord({ concept_uuid: id, type_name: 'musician', label: id, position_x: x, position_y: y }, schema);
const edgeRecord = (id, source, target) => createEdgeRecord({ arrow_uuid: id, type_name: 'generic_arrow', source_concept_uuid: source, target_concept_uuid: target }, schema);

function fixture() {
  const doc = new Y.Doc();
  doc.getArray('entityIds').push(['a', 'b']);
  doc.getMap('entities').set('a', entityRecord('a', 0, 0));
  doc.getMap('entities').set('b', entityRecord('b', 100, 100));
  doc.getMap('edges').set('ab', edgeRecord('ab', 'a', 'b'));
  let nodes = [{ id: 'a', position: { x: 0, y: 0 } }, { id: 'b', position: { x: 100, y: 100 } }];
  let edges = [{ id: 'ab', source: 'a', target: 'b' }];
  let viewport = { x: 0, y: 0, zoom: 1 };
  const cancellations = [];
  const publications = [];
  const request = (options = {}) => createFcoseAnimation({
    getGraph: () => ({ nodes, edges }), getDocument: () => doc, ydoc: doc,
    setNodes: (update) => { nodes = update(nodes); },
    getViewport: () => viewport, setViewport: (next) => { viewport = next; },
    syncAllPositions: (positions) => {
      publications.push(positions);
      for (const { id, position } of positions) setGraphPosition(doc.getMap('entities').get(id), position);
    },
    options: { onCancel: ({ reason }) => cancellations.push(reason), ...options },
    onFinish: () => {}, onFinalFrame: () => {},
  });
  return { doc, request, cancellations, publications, getNodes: () => nodes,
    setGraph: (nextNodes, nextEdges) => { nodes = nextNodes; edges = nextEdges; } };
}

describe('initial layout authority', () => {
  it.each([
    ['coordinates', (doc) => setGraphPosition(doc.getMap('entities').get('a'), { x: 90, y: 90 }), 'coordinates-changed'],
    ['entity removal', (doc) => doc.getMap('entities').delete('a'), 'topology-changed'],
    ['entity addition', (doc) => doc.transact(() => {
      doc.getMap('entities').set('c', entityRecord('c', 200, 200));
      doc.getArray('entityIds').push(['c']);
    }), 'topology-changed'],
    ['edge removal', (doc) => doc.getMap('edges').delete('ab'), 'topology-changed'],
    ['edge addition', (doc) => doc.getMap('edges').set('ba', edgeRecord('ba', 'b', 'a')), 'topology-changed'],
    ['edge endpoint', (doc) => setGraphField(doc.getMap('edges').get('ab'), 'target_concept_uuid', 'a', schema), 'topology-changed'],
  ])('rejects stale %s before moving or publishing', (_name, change, reason) => {
    const f = fixture();
    try {
      change(f.doc);
      const animation = f.request();
      expect(animation.check()).toBe(false);
      animation.start({ a: { x: 10, y: 10 }, b: { x: 20, y: 20 } }, { x: 0, y: 0, zoom: 1 }, true);
      animation.afterCommit();
      expect(f.cancellations).toEqual([reason]);
      expect(f.publications).toEqual([]);
      if (reason === 'coordinates-changed') {
        expect(f.getNodes()[0].position).toEqual({ x: 90, y: 90 });
        expect(readGraphRecord(f.doc.getMap('entities').get('a'))).toMatchObject({ position_x: 90, position_y: 90 });
      }
    } finally { f.doc.destroy(); }
  });

  it('allows a current subset while ignoring edges outside that subset', () => {
    const f = fixture();
    try {
      f.setGraph([f.getNodes()[0]], []);
      const animation = f.request({ expectedNodeIds: ['a'] });
      expect(animation.check()).toBe(true);
      animation.start({ a: { x: 10, y: 10 } }, { x: 0, y: 0, zoom: 1 }, true);
      animation.afterCommit();
      expect(f.publications).toEqual([[{ id: 'a', position: { x: 10, y: 10 } }]]);
      expect(readGraphRecord(f.doc.getMap('entities').get('b'))).toMatchObject({ position_x: 100, position_y: 100 });
    } finally { f.doc.destroy(); }
  });
});
