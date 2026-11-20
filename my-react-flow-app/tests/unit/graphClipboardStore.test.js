import { describe, expect, it, vi } from 'vitest';

import { createGraphClipboardStore } from '../../src/clipboard/graphClipboardStore';
import { buildClipboardPayload, serializeClipboardPayload } from '../../src/clipboard/graphClipboardFormat';

/** BroadcastChannel double: every channel with the same name hears the others. */
function createChannelNetwork() {
  const channels = new Set();
  return () => {
    const channel = {
      onmessage: null,
      postMessage(data) {
        for (const other of channels) {
          if (other !== channel) other.onmessage?.({ data: structuredClone(data) });
        }
      },
      close() {
        channels.delete(channel);
      },
    };
    channels.add(channel);
    return channel;
  };
}

function entryFor(id, label) {
  const payload = buildClipboardPayload({
    id,
    source: { kbSlug: 'music', schemaName: 'music' },
    schema: { concept_types: [{ type_name: 'genre', attributes: [] }], arrow_types: [] },
    concepts: [{
      record: { concept_uuid: `${id}-concept`, type_name: 'genre', label },
      position: { x: 0, y: 0 },
      size: { width: 160, height: 60 },
      wiki: null,
    }],
    relations: [],
    resolveLinkTarget: () => null,
  });
  return { payload, ...serializeClipboardPayload(payload) };
}

const ENTRY = entryFor('payload-1', 'Jazz');
const OTHER = entryFor('payload-2', 'Rock');

describe('graphClipboardStore', () => {
  it('holds a copied entry without a cut record', () => {
    const store = createGraphClipboardStore({ createChannel: () => null });
    store.setCopy(ENTRY);
    expect(store.getEntry()).toEqual(ENTRY);
    expect(store.getCutRecord()).toBeNull();
  });

  it('remembers a cut until its first restore', () => {
    const store = createGraphClipboardStore({ createChannel: () => null });
    const createdAt = { concepts: { a: '2020-01-01T00:00:00' }, relations: {} };
    store.setCut(ENTRY, { kbSlug: 'music', boundaryRelations: [{ id: 'edge' }], createdAt });
    expect(store.getCutRecord()).toEqual({
      payloadId: 'payload-1', kbSlug: 'music', boundaryRelations: [{ id: 'edge' }], createdAt, consumed: false,
    });
    store.consumeCut('other-payload');
    expect(store.getCutRecord().consumed).toBe(false);
    store.consumeCut('payload-1');
    expect(store.getCutRecord().consumed).toBe(true);
  });

  it('replaces a cut record with the next copy', () => {
    const store = createGraphClipboardStore({ createChannel: () => null });
    store.setCut(ENTRY, { kbSlug: 'music', boundaryRelations: [] });
    store.setCopy(OTHER);
    expect(store.getCutRecord()).toBeNull();
  });

  it('notifies subscribers and stops after unsubscribe', () => {
    const store = createGraphClipboardStore({ createChannel: () => null });
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.setCopy(ENTRY);
    store.clear();
    unsubscribe();
    store.setCopy(OTHER);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('shares the latest copy with other tabs but keeps the cut record local', () => {
    const createChannel = createChannelNetwork();
    const tabA = createGraphClipboardStore({ createChannel });
    const tabB = createGraphClipboardStore({ createChannel });
    tabB.getEntry(); // subscribe tab B to the channel

    tabA.setCut(ENTRY, { kbSlug: 'music', boundaryRelations: [] });

    expect(tabB.getEntry()).toEqual(ENTRY);
    expect(tabB.getCutRecord()).toBeNull();
    expect(tabA.getCutRecord()).not.toBeNull();
  });

  it('clears every tab when one of them copies something else', () => {
    const createChannel = createChannelNetwork();
    const tabA = createGraphClipboardStore({ createChannel });
    const tabB = createGraphClipboardStore({ createChannel });
    tabB.setCopy(ENTRY);
    const listener = vi.fn();
    tabB.subscribe(listener);

    tabA.clear();

    expect(tabB.getEntry()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps a pending cut through foreign copies and pastes until it is restored', () => {
    const store = createGraphClipboardStore({ createChannel: () => null });
    store.setCut(ENTRY, { kbSlug: 'music', boundaryRelations: [{ id: 'edge' }] });
    store.clear();
    expect(store.getEntry()).toEqual(ENTRY);
    expect(store.getCutRecord().consumed).toBe(false);
    store.consumeCut('payload-1');
    store.clear();
    expect(store.getEntry()).toBeNull();
    expect(store.getCutRecord()).toBeNull();
  });

  it('keeps this tab\u2019s pending cut when another tab clears', () => {
    const createChannel = createChannelNetwork();
    const tabA = createGraphClipboardStore({ createChannel });
    const tabB = createGraphClipboardStore({ createChannel });
    tabB.setCut(ENTRY, { kbSlug: 'music', boundaryRelations: [] });
    tabA.clear();
    expect(tabB.getEntry()).toEqual(ENTRY);
    expect(tabB.getCutRecord()).not.toBeNull();
  });

  it('forgets a pending cut in every tab on logout', () => {
    const createChannel = createChannelNetwork();
    const tabA = createGraphClipboardStore({ createChannel });
    const tabB = createGraphClipboardStore({ createChannel });
    tabB.setCut(ENTRY, { kbSlug: 'music', boundaryRelations: [] });
    tabA.forget();
    expect(tabB.getEntry()).toBeNull();
    expect(tabB.getCutRecord()).toBeNull();
  });

  it('forgets everything, a pending cut included, on logout', () => {
    const store = createGraphClipboardStore({ createChannel: () => null });
    store.setCut(ENTRY, { kbSlug: 'music', boundaryRelations: [] });
    store.forget();
    expect(store.getEntry()).toBeNull();
    expect(store.getCutRecord()).toBeNull();
  });

  it('ignores malformed channel messages', () => {
    const createChannel = createChannelNetwork();
    const tabB = createGraphClipboardStore({ createChannel });
    tabB.setCopy(ENTRY);
    const intruder = createChannel();
    intruder.postMessage({ type: 'set', entry: { html: 42 } });
    intruder.postMessage('nonsense');
    expect(tabB.getEntry()).toEqual(ENTRY);
  });

  it('accepts an entry from another tab only if its HTML validates under the same payload id', () => {
    const createChannel = createChannelNetwork();
    const tabB = createGraphClipboardStore({ createChannel });
    tabB.setCopy(ENTRY);
    const olderBuild = createChannel();
    olderBuild.postMessage({ type: 'set', entry: { payload: { id: 'off-spec' }, html: '<div></div>', text: '' } });
    olderBuild.postMessage({ type: 'set', entry: { ...OTHER, payload: { ...OTHER.payload, id: 'mismatch' } } });
    expect(tabB.getEntry()).toEqual(ENTRY);

    olderBuild.postMessage({ type: 'set', entry: { ...OTHER, payload: { ...OTHER.payload, extra: 'dropped' } } });
    expect(tabB.getEntry()).toEqual(OTHER);
  });

  it('keeps a copy that never reached the system clipboard through foreign pastes until it is replaced', () => {
    const store = createGraphClipboardStore({ createChannel: () => null });
    store.setCopy(ENTRY);
    store.protect('other-payload');
    store.clear();
    expect(store.getEntry()).toBeNull();
    store.setCopy(ENTRY);
    store.protect('payload-1');
    store.clear();
    expect(store.getEntry()).toEqual(ENTRY);
    store.setCopy(OTHER);
    store.clear();
    expect(store.getEntry()).toBeNull();
  });

  it('mirrors a pasted payload for Paste here and shares it with other tabs', () => {
    const createChannel = createChannelNetwork();
    const tabA = createGraphClipboardStore({ createChannel });
    const tabB = createGraphClipboardStore({ createChannel });
    tabB.getEntry(); // subscribe tab B to the channel
    tabA.setCopy(ENTRY);
    tabA.consumeCut('payload-1');

    tabA.rememberPasted(OTHER);

    expect(tabA.getEntry()).toEqual(OTHER);
    expect(tabA.getCutRecord()).toBeNull();
    expect(tabB.getEntry()).toEqual(OTHER);
  });

  it('keeps a pending cut, and a copy that never reached the system clipboard, when another payload is pasted', () => {
    const store = createGraphClipboardStore({ createChannel: () => null });
    store.setCut(ENTRY, { kbSlug: 'music', boundaryRelations: [{ id: 'edge' }] });
    store.rememberPasted(OTHER);
    expect(store.getEntry()).toEqual(ENTRY);
    expect(store.getCutRecord()).toEqual(expect.objectContaining({ payloadId: 'payload-1', consumed: false }));

    store.setCopy(ENTRY);
    store.protect('payload-1');
    store.rememberPasted(OTHER);
    expect(store.getEntry()).toEqual(ENTRY);
  });

  it('keeps a pending cut, and a copy that never reached the system clipboard, when another tab pastes another payload', () => {
    const createChannel = createChannelNetwork();
    const cutting = createGraphClipboardStore({ createChannel });
    const copying = createGraphClipboardStore({ createChannel });
    const pasting = createGraphClipboardStore({ createChannel });
    cutting.setCut(ENTRY, { kbSlug: 'music', boundaryRelations: [] });
    copying.getEntry(); // subscribe to the channel
    pasting.getEntry();
    copying.setCopy(ENTRY);
    copying.protect('payload-1');

    pasting.rememberPasted(OTHER);

    expect(cutting.getEntry()).toEqual(ENTRY);
    expect(cutting.getCutRecord()).toEqual(expect.objectContaining({ payloadId: 'payload-1', consumed: false }));
    expect(copying.getEntry()).toEqual(ENTRY);
  });

  it('accepts a pasted payload from another tab only if its HTML validates under the same payload id', () => {
    const createChannel = createChannelNetwork();
    const tabB = createGraphClipboardStore({ createChannel });
    tabB.setCopy(ENTRY);
    const olderBuild = createChannel();
    olderBuild.postMessage({ type: 'pasted', entry: { ...OTHER, payload: { ...OTHER.payload, id: 'mismatch' } } });
    expect(tabB.getEntry()).toEqual(ENTRY);
    olderBuild.postMessage({ type: 'pasted', entry: OTHER });
    expect(tabB.getEntry()).toEqual(OTHER);
  });

  it('closes its channel when disposed', () => {
    const close = vi.fn();
    const store = createGraphClipboardStore({ createChannel: () => ({ postMessage() {}, close, onmessage: null }) });
    store.setCopy(ENTRY);
    store.dispose();
    expect(close).toHaveBeenCalledTimes(1);
  });
});
