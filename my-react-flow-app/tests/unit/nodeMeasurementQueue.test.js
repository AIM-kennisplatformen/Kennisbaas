import { describe, expect, it } from 'vitest';
import { createNodeMeasurementQueue } from '../../src/utils/nodeMeasurementQueue';

function createFrameClock() {
  let nextId = 0;
  const frames = new Map();
  return {
    requestFrame(callback) { const id = ++nextId; frames.set(id, callback); return id; },
    cancelFrame(id) { frames.delete(id); },
    advance() {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback());
    },
  };
}

function createCanvas(clock) {
  const heights = new Map([['a', 80], ['b', 120]]);
  const measured = new Map();
  const ready = new Map();
  let publications = 0;
  const queue = createNodeMeasurementQueue((ids) => {
    clock.requestFrame(() => {
      publications += 1;
      ids.forEach((id) => measured.set(id, heights.get(id)));
    });
  }, clock);
  return {
    queue, heights, measured, ready,
    get publications() { return publications; },
    request(id, key) {
      return queue.request(id, () => ready.set(id, { key, height: measured.get(id) }));
    },
  };
}

describe('shared canvas node measurement', () => {
  it('publishes concurrent node geometry once before either request becomes ready', () => {
    const clock = createFrameClock();
    const canvas = createCanvas(clock);
    canvas.request('a', 'a-current');
    canvas.request('b', 'b-current');
    clock.advance();
    expect(canvas.ready.size).toBe(0);
    expect(canvas.publications).toBe(0);
    clock.advance();
    expect(canvas.publications).toBe(1);
    expect(canvas.ready.get('a')).toEqual({ key: 'a-current', height: 80 });
    expect(canvas.ready.get('b')).toEqual({ key: 'b-current', height: 120 });
  });

  it('does not measure or complete a node removed before the batch', () => {
    const clock = createFrameClock();
    const canvas = createCanvas(clock);
    canvas.request('a', 'current');
    const remove = canvas.request('b', 'removed');
    remove();
    clock.advance();
    clock.advance();
    expect([...canvas.measured]).toEqual([['a', 80]]);
    expect([...canvas.ready]).toEqual([['a', { key: 'current', height: 80 }]]);
  });

  it('keeps the latest request when an older effect cleans up before the batch', () => {
    const clock = createFrameClock();
    const canvas = createCanvas(clock);
    const cancelOld = canvas.request('a', 'obsolete');
    canvas.heights.set('a', 160);
    canvas.request('a', 'latest');
    cancelOld();
    clock.advance();
    clock.advance();
    expect(canvas.publications).toBe(1);
    expect([...canvas.ready]).toEqual([['a', { key: 'latest', height: 160 }]]);
  });

  it('rejects stale completion after measurement is scheduled and metadata changes', () => {
    const clock = createFrameClock();
    const canvas = createCanvas(clock);
    const cancelOld = canvas.request('a', 'obsolete');
    clock.advance();
    canvas.heights.set('a', 160);
    canvas.request('a', 'latest');
    cancelOld();
    clock.advance();
    expect(canvas.ready.size).toBe(0);
    clock.advance();
    expect([...canvas.ready]).toEqual([['a', { key: 'latest', height: 160 }]]);
  });

  it('never announces readiness after a canvas unmounts with measurement in flight', () => {
    const clock = createFrameClock();
    const canvas = createCanvas(clock);
    canvas.request('a', 'leaving-canvas');
    clock.advance();
    canvas.queue.cancelAll();
    clock.advance();
    expect(canvas.ready.size).toBe(0);
  });

  it('supports effect cleanup and setup replay without reviving the old request', () => {
    const clock = createFrameClock();
    const canvas = createCanvas(clock);
    const cancelOld = canvas.request('a', 'old-setup');
    canvas.queue.cancelAll();
    canvas.heights.set('a', 160);
    canvas.request('a', 'new-setup');
    cancelOld();
    clock.advance();
    clock.advance();
    expect(canvas.publications).toBe(1);
    expect([...canvas.ready]).toEqual([['a', { key: 'new-setup', height: 160 }]]);
  });

  it('keeps simultaneous canvas scopes separate, including identical node IDs', () => {
    const clock = createFrameClock();
    const first = createCanvas(clock);
    const second = createCanvas(clock);
    first.heights.set('a', 160);
    second.heights.set('a', 240);
    first.request('a', 'first-canvas');
    second.request('a', 'second-canvas');
    first.queue.cancelAll();
    clock.advance();
    clock.advance();
    expect(first.publications).toBe(0);
    expect(first.ready.size).toBe(0);
    expect([...second.ready]).toEqual([['a', { key: 'second-canvas', height: 240 }]]);
  });
});
