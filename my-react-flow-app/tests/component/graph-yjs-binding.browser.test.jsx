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
