import { useCallback, useEffect, useMemo, useState } from 'react';
import { Provider, createStore } from 'jotai';
import { ReactFlow, ReactFlowProvider } from '@xyflow/react';
import { expect, test } from 'vitest';
import { render } from 'vitest-browser-react';
import { CustomNode } from '@/components/CustomNode';
import { NodeMeasurementProvider } from '@/contexts/NodeMeasurementContext';
import { YjsProvider } from '@/contexts/YjsContext';
import { useGraphYjsBinding } from '@/hooks/useGraphYjsBinding';
import { createEntityRecord } from '@/yjs/graphRecords';
import * as Y from 'yjs';
import schema from '../fixtures/musicSchema.json';
import { entityAtomFamily } from '@/store/knowledgeGraphAtoms';
import '@xyflow/react/dist/style.css';

const nodes = [{ id: 'card', type: 'custom', position: { x: 0, y: 0 }, data: { label: 'Title' } }];
const nodeTypes = { custom: CustomNode };
const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

function Harness({ store }) {
  const [status, setStatus] = useState('unconfirmed');
  const [blocked, setBlocked] = useState(false);
  const [flowNodes, setFlowNodes] = useState(nodes);
  const document = useMemo(() => {
    const doc = new Y.Doc();
    doc.getMap('entities').set('card', createEntityRecord({
      concept_uuid: 'card', type_name: 'musician', label: 'Title', has_wiki: true,
    }, schema));
    return doc;
  }, []);
  useEffect(() => () => document.destroy(), [document]);
  const guard = useCallback((mutation) => (blocked ? false : mutation()), [blocked]);
  const { updateEntityField: writeEntityField, startLabelInput, commitLabelInput, cancelLabelInput } =
    useGraphYjsBinding(document, guard, schema);
  const updateEntityField = useCallback((id, field, value, options) => {
    const accepted = writeEntityField(id, field, value, options);
    if (accepted) store.set(entityAtomFamily(id), { ...store.get(entityAtomFamily(id)), [field]: value });
    return accepted;
  }, [writeEntityField, store]);
  return <Provider store={store}>
    <button onClick={() => setStatus('accepted')}>Accept save</button>
    <button onClick={() => setBlocked(true)}>Block edits</button>
    <button onClick={() => setFlowNodes((current) => current.map((node) => ({ ...node, position: { x: 140, y: 80 } })))}>Move card</button>
    <button onClick={() => setFlowNodes((current) => current.map((node) => ({ ...node, data: { ...node.data, distance: 2 } })))}>Make distant</button>
    <button onClick={() => setFlowNodes((current) => current.map((node) => ({ ...node, selected: true })))}>Select card</button>
    <output>{status}</output>
    <YjsProvider value={{ updateEntityField, startLabelInput, commitLabelInput, cancelLabelInput, persistenceState: status }}>
      <ReactFlowProvider><NodeMeasurementProvider>
        <div style={{ width: 600, height: 300 }}><ReactFlow
          nodes={flowNodes} nodeTypes={nodeTypes} zoomOnDoubleClick={false}
          onNodeDoubleClick={(_event, node) => window.dispatchEvent(new CustomEvent('graph:rename-node', { detail: { nodeId: node.id } }))}
        /></div>
      </NodeMeasurementProvider></ReactFlowProvider>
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
  const node = screen.getByTestId('rf__node-card');
  await expect.element(screen.getByTestId('node-title')).toHaveTextContent('Title');
  await frames();
  const before = model.labelReads;

  await screen.getByRole('button', { name: 'Move card' }).click();
  await expect.element(node).toHaveStyle({ transform: 'translate(140px, 80px)' });
  await frames();
  expect(model.labelReads).toBe(before);
  await expect.element(screen.getByTestId('node-title')).toHaveTextContent('Title');
  const card = node.element().querySelector('[data-testid="node-drag-handle"]');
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
  await screen.getByTestId('rf__node-card').dblClick();
  await screen.getByLabelText('Rename Title').fill('Blocked title');

  expect(model.store.get(entityAtomFamily('card')).label).toBe('Title');
});
