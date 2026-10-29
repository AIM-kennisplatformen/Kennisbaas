import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createFcoseAnimation } from '../../src/utils/fcoseAnimation';

function fixture({ land = (requested) => requested } = {}) {
  const doc = new Y.Doc();
  doc.getArray('entityIds').push(['a', 'b']);
  doc.getMap('entities').set('a', { position_x: 0, position_y: 0 });
  doc.getMap('entities').set('b', { position_x: 100, position_y: 100 });
  doc.getMap('edges').set('ab', { source_concept_uuid: 'a', target_concept_uuid: 'b' });
  let nodes = [{ id: 'a', position: { x: 0, y: 0 } }, { id: 'b', position: { x: 100, y: 100 } }];
  let edges = [{ id: 'ab', source: 'a', target: 'b' }];
  let viewport = { x: 0, y: 0, zoom: 1 };
  const viewportRequests = [];
  const cancellations = [];
  const publications = [];
  const request = (options = {}) => createFcoseAnimation({
    getGraph: () => ({ nodes, edges }), getDocument: () => doc, ydoc: doc,
    setNodes: (update) => { nodes = update(nodes); },
    getViewport: () => viewport,
    setViewport: (next, options) => { viewportRequests.push([next, options]); viewport = land(next); },
    syncAllPositions: (positions) => {
      publications.push(positions);
      for (const { id, position } of positions) doc.getMap('entities').set(id, { position_x: position.x, position_y: position.y });
    },
    options: { onCancel: ({ reason }) => cancellations.push(reason), ...options },
    onFinish: () => {}, onFinalFrame: () => {},
  });
  return { doc, request, cancellations, publications, viewportRequests, getNodes: () => nodes,
    panTo: (next) => { viewport = next; },
    setGraph: (nextNodes, nextEdges) => { nodes = nextNodes; edges = nextEdges; } };
}

describe('initial layout authority', () => {
  it.each([
    ['coordinates', (doc) => doc.getMap('entities').set('a', { position_x: 90, position_y: 90 }), 'coordinates-changed'],
    ['entity removal', (doc) => doc.getMap('entities').delete('a'), 'topology-changed'],
    ['entity addition', (doc) => doc.transact(() => {
      doc.getMap('entities').set('c', { position_x: 200, position_y: 200 });
      doc.getArray('entityIds').push(['c']);
    }), 'topology-changed'],
    ['edge removal', (doc) => doc.getMap('edges').delete('ab'), 'topology-changed'],
    ['edge addition', (doc) => doc.getMap('edges').set('ba', { source_concept_uuid: 'b', target_concept_uuid: 'a' }), 'topology-changed'],
    ['edge endpoint', (doc) => doc.getMap('edges').set('ab', { source_concept_uuid: 'a', target_concept_uuid: 'a' }), 'topology-changed'],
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
        expect(f.doc.getMap('entities').get('a')).toEqual({ position_x: 90, position_y: 90 });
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
      expect(f.doc.getMap('entities').get('b')).toEqual({ position_x: 100, position_y: 100 });
    } finally { f.doc.destroy(); }
  });
});

describe('viewport restoration on cancel', () => {
  const target = { x: -120, y: 40, zoom: 0.4 };
  const positions = { a: { x: 10, y: 10 }, b: { x: 20, y: 20 } };

  // The G6 graph api promises to land within ±0.5 px / ±0.001 zoom of a
  // requested viewport (contract §7), not on the exact floats requested.
  it.each([
    ['exactly', (requested) => requested],
    ['within renderer rounding', (requested) => ({ x: requested.x + 0.4, y: requested.y - 0.3, zoom: requested.zoom + 0.0008 })],
  ])('restores the initial viewport when the canvas still shows the last frame %s', (_name, land) => {
    const f = fixture({ land });
    try {
      const animation = f.request();
      animation.start(positions, target, true);
      animation.cancel('stopped');
      expect(f.cancellations).toEqual(['stopped']);
      expect(f.viewportRequests).toEqual([
        [target, { duration: 0 }],
        [{ x: 0, y: 0, zoom: 1 }, { duration: 0 }],
      ]);
    } finally { f.doc.destroy(); }
  });

  it.each([
    ['panned', { x: target.x + 2, y: target.y, zoom: target.zoom }],
    ['zoomed', { x: target.x, y: target.y, zoom: target.zoom + 0.01 }],
  ])('keeps a viewport the user %s after the last frame', (_name, moved) => {
    const f = fixture();
    try {
      const animation = f.request();
      animation.start(positions, target, true);
      f.panTo(moved);
      animation.cancel('stopped');
      expect(f.viewportRequests).toEqual([[target, { duration: 0 }]]);
      expect(f.getNodes().map((node) => node.position)).toEqual([{ x: 0, y: 0 }, { x: 100, y: 100 }]);
    } finally { f.doc.destroy(); }
  });
});
