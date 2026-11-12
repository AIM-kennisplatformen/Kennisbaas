import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { WIKI_HISTORY_DEPTH, createWikiUndoManager } from '@/yjs/wikiHistory';
import { mergeIntoPreviousStep } from '@/yjs/undoHistory';

// The history only needs the binding as an origin identity and for its root.
function createHistory() {
  const doc = new Y.Doc();
  const root = doc.getXmlElement('wiki-root-test');
  const binding = { root };
  return { doc, root, binding, manager: createWikiUndoManager(binding) };
}

function keptDeletedItems(doc, manager, stackItem) {
  const items = [];
  doc.transact((tr) => {
    Y.iterateDeletedStructs(tr, stackItem.deletions, (item) => {
      if (item instanceof Y.Item) items.push(item);
    });
  }, 'test:inspect');
  return items;
}

describe('wiki history depth', () => {
  it('keeps the newest 100 separated steps and drops the oldest', () => {
    expect(WIKI_HISTORY_DEPTH).toBe(100);
    const { root, binding, manager } = createHistory();

    for (let step = 0; step < 101; step += 1) {
      manager.stopCapturing();
      root.doc.transact(() => root.insert(root.length, [new Y.XmlElement(`step-${step}`)]), binding);
    }
    expect(manager.undoStack).toHaveLength(100);

    while (manager.canUndo()) manager.undo();
    // Step 0 fell off the history, so it can never be undone.
    expect(root.toArray().map((node) => node.nodeName)).toEqual(['step-0']);
  });

  it('releases the retention of a dropped step so its deleted content can be garbage collected', () => {
    const { doc, root, binding, manager } = createHistory();
    doc.transact(() => root.insert(0, [new Y.XmlElement('doomed')]), 'test:setup');

    doc.transact(() => root.delete(0, 1), binding);
    const [oldest] = manager.undoStack;
    const retained = keptDeletedItems(doc, manager, oldest);
    expect(retained.length).toBeGreaterThan(0);
    expect(retained.every((item) => item.keep)).toBe(true);

    for (let step = 0; step < WIKI_HISTORY_DEPTH; step += 1) {
      manager.stopCapturing();
      doc.transact(() => root.insert(root.length, [new Y.XmlElement(`step-${step}`)]), binding);
    }
    expect(manager.undoStack).toHaveLength(WIKI_HISTORY_DEPTH);
    expect(manager.undoStack).not.toContain(oldest);
    expect(retained.every((item) => !item.keep)).toBe(true);
  });

  it('caps the redo stack the same way', () => {
    const { root, binding, manager } = createHistory();
    for (let step = 0; step < WIKI_HISTORY_DEPTH; step += 1) {
      manager.stopCapturing();
      root.doc.transact(() => root.insert(root.length, [new Y.XmlElement(`step-${step}`)]), binding);
    }
    while (manager.canUndo()) manager.undo();
    expect(manager.redoStack).toHaveLength(WIKI_HISTORY_DEPTH);
  });
});

describe('merging into the previous step', () => {
  function pause(manager) {
    // Same effect as waiting out the capture window, without sleeping.
    manager.lastChange -= manager.captureTimeout * 2;
  }

  it('joins a write to the previous step however long ago that was, then restores the capture window', () => {
    const { root, binding, manager } = createHistory();
    const captureTimeout = manager.captureTimeout;
    root.doc.transact(() => root.insert(0, [new Y.XmlElement('typed-trigger')]), binding);

    pause(manager);
    mergeIntoPreviousStep(manager, () => {
      root.doc.transact(() => root.insert(1, [new Y.XmlElement('link')]), binding);
    });
    expect(manager.undoStack).toHaveLength(1);
    expect(manager.captureTimeout).toBe(captureTimeout);

    pause(manager);
    root.doc.transact(() => root.insert(2, [new Y.XmlElement('later')]), binding);
    expect(manager.undoStack).toHaveLength(2);
  });

  it('restores the capture window even when the write throws', () => {
    const { manager } = createHistory();
    const captureTimeout = manager.captureTimeout;
    expect(() => mergeIntoPreviousStep(manager, () => { throw new Error('write failed'); })).toThrow('write failed');
    expect(manager.captureTimeout).toBe(captureTimeout);
  });

  it('restores the capture window once when called twice inside one outer transaction', () => {
    const { doc, root, binding, manager } = createHistory();
    root.doc.transact(() => root.insert(0, [new Y.XmlElement('first')]), binding);
    expect(manager.captureTimeout).toBe(500);
    doc.transact(() => {
      mergeIntoPreviousStep(manager, () => root.insert(1, [new Y.XmlElement('second')]));
      mergeIntoPreviousStep(manager, () => root.insert(2, [new Y.XmlElement('third')]));
      // Still widened: the outer transaction has not been recorded yet.
      expect(manager.captureTimeout).toBe(Infinity);
    }, binding);
    expect(manager.captureTimeout).toBe(500);
  });

  it('restores the capture window when a merged write calls it again', () => {
    const { root, binding, manager } = createHistory();
    mergeIntoPreviousStep(manager, () => {
      mergeIntoPreviousStep(manager, () => root.doc.transact(() => root.insert(0, [new Y.XmlElement('inner')]), binding));
    });
    expect(manager.captureTimeout).toBe(500);
  });
});
