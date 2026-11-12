import { useMemo } from 'react';
import { describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react/pure';
import * as Y from 'yjs';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { createBindingV2__EXPERIMENTAL } from '@lexical/yjs';

import { WikiYjsHistoryPlugin } from '@/plugins/WikiYjsHistoryPlugin';

const ROOT_NAME = 'wiki-root-lifecycle';

function Harness({ doc, onEditor, bindingRef, undoManagerRef }) {
  const [editor] = useLexicalComposerContext();
  const binding = useMemo(
    () => createBindingV2__EXPERIMENTAL(editor, ROOT_NAME, doc, new Map([[ROOT_NAME, doc]]), { rootName: ROOT_NAME }),
    [doc, editor],
  );
  onEditor(editor);
  bindingRef.current = binding;
  return <WikiYjsHistoryPlugin binding={binding} undoManagerRef={undoManagerRef} />;
}

function typeInto(doc, origin) {
  doc.transact(() => {
    doc.getXmlElement(ROOT_NAME).insert(0, [new Y.XmlElement('paragraph')]);
  }, origin);
}

async function mount(doc) {
  let editor;
  const bindingRef = { current: null };
  const undoManagerRef = { current: null };
  const screen = await render(
    <LexicalComposer initialConfig={{ namespace: 'history-lifecycle', onError: (error) => { throw error; } }}>
      <Harness doc={doc} onEditor={(value) => { editor = value; }} bindingRef={bindingRef} undoManagerRef={undoManagerRef} />
    </LexicalComposer>,
  );
  return { screen, editor, binding: bindingRef.current, undoManagerRef };
}

describe('WikiYjsHistoryPlugin lifecycle', () => {
  it('captures transactions of its binding only while mounted and stops once unmounted', async () => {
    const doc = new Y.Doc();
    const { screen, binding, undoManagerRef } = await mount(doc);
    const manager = undoManagerRef.current;
    expect(manager).toBeInstanceOf(Y.UndoManager);

    // Positive control: the binding's own transaction is captured while mounted,
    // and a provider-style or seeding origin is not.
    typeInto(doc, 'wiki:bulk-seed');
    typeInto(doc, { providerLike: true });
    expect(manager.undoStack).toHaveLength(0);
    typeInto(doc, binding);
    expect(manager.undoStack).toHaveLength(1);
    // Rapid edits merge into one stack item; end the capture window so a live
    // manager would have to add a second item, never merge silently.
    manager.stopCapturing();

    await screen.unmount();

    // The retired manager must be inert: destroy() detaches it from the document.
    expect(undoManagerRef.current).toBeNull();
    const before = manager.undoStack.length;
    typeInto(doc, binding);
    expect(manager.undoStack).toHaveLength(before);
    manager.stopCapturing();
    typeInto(doc, null);
    expect(manager.undoStack).toHaveLength(before);
  });

  it('releases the retention of deleted wiki content when it is unmounted', async () => {
    const doc = new Y.Doc();
    const { screen, binding, undoManagerRef } = await mount(doc);
    const manager = undoManagerRef.current;
    const root = doc.getXmlElement(ROOT_NAME);
    typeInto(doc, binding);
    manager.stopCapturing();
    doc.transact(() => root.delete(0, 1), binding);

    // Yjs keeps what an undoable deletion removed so undo can bring it back;
    // that retention outlives the manager unless the history is cleared.
    const retained = [];
    doc.transact((tr) => {
      Y.iterateDeletedStructs(tr, manager.undoStack.at(-1).deletions, (item) => {
        if (item instanceof Y.Item) retained.push(item);
      });
    }, 'test:inspect');
    expect(retained.length).toBeGreaterThan(0);
    expect(retained.every((item) => item.keep)).toBe(true);

    await screen.unmount();
    expect(manager.undoStack).toHaveLength(0);
    expect(retained.every((item) => !item.keep)).toBe(true);
  });

  it('retires the old manager when the editor rebinds to another document', async () => {
    const first = new Y.Doc();
    const second = new Y.Doc();
    const current = { editor: null, binding: null };
    const undoManagerRef = { current: null };
    const tree = (doc) => (
      <LexicalComposer initialConfig={{ namespace: 'history-rebind', onError: (error) => { throw error; } }}>
        <Harness doc={doc} undoManagerRef={undoManagerRef} onEditor={(value) => { current.editor = value; }} bindingRef={{
          set current(value) { current.binding = value; },
        }} />
      </LexicalComposer>
    );
    const screen = await render(tree(first));
    const retired = undoManagerRef.current;
    const firstBinding = current.binding;

    await screen.rerender(tree(second));
    const replacement = undoManagerRef.current;
    expect(replacement).toBeInstanceOf(Y.UndoManager);
    expect(replacement).not.toBe(retired);

    typeInto(first, firstBinding);
    expect(retired.undoStack).toHaveLength(0);
    expect(replacement.undoStack).toHaveLength(0);
    typeInto(second, current.binding);
    expect(replacement.undoStack).toHaveLength(1);
    await cleanup();
  });
});
