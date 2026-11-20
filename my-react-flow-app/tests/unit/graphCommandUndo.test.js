import { afterEach, describe, expect, it, vi } from 'vitest';

// Yjs decides whether a write joins the previous step from `lib0/time`'s
// `getUnixTime`, which is bound to `Date.now` when lib0 first loads. Replace
// `Date.now` before any import so the tests own that clock.
const clock = vi.hoisted(() => {
  const state = { now: 1_000_000 };
  Date.now = () => state.now;
  return state;
});

import { fromBase64 } from 'lib0/buffer';
import * as time from 'lib0/time';
import * as Y from 'yjs';

import {
  attachGraphCommandTransport,
  attachGraphUndoManager,
  cancelGraphLabelInput,
  commitGraphLabelInput,
  isUndoableTransaction,
  runGraphCommand,
  startGraphLabelInput,
} from '@/collaboration/graphCommands';
import {
  createEdgeRecord, createEntityRecord, readGraphRecord, setGraphField, setGraphPosition,
} from '@/yjs/graphRecords';
import schema from '../fixtures/musicSchema.json';

const GENERATION = 'G'.repeat(32);
const owner = { knowledgebase: 'music', token: 'alice-token', accountId: 'alice', localOnly: false };
const docs = [];
afterEach(() => { for (const doc of docs.splice(0)) doc.destroy(); });
const tick = (ms) => { clock.now += ms; };

const entity = (id, x = 0, y = 0) => createEntityRecord(
  { concept_uuid: id, type_name: 'musician', label: id, position_x: x, position_y: y }, schema);
const edge = (id, source, target) => createEdgeRecord(
  { arrow_uuid: id, type_name: 'generic_arrow', source_concept_uuid: source, target_concept_uuid: target }, schema);

/**
 * A real document with the real command transport (fake provider) and a real
 * `Y.UndoManager` over `entities`/`edges`, plus a peer that replays every
 * frame the way the server applies it.
 */
function fixture({ captureTimeout = 500, seed } = {}) {
  clock.now = 1_000_000;
  const doc = new Y.Doc();
  const peer = new Y.Doc();
  docs.push(doc, peer);
  const entities = doc.getMap('entities');
  const edges = doc.getMap('edges');
  doc.transact(() => seed?.(entities, edges), 'test:seed');
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));

  const sent = [];
  const rawUpdates = [];
  const provider = {
    boundDocumentUpdateHandler: (update) => rawUpdates.push(update),
    startSync() {},
    sendStateless: (json) => sent.push(JSON.parse(json)),
    configuration: { websocketProvider: { webSocket: { readyState: 1 } } },
  };
  attachGraphCommandTransport({
    document: doc, provider, owner, generation: GENERATION, ownerIsCurrent: () => true,
  });
  const undoManager = new Y.UndoManager([entities, edges], { captureTimeout, captureTransaction: isUndoableTransaction });
  const detach = attachGraphUndoManager(doc, undoManager);

  const run = (descriptor, mutation) => runGraphCommand(doc, descriptor, mutation);
  const commands = () => sent.filter((frame) => frame.type === 'changes-command');
  let replayed = 0;
  /** Apply the newly sent frames that carry an update to the peer; it must then equal the local document. */
  const replay = () => {
    const frames = sent.filter((frame) => frame.update !== undefined);
    for (; replayed < frames.length; replayed += 1) Y.applyUpdate(peer, fromBase64(frames[replayed].update));
    expect(readGraph(peer)).toEqual(readGraph(doc));
  };
  /** A collaborator's change: applied to the local document and to the peer. */
  const remote = (edit) => {
    const other = new Y.Doc();
    docs.push(other);
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    const vector = Y.encodeStateVector(doc);
    other.transact(() => edit(other.getMap('entities'), other.getMap('edges')), 'test:other');
    const update = Y.encodeStateAsUpdate(other, vector);
    Y.applyUpdate(doc, update, 'test:remote');
    Y.applyUpdate(peer, update, 'test:remote');
  };
  const peerRecord = (id) => readGraphRecord(peer.getMap('entities').get(id));
  return { doc, peer, entities, edges, sent, rawUpdates, undoManager, detach, run, commands, replay, remote, peerRecord };
}

function readGraph(doc) {
  const read = (map) => Object.fromEntries([...map].map(([id, record]) => [id, readGraphRecord(record)]));
  return { entities: read(doc.getMap('entities')), edges: read(doc.getMap('edges')) };
}

const seedA = (entities) => entities.set('a', entity('a'));
const seedAB = (entities) => { entities.set('a', entity('a')); entities.set('b', entity('b')); };
const labelOf = (f, id = 'a') => readGraphRecord(f.entities.get(id)).label;
const createNode = (f, id) => f.run({ kind: 'create', targets: [id] }, () => { f.entities.set(id, entity(id)); return true; });
const moveNode = (f, id, x, y) => f.run({ kind: 'move', targets: [id] }, () => setGraphPosition(f.entities.get(id), { x, y }));
const openLabel = (f, id = 'a') => {
  const handle = startGraphLabelInput(f.doc, { objectKind: 'concept', objectId: id, property: 'label' });
  const write = (value) => f.run({
    kind: 'set-field', targets: [id], objectKind: 'concept', property: 'label', labelInput: handle,
  }, () => setGraphField(f.entities.get(id), 'label', value, schema, { labelInput: handle }));
  return { handle, write, commit: () => commitGraphLabelInput(f.doc, handle),
    cancel: (restoreTo, mayMutate) => cancelGraphLabelInput(f.doc, handle, () => write(restoreTo), mayMutate) };
};

describe('the test clock', () => {
  it('is the clock Yjs uses to merge writes into a step', () => {
    expect(time.getUnixTime()).toBe(clock.now);
    tick(250);
    expect(time.getUnixTime()).toBe(clock.now);
  });
});

describe('undoable commands', () => {
  it('records a command as one step and keeps non-command writes out of the history', () => {
    const f = fixture();
    createNode(f, 'a');
    f.doc.transact(() => f.entities.set('seeded', entity('seeded')), 'test:remote-like');
    f.entities.get('a').set('label', 'unguarded write');
    expect(f.undoManager.undoStack).toHaveLength(1);
  });

  it('exposes undoable status for UndoManager captureTransaction', () => {
    const f = fixture();
    const seen = [];
    f.doc.on('afterTransaction', (transaction) => seen.push(isUndoableTransaction(transaction)));
    createNode(f, 'a');
    f.run({ kind: 'layout', targets: ['a'], undoable: false }, () => setGraphPosition(f.entities.get('a'), { x: 5, y: 5 }));
    f.doc.transact(() => f.entities.get('a').set('label', 'plain'));
    expect(seen).toEqual([true, false, false]);
  });

  it('does not capture a command that declares undoable false, yet still sends it', () => {
    const f = fixture({ seed: seedA });
    moveNode(f, 'a', 1, 1);
    const stack = f.undoManager.undoStack.length;
    expect(f.run({ kind: 'layout', targets: ['a'], undoable: false },
      () => setGraphPosition(f.entities.get('a'), { x: 99, y: 99 }))).toBe(true);
    expect(f.undoManager.undoStack).toHaveLength(stack);
    expect(f.commands().map((frame) => frame.command_kind)).toEqual(['move', 'layout']);
    f.replay();
  });
});

describe('commands unrelated to an open label input', () => {
  it('are their own step, before and after, and never merge into the label step', () => {
    const f = fixture({ seed: seedA });
    const { write, commit } = openLabel(f);
    write('x');
    moveNode(f, 'a', 10, 10);
    expect(f.undoManager.undoStack).toHaveLength(2);
    // The next keystroke starts the input's next step instead of joining the move.
    write('xy');
    expect(f.undoManager.undoStack).toHaveLength(3);
    commit();
    f.undoManager.undo();
    expect(labelOf(f)).toBe('x');
    expect(readGraphRecord(f.entities.get('a'))).toMatchObject({ position_x: 10, position_y: 10 });
  });

  it('are separate steps even when they run at the same instant as the keystrokes', () => {
    const f = fixture({ seed: seedAB });
    const { write, commit } = openLabel(f, 'a');
    write('x');
    moveNode(f, 'b', 5, 5);
    commit();
    f.undoManager.undo();
    expect(readGraphRecord(f.entities.get('b'))).toMatchObject({ position_x: 0, position_y: 0 });
    expect(labelOf(f)).toBe('x');
  });

  it('keep the label input of another object a separate step too', () => {
    const f = fixture({ seed: seedAB });
    const first = openLabel(f, 'a');
    const second = openLabel(f, 'b');
    first.write('x');
    second.write('y');
    expect(f.undoManager.undoStack).toHaveLength(2);
  });

  it('leave Escape to undo only the label and keep the command', () => {
    const f = fixture({ seed: seedA });
    const { write, cancel } = openLabel(f);
    write('x');
    moveNode(f, 'a', 10, 10);
    expect(cancel('a')).toBe(true);

    expect(labelOf(f)).toBe('a');
    expect(readGraphRecord(f.entities.get('a'))).toMatchObject({ position_x: 10, position_y: 10 });
    expect(f.undoManager.undoStack).toHaveLength(1);
    expect(f.undoManager.redoStack).toHaveLength(0);
    // The cancellation changes the label alone.
    const frame = f.sent.at(-1);
    expect(frame).toMatchObject({ type: 'changes-label-input', operation: 'cancel' });
    f.replay();
    expect(f.peerRecord('a')).toMatchObject({ label: 'a', position_x: 10, position_y: 10 });
    f.undoManager.undo();
    expect(readGraphRecord(f.entities.get('a'))).toMatchObject({ label: 'a', position_x: 0, position_y: 0 });
  });

  it('leave Escape to restore a session that an unrelated command split, without keeping its steps', () => {
    const f = fixture({ seed: seedA });
    const { write, cancel } = openLabel(f);
    write('x');
    moveNode(f, 'a', 10, 10);
    write('xy');
    expect(cancel('a')).toBe(true);
    expect(labelOf(f)).toBe('a');
    expect(readGraphRecord(f.entities.get('a'))).toMatchObject({ position_x: 10, position_y: 10 });
    expect(f.undoManager.undoStack).toHaveLength(1);
    expect(f.undoManager.redoStack).toHaveLength(0);
    f.replay();
  });
});

describe('step boundaries', () => {
  it('makes two commands less than 500 ms apart two steps', () => {
    const f = fixture({ seed: seedA });
    moveNode(f, 'a', 10, 10);
    tick(100);
    moveNode(f, 'a', 20, 20);
    expect(f.undoManager.undoStack).toHaveLength(2);
    f.undoManager.undo();
    expect(readGraphRecord(f.entities.get('a'))).toMatchObject({ position_x: 10, position_y: 10 });
  });

  it('ends the step after a command that ran inside an outer transaction', () => {
    const f = fixture({ seed: seedA });
    f.doc.transact(() => moveNode(f, 'a', 10, 10));
    tick(100);
    moveNode(f, 'a', 20, 20);
    expect(f.undoManager.undoStack).toHaveLength(2);
  });

  it('joins writes into one step only while a label input is open and splits at its commit', () => {
    const f = fixture({ seed: seedA });
    moveNode(f, 'a', 10, 10);
    const { write, commit } = openLabel(f);
    for (const value of ['j', 'ja', 'jaz', 'jazz', 'jazz!']) { tick(50); expect(write(value)).toBe(true); }
    expect(f.undoManager.undoStack).toHaveLength(2);
    expect(commit()).toBe(true);
    tick(50);
    moveNode(f, 'a', 30, 30);
    expect(f.undoManager.undoStack).toHaveLength(3);

    f.undoManager.undo();
    f.undoManager.undo();
    expect(labelOf(f)).toBe('a');
    expect(readGraphRecord(f.entities.get('a'))).toMatchObject({ position_x: 10, position_y: 10 });
    f.replay();
  });

  it('keeps a label session one step however many keystrokes it has', () => {
    const f = fixture({ seed: seedA });
    const { write, commit } = openLabel(f);
    for (let keystroke = 1; keystroke <= 25; keystroke += 1) { tick(20); write(`typed ${keystroke}`); }
    commit();
    expect(f.undoManager.undoStack).toHaveLength(1);
    f.undoManager.undo();
    expect(labelOf(f)).toBe('a');
  });

  it('keeps a label session one step when its keystrokes are more than 500 ms apart', () => {
    const f = fixture({ seed: seedA });
    const { write, commit } = openLabel(f);
    for (const value of ['j', 'ja', 'jaz', 'jazz']) { write(value); tick(600); }
    commit();
    expect(f.undoManager.undoStack).toHaveLength(1);
    expect(f.undoManager.undo()).not.toBeNull();
    expect(labelOf(f)).toBe('a');
    f.replay();
    expect(f.peerRecord('a').label).toBe('a');
    expect(f.undoManager.canUndo()).toBe(false);
  });

  it('does not let a slow session swallow the command that follows it', () => {
    const f = fixture({ seed: seedA });
    const { write, commit } = openLabel(f);
    write('j');
    tick(900);
    write('jazz');
    commit();
    moveNode(f, 'a', 3, 3);
    expect(f.undoManager.undoStack).toHaveLength(2);
  });

  it('keeps the capture window of the manager unchanged by a session', () => {
    const f = fixture({ seed: seedA });
    const { write, commit } = openLabel(f);
    write('j');
    tick(600);
    write('ja');
    commit();
    expect(f.undoManager.captureTimeout).toBe(500);
  });

  it('stops capturing again once a label input is committed', () => {
    const f = fixture({ seed: seedA });
    const { write, commit } = openLabel(f);
    write('renamed');
    commit();
    tick(10);
    moveNode(f, 'a', 3, 3);
    expect(f.undoManager.undoStack).toHaveLength(2);
  });

  it('does not stop capturing after detaching the undo manager', () => {
    const f = fixture({ seed: seedA });
    f.detach();
    moveNode(f, 'a', 10, 10);
    tick(10);
    moveNode(f, 'a', 20, 20);
    expect(f.undoManager.undoStack).toHaveLength(1);
  });
});

describe('cancelling without permission to mutate', () => {
  it('neither undoes nor drops the step and still closes the input with a metadata-only cancellation', () => {
    const f = fixture({ seed: seedA });
    const { write, cancel } = openLabel(f);
    write('typed');
    const dropped = [];
    f.undoManager.on('stack-item-dropped', (event) => dropped.push(event));
    const refuse = vi.fn();
    expect(cancel('a', refuse)).toBe(true);

    expect(refuse).toHaveBeenCalledTimes(1);
    expect(labelOf(f)).toBe('typed');
    expect(f.undoManager.undoStack).toHaveLength(1);
    expect(f.undoManager.redoStack).toHaveLength(0);
    expect(dropped).toEqual([]);
    const frame = f.sent.at(-1);
    expect(frame).toMatchObject({ type: 'changes-label-input', operation: 'cancel' });
    expect(frame).not.toHaveProperty('update');
    // The kept step is still undoable once mutation is permitted again.
    f.undoManager.undo();
    expect(labelOf(f)).toBe('a');
  });

  it('runs the undo exactly once through the guard when mutation is permitted', () => {
    const f = fixture({ seed: seedA });
    const { write, cancel } = openLabel(f);
    write('typed');
    const permit = vi.fn((apply) => apply());
    expect(cancel('a', permit)).toBe(true);
    expect(permit).toHaveBeenCalledTimes(1);
    expect(labelOf(f)).toBe('a');
    expect(f.undoManager.undoStack).toHaveLength(0);
    expect(f.undoManager.redoStack).toHaveLength(0);
  });

  it('keeps the step of a setter restore that the guard refused', () => {
    const f = fixture({ seed: seedA });
    const { write, handle } = openLabel(f);
    write('typed');
    f.doc.transact(() => {
      expect(cancelGraphLabelInput(f.doc, handle, () => false)).toBe(true);
    });
    expect(labelOf(f)).toBe('typed');
    expect(f.undoManager.undoStack).toHaveLength(1);
  });
});

describe('cancelled label input', () => {
  it('is the undo of its own step: the label returns and one undo then undoes the earlier rename', () => {
    const f = fixture({ seed: seedA });
    const first = openLabel(f);
    first.write('B');
    first.commit();
    f.replay();
    tick(5_000);

    const second = openLabel(f);
    second.write('BX');
    expect(second.cancel('B')).toBe(true);
    expect(labelOf(f)).toBe('B');
    // The cancelled session leaves neither an undo step nor a redo step.
    expect(f.undoManager.undoStack).toHaveLength(1);
    expect(f.undoManager.redoStack).toHaveLength(0);

    expect(f.undoManager.undo()).not.toBeNull();
    expect(labelOf(f)).toBe('a');
    f.replay();
    expect(f.peerRecord('a').label).toBe('a');
  });

  it('leaves no step and keeps earlier steps, whatever the number of keystrokes', () => {
    const f = fixture({ seed: seedA });
    moveNode(f, 'a', 10, 10);
    tick(100);
    const { write, cancel } = openLabel(f);
    write('x');
    write('xy');
    expect(cancel('a')).toBe(true);

    expect(labelOf(f)).toBe('a');
    expect(f.undoManager.undoStack).toHaveLength(1);
    expect(f.undoManager.redoStack).toHaveLength(0);
    f.undoManager.undo();
    expect(readGraphRecord(f.entities.get('a'))).toMatchObject({ label: 'a', position_x: 0, position_y: 0 });
    f.replay();
  });

  it('sends the restoration as the cancel frame of its input, not as an inverse command', () => {
    const f = fixture({ seed: seedA });
    const { write, cancel } = openLabel(f);
    write('x');
    cancel('a');
    expect(f.commands().map((frame) => frame.command_kind)).toEqual(['set-field']);
    const frame = f.sent.at(-1);
    expect(frame).toMatchObject({ type: 'changes-label-input', operation: 'cancel', object_id: 'a', property: 'label' });
    expect(frame).toHaveProperty('update');
    expect(frame).toHaveProperty('command_id');
    expect(f.rawUpdates).toEqual([]);
    f.replay();
    expect(f.peerRecord('a').label).toBe('a');
  });

  it('keeps a collaborator\'s change of another field made during the session', () => {
    const f = fixture({ seed: seedA });
    const { write, cancel } = openLabel(f);
    write('typed');
    f.remote((entities) => setGraphField(entities.get('a'), 'description', 'Theirs', schema));
    cancel('a');
    expect(readGraphRecord(f.entities.get('a'))).toMatchObject({ label: 'a', description: 'Theirs' });
    expect(f.undoManager.undoStack).toHaveLength(0);
    expect(f.undoManager.redoStack).toHaveLength(0);
    f.replay();
    expect(f.peerRecord('a')).toMatchObject({ label: 'a', description: 'Theirs' });
  });

  it('keeps a collaborator\'s change of the same label, without touching the earlier step', () => {
    const f = fixture({ seed: seedA });
    const first = openLabel(f);
    first.write('B');
    first.commit();
    tick(5_000);
    const { write, cancel } = openLabel(f);
    write('BX');
    f.remote((entities) => setGraphField(entities.get('a'), 'label', 'Theirs', schema));
    expect(cancel('B')).toBe(true);
    expect(labelOf(f)).toBe('Theirs');
    // Yjs would carry on to the previous step; only the session's step is handed to it.
    expect(f.undoManager.undoStack).toHaveLength(1);
    expect(f.undoManager.redoStack).toHaveLength(0);
    f.replay();
  });

  it('tells history listeners that the redo of the cancelled step was dropped', () => {
    const f = fixture({ seed: seedA });
    const dropped = [];
    f.undoManager.on('stack-item-dropped', (event) => dropped.push([event.type, f.undoManager.undoStack.length, f.undoManager.redoStack.length]));
    const first = openLabel(f);
    first.write('B');
    first.commit();
    tick(5_000);
    const { write, cancel } = openLabel(f);
    write('BX');
    cancel('B');
    // Emitted once the stacks are whole again.
    expect(dropped).toEqual([['redo', 1, 0]]);
  });

  it('releases what the cancelled step and its redo retained', () => {
    const f = fixture({ seed: seedA });
    const { write, cancel } = openLabel(f);
    write('x');
    const [step] = f.undoManager.undoStack;
    const retained = [];
    f.doc.transact((transaction) => {
      Y.iterateDeletedStructs(transaction, step.deletions, (item) => { if (item instanceof Y.Item) retained.push(item); });
    }, 'test:inspect');
    expect(retained.length).toBeGreaterThan(0);
    expect(retained.every((item) => item.keep)).toBe(true);
    cancel('a');
    expect(retained.every((item) => !item.keep)).toBe(true);
  });

  it('restores through its setter when the session made no step, and never captures that restore', () => {
    const f = fixture({ seed: seedA });
    const seen = [];
    f.doc.on('afterTransaction', (transaction) => seen.push([transaction.origin, isUndoableTransaction(transaction)]));
    const { cancel } = openLabel(f);
    // Someone else changed the label, so the restore really writes.
    f.remote((entities) => setGraphField(entities.get('a'), 'label', 'Theirs', schema));
    seen.length = 0;
    expect(cancel('a')).toBe(true);

    expect(labelOf(f)).toBe('a');
    expect(seen).toEqual([[null, false]]);
    expect(f.undoManager.undoStack).toHaveLength(0);
    expect(f.undoManager.redoStack).toHaveLength(0);
    f.replay();
    expect(f.peerRecord('a').label).toBe('a');
  });

  it('falls back to its setter inside an outer transaction and still leaves no step', () => {
    const f = fixture({ seed: seedA });
    const { write, cancel } = openLabel(f);
    write('x');
    f.doc.transact(() => expect(cancel('a')).toBe(true));
    expect(labelOf(f)).toBe('a');
    expect(f.undoManager.undoStack).toHaveLength(0);
    expect(f.undoManager.redoStack).toHaveLength(0);
  });
});

describe('undo and redo as attributed commands', () => {
  it('sends the undo of a created node and edge as one delete of both and its redo as a create', () => {
    const f = fixture();
    f.run({ kind: 'create', targets: ['node', 'arrow'] }, () => {
      f.doc.transact(() => {
        f.entities.set('node', entity('node'));
        f.edges.set('arrow', edge('arrow', 'node', 'node'));
      });
      return true;
    });
    f.replay();

    expect(f.undoManager.undo()).not.toBeNull();
    const [, undo] = f.commands();
    expect(undo).toMatchObject({ type: 'changes-command', command_kind: 'delete', target_ids: ['arrow', 'node'] });
    expect(undo).not.toHaveProperty('label_input_id');
    expect(f.entities.has('node') || f.edges.has('arrow')).toBe(false);
    f.replay();
    expect(f.peer.getMap('entities').has('node') || f.peer.getMap('edges').has('arrow')).toBe(false);

    expect(f.undoManager.redo()).not.toBeNull();
    const redo = f.commands()[2];
    expect(redo).toMatchObject({ command_kind: 'create', target_ids: ['arrow', 'node'] });
    expect(f.entities.has('node') && f.edges.has('arrow')).toBe(true);
    f.replay();
    expect(f.peer.getMap('entities').has('node') && f.peer.getMap('edges').has('arrow')).toBe(true);
    // The redo is an ordinary step in the history, not an edit recorded on top of it.
    expect(f.undoManager.undoStack).toHaveLength(1);
    expect(f.undoManager.redoStack).toHaveLength(0);
  });

  it('sends the undo of a cascaded delete as a create of the node and its edges', () => {
    const f = fixture({
      seed: (entities, edges) => {
        entities.set('a', entity('a', 5, 6));
        entities.set('b', entity('b', 7, 8));
        edges.set('ab', edge('ab', 'a', 'b'));
        edges.set('ba', edge('ba', 'b', 'a'));
        edges.set('bb', edge('bb', 'b', 'b'));
      },
    });
    const before = readGraph(f.doc);
    f.run({ kind: 'delete', targets: ['a'] }, () => {
      f.doc.transact(() => {
        for (const id of ['ab', 'ba']) f.edges.delete(id);
        f.entities.delete('a');
      });
      return true;
    });
    f.replay();
    expect(f.commands()[0]).toMatchObject({ command_kind: 'delete', target_ids: ['a'] });

    f.undoManager.undo();
    // The undo names the record it re-creates and the cascaded edges, but not the untouched ones.
    expect(f.commands()[1]).toMatchObject({ command_kind: 'create', target_ids: ['a', 'ab', 'ba'] });
    expect(readGraph(f.doc)).toEqual(before);
    f.replay();
    expect(readGraph(f.peer)).toEqual(before);

    f.undoManager.redo();
    expect(f.commands()[2]).toMatchObject({ command_kind: 'delete', target_ids: ['a', 'ab', 'ba'] });
    expect(f.entities.has('a')).toBe(false);
    f.replay();
    expect(f.peer.getMap('entities').has('a')).toBe(false);
  });

  it.each([
    ['move', ['a'], (f) => setGraphPosition(f.entities.get('a'), { x: 40, y: 50 }),
      { a: { position_x: 0, position_y: 0 } }, { a: { position_x: 40, position_y: 50 } }],
    ['layout', ['a', 'b'], (f) => {
      f.doc.transact(() => {
        setGraphPosition(f.entities.get('a'), { x: 40, y: 50 });
        setGraphPosition(f.entities.get('b'), { x: 60, y: 70 });
      });
      return true;
    }, { a: { position_x: 0, position_y: 0 }, b: { position_x: 0, position_y: 0 } },
    { a: { position_x: 40, position_y: 50 }, b: { position_x: 60, position_y: 70 } }],
    ['set-field', ['a'], (f) => setGraphField(f.entities.get('a'), 'label', 'Renamed', schema),
      { a: { label: 'a' } }, { a: { label: 'Renamed' } }],
  ])('keeps the %s kind for undo and redo and leaves the exact values on the peer', (kind, targets, mutation, before, after) => {
    const f = fixture({ seed: seedAB });
    f.run({ kind, targets }, () => mutation(f));
    f.replay();
    for (const [id, values] of Object.entries(after)) expect(f.peerRecord(id)).toMatchObject(values);

    f.undoManager.undo();
    const [original, undo] = f.commands();
    expect(undo).toMatchObject({ command_kind: kind, target_ids: targets });
    f.replay();
    for (const [id, values] of Object.entries(before)) {
      expect(f.peerRecord(id)).toMatchObject(values);
      expect(readGraphRecord(f.entities.get(id))).toMatchObject(values);
    }

    f.undoManager.redo();
    const redo = f.commands()[2];
    expect(redo).toMatchObject({ command_kind: kind, target_ids: targets });
    f.replay();
    for (const [id, values] of Object.entries(after)) expect(f.peerRecord(id)).toMatchObject(values);

    expect(new Set([original.command_id, undo.command_id, redo.command_id]).size).toBe(3);
    expect(new Set([original.request_id, undo.request_id, redo.request_id]).size).toBe(3);
  });

  it('targets only what the undo actually changes when a later edit kept part of the step', () => {
    const f = fixture({ seed: seedAB });
    f.run({ kind: 'layout', targets: ['a', 'b'] }, () => {
      f.doc.transact(() => {
        setGraphPosition(f.entities.get('a'), { x: 40, y: 50 });
        setGraphPosition(f.entities.get('b'), { x: 60, y: 70 });
      });
      return true;
    });
    f.replay();
    // Someone else moves b afterwards; Yjs then skips b while undoing.
    f.remote((entities) => setGraphPosition(entities.get('b'), { x: 999, y: 999 }));

    f.undoManager.undo();
    const undo = f.commands().at(-1);
    expect(undo).toMatchObject({ command_kind: 'layout', target_ids: ['a'] });
    expect(readGraphRecord(f.entities.get('a'))).toMatchObject({ position_x: 0, position_y: 0 });
    expect(readGraphRecord(f.entities.get('b'))).toMatchObject({ position_x: 999, position_y: 999 });
    f.replay();
    expect(f.peerRecord('a')).toMatchObject({ position_x: 0, position_y: 0 });
    expect(f.peerRecord('b')).toMatchObject({ position_x: 999, position_y: 999 });
  });

  it('sends undo and redo of a typed label session as a set-field of its record', () => {
    const f = fixture({ seed: seedA });
    const { write, commit } = openLabel(f);
    write('x');
    write('xy');
    commit();
    f.replay();
    expect(f.peerRecord('a').label).toBe('xy');

    f.undoManager.undo();
    f.replay();
    expect(f.peerRecord('a').label).toBe('a');
    f.undoManager.redo();
    f.replay();
    expect(f.peerRecord('a').label).toBe('xy');

    const frames = f.commands();
    expect(frames).toHaveLength(4);
    expect(frames.slice(2).map(({ command_kind, target_ids }) => [command_kind, target_ids]))
      .toEqual([['set-field', ['a']], ['set-field', ['a']]]);
    expect(frames.slice(2).every((frame) => !Object.hasOwn(frame, 'label_input_id'))).toBe(true);
  });

  it('does not send the undo as a raw provider update', () => {
    const f = fixture({ seed: seedA });
    moveNode(f, 'a', 10, 10);
    f.undoManager.undo();
    expect(f.rawUpdates).toEqual([]);
    expect(f.commands()).toHaveLength(2);
  });

  it('refuses to be nested inside another transaction and changes nothing', () => {
    const f = fixture({ seed: seedA });
    moveNode(f, 'a', 10, 10);
    tick(100);
    moveNode(f, 'a', 20, 20);
    f.undoManager.undo();
    const graph = readGraph(f.doc);
    const undoStack = [...f.undoManager.undoStack];
    const redoStack = [...f.undoManager.redoStack];
    const frames = f.sent.length;

    for (const direction of ['undo', 'redo']) {
      expect(() => f.doc.transact(() => f.undoManager[direction]())).toThrow(/inside another transaction/);
    }
    expect(readGraph(f.doc)).toEqual(graph);
    expect(f.undoManager.undoStack).toEqual(undoStack);
    expect(f.undoManager.redoStack).toEqual(redoStack);
    expect(f.sent).toHaveLength(frames);
    expect(f.rawUpdates).toEqual([]);

    // The manager still works when called the right way.
    expect(f.undoManager.redo()).not.toBeNull();
    expect(readGraphRecord(f.entities.get('a'))).toMatchObject({ position_x: 20, position_y: 20 });
  });

  it('gives the manager its own undo and redo back when it is detached', () => {
    const f = fixture({ seed: seedA });
    f.detach();
    expect(Object.hasOwn(f.undoManager, 'undo') || Object.hasOwn(f.undoManager, 'redo')).toBe(false);
    expect(f.undoManager.undo).toBe(Y.UndoManager.prototype.undo);
    moveNode(f, 'a', 10, 10);
    expect(() => f.doc.transact(() => f.undoManager.undo())).not.toThrow();
  });

  it('keeps redo available after an un-nested undo', () => {
    const f = fixture({ seed: seedA });
    moveNode(f, 'a', 10, 10);
    f.undoManager.undo();
    expect(f.undoManager.canRedo()).toBe(true);
    f.undoManager.redo();
    expect(readGraphRecord(f.entities.get('a'))).toMatchObject({ position_x: 10, position_y: 10 });
  });
});
