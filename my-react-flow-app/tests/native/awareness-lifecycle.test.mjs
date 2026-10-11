import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

// Run ESM and CJS in separate processes to avoid loading Yjs twice.
const require = createRequire(import.meta.url);
const commonjs = process.env.AWARENESS_MODULE_FORMAT === 'cjs';
const { Doc } = commonjs ? require('yjs') : await import('yjs');
const { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } = commonjs
  ? require('y-protocols/awareness')
  : await import('y-protocols/awareness');
const { HocuspocusProvider } = commonjs
  ? require('@hocuspocus/provider')
  : await import('@hocuspocus/provider');

class TrackingDoc extends Doc {
  destroyListeners = new Set();

  on(event, listener) {
    if (event === 'destroy') this.destroyListeners.add(listener);
    return super.on(event, listener);
  }

  off(event, listener) {
    if (event === 'destroy') this.destroyListeners.delete(listener);
    return super.off(event, listener);
  }
}

function createProvider(document) {
  return new HocuspocusProvider({
    name: 'awareness-lifecycle',
    document,
    url: 'ws://localhost:1',
    autoConnect: false,
    WebSocketPolyfill: class {
      constructor() {
        throw new Error('The lifecycle contract must not open a socket');
      }
    },
  });
}

function replaceProvider(document) {
  const provider = createProvider(document);
  const references = [new WeakRef(provider), new WeakRef(provider.awareness)];
  provider.destroy();
  return references;
}

test('destroying owned Awareness unregisters only its document callback', () => {
  const document = new TrackingDoc();
  const unrelated = () => {};
  document.on('destroy', unrelated);
  const retired = new Awareness(document);
  const live = new Awareness(document);
  let liveDestroyed = 0;
  live.on('destroy', () => { liveDestroyed += 1; });
  try {
    retired.destroy();
    assert.equal(document.destroyListeners.size, 2);
    assert.ok(document.destroyListeners.has(unrelated));
    live.setLocalStateField('user', { name: 'Live user' });
    assert.deepEqual(live.getLocalState(), { user: { name: 'Live user' } });
    document.destroy();
    assert.equal(liveDestroyed, 1);
    assert.equal(live.getLocalState(), null);
    assert.ok(document.destroyListeners.has(unrelated));
    assert.equal(document.destroyListeners.size, 1);
  } finally {
    retired.destroy();
    live.destroy();
    document.destroy();
  }
});

test('replacement awareness still exchanges presence updates', () => {
  const document = new Doc();
  const remoteDocument = new Doc();
  const retired = new Awareness(document);
  retired.destroy();
  const live = new Awareness(document);
  const remote = new Awareness(remoteDocument);
  try {
    live.setLocalStateField('user', { name: 'Replacement user' });
    applyAwarenessUpdate(remote, encodeAwarenessUpdate(live, [live.clientID]), 'contract');
    assert.deepEqual(remote.getStates().get(live.clientID), {
      user: { name: 'Replacement user' },
    });
    document.destroy();
    assert.equal(live.getLocalState(), null);
  } finally {
    live.destroy();
    remote.destroy();
    document.destroy();
    remoteDocument.destroy();
  }
});

test('a live document does not retain replaced providers or owned Awareness after GC', async () => {
  assert.equal(typeof globalThis.gc, 'function', 'Run this contract with node --expose-gc');
  const document = new TrackingDoc();
  const references = [];
  for (let cycle = 0; cycle < 24; cycle += 1) references.push(...replaceProvider(document));
  const live = createProvider(document);
  try {
    for (let checkpoint = 0; checkpoint < 20; checkpoint += 1) {
      await setImmediate();
      globalThis.gc();
    }
    assert.equal(document.destroyListeners.size, 1);
    assert.equal(references.filter((reference) => reference.deref() !== undefined).length, 0);
    live.awareness.setLocalStateField('user', { name: 'Current owner' });
    assert.deepEqual(live.awareness.getLocalState(), { user: { name: 'Current owner' } });
    assert.equal(document.isDestroyed, false);
    document.destroy();
    assert.equal(live.awareness.getLocalState(), null);
    assert.equal(document.destroyListeners.size, 0);
  } finally {
    live.destroy();
    document.destroy();
  }
});
