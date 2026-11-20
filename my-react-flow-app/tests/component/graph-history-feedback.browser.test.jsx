import { afterEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import * as Y from 'yjs';

import { UndoToolbar } from '@/components/UndoToolbar';
import { YjsContext } from '@/contexts/YjsContext';
import { useGraphHistory } from '@/hooks/useGraphHistory';
import { act } from './react-act';

const documents = [];
afterEach(() => {
  vi.useRealTimers();
  for (const document of documents.splice(0)) document.destroy();
});
const createDocument = () => { const document = new Y.Doc(); documents.push(document); return document; };

const PARTIAL = Object.freeze({
  status: 'partial', label: 'rename of “Jazz”', skipped: [{ kind: 'concept', id: 'a', field: 'label' }], deadEdges: 0, affected: [],
});
const MESSAGE = 'Undid rename of “Jazz”; 1 change kept because it was edited later.';

function Probe({ capture }) {
  const { history, feedback } = useGraphHistory();
  capture.history = history;
  return <UndoToolbar history={history} feedback={feedback} dispatch={() => {}} />;
}

const graphUndo = {
  canUndo: true, canRedo: false, undoLabel: 'rename of “Jazz”', redoLabel: null, undo: () => PARTIAL, redo: () => PARTIAL,
};

async function mount(ydoc, capture) {
  const ui = (document) => (
    <YjsContext.Provider value={{ ydoc: document, graphUndo, canUserMutate: true }}>
      <Probe capture={capture} />
    </YjsContext.Provider>
  );
  const screen = await render(ui(ydoc));
  return { screen, switchTo: (document) => screen.rerender(ui(document)) };
}

test('the same message twice in a row is a new message, so a screen reader announces it again', async () => {
  const capture = {};
  const { screen } = await mount(createDocument(), capture);
  const region = () => screen.getByRole('status').element();

  await act(() => { capture.history.undo(); });
  await expect.poll(() => region().textContent).toBe(MESSAGE);
  const first = region().querySelector('p');

  await act(() => { capture.history.undo(); });
  expect(region().textContent).toBe(MESSAGE);
  const second = region().querySelector('p');
  expect(second).not.toBe(first);
  expect(first.isConnected).toBe(false);
});

test('a message about the previous document is gone when the document is replaced', async () => {
  const capture = {};
  const { screen, switchTo } = await mount(createDocument(), capture);
  await act(() => { capture.history.undo(); });
  await expect.poll(() => screen.getByRole('status').element().textContent).toBe(MESSAGE);

  await switchTo(createDocument());
  await expect.poll(() => screen.getByRole('status').element().textContent).toBe('');
});

test('the message stays for 4 seconds and is gone at 4 seconds', async () => {
  const capture = {};
  const { screen } = await mount(createDocument(), capture);
  const text = () => screen.getByRole('status').element().textContent;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

  await act(() => { capture.history.undo(); });
  expect(text()).toBe(MESSAGE);
  await act(() => { vi.advanceTimersByTime(3999); });
  expect(text()).toBe(MESSAGE);
  await act(() => { vi.advanceTimersByTime(1); });
  expect(text()).toBe('');
});

test('a newer message restarts the 4 seconds', async () => {
  const capture = {};
  const { screen } = await mount(createDocument(), capture);
  const text = () => screen.getByRole('status').element().textContent;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

  await act(() => { capture.history.undo(); });
  await act(() => { vi.advanceTimersByTime(3000); });
  await act(() => { capture.history.undo(); });
  await act(() => { vi.advanceTimersByTime(3999); });
  expect(text()).toBe(MESSAGE);
  await act(() => { vi.advanceTimersByTime(1); });
  expect(text()).toBe('');
});
