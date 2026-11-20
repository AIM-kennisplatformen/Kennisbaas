import { afterEach, expect, test } from 'vitest';
import { render } from 'vitest-browser-react';
import * as Y from 'yjs';
import { runGraphCommand } from '@/collaboration/graphCommands';
import { createGraphUndo } from '@/collaboration/graphUndo';
import { useGraphUndo } from '@/hooks/useGraphUndo';
import { createEntityRecord, readGraphRecord, setGraphField } from '@/yjs/graphRecords';
import schema from '../fixtures/musicSchema.json';
import { act } from './react-act';

const documents = [];
afterEach(() => { for (const document of documents.splice(0)) document.destroy(); });

function createDocument() {
  const document = new Y.Doc();
  document.getMap('entities').set('a', createEntityRecord({ concept_uuid: 'a', type_name: 'musician', label: 'Jazz' }, schema));
  documents.push(document);
  return document;
}

const rename = (document, label) => runGraphCommand(document, { kind: 'set-field', targets: ['a'] },
  () => setGraphField(document.getMap('entities').get('a'), 'label', label, schema));
/** Structs of deleted values that Yjs still retains for undo (`item.keep`). */
function retainedStructs(document) {
  const structs = [];
  for (const items of document.store.clients.values()) {
    for (const item of items) if (item instanceof Y.Item && item.deleted && item.keep) structs.push(item);
  }
  return structs;
}
const labelOf = (document) => readGraphRecord(document.getMap('entities').get('a')).label;

function Probe({ document, canUserMutate = true, capture }) {
  const graphUndo = useGraphUndo(document, canUserMutate);
  capture.current = graphUndo;
  capture.renders?.push({ document, canUndo: graphUndo.canUndo, canRedo: graphUndo.canRedo, undoLabel: graphUndo.undoLabel });
  return null;
}

test('a replaced Y.Doc starts with an empty graph history and the old one is released', async () => {
  const first = createDocument();
  const second = createDocument();
  const capture = { current: null, renders: [] };
  const screen = await render(<Probe document={first} capture={capture} />);
  expect(capture.current).toMatchObject({ canUndo: false, canRedo: false, undoLabel: null });

  await act(() => { rename(first, 'Bebop'); });
  expect(capture.current).toMatchObject({ canUndo: true, undoLabel: 'rename of “Bebop”' });
  // The overwritten values are retained while the history holds them.
  const retained = retainedStructs(first);
  expect(retained.length).toBeGreaterThan(0);

  await screen.rerender(<Probe document={second} capture={capture} />);
  expect(retained.every((item) => !item.keep)).toBe(true);
  expect(capture.current).toMatchObject({ canUndo: false, canRedo: false, undoLabel: null, redoLabel: null });
  // Not even one render of the new document showed a step of the old one.
  const forSecond = capture.renders.filter((render) => render.document === second);
  expect(forSecond.length).toBeGreaterThan(0);
  expect(forSecond.every(({ canUndo, canRedo, undoLabel }) => !canUndo && !canRedo && undoLabel === null)).toBe(true);
  expect(capture.current.undo()).toEqual({ status: 'empty', label: null, skipped: [], deadEdges: 0 });
  expect(capture.current.redo()).toEqual({ status: 'empty', label: null, skipped: [], deadEdges: 0 });
  // What happens to the replaced document is no concern of the new history.
  await act(() => { rename(first, 'Swing'); });
  expect(capture.current.canUndo).toBe(false);
  expect(labelOf(first)).toBe('Swing');
  // The old manager detached from the replaced document: a new one attaches (a second one is refused) and records.
  const successor = createGraphUndo(first);
  await act(() => { rename(first, 'Late'); });
  expect(successor.getSnapshot()).toMatchObject({ canUndo: true, undoLabel: 'rename of “Late”' });
  successor.destroy();

  await act(() => { rename(second, 'Cool'); });
  expect(capture.current).toMatchObject({ canUndo: true, undoLabel: 'rename of “Cool”' });
  await act(() => { expect(capture.current.undo()).toEqual({ status: 'done', label: 'rename of “Cool”', skipped: [], deadEdges: 0, affected: ['a'], affectedArrows: [] }); });
  expect(labelOf(second)).toBe('Jazz');
  expect(labelOf(first)).toBe('Late');
});

test('undo and redo through the hook move the step between the stacks and show its label', async () => {
  const document = createDocument();
  const capture = { current: null };
  await render(<Probe document={document} capture={capture} />);
  await act(() => { rename(document, 'Bebop'); });
  await act(() => { expect(capture.current.undo()).toEqual({ status: 'done', label: 'rename of “Bebop”', skipped: [], deadEdges: 0, affected: ['a'], affectedArrows: [] }); });
  expect(capture.current).toMatchObject({ canUndo: false, canRedo: true, undoLabel: null, redoLabel: 'rename of “Bebop”' });
  expect(labelOf(document)).toBe('Jazz');
  await act(() => { expect(capture.current.redo()).toEqual({ status: 'done', label: 'rename of “Bebop”', skipped: [], deadEdges: 0, affected: ['a'], affectedArrows: [] }); });
  expect(capture.current).toMatchObject({ canUndo: true, canRedo: false, undoLabel: 'rename of “Bebop”', redoLabel: null });
  expect(labelOf(document)).toBe('Bebop');
});

test('a missing document has no history, and coming back to a document starts a fresh one', async () => {
  const first = createDocument();
  const capture = { current: null };
  const screen = await render(<Probe document={first} capture={capture} />);
  await act(() => { rename(first, 'Bebop'); });
  const retained = retainedStructs(first);
  expect(retained.length).toBeGreaterThan(0);
  await screen.rerender(<Probe document={null} capture={capture} />);
  expect(retained.every((item) => !item.keep)).toBe(true);
  expect(capture.current).toMatchObject({ canUndo: false, canRedo: false });
  expect(capture.current.undo()).toEqual({ status: 'empty', label: null, skipped: [], deadEdges: 0 });
  // Back to the same document: a fresh, empty history (the old one was dropped with its component state).
  await screen.rerender(<Probe document={first} capture={capture} />);
  expect(capture.current.canUndo).toBe(false);
  await act(() => { rename(first, 'Swing'); });
  expect(capture.current.canUndo).toBe(true);
});

test('undo and redo do nothing while mutation is not allowed, and the history is kept', async () => {
  const document = createDocument();
  const capture = { current: null };
  const screen = await render(<Probe document={document} capture={capture} />);
  await act(() => { rename(document, 'Bebop'); });

  await screen.rerender(<Probe document={document} canUserMutate={false} capture={capture} />);
  expect(capture.current.canUndo).toBe(true);
  expect(capture.current.undo()).toEqual({ status: 'refused', label: null, skipped: [], deadEdges: 0, reason: 'read-only' });
  expect(labelOf(document)).toBe('Bebop');

  await screen.rerender(<Probe document={document} canUserMutate capture={capture} />);
  await act(() => { expect(capture.current.undo()).toEqual({ status: 'done', label: 'rename of “Bebop”', skipped: [], deadEdges: 0, affected: ['a'], affectedArrows: [] }); });
  expect(labelOf(document)).toBe('Jazz');
});

test('unmounting drops the history and releases what it retained', async () => {
  const document = createDocument();
  const capture = { current: null };
  const screen = await render(<Probe document={document} capture={capture} />);
  await act(() => { rename(document, 'Bebop'); });
  expect(capture.current.canUndo).toBe(true);
  const retained = retainedStructs(document);
  expect(retained.length).toBeGreaterThan(0);
  screen.unmount();
  expect(retained.every((item) => !item.keep)).toBe(true);
  // The manager is detached from the document: a new one attaches (a second one is refused) and records.
  const successor = createGraphUndo(document);
  rename(document, 'Swing');
  expect(successor.getSnapshot()).toMatchObject({ canUndo: true, undoLabel: 'rename of “Swing”' });
  successor.destroy();
});
