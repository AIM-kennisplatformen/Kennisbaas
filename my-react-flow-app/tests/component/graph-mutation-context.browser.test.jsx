import { useMemo, useState } from 'react';
import { Provider, createStore } from 'jotai';
import { expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { CustomNode } from '@/components/CustomNode';
import { NodeMeasurementProvider } from '@/contexts/NodeMeasurementContext';
import { YjsProvider } from '@/contexts/YjsContext';
import { GraphApiProvider } from '@/graph/GraphApiContext';
import { GraphCanvas } from '@/graph/GraphCanvas';
import { entityAtomFamily } from '@/store/knowledgeGraphAtoms';

const nodes = [{ id: 'card', type: 'custom', position: { x: 0, y: 0 }, data: { label: 'Title' } }];
const nodeTypes = { custom: CustomNode };
const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
// The card's canvas host (plans/g6-port-contract.md §6). It is attached to the
// document once the canvas has drawn the node, i.e. once its title is visible.
const cardHost = () => document.querySelector('[data-graph-node][data-id="card"]');

/** Where the canvas shows the card's top-left corner, in flow coordinates. */
function shownCardPosition() {
  const rect = cardHost()?.getBoundingClientRect();
  if (!rect || !window.__graphApi) return null;
  const position = window.__graphApi.screenToFlowPosition({ x: rect.left, y: rect.top });
  return { x: Math.round(position.x), y: Math.round(position.y) };
}

function Harness({ store }) {
  const [status, setStatus] = useState('unconfirmed');
  const [blocked, setBlocked] = useState(false);
  const [flowNodes, setFlowNodes] = useState(nodes);
  const updateEntityField = useMemo(() => (id, field, value) => {
    if (!blocked) store.set(entityAtomFamily(id), { ...store.get(entityAtomFamily(id)), [field]: value });
  }, [blocked, store]);
  return <Provider store={store}>
    <button onClick={() => setStatus('accepted')}>Accept save</button>
    <button onClick={() => setBlocked(true)}>Block edits</button>
    <button onClick={() => setFlowNodes((current) => current.map((node) => ({ ...node, position: { x: 140, y: 80 } })))}>Move card</button>
    <button onClick={() => setFlowNodes((current) => current.map((node) => ({ ...node, data: { ...node.data, distance: 2 } })))}>Make distant</button>
    <button onClick={() => setFlowNodes((current) => current.map((node) => ({ ...node, selected: true })))}>Select card</button>
    <output>{status}</output>
    <YjsProvider value={{ updateEntityField, persistenceState: status }}>
      <GraphApiProvider><NodeMeasurementProvider>
        <div style={{ width: 600, height: 300 }}><GraphCanvas
          nodes={flowNodes} nodeTypes={nodeTypes}
          onNodeDoubleClick={(_event, node) => window.dispatchEvent(new CustomEvent('graph:rename-node', { detail: { nodeId: node.id } }))}
        /></div>
      </NodeMeasurementProvider></GraphApiProvider>
    </YjsProvider>
  </Provider>;
}

function setup() {
  let labelReads = 0;
  const store = createStore();
  store.set(entityAtomFamily('card'), {
    concept_uuid: 'card', type_name: 'musician', has_wiki: true,
    get label() { labelReads += 1; return 'Title'; },
  });
  return { store, get labelReads() { return labelReads; } };
}

test('durability-only broadcasts do not revisit unchanged card metadata', async () => {
  const model = setup();
  const screen = await render(<Harness store={model.store} />);
  await expect.element(screen.getByTestId('node-title')).toHaveTextContent('Title');
  await frames();
  const before = model.labelReads;

  await screen.getByRole('button', { name: 'Accept save' }).click();
  await expect.element(screen.getByText('accepted', { exact: true })).toBeVisible();
  await frames();

  expect(model.labelReads).toBe(before);
  await expect.element(screen.getByTestId('node-title')).toHaveTextContent('Title');
});

test('position-only movement preserves card metadata while data, selection and entity changes remain visible', async () => {
  const model = setup();
  const screen = await render(<Harness store={model.store} />);
  await expect.element(screen.getByTestId('node-title')).toHaveTextContent('Title');
  await frames();
  expect(shownCardPosition()).toEqual({ x: 0, y: 0 });
  const before = model.labelReads;

  await screen.getByRole('button', { name: 'Move card' }).click();
  await expect.poll(shownCardPosition).toEqual({ x: 140, y: 80 });
  await frames();
  expect(model.labelReads).toBe(before);
  await expect.element(screen.getByTestId('node-title')).toHaveTextContent('Title');
  const card = cardHost().querySelector('[data-testid="node-drag-handle"]');
  const initialOpacity = Number(getComputedStyle(card.parentElement).opacity);
  const initialWidth = card.getBoundingClientRect().width;

  await screen.getByRole('button', { name: 'Make distant' }).click();
  await expect.poll(() => Number(getComputedStyle(card.parentElement).opacity)).toBeLessThan(initialOpacity);
  await screen.getByRole('button', { name: 'Select card' }).click();
  await expect.poll(() => card.getBoundingClientRect().width).toBeGreaterThan(initialWidth);

  model.store.set(entityAtomFamily('card'), {
    concept_uuid: 'card', type_name: 'musician', has_wiki: true, label: 'Remote title',
  });
  await expect.element(screen.getByTestId('node-title')).toHaveTextContent('Remote title');
});

test('card editing observes a replaced mutation callback after editing is blocked', async () => {
  const model = setup();
  const screen = await render(<Harness store={model.store} />);
  await expect.element(screen.getByTestId('node-title')).toHaveTextContent('Title');
  await screen.getByRole('button', { name: 'Block edits' }).click();
  await userEvent.dblClick(cardHost());
  await screen.getByLabelText('Rename Title').fill('Blocked title');

  expect(model.store.get(entityAtomFamily('card')).label).toBe('Title');
});
