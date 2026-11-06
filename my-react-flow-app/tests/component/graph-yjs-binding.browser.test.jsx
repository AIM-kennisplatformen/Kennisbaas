import { Provider, createStore, useAtomValue } from 'jotai';
import { afterEach, expect, test } from 'vitest';
import { render } from 'vitest-browser-react';
import * as Y from 'yjs';
import { useGraphYjsBinding } from '@/hooks/useGraphYjsBinding';
import { allEntitiesAtom } from '@/store/knowledgeGraphAtoms';
import { act as reactAct } from './react-act';

const documents = [];
afterEach(() => {
  for (const document of documents.splice(0)) document.destroy();
});

function createDocument(label) {
  const document = new Y.Doc();
  document.getMap('entities').set('shared-id', { concept_uuid: 'shared-id', label });
  document.getArray('entityIds').push(['shared-id']);
  documents.push(document);
  return document;
}

function BoundEntities({ document, name }) {
  useGraphYjsBinding(document);
  const entities = useAtomValue(allEntitiesAtom);
  return <section data-testid={name}>
    {entities.map((entity) => <output key={entity.concept_uuid}>{entity.label}</output>)}
  </section>;
}

function Workspace({ document, store, name }) {
  return <Provider store={store}>
    <BoundEntities document={document} name={name} />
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

  await reactAct(() => firstDocument.getMap('entities').set('shared-id', {
    concept_uuid: 'shared-id', label: 'First graph renamed',
  }));
  await expect.element(screen.getByTestId('first-graph')).toHaveTextContent('First graph renamed');
  await expect.element(screen.getByTestId('second-graph')).toHaveTextContent('Second graph');

  await reactAct(() => firstDocument.transact(() => {
    firstDocument.getMap('entities').delete('shared-id');
    firstDocument.getArray('entityIds').delete(0, 1);
  }));
  await expect.element(screen.getByTestId('first-graph')).toBeEmptyDOMElement();
  await expect.element(screen.getByTestId('second-graph')).toHaveTextContent('Second graph');
});

function CapturedBinding({ document, guard, onBinding }) {
  const binding = useGraphYjsBinding(document, guard);
  onBinding(binding);
  const entities = useAtomValue(allEntitiesAtom);
  return <section data-testid="pasted-graph">
    {entities.map((entity) => <output key={entity.concept_uuid}>{entity.label}</output>)}
    <p data-testid="capacity-error">{binding.capacityError ?? ''}</p>
  </section>;
}

const FRAGMENT = {
  entities: [{ concept_uuid: 'pasted-a', type_name: 'genre', label: 'Jazz (copy)', position_x: 0, position_y: 0 }],
  edges: [{ arrow_uuid: 'pasted-edge', source_concept_uuid: 'shared-id', target_concept_uuid: 'pasted-a', label_forward: 'x' }],
  wikis: [],
};

async function renderCaptured(document, guard) {
  let binding;
  const screen = await render(<Provider store={createStore()}>
    <CapturedBinding document={document} guard={guard} onBinding={(next) => { binding = next; }} />
  </Provider>);
  await expect.element(screen.getByTestId('pasted-graph')).toHaveTextContent('Existing');
  return { screen, getBinding: () => binding };
}

test('a pasted fragment goes through the mutation guard and appears in the graph store', async () => {
  const document = createDocument('Existing');
  const guarded = [];
  const { screen, getBinding } = await renderCaptured(document, (mutation, options) => {
    guarded.push(options);
    mutation();
    return true;
  });

  let result;
  await reactAct(() => { result = getBinding().insertGraphFragment(FRAGMENT); });

  expect(result).toBe(true);
  expect(guarded).toEqual([expect.objectContaining({ entityIds: ['pasted-a'], edgeIds: ['pasted-edge'] })]);
  await expect.element(screen.getByTestId('pasted-graph')).toHaveTextContent('Jazz (copy)');
  expect(document.getMap('edges').get('pasted-edge').target_concept_uuid).toBe('pasted-a');
});

test('a refused mutation pastes nothing', async () => {
  const document = createDocument('Existing');
  const { getBinding } = await renderCaptured(document, () => false);

  let result;
  await reactAct(() => { result = getBinding().insertGraphFragment(FRAGMENT); });

  expect(result).toBe(false);
  expect(document.getMap('entities').has('pasted-a')).toBe(false);
});

test('a fragment its transaction refuses reports that nothing was pasted', async () => {
  const document = createDocument('Existing');
  const { getBinding } = await renderCaptured(document, (mutation) => {
    mutation();
    return true;
  });
  // Text directly under the root: the transaction cannot import this wiki.
  const unwritable = {
    ...FRAGMENT,
    wikis: [{ conceptId: 'pasted-a', state: { root: { type: 'root', version: 1, children: [{ type: 'text', version: 1, text: 'loose' }] } } }],
  };

  let result;
  await reactAct(() => { result = getBinding().insertGraphFragment(unwritable); });

  expect(result).toBe(false);
  expect(document.getMap('entities').has('pasted-a')).toBe(false);
});

test('a paste over capacity writes nothing and shows the paste-specific message', async () => {
  const document = createDocument('Existing');
  document.transact(() => {
    for (let index = 0; index < 9_999; index += 1) document.getMap('edges').set(`filler-${index}`, {});
  });
  const { screen, getBinding } = await renderCaptured(document, (mutation) => {
    mutation();
    return true;
  });

  let result;
  await reactAct(() => {
    result = getBinding().insertGraphFragment(FRAGMENT, { capacityMessage: 'Pasting 1 concept would exceed the limit.' });
  });

  expect(result).toBe(false);
  expect(document.getMap('entities').has('pasted-a')).toBe(false);
  await expect.element(screen.getByTestId('capacity-error')).toHaveTextContent('Pasting 1 concept would exceed the limit.');
});
