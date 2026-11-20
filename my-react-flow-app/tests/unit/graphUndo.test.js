import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import {
  attachGraphCommandTransport, cancelGraphLabelInput, commitGraphLabelInput, runGraphCommand, startGraphLabelInput,
} from '@/collaboration/graphCommands';
import { GRAPH_HISTORY_DEPTH, createGraphUndo } from '@/collaboration/graphUndo';
import {
  createEdgeRecord, createEntityRecord, readGraphRecord, replaceGraphType, setGraphField, setGraphPosition,
} from '@/yjs/graphRecords';
import { MAX_GRAPH_RECORDS } from '@/yjs/graphCapacity';
import { createEntityAndEdgeTransaction } from '@/yjs/graphTransactions';
import schema from '../fixtures/musicSchema.json';

const LINK = 'test:link';
const GENERATION = 'G'.repeat(32);
const owner = { knowledgebase: 'music', token: 'alice-token', accountId: 'alice', localOnly: false };
const docs = [];
afterEach(() => { for (const doc of docs.splice(0)) doc.destroy(); });

const entity = (id, { x = 0, y = 0, label = id, type = 'musician', ...rest } = {}) => createEntityRecord(
  { concept_uuid: id, type_name: type, label, position_x: x, position_y: y, ...rest }, schema);
const edge = (id, source, target, rest = {}) => createEdgeRecord(
  { arrow_uuid: id, type_name: 'generic_arrow', source_concept_uuid: source, target_concept_uuid: target, ...rest }, schema);

function readGraph(doc) {
  const read = (map) => Object.fromEntries([...map].map(([id, record]) => [id, readGraphRecord(record)]));
  return { entities: read(doc.getMap('entities')), edges: read(doc.getMap('edges')) };
}

/**
 * Alice is this tab: a document with a graph undo history. Bob is a
 * collaborator whose document is connected to hers; every update either of them
 * makes reaches the other immediately, so both always hold the same state.
 */
function fixture({ seed, canMutate = true, depth, transport = false, connected = true, clientIds } = {}) {
  const alice = new Y.Doc();
  const bob = new Y.Doc();
  docs.push(alice, bob);
  // Concurrent writes to one key are ordered by client ID, so tests that need
  // a deterministic winner fix the IDs before anything is written.
  if (clientIds) [alice.clientID, bob.clientID] = clientIds;
  alice.transact(() => seed?.(alice.getMap('entities'), alice.getMap('edges')), 'test:seed');
  Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice));
  if (connected) {
    alice.on('update', (update, origin) => { if (origin !== LINK) Y.applyUpdate(bob, update, LINK); });
    bob.on('update', (update, origin) => { if (origin !== LINK) Y.applyUpdate(alice, update, LINK); });
  }

  const state = { canMutate, ownerIsCurrent: true };
  const sent = [];
  if (transport) {
    const provider = {
      boundDocumentUpdateHandler: () => {},
      startSync() {},
      sendStateless: (json) => sent.push(JSON.parse(json)),
      configuration: { websocketProvider: { webSocket: { readyState: 1 } } },
    };
    attachGraphCommandTransport({
      document: alice, provider, owner, generation: GENERATION, ownerIsCurrent: () => state.ownerIsCurrent,
    });
  }
  const history = createGraphUndo(alice, { canMutate: () => state.canMutate, ...(depth ? { depth } : {}) });
  const f = {
    alice, bob, history, state, sent,
    entities: alice.getMap('entities'),
    edges: alice.getMap('edges'),
    um: history.undoManager,
    run: (descriptor, mutation) => runGraphCommand(alice, descriptor, mutation),
    bobEdit: (edit) => bob.transact(() => edit(bob.getMap('entities'), bob.getMap('edges')), 'test:bob'),
    graph: () => readGraph(alice),
    record: (id) => readGraphRecord(alice.getMap('entities').get(id)),
    edgeRecord: (id) => readGraphRecord(alice.getMap('edges').get(id)),
    /** Exchange what each document has not seen yet (for a fixture that is not `connected`). */
    sync: () => {
      Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice, Y.encodeStateVector(bob)), LINK);
      Y.applyUpdate(alice, Y.encodeStateAsUpdate(bob, Y.encodeStateVector(alice)), LINK);
    },
    /** Both documents hold exactly the same graph. */
    expectConverged: () => expect(readGraph(bob)).toEqual(readGraph(alice)),
  };
  return f;
}

const seedA = (entities) => entities.set('a', entity('a', { label: 'Jazz' }));
const seedAB = (entities) => { entities.set('a', entity('a', { label: 'Jazz' })); entities.set('b', entity('b')); };
const seedABC = (entities, edges) => {
  for (const id of ['a', 'b', 'c']) entities.set(id, entity(id));
  edges.set('ab', edge('ab', 'a', 'b'));
  edges.set('ac', edge('ac', 'a', 'c'));
};

const command = {
  create: (f, id, options) => f.run({ kind: 'create', targets: [id] }, () => { f.entities.set(id, entity(id, options)); return true; }),
  // The production transaction of a node with its edge (App: create from a CCN, a wiki link or a drag).
  createWithEdge: (f, id, edgeId, other, { label = id, x = 0, y = 0, type = 'musician', registerWiki = false } = {}) => f.run(
    { kind: 'create', targets: [id, edgeId] },
    () => createEntityAndEdgeTransaction(f.alice, {
      concept_uuid: id, type_name: type, label, position_x: x, position_y: y,
    }, {
      arrow_uuid: edgeId, type_name: 'generic_arrow', source_concept_uuid: other, target_concept_uuid: id,
    }, { schema, registerWiki }),
  ),
  createEdge: (f, id, source, target) => f.run({ kind: 'create', targets: [id] }, () => { f.edges.set(id, edge(id, source, target)); return true; }),
  deleteNodes: (f, ids) => f.run({ kind: 'delete', targets: ids }, () => {
    f.alice.transact(() => {
      for (const [edgeId, record] of f.edges) {
        if (ids.includes(record.get('source_concept_uuid')) || ids.includes(record.get('target_concept_uuid'))) f.edges.delete(edgeId);
      }
      for (const id of ids) f.entities.delete(id);
    });
    return true;
  }),
  deleteEdge: (f, id) => f.run({ kind: 'delete', targets: [id] }, () => f.edges.delete(id) || true),
  rename: (f, id, label) => f.run({ kind: 'set-field', targets: [id] },
    () => setGraphField(f.entities.get(id), 'label', label, schema)),
  renameArrow: (f, id, label) => f.run({ kind: 'set-field', targets: [id] },
    () => setGraphField(f.edges.get(id), 'label_forward', label, schema)),
  describe: (f, id, text) => f.run({ kind: 'set-field', targets: [id] },
    () => setGraphField(f.entities.get(id), 'description', text, schema)),
  setTyped: (f, id, field, value) => f.run({ kind: 'set-field', targets: [id] },
    () => setGraphField(f.entities.get(id), field, value, schema)),
  changeType: (f, id, type, initial) => f.run({ kind: 'set-field', targets: [id] },
    () => replaceGraphType(f.entities.get(id), type, schema, initial)),
  flip: (f, id) => f.run({ kind: 'set-field', targets: [id] },
    () => setGraphField(f.edges.get(id), 'flipped_direction', !f.edges.get(id).get('flipped_direction'), schema)),
  move: (f, ids, x, y) => f.run({ kind: 'move', targets: ids }, () => {
    f.alice.transact(() => { for (const id of ids) setGraphPosition(f.entities.get(id), { x, y }); });
    return true;
  }),
  layout: (f, ids, x, y) => f.run({ kind: 'layout', targets: ids }, () => {
    f.alice.transact(() => { for (const id of ids) setGraphPosition(f.entities.get(id), { x, y }); });
    return true;
  }),
};

/** The exact result of undo() or redo(); a step that was applied also lists the concepts and arrows it is about. */
const result = (status, label, extra = {}) => ({
  status,
  label,
  skipped: [],
  deadEdges: 0,
  ...(status === 'done' || status === 'partial' ? { affected: expect.any(Array), affectedArrows: expect.any(Array) } : {}),
  ...extra,
});

/**
 * Run undo or redo exactly `statuses.length` times, assert each result's status,
 * and then that nothing is left to do in that direction.
 */
function drain(f, direction, statuses) {
  const results = statuses.map(() => f.history[direction]());
  expect(results.map(({ status }) => status)).toEqual(statuses);
  expect(f.history[direction]().status).toBe('empty');
  return results;
}

/** Items the step retains for undo (`item.keep`). */
function retained(f, stackItem) {
  const items = [];
  f.alice.transact((tr) => {
    Y.iterateDeletedStructs(tr, stackItem.deletions, (item) => { if (item instanceof Y.Item) items.push(item); });
  }, 'test:inspect');
  return items;
}

describe('field skip (rule 1)', () => {
  it('keeps what a collaborator changed later and restores the rest as a partial undo', () => {
    const f = fixture({ seed: seedA });
    f.run({ kind: 'set-field', targets: ['a'] }, () => {
      f.alice.transact(() => {
        setGraphField(f.entities.get('a'), 'label', 'Bebop', schema);
        setGraphField(f.entities.get('a'), 'description', 'Fast jazz', schema);
      });
      return true;
    });
    f.bobEdit((entities) => setGraphField(entities.get('a'), 'label', 'Hard bop', schema));

    expect(f.history.undo()).toEqual(result('partial', 'rename of “Bebop”', {
      skipped: [{ kind: 'concept', id: 'a', field: 'label' }],
    }));
    expect(f.record('a')).toMatchObject({ label: 'Hard bop' });
    expect(f.record('a').description).toBeUndefined();
    f.expectConverged();

    // Redo repeats only what the undo did: nothing of it was changed since, so nothing is skipped.
    expect(f.history.redo()).toEqual(result('done', 'rename of “Bebop”'));
    expect(f.record('a')).toMatchObject({ label: 'Hard bop', description: 'Fast jazz' });
    f.expectConverged();
  });

  it('lists every skipped field of a record, typed attributes included, and nothing else', () => {
    const f = fixture({ seed: seedA });
    f.run({ kind: 'set-field', targets: ['a'] }, () => {
      f.alice.transact(() => {
        setGraphField(f.entities.get('a'), 'label', 'Bebop', schema);
        setGraphField(f.entities.get('a'), 'birth_year', 1926, schema);
        setGraphField(f.entities.get('a'), 'description', 'Fast jazz', schema);
      });
      return true;
    });
    f.bobEdit((entities) => {
      setGraphField(entities.get('a'), 'label', 'Hard bop', schema);
      setGraphField(entities.get('a'), 'birth_year', 1930, schema);
    });
    const undone = f.history.undo();
    const byField = (left, right) => left.field.localeCompare(right.field);
    expect({ ...undone, skipped: [...undone.skipped].sort(byField) }).toEqual(result('partial', 'rename of “Bebop”', {
      skipped: [{ kind: 'concept', id: 'a', field: 'birth_year' }, { kind: 'concept', id: 'a', field: 'label' }],
    }));
    expect(f.record('a')).toMatchObject({ label: 'Hard bop', birth_year: 1930 });
  });

  it('reports done when nothing was changed in the meantime', () => {
    const f = fixture({ seed: seedA });
    command.rename(f, 'a', 'Bebop');
    f.bobEdit((entities) => setGraphPosition(entities.get('a'), { x: 5, y: 5 }));
    expect(f.history.undo()).toEqual(result('done', 'rename of “Bebop”'));
    expect(f.record('a')).toMatchObject({ label: 'Jazz', position_x: 5, position_y: 5 });
  });

  it('does not count what the step created and deleted within itself as skipped', () => {
    const f = fixture({ seed: seedA });
    f.run({ kind: 'set-field', targets: ['a'] }, () => {
      f.alice.transact(() => {
        setGraphField(f.entities.get('a'), 'birth_year', 1926, schema);
        setGraphField(f.entities.get('a'), 'birth_year', null, schema);
        setGraphField(f.entities.get('a'), 'label', 'Bebop', schema);
      });
      return true;
    });
    expect(f.history.undo()).toEqual(result('done', 'rename of “Bebop”'));
  });
});

describe('one step per call (rule 2)', () => {
  it('drops a fully overwritten step, changes nothing and leaves the earlier step for the next call', () => {
    const f = fixture({ seed: seedAB });
    command.rename(f, 'a', 'Bebop');
    command.move(f, ['b'], 10, 10);
    f.bobEdit((entities) => setGraphPosition(entities.get('b'), { x: 99, y: 99 }));
    const [, moveStep] = f.um.undoStack;
    const retention = retained(f, moveStep);
    expect(retention.length).toBeGreaterThan(0);
    const dropped = vi.fn();
    f.um.on('stack-item-dropped', dropped);

    const before = f.graph();
    expect(f.history.undo()).toEqual(result('blocked', 'move of “b”', {
      skipped: [{ kind: 'concept', id: 'b', field: 'position' }],
    }));
    expect(f.graph()).toEqual(before);
    // Only the blocked step left the history; the earlier rename is untouched.
    expect(f.um.undoStack).toHaveLength(1);
    expect(f.um.redoStack).toHaveLength(0);
    expect(dropped).toHaveBeenCalledOnce();
    expect(dropped.mock.calls[0][0]).toMatchObject({ stackItem: moveStep, type: 'undo' });
    expect(retention.every((item) => !item.keep)).toBe(true);

    expect(f.history.undo()).toEqual(result('done', 'rename of “Bebop”'));
    expect(f.record('a').label).toBe('Jazz');
    expect(f.record('b')).toMatchObject({ position_x: 99, position_y: 99 });
  });

  it('undoes only the top step even when it leaves earlier steps that would also have an effect', () => {
    const f = fixture({ seed: seedAB });
    command.rename(f, 'a', 'Bebop');
    command.rename(f, 'b', 'Cool');
    expect(f.history.undo()).toEqual(result('done', 'rename of “Cool”'));
    expect(f.record('a').label).toBe('Bebop');
    expect(f.um.undoStack).toHaveLength(1);
    expect(f.um.redoStack).toHaveLength(1);
  });

  it('also hands redo only its top step and drops a blocked redo', () => {
    const f = fixture({ seed: seedAB });
    command.move(f, ['a'], 10, 10);
    command.move(f, ['b'], 20, 20);
    f.history.undo();
    f.history.undo();
    f.bobEdit((entities) => setGraphPosition(entities.get('b'), { x: 99, y: 99 }));
    // Redo order is a first, then b; b's redo is overwritten.
    expect(f.history.redo()).toEqual(result('done', 'move of “Jazz”'));
    expect(f.history.redo()).toEqual(result('blocked', 'move of “b”', { skipped: [{ kind: 'concept', id: 'b', field: 'position' }] }));
    expect(f.um.redoStack).toHaveLength(0);
    expect(f.record('b')).toMatchObject({ position_x: 99, position_y: 99 });
  });

  it('answers empty when there is nothing to undo or redo', () => {
    const f = fixture({ seed: seedA });
    expect(f.history.undo()).toEqual({ status: 'empty', label: null, skipped: [], deadEdges: 0 });
    expect(f.history.redo()).toEqual({ status: 'empty', label: null, skipped: [], deadEdges: 0 });
  });
});

describe('undo of a create (rule 3)', () => {
  it('is refused when someone else connected an edge to the new node, drops the step and keeps earlier steps reachable', () => {
    const f = fixture({ seed: seedAB });
    command.rename(f, 'a', 'Bebop');
    f.run({ kind: 'create', targets: ['n'] }, () => {
      f.alice.transact(() => {
        f.entities.set('n', entity('n', { label: 'New concept' }));
        setGraphField(f.entities.get('b'), 'label', 'Swing', schema);
      });
      return true;
    });
    f.bobEdit((entities, edges) => edges.set('theirs', edge('theirs', 'a', 'n')));
    const [, createStep] = f.um.undoStack;
    const retention = retained(f, createStep);
    expect(retention.length).toBeGreaterThan(0);
    const dropped = vi.fn();
    f.um.on('stack-item-dropped', dropped);
    const before = f.graph();

    expect(f.history.undo()).toEqual(result('refused', 'create of “New concept”', { reason: 'connected' }));
    expect(f.graph()).toEqual(before);
    f.expectConverged();
    expect(f.um.undoStack).toHaveLength(1);
    expect(f.um.redoStack).toHaveLength(0);
    expect(dropped).toHaveBeenCalledOnce();
    expect(dropped.mock.calls[0][0]).toMatchObject({ stackItem: createStep, type: 'undo' });
    expect(retention.every((item) => !item.keep)).toBe(true);

    expect(f.history.undo()).toEqual(result('done', 'rename of “Bebop”'));
    expect(f.record('a').label).toBe('Jazz');
  });

  it('undoes a create whose edge was made by this tab, in the same step or in a later undone step', () => {
    const f = fixture({ seed: seedA });
    command.createWithEdge(f, 'n', 'e', 'a', { label: 'New concept' });
    command.createEdge(f, 'later', 'n', 'a');
    expect(f.history.undo()).toEqual(result('done', 'create of an arrow'));
    expect(f.history.undo()).toEqual(result('done', 'create of “New concept” and 1 arrow'));
    expect(f.graph()).toEqual({ entities: { a: f.record('a') }, edges: {} });
    f.expectConverged();
  });

  it('still undoes a create after a redo made it new items', () => {
    const f = fixture({ seed: seedA });
    command.createWithEdge(f, 'n', 'e', 'a');
    f.history.undo();
    f.history.redo();
    expect(f.history.undo()).toEqual(result('done', 'create of “n” and 1 arrow'));
    expect(f.entities.has('n') || f.edges.has('e')).toBe(false);
  });

  it('knows this tab\'s edge again after the delete of it was undone and its redo was cleared', () => {
    const f = fixture({ seed: seedA });
    command.createWithEdge(f, 'n', 'e', 'a');
    command.deleteNodes(f, ['n']);
    f.history.undo(); // n and e are new items now; the create step still names the old ones
    command.rename(f, 'a', 'Bebop'); // clears the redo stack that knew the new items
    f.history.undo();
    expect(f.history.undo()).toEqual(result('done', 'create of “n” and 1 arrow'));
    expect(f.entities.has('n') || f.edges.has('e')).toBe(false);
  });

  it('counts an edge someone else made as theirs even after this tab deleted it and undid that', () => {
    const f = fixture({ seed: seedA });
    command.create(f, 'n');
    f.bobEdit((entities, edges) => edges.set('theirs', edge('theirs', 'a', 'n')));
    command.deleteEdge(f, 'theirs');
    // Undoing the delete makes the edge a new struct, now part of this tab's redo history, but it is still theirs.
    expect(f.history.undo()).toEqual(result('done', 'delete of an arrow'));
    expect(f.edges.has('theirs')).toBe(true);
    const before = f.graph();

    expect(f.history.undo()).toEqual(result('refused', 'create of “n”', { reason: 'connected' }));
    expect(f.graph()).toEqual(before);
    f.expectConverged();
    expect(f.um.undoStack).toHaveLength(0);
  });

  it('is refused for the redo of a delete when someone connected an edge to the restored node', () => {
    const f = fixture({ seed: seedAB });
    command.rename(f, 'a', 'Bebop');
    command.deleteNodes(f, ['b']);
    f.history.undo();
    f.bobEdit((entities, edges) => edges.set('theirs', edge('theirs', 'a', 'b')));
    const before = f.graph();
    const [earlier] = f.um.undoStack;

    expect(f.history.redo()).toEqual(result('refused', 'delete of “b”', { reason: 'connected' }));
    expect(f.entities.has('b')).toBe(true);
    expect(f.edges.has('theirs')).toBe(true);
    expect(f.graph()).toEqual(before);
    f.expectConverged();
    expect(f.um.redoStack).toHaveLength(0);
    expect(f.um.undoStack).toEqual([earlier]);
  });
});

describe('create through the production transaction', () => {
  const frames = (f) => f.sent.map(({ command_kind: kind, target_ids: targets }) => [kind, targets]);

  it('is one step that undoes and redoes as one command each, without a wiki registry entry', () => {
    const f = fixture({ seed: seedA, transport: true });
    const seeded = f.graph();
    expect(command.createWithEdge(f, 'n', 'e', 'a', { label: 'New concept' })).toBe(true);
    expect(f.um.undoStack).toHaveLength(1);
    expect(f.alice.getMap('wikis').has('n')).toBe(false);
    const created = f.graph();

    expect(f.history.undo()).toEqual(result('done', 'create of “New concept” and 1 arrow'));
    expect(f.graph()).toEqual(seeded);
    f.expectConverged();
    expect(f.history.redo()).toEqual(result('done', 'create of “New concept” and 1 arrow'));
    expect(f.graph()).toEqual(created);
    f.expectConverged();
    expect(frames(f)).toEqual([['create', ['e', 'n']], ['delete', ['e', 'n']], ['create', ['e', 'n']]]);
  });

  it('leaves the wiki registry entry and the empty wiki root behind after undo and redo; the server marks the root dirty again when the concept is re-created (#143)', () => {
    const f = fixture({ seed: seedA, transport: true });
    const seeded = f.graph();
    command.createWithEdge(f, 'n', 'e', 'a', { label: 'New concept', registerWiki: true });
    expect(f.um.undoStack).toHaveLength(1);
    expect(f.alice.getMap('wikis').get('n')).toBe('registered');
    expect(f.alice.share.has('wiki-root-n')).toBe(true);

    expect(f.history.undo()).toEqual(result('done', 'create of “New concept” and 1 arrow'));
    expect(f.graph()).toEqual(seeded);
    // The registry and the root are outside the graph undo scope: they stay, empty.
    expect(f.alice.getMap('wikis').get('n')).toBe('registered');
    expect(f.alice.getXmlElement('wiki-root-n').length).toBe(0);
    expect(f.bob.getMap('wikis').get('n')).toBe('registered');

    expect(f.history.redo()).toEqual(result('done', 'create of “New concept” and 1 arrow'));
    expect(f.entities.has('n') && f.edges.has('e')).toBe(true);
    expect(f.alice.getMap('wikis').get('n')).toBe('registered');
    expect(f.alice.getXmlElement('wiki-root-n').length).toBe(0);
    f.expectConverged();
    // Each is one attributed command; no raw wiki update leaves with them.
    expect(frames(f)).toEqual([['create', ['e', 'n']], ['delete', ['e', 'n']], ['create', ['e', 'n']]]);
  });
});

describe('a conflict at the same time, before the documents sync (rule 1)', () => {
  // Concurrent writes of one key are ordered by client ID: the higher one wins.
  it.each([
    ['their write wins', [1, 2], 'Hard bop'],
    ['this tab\'s write wins', [2, 1], 'Bebop'],
  ])('keeps the label and restores the rest when %s', (_name, clientIds, winner) => {
    const f = fixture({ seed: seedA, connected: false, clientIds });
    f.run({ kind: 'set-field', targets: ['a'] }, () => {
      f.alice.transact(() => {
        setGraphField(f.entities.get('a'), 'label', 'Bebop', schema);
        setGraphField(f.entities.get('a'), 'description', 'Fast jazz', schema);
      });
      return true;
    });
    f.bobEdit((entities) => setGraphField(entities.get('a'), 'label', 'Hard bop', schema));
    f.sync();
    expect(f.record('a')).toMatchObject({ label: winner, description: 'Fast jazz' });
    f.expectConverged();

    expect(f.history.undo()).toEqual(result('partial', 'rename of “Bebop”', {
      skipped: [{ kind: 'concept', id: 'a', field: 'label' }],
    }));
    // Never an empty label: the winning value stays.
    expect(f.record('a').label).toBe(winner);
    expect(f.record('a').description).toBeUndefined();
    f.sync();
    f.expectConverged();
  });
});

describe('undo of a delete (rule 4)', () => {
  it('leaves out edges whose other endpoint is gone, in the same transaction, and reports the count', () => {
    const f = fixture({ seed: seedABC, transport: true });
    command.deleteNodes(f, ['a']);
    f.bobEdit((entities) => entities.delete('c'));
    const [step] = f.um.undoStack;
    const deadItems = retained(f, step).filter((item) => item.parentSub === 'ac');
    expect(deadItems).toHaveLength(1);
    const transactions = [];
    f.alice.on('afterTransaction', (transaction) => { if (transaction.origin === f.um) transactions.push(transaction); });
    // Every update this document emits during the undo, whatever its origin.
    const updates = [];
    f.alice.on('update', (update, origin) => updates.push(origin));
    const frames = f.sent.length;

    expect(f.history.undo()).toEqual(result('partial', 'delete of “a” and 2 arrows', { deadEdges: 1 }));
    expect(transactions).toHaveLength(1);
    expect(updates).toEqual([f.um]);
    expect(f.sent).toHaveLength(frames + 1);
    // The undo leaves as one attributed command that names only what it restored.
    expect(f.sent.at(-1)).toMatchObject({ type: 'changes-command', command_kind: 'create', target_ids: ['a', 'ab'] });
    expect(f.entities.has('a')).toBe(true);
    expect(f.edges.has('ab')).toBe(true);
    expect(f.edges.has('ac')).toBe(false);
    f.expectConverged();
    expect(deadItems.every((item) => !item.keep)).toBe(true);
    // Not a single dangling edge in either document.
    for (const doc of [f.alice, f.bob]) {
      for (const [, record] of doc.getMap('edges')) {
        expect(doc.getMap('entities').has(record.get('source_concept_uuid'))).toBe(true);
        expect(doc.getMap('entities').has(record.get('target_concept_uuid'))).toBe(true);
      }
    }
  });

  it('redoes the delete of what the undo restored, and undoes it again without the dead edge', () => {
    const f = fixture({ seed: seedABC });
    command.deleteNodes(f, ['a']);
    f.bobEdit((entities) => entities.delete('c'));
    f.history.undo();
    expect(f.history.redo()).toEqual(result('done', 'delete of “a” and 2 arrows'));
    expect(f.entities.has('a') || f.edges.has('ab')).toBe(false);
    // The redo deleted only what the undo had restored, so the dead edge is no part of the step any more.
    expect(f.history.undo()).toEqual(result('done', 'delete of “a” and 2 arrows'));
    expect(f.edges.has('ab')).toBe(true);
    expect(f.edges.has('ac')).toBe(false);
    f.expectConverged();
  });

  it('restores an edge whose other endpoint comes back in the same step', () => {
    const f = fixture({ seed: seedABC });
    command.deleteNodes(f, ['a', 'c']);
    expect(f.history.undo()).toEqual(result('done', 'delete of 2 concepts and 2 arrows'));
    expect(f.edges.has('ab') && f.edges.has('ac')).toBe(true);
  });

  it('blocks and drops the delete of a single edge whose endpoint is gone', () => {
    const f = fixture({ seed: seedABC });
    command.deleteEdge(f, 'ab');
    f.bobEdit((entities) => entities.delete('b'));
    expect(f.history.undo()).toEqual(result('blocked', 'delete of an arrow', { deadEdges: 1 }));
    expect(f.edges.has('ab')).toBe(false);
    expect(f.um.undoStack).toHaveLength(0);
  });

  it('also leaves out dead edges when a redo would restore them', () => {
    const f = fixture({ seed: seedA });
    command.createWithEdge(f, 'n', 'e', 'a');
    f.history.undo();
    f.bobEdit((entities) => entities.delete('a'));
    expect(f.history.redo()).toEqual(result('partial', 'create of “n” and 1 arrow', { deadEdges: 1 }));
    expect(f.entities.has('n')).toBe(true);
    expect(f.edges.has('e')).toBe(false);
  });
});

describe('capacity (rule 5)', () => {
  function crowded(extra = 0) {
    return fixture({
      seed: (entities) => { for (let index = 0; index < MAX_GRAPH_RECORDS - extra; index += 1) entities.set(`n${index}`, entity(`n${index}`)); },
    });
  }

  it('refuses an undo that would exceed the limit and keeps the step on the stack', () => {
    const f = crowded(1);
    command.deleteNodes(f, ['n0']);
    f.bobEdit((entities) => { entities.set('theirs', entity('theirs')); entities.set('theirs2', entity('theirs2')); });
    expect(f.entities.size).toBe(MAX_GRAPH_RECORDS);
    const [step] = f.um.undoStack;

    expect(f.history.undo()).toEqual(result('refused', 'delete of “n0”', { reason: 'capacity' }));
    expect(f.entities.has('n0')).toBe(false);
    expect(f.um.undoStack).toEqual([step]);
    expect(f.history.getSnapshot().canUndo).toBe(true);

    f.bobEdit((entities) => entities.delete('theirs'));
    expect(f.history.undo()).toEqual(result('done', 'delete of “n0”'));
    expect(f.entities.has('n0')).toBe(true);
  });

  it('refuses a redo that would exceed the limit and keeps the step on the redo stack', () => {
    const f = crowded(1);
    command.create(f, 'extra');
    f.history.undo();
    f.bobEdit((entities) => entities.set('theirs', entity('theirs')));
    expect(f.history.redo()).toEqual(result('refused', 'create of “extra”', { reason: 'capacity' }));
    expect(f.entities.has('extra')).toBe(false);
    expect(f.um.redoStack).toHaveLength(1);
  });

  it('does not count an undo that only edits or removes records', () => {
    const f = crowded();
    command.rename(f, 'n0', 'Renamed');
    expect(f.history.undo()).toEqual(result('done', 'rename of “Renamed”'));
    command.create(f, 'x');
    expect(f.history.undo()).toEqual(result('done', 'create of “x”'));
  });
});

describe('owner and pending queue (rule 6)', () => {
  it('refuses while the command owner is not current and keeps the step', () => {
    const f = fixture({ seed: seedA, transport: true });
    command.rename(f, 'a', 'Bebop');
    f.state.ownerIsCurrent = false;
    expect(f.history.undo()).toEqual(result('refused', 'rename of “Bebop”', { reason: 'unavailable' }));
    expect(f.record('a').label).toBe('Bebop');
    expect(f.um.undoStack).toHaveLength(1);
    expect(f.um.redoStack).toHaveLength(0);

    f.state.ownerIsCurrent = true;
    expect(f.history.undo()).toEqual(result('done', 'rename of “Bebop”'));
    expect(f.sent.at(-1)).toMatchObject({ type: 'changes-command', command_kind: 'set-field', target_ids: ['a'] });
    f.state.ownerIsCurrent = false;
    expect(f.history.redo()).toEqual(result('refused', 'rename of “Bebop”', { reason: 'unavailable' }));
    expect(f.um.redoStack).toHaveLength(1);
  });

  it('refuses while the pending command queue is full and keeps the step', () => {
    const f = fixture({ seed: seedA, transport: true });
    // The fake provider never answers, so every command stays pending.
    for (let index = 0; index < 10_000; index += 1) expect(command.move(f, ['a'], index + 1, 0)).toBe(true);
    expect(command.move(f, ['a'], -1, 0)).toBe(false);
    const stack = [...f.um.undoStack];
    expect(f.history.undo()).toEqual(result('refused', 'move of “Jazz”', { reason: 'unavailable' }));
    expect(f.um.undoStack).toEqual(stack);
    expect(f.record('a').position_x).toBe(10_000);
  }, 10_000);
});

describe('depth (rule 7)', () => {
  it('keeps the newest 100 steps on the undo stack and releases the retention of the dropped one', () => {
    expect(GRAPH_HISTORY_DEPTH).toBe(100);
    const f = fixture({ seed: seedA });
    command.rename(f, 'a', 'step-0');
    const [oldest] = f.um.undoStack;
    const retention = retained(f, oldest);
    expect(retention.length).toBeGreaterThan(0);
    expect(retention.every((item) => item.keep)).toBe(true);
    for (let step = 1; step <= GRAPH_HISTORY_DEPTH; step += 1) command.rename(f, 'a', `step-${step}`);

    expect(f.um.undoStack).toHaveLength(GRAPH_HISTORY_DEPTH);
    expect(f.um.undoStack).not.toContain(oldest);
    expect(retention.every((item) => !item.keep)).toBe(true);
    drain(f, 'undo', Array(GRAPH_HISTORY_DEPTH).fill('done'));
    expect(f.um.undoStack).toHaveLength(0);
    // Step 0 fell off the history and can never be undone.
    expect(f.record('a').label).toBe('step-0');
    drain(f, 'redo', Array(GRAPH_HISTORY_DEPTH).fill('done'));
    expect(f.record('a').label).toBe(`step-${GRAPH_HISTORY_DEPTH}`);
  });

  it('never holds more steps than the depth, undo and redo stack together, whatever the mix of edits, undos and redos', () => {
    const depth = 4;
    const f = fixture({ seed: seedAB, depth });
    const total = () => f.um.undoStack.length + f.um.redoStack.length;
    // A fixed script of 126 operations that crosses the depth in both directions.
    const script = ['edit', 'edit', 'edit', 'edit', 'edit', 'edit', 'undo', 'undo', 'redo', 'edit', 'undo', 'undo', 'undo', 'redo',
      'redo', 'edit', 'edit', 'undo', 'redo', 'redo', 'redo'];
    let edits = 0;
    for (let round = 0; round < 6; round += 1) {
      for (const operation of script) {
        if (operation === 'edit') { edits += 1; command.rename(f, 'a', `edit-${edits}`); } else f.history[operation]();
        expect(total()).toBeLessThanOrEqual(depth);
        expect(f.um.undoStack.length).toBeLessThanOrEqual(depth);
      }
    }
    expect(edits).toBeGreaterThan(depth);
    expect(total()).toBeGreaterThan(0);
  });

  it('clears redo on a new edit of this tab', () => {
    const f = fixture({ seed: seedAB });
    command.rename(f, 'a', 'Bebop');
    f.history.undo();
    expect(f.history.getSnapshot()).toMatchObject({ canRedo: true, redoLabel: 'rename of “Bebop”' });
    command.rename(f, 'b', 'Cool');
    expect(f.history.getSnapshot()).toMatchObject({ canRedo: false, redoLabel: null });
    expect(f.history.redo()).toEqual(result('empty', null));
  });

  it('does not clear redo for what a collaborator does', () => {
    const f = fixture({ seed: seedAB });
    command.rename(f, 'a', 'Bebop');
    f.history.undo();
    f.bobEdit((entities) => setGraphField(entities.get('b'), 'label', 'Cool', schema));
    expect(f.history.getSnapshot().canRedo).toBe(true);
  });

  it('forgets everything and releases retention when it is destroyed', () => {
    const f = fixture({ seed: seedAB });
    command.deleteNodes(f, ['b']);
    command.rename(f, 'a', 'Bebop');
    f.history.undo();
    const retention = f.um.undoStack.concat(f.um.redoStack).flatMap((step) => retained(f, step));
    expect(retention.length).toBeGreaterThan(0);
    f.history.destroy();
    expect(f.um.undoStack).toHaveLength(0);
    expect(f.um.redoStack).toHaveLength(0);
    expect(retention.every((item) => !item.keep)).toBe(true);
    expect(f.history.getSnapshot()).toEqual({ canUndo: false, canRedo: false, undoLabel: null, redoLabel: null });
    // A destroyed history no longer records or acts.
    command.rename(f, 'a', 'Later');
    expect(f.um.undoStack).toHaveLength(0);
    expect(f.history.undo()).toEqual(result('empty', null));
  });

  it('is released by its destroyed document: destroying the history afterwards only empties it, once', () => {
    const f = fixture({ seed: seedA });
    command.rename(f, 'a', 'Bebop');
    const listener = vi.fn();
    f.history.subscribe(listener);
    expect(f.history.getSnapshot().canUndo).toBe(true);
    f.alice.destroy();
    f.history.destroy();
    expect(f.history.getSnapshot()).toEqual({ canUndo: false, canRedo: false, undoLabel: null, redoLabel: null });
    expect(listener).toHaveBeenCalledTimes(1);
    f.history.destroy();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(f.history.undo()).toEqual(result('empty', null));
  });
});

describe('no-op while mutation is not allowed (rule 8)', () => {
  it('neither undoes nor redoes, and keeps the history', () => {
    const f = fixture({ seed: seedA });
    command.rename(f, 'a', 'Bebop');
    command.rename(f, 'a', 'Cool');
    f.history.undo();
    f.state.canMutate = false;
    const before = f.graph();
    expect(f.history.undo()).toEqual(result('refused', null, { reason: 'read-only' }));
    expect(f.history.redo()).toEqual(result('refused', null, { reason: 'read-only' }));
    expect(f.graph()).toEqual(before);
    expect(f.um.undoStack).toHaveLength(1);
    expect(f.um.redoStack).toHaveLength(1);

    f.state.canMutate = true;
    expect(f.history.undo()).toEqual(result('done', 'rename of “Bebop”'));
    expect(f.history.redo()).toEqual(result('done', 'rename of “Bebop”'));
  });
});

describe('step labels (rule 9)', () => {
  const labelOf = (f) => f.history.getSnapshot().undoLabel;

  it('names the verb and the objects of every kind of step', () => {
    const f = fixture({
      seed: (entities, edges) => {
        entities.set('jazz', entity('jazz', { label: 'Jazz' }));
        entities.set('miles', entity('miles', { label: 'Miles Davis' }));
        entities.set('c', entity('c'));
        entities.set('d', entity('d'));
        edges.set('m1', edge('m1', 'miles', 'jazz', { label_forward: 'plays' }));
        edges.set('m2', edge('m2', 'miles', 'c'));
        edges.set('knows', edge('knows', 'c', 'd'));
      },
    });
    const labels = [];
    const next = (action) => { action(); labels.push(labelOf(f)); };
    next(() => command.rename(f, 'jazz', 'Jazz fusion'));
    next(() => command.move(f, ['c', 'd', 'jazz'], 5, 5));
    next(() => command.move(f, ['c'], 6, 6));
    next(() => command.deleteNodes(f, ['miles']));
    next(() => command.layout(f, ['c', 'd'], 9, 9));
    next(() => command.changeType(f, 'jazz', 'band'));
    next(() => command.flip(f, 'knows'));
    next(() => command.create(f, 'new', { label: 'New concept', type: 'unidentified_flying_concept' }));
    next(() => command.describe(f, 'jazz', 'About jazz'));
    next(() => command.renameArrow(f, 'knows', 'is friends with'));
    next(() => command.deleteEdge(f, 'knows'));
    expect(labels).toEqual([
      'rename of “Jazz fusion”',
      'move of 3 concepts',
      'move of “c”',
      'delete of “Miles Davis” and 2 arrows',
      'layout',
      'type change of “Jazz fusion”',
      'direction flip',
      'create of “New concept”',
      'edit of “Jazz fusion”',
      'rename of “is friends with”',
      'delete of “is friends with”',
    ]);
  });

  it('cuts object labels at 40 characters', () => {
    const f = fixture({ seed: seedA });
    command.rename(f, 'a', 'x'.repeat(60));
    expect(labelOf(f)).toBe(`rename of “${'x'.repeat(40)}…”`);
    command.rename(f, 'a', 'y'.repeat(40));
    expect(labelOf(f)).toBe(`rename of “${'y'.repeat(40)}”`);
  });

  it('captures the label when the step is recorded, so it survives deleting or renaming the object', () => {
    const f = fixture({ seed: seedA });
    command.rename(f, 'a', 'Bebop');
    command.deleteNodes(f, ['a']);
    f.history.undo();
    expect(f.history.getSnapshot()).toMatchObject({ undoLabel: 'rename of “Bebop”', redoLabel: 'delete of “Bebop”' });
    f.history.redo();
    f.history.undo();
    f.bobEdit((entities) => setGraphField(entities.get('a'), 'label', 'Something else', schema));
    f.bobEdit((entities) => entities.delete('a'));
    expect(f.history.getSnapshot().undoLabel).toBe('rename of “Bebop”');
    expect(f.history.undo()).toEqual(result('blocked', 'rename of “Bebop”', { skipped: [{ kind: 'concept', id: 'a', field: 'label' }] }));
  });

  it('carries the label of a step to the opposite stack', () => {
    const f = fixture({ seed: seedA });
    command.create(f, 'n', { label: 'New concept' });
    f.history.undo();
    expect(f.history.getSnapshot()).toEqual({
      canUndo: false, canRedo: true, undoLabel: null, redoLabel: 'create of “New concept”',
    });
    f.history.redo();
    expect(f.history.getSnapshot()).toEqual({
      canUndo: true, canRedo: false, undoLabel: 'create of “New concept”', redoLabel: null,
    });
  });

  it('notifies subscribers once per added step, once per undo call and once per dropped step', () => {
    const f = fixture({ seed: seedAB });
    const listener = vi.fn();
    const unsubscribe = f.history.subscribe(listener);
    const calls = () => listener.mock.calls.length;

    command.rename(f, 'a', 'Bebop'); // added
    expect(calls()).toBe(1);
    command.move(f, ['b'], 3, 3);
    expect(calls()).toBe(2);
    f.history.undo(); // popped from one stack and added to the other: one notification
    expect(calls()).toBe(3);
    expect(f.history.getSnapshot()).toMatchObject({ canRedo: true, redoLabel: 'move of “b”', undoLabel: 'rename of “Bebop”' });
    f.history.redo();
    expect(calls()).toBe(4);

    f.bobEdit((entities) => setGraphPosition(entities.get('b'), { x: 9, y: 9 }));
    f.history.undo(); // blocked: the step is dropped, and the stack is whole again only at the end
    expect(calls()).toBe(5);
    expect(f.history.getSnapshot()).toMatchObject({ undoLabel: 'rename of “Bebop”' });

    unsubscribe();
    command.rename(f, 'a', 'Later');
    expect(calls()).toBe(5);
  });

  it('notifies subscribers when a new edit clears the redo stack, before the new step is added', () => {
    const f = fixture({ seed: seedAB });
    command.rename(f, 'a', 'Bebop');
    f.history.undo();
    const delivered = [];
    f.history.subscribe(() => delivered.push(f.history.getSnapshot()));
    command.rename(f, 'b', 'Cool');
    expect(delivered).toEqual([
      { canUndo: false, canRedo: false, undoLabel: null, redoLabel: null },
      { canUndo: true, canRedo: false, undoLabel: 'rename of “Cool”', redoLabel: null },
    ]);
  });

  it('follows a label input: one step however many keystrokes, and gone again when Escape cancels it', () => {
    const f = fixture({ seed: seedAB });
    command.rename(f, 'b', 'Cool');
    const listener = vi.fn();
    f.history.subscribe(listener);
    const handle = startGraphLabelInput(f.alice, { objectKind: 'concept', objectId: 'a', property: 'label' });
    const type = (value) => f.run({
      kind: 'set-field', targets: ['a'], objectKind: 'concept', property: 'label', labelInput: handle,
    }, () => setGraphField(f.entities.get('a'), 'label', value, schema, { labelInput: handle }));
    type('B');
    type('Be');
    type('Bebop');
    expect(f.history.getSnapshot()).toMatchObject({ undoLabel: 'rename of “Bebop”' });
    expect(f.um.undoStack).toHaveLength(2);

    const notified = listener.mock.calls.length;
    expect(cancelGraphLabelInput(f.alice, handle, () => type('Jazz'))).toBe(true);
    // The cancel discards the session's step through `stack-item-dropped`, outside undo() and redo().
    expect(f.um.undoStack).toHaveLength(1);
    expect(f.history.getSnapshot()).toMatchObject({ canRedo: false, undoLabel: 'rename of “Cool”' });
    expect(listener.mock.calls.length).toBeGreaterThan(notified);
    expect(f.record('a').label).toBe('Jazz');
  });

  it('labels the step of a committed label input after its final text', () => {
    const f = fixture({ seed: seedA });
    const handle = startGraphLabelInput(f.alice, { objectKind: 'concept', objectId: 'a', property: 'label' });
    for (const value of ['B', 'Bebop']) {
      f.run({ kind: 'set-field', targets: ['a'], objectKind: 'concept', property: 'label', labelInput: handle },
        () => setGraphField(f.entities.get('a'), 'label', value, schema, { labelInput: handle }));
    }
    commitGraphLabelInput(f.alice, handle);
    expect(f.history.getSnapshot().undoLabel).toBe('rename of “Bebop”');
    expect(f.history.undo()).toEqual(result('done', 'rename of “Bebop”'));
    expect(f.record('a').label).toBe('Jazz');
  });

  it('returns the same snapshot object while nothing changed', () => {
    const f = fixture({ seed: seedA });
    const first = f.history.getSnapshot();
    expect(f.history.getSnapshot()).toBe(first);
    command.rename(f, 'a', 'Bebop');
    expect(f.history.getSnapshot()).not.toBe(first);
  });
});

describe('symmetrical redo (rule 10)', () => {
  function sequence(f) {
    command.createWithEdge(f, 'n', 'e', 'a', { label: 'New concept' });
    command.rename(f, 'a', 'Bebop');
    command.move(f, ['b'], 40, 50);
    command.changeType(f, 'b', 'band');
    command.flip(f, 'e');
    command.deleteNodes(f, ['a']);
    command.layout(f, ['b', 'n'], 7, 7);
  }

  const labels = [
    'create of “New concept” and 1 arrow', 'rename of “Bebop”', 'move of “b”', 'type change of “b”', 'direction flip',
    'delete of “Bebop” and 1 arrow', 'layout',
  ];

  it('restores the seed after n undos and the final state after n redos', () => {
    const f = fixture({ seed: seedAB });
    const seeded = f.graph();
    sequence(f);
    const final = f.graph();
    expect(drain(f, 'undo', Array(7).fill('done'))).toEqual([...labels].reverse().map((label) => result('done', label)));
    expect(f.graph()).toEqual(seeded);
    f.expectConverged();
    expect(drain(f, 'redo', Array(7).fill('done'))).toEqual(labels.map((label) => result('done', label)));
    expect(f.graph()).toEqual(final);
    f.expectConverged();
    expect(f.um.undoStack).toHaveLength(7);
    expect(f.um.redoStack).toHaveLength(0);
  });

  it('repeats undo and redo any number of times', () => {
    const f = fixture({ seed: seedAB });
    sequence(f);
    const final = f.graph();
    for (let round = 0; round < 3; round += 1) {
      drain(f, 'undo', Array(7).fill('done'));
      drain(f, 'redo', Array(7).fill('done'));
      expect(f.graph()).toEqual(final);
    }
  });

  it('keeps what collaborators changed along the way', () => {
    const f = fixture({ seed: seedAB });
    sequence(f);
    f.bobEdit((entities) => setGraphPosition(entities.get('b'), { x: 123, y: 456 }));
    const theirs = { kind: 'concept', id: 'b', field: 'position' };
    // The layout keeps b where they put it; the move of b was overwritten completely and is dropped.
    const undone = drain(f, 'undo', ['partial', 'done', 'done', 'done', 'blocked', 'done', 'done']);
    expect(undone).toEqual([
      result('partial', 'layout', { skipped: [theirs] }),
      result('done', 'delete of “Bebop” and 1 arrow'),
      result('done', 'direction flip'),
      result('done', 'type change of “b”'),
      result('blocked', 'move of “b”', { skipped: [theirs] }),
      result('done', 'rename of “Bebop”'),
      result('done', 'create of “New concept” and 1 arrow'),
    ]);
    expect(f.record('b')).toMatchObject({ type_name: 'musician', position_x: 123, position_y: 456 });
    expect(f.record('a').label).toBe('Jazz');
    expect(f.graph().edges).toEqual({});
    expect(Object.keys(f.graph().entities).sort()).toEqual(['a', 'b']);
    // The dropped move is not on the redo stack: six steps come back.
    const redone = drain(f, 'redo', Array(6).fill('done'));
    expect(redone.map(({ label }) => label)).toEqual(labels.filter((label) => label !== 'move of “b”'));
    expect(redone.every(({ skipped, deadEdges }) => skipped.length === 0 && deadEdges === 0)).toBe(true);
    expect(f.record('b')).toMatchObject({ type_name: 'band', position_x: 123, position_y: 456 });
    f.expectConverged();
  });

  it('undoes a multi-node move except for the node someone else moved later', () => {
    const f = fixture({ seed: seedAB });
    command.move(f, ['a', 'b'], 10, 10);
    f.bobEdit((entities) => setGraphPosition(entities.get('b'), { x: 77, y: 88 }));
    expect(f.history.undo()).toEqual(result('partial', 'move of 2 concepts', {
      skipped: [{ kind: 'concept', id: 'b', field: 'position' }],
    }));
    expect(f.record('a')).toMatchObject({ position_x: 0, position_y: 0 });
    expect(f.record('b')).toMatchObject({ position_x: 77, position_y: 88 });
    f.expectConverged();
  });
});

describe('type change after someone edited a typed attribute (rule 11)', () => {
  it('skips the undo with the record named, keeps their work and drops the step', () => {
    const f = fixture({ seed: seedA });
    command.changeType(f, 'a', 'band');
    f.bobEdit((entities) => setGraphField(entities.get('a'), 'origin', 'Harlem', schema));
    const [step] = f.um.undoStack;
    const retention = retained(f, step);
    expect(retention.length).toBeGreaterThan(0);

    expect(f.history.undo()).toEqual(result('blocked', 'type change of “Jazz”', {
      skipped: [{ kind: 'concept', id: 'a', field: 'typed' }],
    }));
    expect(f.record('a')).toMatchObject({ type_name: 'band', origin: 'Harlem' });
    f.expectConverged();
    expect(f.um.undoStack).toHaveLength(0);
    expect(retention.every((item) => !item.keep)).toBe(true);
  });

  it('keeps the rest of a step that did more than change the type', () => {
    const f = fixture({ seed: seedA });
    f.run({ kind: 'set-field', targets: ['a'] }, () => {
      f.alice.transact(() => {
        replaceGraphType(f.entities.get('a'), 'band', schema, {});
        setGraphField(f.entities.get('a'), 'description', 'A band', schema);
      });
      return true;
    });
    f.bobEdit((entities) => setGraphField(entities.get('a'), 'origin', 'Harlem', schema));
    expect(f.history.undo()).toEqual(result('partial', 'type change of “Jazz”', { skipped: [{ kind: 'concept', id: 'a', field: 'typed' }] }));
    expect(f.record('a')).toMatchObject({ type_name: 'band', origin: 'Harlem' });
    expect(f.record('a').description).toBeUndefined();
  });

  it('undoes a type change nobody touched, and redoes it', () => {
    const f = fixture({ seed: seedA });
    command.setTyped(f, 'a', 'birth_year', 1926);
    command.changeType(f, 'a', 'band');
    f.bobEdit((entities) => setGraphPosition(entities.get('a'), { x: 4, y: 4 }));
    expect(f.history.undo()).toEqual(result('done', 'type change of “Jazz”'));
    expect(f.record('a')).toMatchObject({ type_name: 'musician', birth_year: 1926 });
    expect(f.history.redo()).toEqual(result('done', 'type change of “Jazz”'));
    expect(f.record('a').type_name).toBe('band');
    expect(f.record('a').birth_year).toBeUndefined();
  });

  it('does not mistake this tab\'s own later edit, once undone, for someone else\'s', () => {
    const f = fixture({ seed: seedA });
    command.changeType(f, 'a', 'band', { origin: 'Boston' });
    command.setTyped(f, 'a', 'origin', 'Harlem');
    expect(f.history.undo()).toEqual(result('done', 'edit of “Jazz”'));
    expect(f.record('a').origin).toBe('Boston');
    expect(f.history.undo()).toEqual(result('done', 'type change of “Jazz”'));
    expect(f.record('a').type_name).toBe('musician');
  });

  it('counts an attribute someone else wrote as theirs even after this tab removed it and undid that', () => {
    const f = fixture({ seed: seedA });
    command.changeType(f, 'a', 'band');
    f.bobEdit((entities) => setGraphField(entities.get('a'), 'origin', 'Harlem', schema));
    command.setTyped(f, 'a', 'origin', null);
    expect(f.history.undo()).toEqual(result('done', 'edit of “Jazz”'));
    expect(f.record('a').origin).toBe('Harlem'); // a new struct now, in this tab's redo history, but still theirs

    expect(f.history.undo()).toEqual(result('blocked', 'type change of “Jazz”', {
      skipped: [{ kind: 'concept', id: 'a', field: 'typed' }],
    }));
    expect(f.record('a')).toMatchObject({ type_name: 'band', origin: 'Harlem' });
    f.expectConverged();
  });

  it('skips the redo of a type change the same way', () => {
    const f = fixture({ seed: seedA });
    command.changeType(f, 'a', 'band');
    f.history.undo();
    f.bobEdit((entities) => setGraphField(entities.get('a'), 'birth_year', 1926, schema));
    expect(f.history.redo()).toEqual(result('blocked', 'type change of “Jazz”', { skipped: [{ kind: 'concept', id: 'a', field: 'typed' }] }));
    expect(f.record('a')).toMatchObject({ type_name: 'musician', birth_year: 1926 });
  });
});

describe('replaced values and their children at the same time (deleteFilter)', () => {
  // Concurrent writes of one key are ordered by client ID: the higher one wins.
  it.each([
    ['their type change wins', [1, 2], 'band', 'Boston'],
    ['this tab\'s type change wins', [2, 1], 'band', 'Boston'],
  ])('keeps the record whole when %s', (_name, clientIds, typeName, origin) => {
    const f = fixture({ seed: seedA, connected: false, clientIds });
    command.changeType(f, 'a', typeName, { origin });
    f.bobEdit((entities) => replaceGraphType(entities.get('a'), 'song', schema, { album: 'Kind of Blue' }));
    f.sync();
    f.expectConverged();
    const merged = f.record('a');
    expect(merged.type_name).toBe(clientIds[0] === 2 ? 'band' : 'song');

    expect(f.history.undo()).toEqual(result('blocked', 'type change of “Jazz”', {
      skipped: [{ kind: 'concept', id: 'a', field: 'typed' }],
    }));
    // The winning type map, with all its attributes, is untouched.
    expect(f.record('a')).toEqual(merged);
    expect(f.record('a').type_name).toBe(merged.type_name);
    f.sync();
    f.expectConverged();
  });

  it.each([
    ['their write wins', [1, 2], 'Theirs'],
    ['this tab\'s write wins', [2, 1], 'Bebop'],
  ])('keeps a label when Escape cancels a label input and %s at the same time', (_name, clientIds, winner) => {
    const f = fixture({ seed: seedA, connected: false, clientIds });
    const handle = startGraphLabelInput(f.alice, { objectKind: 'concept', objectId: 'a', property: 'label' });
    const type = (value) => f.run({
      kind: 'set-field', targets: ['a'], objectKind: 'concept', property: 'label', labelInput: handle,
    }, () => setGraphField(f.entities.get('a'), 'label', value, schema, { labelInput: handle }));
    type('B');
    type('Bebop');
    f.bobEdit((entities) => setGraphField(entities.get('a'), 'label', 'Theirs', schema));
    f.sync();
    expect(f.record('a').label).toBe(winner);

    expect(cancelGraphLabelInput(f.alice, handle, () => type('Jazz'))).toBe(true);
    // Yjs cannot bring 'Jazz' back past the write made at the same time. The undo then leaves the
    // value that won the merge, because a label that is there is better than none.
    expect(f.record('a').label).toBe(winner);
    f.sync();
    f.expectConverged();
    expect(f.um.undoStack).toHaveLength(0);
  });
});

describe('step labels cut by grapheme', () => {
  it('never splits a ZWJ emoji at the cut', () => {
    const f = fixture({ seed: seedA });
    const family = '👨‍👩‍👧';
    command.rename(f, 'a', `${'x'.repeat(39)}${family}yy`);
    expect(f.history.getSnapshot().undoLabel).toBe(`rename of “${'x'.repeat(39)}${family}…”`);
    command.rename(f, 'a', `${'x'.repeat(39)}${family}`);
    expect(f.history.getSnapshot().undoLabel).toBe(`rename of “${'x'.repeat(39)}${family}”`);
  });
});

describe('affected concepts', () => {
  const affectedOf = ({ affected }) => [...affected].sort();

  it('names the concept whose fields an undo and a redo changed', () => {
    const f = fixture({ seed: seedAB });
    command.rename(f, 'a', 'Bebop');
    expect(affectedOf(f.history.undo())).toEqual(['a']);
    expect(affectedOf(f.history.redo())).toEqual(['a']);
  });

  it('names every concept of a move', () => {
    const f = fixture({ seed: seedABC });
    command.move(f, ['b', 'c'], 10, 10);
    expect(affectedOf(f.history.undo())).toEqual(['b', 'c']);
  });

  it('names the two ends of an arrow whose fields changed', () => {
    const f = fixture({ seed: seedABC });
    command.renameArrow(f, 'ac', 'plays with');
    expect(affectedOf(f.history.undo())).toEqual(['a', 'c']);
    command.flip(f, 'ab');
    expect(affectedOf(f.history.undo())).toEqual(['a', 'b']);
  });

  it('names a created concept but not the concept its arrow connects, also when the undo removes the arrow', () => {
    const f = fixture({ seed: seedAB });
    command.createWithEdge(f, 'n', 'e', 'a');
    expect(affectedOf(f.history.undo())).toEqual(['n']);
    expect(affectedOf(f.history.redo())).toEqual(['n']);
  });

  it('names the two ends of an arrow that is created or deleted on its own', () => {
    const f = fixture({ seed: seedAB });
    command.createEdge(f, 'ab', 'a', 'b');
    expect(affectedOf(f.history.undo())).toEqual(['a', 'b']);
    expect(affectedOf(f.history.redo())).toEqual(['a', 'b']);
    command.deleteEdge(f, 'ab');
    expect(affectedOf(f.history.undo())).toEqual(['a', 'b']);
  });

  it('names a restored concept but not the other ends of its restored arrows', () => {
    const f = fixture({ seed: seedABC });
    command.deleteNodes(f, ['a']);
    expect(affectedOf(f.history.undo())).toEqual(['a']);
    f.history.redo();
    f.bobEdit((entities) => entities.delete('c'));
    expect(affectedOf(f.history.undo())).toEqual(['a']);
  });

  it('names no concept for a step that did nothing', () => {
    const f = fixture({ seed: seedAB });
    command.move(f, ['b'], 10, 10);
    f.bobEdit((entities) => setGraphPosition(entities.get('b'), { x: 99, y: 99 }));
    expect(f.history.undo()).not.toHaveProperty('affected');
  });
});

describe('affected arrows', () => {
  const arrowsOf = ({ affectedArrows }) => [...affectedArrows].sort();
  const conceptsOf = ({ affected }) => [...affected].sort();

  it('names the arrow of a step that changed only that arrow, and still its two ends as concepts', () => {
    const f = fixture({ seed: seedABC });
    command.renameArrow(f, 'ac', 'plays with');
    const undone = f.history.undo();
    expect(arrowsOf(undone)).toEqual(['ac']);
    expect(conceptsOf(undone)).toEqual(['a', 'c']);
    expect(arrowsOf(f.history.redo())).toEqual(['ac']);
    command.flip(f, 'ab');
    expect(arrowsOf(f.history.undo())).toEqual(['ab']);
  });

  it('names the arrow that is created or deleted on its own, also when the undo removes it', () => {
    const f = fixture({ seed: seedAB });
    command.createEdge(f, 'ab', 'a', 'b');
    expect(arrowsOf(f.history.undo())).toEqual(['ab']);
    expect(arrowsOf(f.history.redo())).toEqual(['ab']);
    command.deleteEdge(f, 'ab');
    expect(arrowsOf(f.history.undo())).toEqual(['ab']);
  });

  it('names no arrow for a step that changed a concept, whatever arrows it brought along', () => {
    const f = fixture({ seed: seedABC });
    command.rename(f, 'a', 'Bebop');
    expect(f.history.undo().affectedArrows).toEqual([]);
    command.deleteNodes(f, ['a']);
    expect(f.history.undo().affectedArrows).toEqual([]);
    command.createWithEdge(f, 'n', 'e', 'b');
    expect(f.history.undo().affectedArrows).toEqual([]);
  });

  it('names no arrow for a step that did nothing', () => {
    const f = fixture({ seed: seedAB });
    command.move(f, ['b'], 10, 10);
    f.bobEdit((entities) => setGraphPosition(entities.get('b'), { x: 99, y: 99 }));
    expect(f.history.undo()).not.toHaveProperty('affectedArrows');
  });
});
