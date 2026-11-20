import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import {
  dropStackItem, followRedone, isolateStep, limitHistoryDepth, releaseDeleteSet, removeFromDeleteSet, spansOf, spansToDeleteSet,
} from '@/yjs/undoHistory';

const structsOf = (document, deleteSet) => spansOf(document, deleteSet).map(({ item }) => item);

/**
 * The graph undo history leans on Yjs internals that have no public API. Each
 * test pins one of them, so a Yjs upgrade that changes it fails here and not
 * in a collaborator's graph.
 */
function setup() {
  const doc = new Y.Doc();
  const root = doc.getMap('root');
  const um = new Y.UndoManager(root, { captureTimeout: 0 });
  const set = (key, value) => doc.transact(() => root.set(key, value));
  return { doc, root, um, set };
}

describe('Yjs internals: the pop-until-effect loop', () => {
  /**
   * Three steps: `a` is undoable, `b=1` and `b=2` are then overwritten by
   * someone else, so undoing either of them changes nothing.
   */
  function stackWithIneffectiveTop() {
    const f = setup();
    f.set('a', 1);
    f.set('b', 1);
    f.set('b', 2);
    f.doc.transact(() => f.root.set('b', 3), 'someone-else');
    return f;
  }

  it('undo() keeps popping stack items until one changes something', () => {
    const f = stackWithIneffectiveTop();
    expect(f.um.undoStack).toHaveLength(3);
    f.um.undo();
    // One call went past both ineffective steps and undid `a` as well: that is why only the top step may be handed to Yjs.
    expect(f.um.undoStack).toHaveLength(0);
    expect(f.root.has('a')).toBe(false);
    expect(f.root.get('b')).toBe(3);
  });

  it('isolating the top step makes one call pop at most that step', () => {
    const f = stackWithIneffectiveTop();
    const [first, second, top] = f.um.undoStack;
    const result = isolateStep(f.um.undoStack, top, () => f.um.undo());
    expect(result).toBeNull();
    expect(f.um.undoStack).toEqual([first, second]);
    expect(f.root.toJSON()).toEqual({ a: 1, b: 3 });
    expect(f.um.redoStack).toHaveLength(0);
  });

  it('restores the surrounding steps in order, also when the call throws', () => {
    const f = setup();
    f.set('a', 1);
    f.set('b', 1);
    f.set('c', 1);
    const [first, second, third] = f.um.undoStack;
    isolateStep(f.um.undoStack, second, () => {
      expect(f.um.undoStack).toEqual([second]);
    });
    expect(f.um.undoStack).toEqual([first, second, third]);
    expect(() => isolateStep(f.um.undoStack, third, () => { throw new Error('boom'); })).toThrow('boom');
    expect(f.um.undoStack).toEqual([first, second, third]);
  });

  it('a popped step that changes nothing leaves its deleted items retained, so dropping releases them', () => {
    const f = setup();
    f.set('x', 1);
    f.set('x', 2);
    const [, step] = f.um.undoStack;
    const items = structsOf(f.doc, step.deletions);
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((item) => item.keep)).toBe(true);
    f.doc.transact(() => f.root.set('x', 3), 'someone-else');

    expect(isolateStep(f.um.undoStack, step, () => f.um.undo())).toBeNull();
    expect(f.um.undoStack).not.toContain(step);
    expect(items.every((item) => item.keep)).toBe(true); // Yjs does not release it.
    const dropped = vi.fn();
    f.um.on('stack-item-dropped', dropped);
    dropStackItem(f.um, 'undo', step);
    expect(items.every((item) => !item.keep)).toBe(true);
    expect(dropped).toHaveBeenCalledWith({ stackItem: step, type: 'undo' }, f.um);
  });
});

describe('Yjs internals: stack items and delete sets', () => {
  it('a stack item holds its insertions and deletions as DeleteSets of {clock, len} ranges per client', () => {
    const f = setup();
    f.set('x', 1);
    f.set('x', 2);
    const [, step] = f.um.undoStack;
    for (const deleteSet of [step.insertions, step.deletions]) {
      expect(deleteSet.clients).toBeInstanceOf(Map);
      for (const [client, ranges] of deleteSet.clients) {
        expect(typeof client).toBe('number');
        for (const range of ranges) expect(range).toEqual(expect.objectContaining({ clock: expect.any(Number), len: expect.any(Number) }));
      }
    }
    expect(structsOf(f.doc, step.insertions)).toHaveLength(1);
    expect(structsOf(f.doc, step.deletions)).toHaveLength(1);
  });

  it('removing a struct from the deletions makes the same undo transaction leave it alone', () => {
    const f = setup();
    f.doc.transact(() => { f.root.set('keep', 'v1'); f.root.set('restore', 'v1'); }, 'seed');
    f.doc.transact(() => { f.root.delete('keep'); f.root.delete('restore'); });
    const [step] = f.um.undoStack;
    const excluded = spansOf(f.doc, step.deletions).filter(({ item }) => item.parentSub === 'keep');
    expect(excluded).toHaveLength(1);
    removeFromDeleteSet(step.deletions, excluded);
    expect(structsOf(f.doc, step.deletions).map((item) => item.parentSub)).toEqual(['restore']);

    const transactions = [];
    f.doc.on('afterTransaction', (transaction) => { if (transaction.origin === f.um) transactions.push(transaction); });
    expect(f.um.undo()).not.toBeNull();
    expect(transactions).toHaveLength(1);
    expect(f.root.toJSON()).toEqual({ restore: 'v1' });
    // What the undo did is what a redo repeats: the excluded struct is not part of it.
    f.um.redo();
    expect(f.root.toJSON()).toEqual({});
  });

  it('removes ranges from the middle, both ends and whole clients of a delete set', () => {
    const f = setup();
    f.doc.transact(() => { for (const key of ['a', 'b', 'c', 'd']) f.root.set(key, 1); }, 'seed');
    f.doc.transact(() => { for (const key of ['a', 'b', 'c', 'd']) f.root.delete(key); });
    const [step] = f.um.undoStack;
    const all = spansOf(f.doc, step.deletions);
    expect(all.map(({ item }) => item.parentSub)).toEqual(['a', 'b', 'c', 'd']);
    removeFromDeleteSet(step.deletions, all.filter(({ item }) => ['b', 'c'].includes(item.parentSub)));
    expect(structsOf(f.doc, step.deletions).map((item) => item.parentSub)).toEqual(['a', 'd']);
    removeFromDeleteSet(step.deletions, all.filter(({ item }) => item.parentSub === 'a'));
    expect(structsOf(f.doc, step.deletions).map((item) => item.parentSub)).toEqual(['d']);
    removeFromDeleteSet(step.deletions, all.filter(({ item }) => item.parentSub === 'd'));
    expect(step.deletions.clients.size).toBe(0);
  });

  it('releases only the structs of the given ranges, even when they merged with a retained neighbour', () => {
    const f = setup();
    f.set('x', 0);
    f.set('x', 1);
    f.set('x', 2);
    // x0, x1 are deleted and retained by steps 2 and 3; Yjs merges them into one struct.
    const [, second, third] = f.um.undoStack;
    const [first] = spansOf(f.doc, second.deletions);
    const [secondOnly] = spansOf(f.doc, third.deletions);
    expect(first.item.keep && secondOnly.item.keep).toBe(true);
    releaseDeleteSet(f.um, spansToDeleteSet([first]));
    // The struct of step 3 is still retained: undo of step 3 can still bring back its value.
    expect(spansOf(f.doc, third.deletions)[0].item.keep).toBe(true);
    f.um.undo();
    f.um.undo();
    expect(f.root.get('x')).toBe(0);
  });
});

describe('Yjs internals: item.redone', () => {
  it('points the old struct at the new one once an undo restored it, and the chain can be followed', () => {
    const f = setup();
    f.set('x', 1);
    f.doc.transact(() => f.root.delete('x'));
    const [, deleteStep] = f.um.undoStack;
    const [deleted] = structsOf(f.doc, deleteStep.deletions);
    expect(deleted.redone).toBeNull();

    f.um.undo();
    expect(deleted.redone).not.toBeNull();
    const restored = f.root._map.get('x');
    expect(restored.deleted).toBe(false);
    expect(followRedone(f.doc, deleted)).toBe(restored);
    expect(Y.compareIDs(deleted.redone, restored.id)).toBe(true);

    // A second round: the new struct is deleted and restored again.
    f.um.redo();
    f.um.undo();
    expect(followRedone(f.doc, deleted)).toBe(f.root._map.get('x'));
    expect(followRedone(f.doc, f.root._map.get('x'))).toBe(f.root._map.get('x'));
  });
});

describe('Yjs internals: reading what a step deleted', () => {
  it('keeps the content and the parent chain of a deleted record readable while a step retains it', () => {
    const doc = new Y.Doc();
    const entities = doc.getMap('entities');
    const um = new Y.UndoManager(entities, { captureTimeout: 0 });
    doc.transact(() => entities.set('a', new Y.Map([['label', 'Jazz'], ['typed', new Y.Map([['birth_year', 1926]])]])));
    doc.transact(() => entities.delete('a'));
    const [, step] = um.undoStack;
    const items = structsOf(doc, step.deletions);
    const record = items.find((item) => item.parent === entities && item.parentSub === 'a');
    expect(record.deleted).toBe(true);
    // Content of a deleted Y.Map: the type stays reachable and its `_map` holds the last items.
    const latest = (type, key) => type._map.get(key).content.getContent().at(-1);
    expect(latest(record.content.type, 'label')).toBe('Jazz');
    const typed = latest(record.content.type, 'typed');
    expect(typed).toBeInstanceOf(Y.Map);
    expect(latest(typed, 'birth_year')).toBe(1926);
    // Children locate themselves through `parent._item`, up to the root map.
    const child = items.find((item) => item.parentSub === 'birth_year');
    expect(child.parent._item.parent._item.parent).toBe(entities);
    expect(child.parent._item.parentSub).toBe('typed');
    expect(child.parent._item.parent._item.parentSub).toBe('a');
  });
});

describe('Yjs internals: map conflicts and redo', () => {
  it('skips a field someone else changed later and still restores the other fields of the step', () => {
    const doc = new Y.Doc();
    const record = doc.getMap('record');
    const um = new Y.UndoManager(record, { captureTimeout: 0 });
    doc.transact(() => { record.set('label', 'a'); record.set('note', 'a'); }, 'seed');
    doc.transact(() => { record.set('label', 'b'); record.set('note', 'b'); });
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    other.getMap('record').set('label', 'theirs');
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other), 'remote');

    um.undo();
    expect(record.toJSON()).toEqual({ label: 'theirs', note: 'a' });
  });

  it('adds the redone stack item with its own insertions and deletions and exposes the popped item while it is added', () => {
    const f = setup();
    f.set('x', 1);
    f.set('x', 2);
    const seen = [];
    f.um.on('stack-item-added', ({ stackItem, type }) => seen.push({ type, curr: f.um.currStackItem, stackItem }));
    const [, step] = f.um.undoStack;
    f.um.undo();
    expect(seen).toHaveLength(1);
    expect(seen[0].type).toBe('redo');
    expect(seen[0].curr).toBe(step);
    expect(seen[0].stackItem).toBe(f.um.redoStack[0]);
    expect(structsOf(f.doc, seen[0].stackItem.deletions)).toHaveLength(1);
    expect(structsOf(f.doc, seen[0].stackItem.insertions)).toHaveLength(1);
  });

  it('clears the redo stack when a new tracked edit is recorded, and tells the listeners', () => {
    const f = setup();
    f.set('x', 1);
    f.um.undo();
    expect(f.um.redoStack).toHaveLength(1);
    const cleared = vi.fn();
    f.um.on('stack-cleared', cleared);
    f.set('y', 1);
    expect(f.um.redoStack).toHaveLength(0);
    expect(cleared).toHaveBeenCalledWith({ undoStackCleared: false, redoStackCleared: true });
  });

  it('tracks only the origins it is told: null and itself by default', () => {
    const f = setup();
    expect(f.um.trackedOrigins).toEqual(new Set([null, f.um]));
    f.doc.transact(() => f.root.set('x', 1), 'someone-else');
    expect(f.um.undoStack).toHaveLength(0);
  });
});

describe('depth limit', () => {
  it('releases the retention of a step that falls off the undo stack', () => {
    const f = setup();
    limitHistoryDepth(f.um, 2);
    f.set('x', 0);
    f.set('x', 1);
    const [, second] = f.um.undoStack;
    const retention = structsOf(f.doc, second.deletions);
    expect(retention.length).toBeGreaterThan(0);
    expect(retention.every((item) => item.keep)).toBe(true);
    f.set('y', 2);
    f.set('z', 3);
    expect(f.um.undoStack).toHaveLength(2);
    expect(f.um.undoStack).not.toContain(second);
    expect(retention.every((item) => !item.keep)).toBe(true);
  });

  it('keeps undo and redo stack together within the depth, whatever the mix of edits, undos and redos', () => {
    // Why limiting the undo stack is enough: undo and redo only move a step
    // between the stacks and a new edit clears the redo stack.
    const depth = 3;
    const f = setup();
    limitHistoryDepth(f.um, depth);
    const script = ['edit', 'edit', 'edit', 'edit', 'edit', 'undo', 'undo', 'redo', 'edit', 'undo', 'undo', 'undo', 'redo', 'redo',
      'edit', 'edit', 'undo', 'redo', 'redo', 'redo', 'undo'];
    let edits = 0;
    let deepest = 0;
    for (let round = 0; round < 4; round += 1) {
      for (const operation of script) {
        if (operation === 'edit') { edits += 1; f.set(`key-${edits}`, edits); } else f.um[operation]();
        const total = f.um.undoStack.length + f.um.redoStack.length;
        deepest = Math.max(deepest, total);
        expect(total).toBeLessThanOrEqual(depth);
      }
    }
    expect(deepest).toBe(depth);
  });
});

describe('Yjs internals: a modified stack item', () => {
  it('honours a struct removed from stackItem.insertions: undo leaves it alone', () => {
    const f = setup();
    f.doc.transact(() => { f.root.set('keep', 1); f.root.set('drop', 1); });
    const [step] = f.um.undoStack;
    const kept = spansOf(f.doc, step.insertions).filter(({ item }) => item.parentSub === 'keep');
    expect(kept).toHaveLength(1);
    removeFromDeleteSet(step.insertions, kept);
    expect(f.um.undo()).not.toBeNull();
    expect(f.root.toJSON()).toEqual({ keep: 1 });
    // The redo repeats only what the undo did.
    f.um.redo();
    expect(f.root.toJSON()).toEqual({ keep: 1, drop: 1 });
  });
});

describe('Yjs internals: deleteFilter and a write at the same time', () => {
  /** Two clients write one key concurrently; the higher client ID wins. `us` is undoable. */
  function concurrent() {
    const us = new Y.Doc();
    const them = new Y.Doc();
    [us.clientID, them.clientID] = [2, 1];
    us.getMap('root').set('label', 'old');
    Y.applyUpdate(them, Y.encodeStateAsUpdate(us));
    const um = new Y.UndoManager(us.getMap('root'), { captureTimeout: 0 });
    us.transact(() => us.getMap('root').set('label', 'ours'));
    them.transact(() => them.getMap('root').set('label', 'theirs'), 'them');
    Y.applyUpdate(us, Y.encodeStateAsUpdate(them, Y.encodeStateVector(us)), 'sync');
    return { us, um, root: us.getMap('root') };
  }

  it('Yjs alone deletes our value yet cannot bring the old one back, leaving the key empty', () => {
    const { um, root } = concurrent();
    expect(root.get('label')).toBe('ours');
    um.undo();
    expect(root.has('label')).toBe(false);
  });

  it('keeps our value when deleteFilter refuses, as the old one could not come back', () => {
    const { um, root } = concurrent();
    um.deleteFilter = () => false;
    um.undo();
    expect(root.get('label')).toBe('ours');
  });

  it('lets a restored old value overwrite the step\'s value without deleting it: a filter that refuses every delete changes nothing', () => {
    const doc = new Y.Doc();
    const root = doc.getMap('root');
    root.set('label', 'old');
    const um = new Y.UndoManager(root, { captureTimeout: 0 });
    doc.transact(() => root.set('label', 'new'));
    um.deleteFilter = () => false;
    expect(um.undo()).not.toBeNull();
    expect(root.get('label')).toBe('old');
  });
});

describe('Yjs internals: integration deletes the replaced value', () => {
  it('deletes the previous map value in the transaction of the write that replaced it', () => {
    const doc = new Y.Doc();
    const root = doc.getMap('root');
    root.set('x', 1);
    const first = root._map.get('x');
    let deleted;
    doc.transact((transaction) => {
      root.set('x', 2);
      deleted = Y.isDeleted(transaction.deleteSet, first.id);
    });
    expect(first.deleted).toBe(true);
    expect(deleted).toBe(true);
    expect(root._map.get('x').deleted).toBe(false);
  });

  it('also deletes it when the replacing write comes from another client, whichever of the two wins', () => {
    for (const [winner, loser] of [[2, 1], [1, 2]]) {
      const left = new Y.Doc();
      const right = new Y.Doc();
      [left.clientID, right.clientID] = [winner, loser];
      left.getMap('root').set('x', 0);
      Y.applyUpdate(right, Y.encodeStateAsUpdate(left));
      left.getMap('root').set('x', 'left');
      right.getMap('root').set('x', 'right');
      Y.applyUpdate(left, Y.encodeStateAsUpdate(right, Y.encodeStateVector(left)));
      // Exactly one live value remains: the write of the higher client ID.
      let live = 0;
      for (let item = left.getMap('root')._map.get('x'); item !== null; item = item.left) if (!item.deleted) live += 1;
      expect(live).toBe(1);
      expect(left.getMap('root').get('x')).toBe(left.clientID > right.clientID ? 'left' : 'right');
    }
  });
});

describe('Yjs internals: the document state inside afterTransaction', () => {
  it('has no current transaction while afterTransaction handlers run, so they may open their own', () => {
    const doc = new Y.Doc();
    const seen = [];
    doc.on('afterTransaction', (transaction) => {
      if (transaction.origin !== 'outer') return;
      seen.push(doc._transaction);
      // A transaction opened here is queued behind the one that is finishing.
      doc.transact(() => seen.push('inner ran'), 'inner');
      seen.push('after inner');
    });
    doc.on('afterTransaction', (transaction) => { if (transaction.origin === 'inner') seen.push('inner finished'); });
    doc.transact(() => doc.getMap('root').set('x', 1), 'outer');
    expect(seen).toEqual([null, 'inner ran', 'after inner', 'inner finished']);
  });
});

describe('Yjs internals: deletes run children before parents', () => {
  it('asks deleteFilter about a child map entry before the map that holds it', () => {
    const doc = new Y.Doc();
    const root = doc.getMap('root');
    const um = new Y.UndoManager(root, { captureTimeout: 0 });
    doc.transact(() => root.set('record', new Y.Map([['label', 'x']])));
    const asked = [];
    um.deleteFilter = (item) => { asked.push(item.parentSub); return true; };
    um.undo();
    expect(asked).toEqual(['label', 'record']);
    expect(root.has('record')).toBe(false);
  });
});
