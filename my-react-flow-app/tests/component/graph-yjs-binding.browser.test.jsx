import { useEffect } from 'react';
import { Provider, createStore, useAtomValue } from 'jotai';
import { afterEach, expect, test } from 'vitest';
import { render } from 'vitest-browser-react';
import * as Y from 'yjs';
import { useGraphYjsBinding } from '@/hooks/useGraphYjsBinding';
import { allEntitiesAtom, entityAtomFamily, entityIdsAtom, edgesDataAtom } from '@/store/knowledgeGraphAtoms';
import { createEntityRecord, createEdgeRecord, readGraphRecord, setGraphPosition } from '@/yjs/graphRecords';
import schema from '../fixtures/musicSchema.json';
import { act as reactAct } from './react-act';
import { attachGraphUndoManager, isUndoableTransaction } from '@/collaboration/graphCommands';
import { isUndoableLayoutSource } from '@/utils/layoutSource';

const documents = [];
afterEach(() => {
  for (const document of documents.splice(0)) document.destroy();
});

function createDocument(label) {
  const document = new Y.Doc();
  document.getMap('entities').set('shared-id', createEntityRecord({
    concept_uuid: 'shared-id', type_name: 'musician', label, birth_year: 1926,
  }, schema));
  documents.push(document);
  return document;
}

function BoundEntities({ document, name, guard, onBinding }) {
  const binding = useGraphYjsBinding(document, guard, schema);
  useEffect(() => { onBinding?.(binding); }, [binding, onBinding]);
  const entities = useAtomValue(allEntitiesAtom);
  const edges = useAtomValue(edgesDataAtom);
  return <section data-testid={name}>
    {entities.map((entity) => <output key={entity.concept_uuid} data-testid={entity.concept_uuid}>
      {entity.label} {entity.type_name} {entity.birth_year ?? ''} {entity.position_x},{entity.position_y}
    </output>)}
    {edges.map((edge) => <output key={edge.arrow_uuid}>{edge.label_forward}</output>)}
  </section>;
}

function Workspace({ document, store, name, guard, onBinding }) {
  return <Provider store={store}>
    <BoundEntities document={document} name={name} guard={guard} onBinding={onBinding} />
  </Provider>;
}

test('hydration and remote edits stay in the mounted graph store even when another store exists', async () => {
  const firstDocument = createDocument('First graph');
  const secondDocument = createDocument('Second graph');
  const screen = await render(<>
    <Workspace document={firstDocument} store={createStore()} name="first-graph" />
    <Workspace document={secondDocument} store={createStore()} name="second-graph" />
  </>);
  await expect.element(screen.getByTestId('first-graph')).toHaveTextContent('First graph');
  await expect.element(screen.getByTestId('second-graph')).toHaveTextContent('Second graph');

  await reactAct(() => firstDocument.getMap('entities').get('shared-id').set('label', 'First graph renamed'));
  await expect.element(screen.getByTestId('first-graph')).toHaveTextContent('First graph renamed');
  await expect.element(screen.getByTestId('second-graph')).toHaveTextContent('Second graph');
  await reactAct(() => firstDocument.getMap('entities').delete('shared-id'));
  await expect.element(screen.getByTestId('first-graph')).toBeEmptyDOMElement();
  await expect.element(screen.getByTestId('second-graph')).toHaveTextContent('Second graph');
});

test('nested entity and edge edits refresh rendered values without invalidating unrelated snapshots', async () => {
  const document = createDocument('Touched');
  document.getMap('entities').set('stable', createEntityRecord({ concept_uuid: 'stable', label: 'Stable' }, schema));
  document.getMap('edges').set('edge', createEdgeRecord({
    arrow_uuid: 'edge', type_name: 'generic_arrow', source_concept_uuid: 'shared-id', target_concept_uuid: 'stable',
    label_forward: 'before',
  }, schema));
  const store = createStore();
  const screen = await render(<Workspace document={document} store={store} name="graph" />);
  await expect.element(screen.getByTestId('shared-id')).toHaveTextContent('1926');
  const unrelated = store.get(entityAtomFamily('stable'));
  const entityBefore = store.get(entityAtomFamily('shared-id'));
  const edgeBefore = store.get(edgesDataAtom)[0];

  await reactAct(() => document.transact(() => {
    document.getMap('entities').get('shared-id').get('typed').set('birth_year', 1930);
    document.getMap('edges').get('edge').set('label_forward', 'after');
  }));
  await expect.element(screen.getByTestId('shared-id')).toHaveTextContent('1930');
  await expect.element(screen.getByText('after', { exact: true })).toBeVisible();
  expect(store.get(entityAtomFamily('stable'))).toBe(unrelated);
  expect(store.get(entityAtomFamily('shared-id'))).not.toBe(entityBefore);
  expect(store.get(edgesDataAtom)[0]).not.toBe(edgeBefore);
  expect(entityBefore.birth_year).toBe(1926);
  expect(edgeBefore.label_forward).toBe('before');
});

test('entity ID index keeps its reference through field edits and changes only on membership', async () => {
  const document = createDocument('Indexed');
  document.getMap('entities').set('stable', createEntityRecord({ concept_uuid: 'stable', label: 'Stable' }, schema));
  const entities = document.getMap('entities');
  const store = createStore();
  const screen = await render(<Workspace document={document} store={store} name="graph" />);
  await expect.element(screen.getByTestId('shared-id')).toHaveTextContent('1926');
  const index = store.get(entityIdsAtom);
  expect(index).toEqual(['shared-id', 'stable']);
  const unrelated = store.get(entityAtomFamily('stable'));
  let notifications = 0;
  const unsubscribe = store.sub(entityIdsAtom, () => { notifications += 1; });
  try {
    await reactAct(() => entities.get('shared-id').set('label', 'Renamed'));
    await reactAct(() => setGraphPosition(entities.get('shared-id'), { x: 30, y: 40 }));
    await reactAct(() => entities.get('shared-id').get('typed').set('birth_year', 1930));
    await expect.element(screen.getByTestId('shared-id')).toHaveTextContent('Renamed musician 1930 30,40');
    expect(notifications).toBe(0);
    expect(store.get(entityIdsAtom)).toBe(index);
    expect(store.get(entityAtomFamily('stable'))).toBe(unrelated);

    await reactAct(() => entities.set('added', createEntityRecord({ concept_uuid: 'added', label: 'Added' }, schema)));
    await expect.element(screen.getByTestId('added')).toBeVisible();
    expect(notifications).toBe(1);
    expect(store.get(entityIdsAtom)).toEqual(['shared-id', 'stable', 'added']);
    expect(store.get(entityIdsAtom)).not.toBe(index);

    await reactAct(() => entities.delete('stable'));
    expect(notifications).toBe(2);
    expect(store.get(entityIdsAtom)).toEqual(['shared-id', 'added']);
  } finally {
    unsubscribe();
  }
});

test('guarded field operations report stale and missing writes without creating records', async () => {
  const document = createDocument('Original');
  const store = createStore();
  let binding;
  const capture = (value) => { binding = value; };
  // The application permission guard intentionally discards its callback's result.
  const guard = (mutation) => { mutation(); return true; };
  const screen = await render(<Workspace document={document} store={store} name="graph" guard={guard} onBinding={capture} />);
  await expect.element(screen.getByTestId('shared-id')).toHaveTextContent('Original');
  const record = document.getMap('entities').get('shared-id');
  const originalScope = binding.getEntityTypedScope('shared-id');
  await reactAct(() => {
    expect(binding.updateEntityType('shared-id', 'band')).toBe(true);
    expect(binding.updateEntityType('shared-id', 'musician')).toBe(true);
    expect(binding.updateEntityField('shared-id', 'birth_year', 1959, { expectedTypedScope: originalScope })).toBe(false);
    expect(binding.updateEntityField('missing', 'label', 'No resurrection')).toBe(false);
    expect(binding.updateEntityPosition('missing', { x: 1, y: 2 })).toBe(false);
    expect(binding.updateEntityField('shared-id', 'type_name', 'band')).toBe(false);
    expect(binding.updateEntityField('shared-id', 'label', 'Independent common edit', { expectedTypedScope: originalScope })).toBe(true);
  });
  await expect.element(screen.getByTestId('shared-id')).toHaveTextContent('Independent common edit musician');
  expect(document.getMap('entities').get('shared-id')).toBe(record);
  expect(readGraphRecord(record)).not.toHaveProperty('birth_year');
  expect(document.getMap('entities').has('missing')).toBe(false);
});

test('edge common updates preserve labels and reject clearing persisted-required fields', async () => {
  const document = createDocument('Source');
  document.getMap('edges').set('edge', createEdgeRecord({
    arrow_uuid: 'edge', type_name: 'generic_arrow', source_concept_uuid: 'shared-id', target_concept_uuid: 'target',
    label_forward: 'plays', label_backward: 'played by', description: 'Persisted description',
  }, schema));
  const store = createStore();
  let binding;
  const capture = (value) => { binding = value; };
  const screen = await render(<Workspace document={document} store={store} name="graph" onBinding={capture} />);
  await expect.element(screen.getByText('plays', { exact: true })).toBeVisible();
  const record = document.getMap('edges').get('edge');
  await reactAct(() => {
    expect(binding.updateEdgeField('edge', 'description', null)).toBe(false);
    expect(readGraphRecord(record).description).toBe('Persisted description');
    expect(binding.updateEdgeField('edge', 'description', '')).toBe(true);
    expect(binding.updateEdgeField('edge', 'label_forward', null)).toBe(false);
    expect(binding.updateEdgeField('missing-edge', 'description', null)).toBe(false);
  });
  const edge = store.get(edgesDataAtom)[0];
  expect(edge).toMatchObject({ description: '', label_forward: 'plays', label_backward: 'played by', source_concept_uuid: 'shared-id', target_concept_uuid: 'target' });
  expect(document.getMap('edges').get('edge')).toBe(record);
  expect(document.getMap('edges').has('missing-edge')).toBe(false);
  await expect.element(screen.getByText('plays', { exact: true })).toBeVisible();
});

test('every undoable graph action is one undo step and the automatic initial layout is none', async () => {
  const document = createDocument('Original');
  const entities = document.getMap('entities');
  const edges = document.getMap('edges');
  const undoManager = new Y.UndoManager([entities, edges], { captureTransaction: isUndoableTransaction });
  const detach = attachGraphUndoManager(document, undoManager);
  let binding;
  const screen = await render(<Workspace document={document} store={createStore()} name="graph" onBinding={(value) => { binding = value; }} />);
  await expect.element(screen.getByTestId('shared-id')).toHaveTextContent('Original');
  try {
    const read = (map) => Object.fromEntries([...map].map(([id, record]) => [id, readGraphRecord(record)]));
    const snapshot = () => ({ entities: read(entities), edges: read(edges) });
    const node = (id) => ({ concept_uuid: id, type_name: 'musician', label: id, position_x: 1, position_y: 2 });
    const arrow = (id, source, target) => ({ arrow_uuid: id, type_name: 'generic_arrow', source_concept_uuid: source, target_concept_uuid: target });
    const actions = [
      ['create node', () => binding.createEntity(node('n1'))],
      ['create node and edge', () => binding.createEntityAndEdge(node('n2'), arrow('e1', 'shared-id', 'n2'))],
      ['create edge', () => binding.createEdge(arrow('e2', 'shared-id', 'n1'))],
      ['rename concept', () => binding.updateEntityField('shared-id', 'label', 'Renamed')],
      ['rename arrow', () => binding.updateEdgeField('e1', 'label_forward', 'plays')],
      ['type change', () => binding.updateEntityType('shared-id', 'band')],
      ['move', () => binding.updateEntityPosition('n1', { x: 9, y: 9 })],
      ['user layout', () => binding.syncAllPositions([
        { id: 'n1', position: { x: 20, y: 20 } }, { id: 'shared-id', position: { x: 30, y: 30 } },
      ], { kind: 'layout', undoable: isUndoableLayoutSource('cleanup-button') })],
      ['delete edge', () => binding.deleteEdge('e2')],
      ['delete node with its edges', () => binding.deleteEntities(['n2'])],
    ];
    // The automatic initial layout is saved and shared, but is no step of the user.
    await reactAct(() => expect(binding.syncAllPositions([
      { id: 'shared-id', position: { x: 500, y: 500 } },
    ], { kind: 'layout', undoable: isUndoableLayoutSource('auto-seeded') })).toBe(true));
    expect(undoManager.undoStack).toHaveLength(0);
    expect(readGraphRecord(entities.get('shared-id'))).toMatchObject({ position_x: 500, position_y: 500 });

    const states = [snapshot()];
    for (const [name, action] of actions) {
      await reactAct(() => expect(action(), name).toBe(true));
      expect(undoManager.undoStack, name).toHaveLength(states.length);
      states.push(snapshot());
    }
    // The user layout is one step with its saved coordinates; the automatic one kept its own.
    const layoutStep = 1 + actions.findIndex(([name]) => name === 'user layout');
    expect(states[layoutStep].entities['shared-id']).toMatchObject({ position_x: 30, position_y: 30 });
    expect(states[layoutStep].entities.n1).toMatchObject({ position_x: 20, position_y: 20 });
    expect(states[layoutStep - 1].entities['shared-id']).toMatchObject({ position_x: 500, position_y: 500 });

    for (let step = actions.length; step > 0; step -= 1) {
      await reactAct(() => expect(undoManager.undo(), actions[step - 1][0]).not.toBeNull());
      expect(snapshot(), `undo ${actions[step - 1][0]}`).toEqual(states[step - 1]);
    }
    expect(undoManager.canUndo()).toBe(false);
    for (let step = 1; step <= actions.length; step += 1) {
      await reactAct(() => expect(undoManager.redo(), actions[step - 1][0]).not.toBeNull());
      expect(snapshot(), `redo ${actions[step - 1][0]}`).toEqual(states[step]);
    }
    expect(undoManager.undoStack).toHaveLength(actions.length);
  } finally {
    detach();
  }
});

test('Escape on a label input goes through the mutation guard: refused, it keeps the document and the history', async () => {
  const document = createDocument('Original');
  const entities = document.getMap('entities');
  const undoManager = new Y.UndoManager([entities, document.getMap('edges')], { captureTransaction: isUndoableTransaction });
  const detach = attachGraphUndoManager(document, undoManager);
  let binding;
  let permitted = true;
  const guard = (mutation) => {
    if (!permitted) return false;
    mutation();
    return true;
  };
  const screen = await render(<Workspace document={document} store={createStore()} name="graph" guard={guard} onBinding={(value) => { binding = value; }} />);
  await expect.element(screen.getByTestId('shared-id')).toHaveTextContent('Original');
  try {
    const handle = binding.startLabelInput({ objectKind: 'concept', objectId: 'shared-id', property: 'label' });
    expect(handle).not.toBeNull();
    await reactAct(() => expect(binding.updateEntityField('shared-id', 'label', 'Typed', { labelInput: handle })).toBe(true));
    permitted = false;
    const restore = () => binding.updateEntityField('shared-id', 'label', 'Original', { labelInput: handle });
    await reactAct(() => expect(binding.cancelLabelInput(handle, restore)).toBe(true));

    expect(readGraphRecord(entities.get('shared-id')).label).toBe('Typed');
    expect(undoManager.undoStack).toHaveLength(1);
    expect(undoManager.redoStack).toHaveLength(0);
  } finally {
    detach();
  }
});

test('Escape on a label input undoes its own step when mutation is permitted', async () => {
  const document = createDocument('Original');
  const entities = document.getMap('entities');
  const undoManager = new Y.UndoManager([entities, document.getMap('edges')], { captureTransaction: isUndoableTransaction });
  const detach = attachGraphUndoManager(document, undoManager);
  let binding;
  const guard = (mutation) => { mutation(); return true; };
  const screen = await render(<Workspace document={document} store={createStore()} name="graph" guard={guard} onBinding={(value) => { binding = value; }} />);
  await expect.element(screen.getByTestId('shared-id')).toHaveTextContent('Original');
  try {
    const handle = binding.startLabelInput({ objectKind: 'concept', objectId: 'shared-id', property: 'label' });
    await reactAct(() => binding.updateEntityField('shared-id', 'label', 'Typed', { labelInput: handle }));
    await reactAct(() => expect(binding.cancelLabelInput(handle, () => false)).toBe(true));
    expect(readGraphRecord(entities.get('shared-id')).label).toBe('Original');
    expect(undoManager.undoStack).toHaveLength(0);
    expect(undoManager.redoStack).toHaveLength(0);
  } finally {
    detach();
  }
});
