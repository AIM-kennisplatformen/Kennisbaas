import { afterEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ReactFlow, ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import * as Y from 'yjs';

import { YjsContext } from '@/contexts/YjsContext';
import { useRevealAffectedNodes } from '@/hooks/useRevealAffectedNodes';
import { createEdgeRecord, createEntityRecord } from '@/yjs/graphRecords';
import schema from '../fixtures/musicSchema.json';

const documents = [];
afterEach(() => { for (const document of documents.splice(0)) document.destroy(); });

function createDocument(ids) {
  const document = new Y.Doc();
  for (const id of ids) {
    document.getMap('entities').set(id, createEntityRecord({ concept_uuid: id, type_name: 'musician', label: id, position_x: 10, position_y: 10 }, schema));
  }
  documents.push(document);
  return document;
}

const node = (id) => ({ id, position: { x: 10, y: 10 }, data: {} });

function Harness({ nodes, visible, arrows, select, selectArrow, capture }) {
  capture.reveal = useRevealAffectedNodes({ nodes, visibleConceptIds: visible, visibleArrowIds: arrows, select, selectArrow });
  return null;
}

async function mount(ydoc, nodes, select, visible = new Set(ydoc.getMap('entities').keys()), selectArrow = vi.fn()) {
  const arrows = new Set(ydoc.getMap('edges').keys());
  const capture = {};
  const ui = (current) => (
    <YjsContext.Provider value={{ ydoc }}>
      <ReactFlowProvider>
        <div style={{ width: 500, height: 400 }}><ReactFlow nodes={current} edges={[]} /></div>
        <Harness nodes={current} visible={visible} arrows={arrows} select={select} selectArrow={selectArrow} capture={capture} />
      </ReactFlowProvider>
    </YjsContext.Provider>
  );
  const screen = await render(ui(nodes));
  return { capture, rerender: (current) => screen.rerender(ui(current)) };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('a concept that is in the document is selected only once its node has arrived', async () => {
  const select = vi.fn();
  const { capture, rerender } = await mount(createDocument(['a']), [], select);
  capture.reveal({ conceptIds: ['a'], arrowIds: [] });
  await wait(150);
  expect(select).not.toHaveBeenCalled();

  await rerender([node('a')]);
  await expect.poll(() => select.mock.calls).toEqual([[['a']]]);
});

test('concepts that no longer exist are left out, and nothing is selected when none is left', async () => {
  const select = vi.fn();
  const { capture } = await mount(createDocument(['a']), [node('a')], select);
  capture.reveal({ conceptIds: ['a', 'gone'], arrowIds: [] });
  await expect.poll(() => select.mock.calls).toEqual([[['a']]]);

  select.mockClear();
  capture.reveal({ conceptIds: ['gone'], arrowIds: [] });
  await wait(150);
  expect(select).not.toHaveBeenCalled();
});

test('after a second the concepts that have a node are shown without waiting for the others', async () => {
  const select = vi.fn();
  const { capture } = await mount(createDocument(['a', 'b']), [node('a')], select);
  capture.reveal({ conceptIds: ['a', 'b'], arrowIds: [] });
  await wait(500);
  expect(select).not.toHaveBeenCalled();
  await expect.poll(() => select.mock.calls, { timeout: 1500 }).toEqual([[['a']]]);
});

test('a concept that the graph subset hides is not waited for, so it cannot hold up the others', async () => {
  const select = vi.fn();
  const { capture } = await mount(createDocument(['a', 'hidden']), [node('a')], select, new Set(['a']));
  capture.reveal({ conceptIds: ['a', 'hidden'], arrowIds: [] });
  await expect.poll(() => select.mock.calls, { timeout: 500 }).toEqual([[['a']]]);
});

function addArrow(document, id, source, target) {
  document.getMap('edges').set(id, createEdgeRecord({
    arrow_uuid: id, type_name: 'generic_arrow', source_concept_uuid: source, target_concept_uuid: target,
  }, schema));
}

test('the one arrow of an arrow step is selected as an arrow, and its two concepts are what is shown', async () => {
  const select = vi.fn();
  const selectArrow = vi.fn();
  const document = createDocument(['a', 'b']);
  addArrow(document, 'ab', 'a', 'b');
  const { capture } = await mount(document, [node('a'), node('b')], select, undefined, selectArrow);
  capture.reveal({ conceptIds: ['a', 'b'], arrowIds: ['ab'] });
  await expect.poll(() => selectArrow.mock.calls).toEqual([['ab']]);
  expect(select).not.toHaveBeenCalled();
});

test('an arrow that is gone falls back to selecting its two concepts', async () => {
  const select = vi.fn();
  const selectArrow = vi.fn();
  const { capture } = await mount(createDocument(['a', 'b']), [node('a'), node('b')], select, undefined, selectArrow);
  capture.reveal({ conceptIds: ['a', 'b'], arrowIds: ['ab'] });
  await expect.poll(() => select.mock.calls).toEqual([[['a', 'b']]]);
  expect(selectArrow).not.toHaveBeenCalled();
});

test('an arrow whose concept has no node yet is selected once the node has arrived', async () => {
  const select = vi.fn();
  const selectArrow = vi.fn();
  const document = createDocument(['a', 'b']);
  addArrow(document, 'ab', 'a', 'b');
  const { capture, rerender } = await mount(document, [node('a')], select, undefined, selectArrow);
  capture.reveal({ conceptIds: ['a', 'b'], arrowIds: ['ab'] });
  await wait(150);
  expect(selectArrow).not.toHaveBeenCalled();
  await rerender([node('a'), node('b')]);
  await expect.poll(() => selectArrow.mock.calls).toEqual([['ab']]);
});
