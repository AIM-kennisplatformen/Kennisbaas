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
