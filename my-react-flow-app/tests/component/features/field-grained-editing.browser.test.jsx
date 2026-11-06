import { useCallback, useEffect } from 'react';
import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { Provider, createStore, useAtomValue } from 'jotai';
import { http, HttpResponse } from 'msw';
import { expect } from 'vitest';
import { cleanup, render } from 'vitest-browser-react/pure';
import * as Y from 'yjs';
import { DetailPanel } from '@/components/DetailPanel';
import { YjsProvider } from '@/contexts/YjsContext';
import { useGraphYjsBinding } from '@/hooks/useGraphYjsBinding';
import { useSchemaDiscovery } from '@/hooks/useSchemaDiscovery';
import { entityAtomFamily } from '@/store/knowledgeGraphAtoms';
import { activeKnowledgebaseContextAtom } from '@/store/schemaAtom';
import { createEntityRecord, readGraphRecord, replaceGraphType, setGraphField, setGraphPosition } from '@/yjs/graphRecords';
import musicSchema from '../../fixtures/musicSchema.json';
import { mswWorker } from '../msw-worker';
import { act as reactAct } from '../react-act';

const feature = await loadFeature('./field-grained-editing.feature');
const schema = {
  ...musicSchema,
  concept_types: musicSchema.concept_types.map((type) => ['musician', 'band'].includes(type.type_name) ? {
    ...type,
    attributes: [...type.attributes, { name: 'topics', label: 'Topics', value_type: 'string', required: false, multi_valued: true }],
  } : type),
  graph_subset_field: 'topics',
  graph_subset: { field_name: 'topics', values: ['Jazz', 'Blues'], assigned_values: ['Jazz', 'Blues'] },
};
let screen;
let ydoc;

function Editor({ document, blocked }) {
  const discovery = useSchemaDiscovery();
  const guard = useCallback((mutation) => {
    if (blocked) return false;
    mutation();
    return true;
  }, [blocked]);
  const binding = useGraphYjsBinding(document, guard, discovery.schema);
  const entity = useAtomValue(entityAtomFamily('musician'));
  useEffect(() => () => document.destroy(), [document]);
  return <YjsProvider value={{ ...binding, provider: null, canUserMutate: !blocked }}>
    <output data-testid="position">{entity?.position_x},{entity?.position_y}</output>
    <DetailPanel nodeId="musician" nodeTitle={entity?.label} onClose={() => {}} />
  </YjsProvider>;
}

async function openEditor(blocked = false) {
  mswWorker.use(http.get('*/schema/knowledgebases/*/concept-types', () => HttpResponse.json(schema)));
  ydoc = new Y.Doc();
  ydoc.getMap('entities').set('musician', createEntityRecord({
    concept_uuid: 'musician', type_name: 'musician', label: 'Luna', description: '', birth_year: 1926,
    topics: ['Jazz'], position_x: 40, position_y: 60,
  }, schema));
  ydoc.getArray('entityIds').push(['musician']);
  const store = createStore();
  store.set(activeKnowledgebaseContextAtom, { kbSlug: 'field-editing', teamId: 'team' });
  screen = await render(<Provider store={store}><Editor document={ydoc} blocked={blocked} /></Provider>);
  await expect.element(screen.getByLabelText(/^Birth Year:/)).toHaveValue(1926);
}

const current = () => readGraphRecord(ydoc.getMap('entities').get('musician'));

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(async () => { await cleanup(); });
  Scenario('A draft cannot enter a replaced concept type even when its name returns', ({ Given, When, And, Then }) => {
    Given('the musician properties are open with a focused birth year', async () => {
      await openEditor();
      await screen.getByLabelText(/^Birth Year:/).click();
    });
    When('another collaborator changes the type to band and back to musician', async () => {
      await reactAct(() => ydoc.transact(() => {
        const record = ydoc.getMap('entities').get('musician');
        expect(replaceGraphType(record, 'band', schema)).toBe(true);
        expect(replaceGraphType(record, 'musician', schema)).toBe(true);
        setGraphField(record, 'label', 'Independent title', schema);
        setGraphPosition(record, { x: 400, y: 600 });
      }));
      await expect.element(screen.getByLabelText(/^Birth Year:/)).toHaveValue(null);
    });
    And('I continue typing in the original birth year input', async () => {
      await screen.getByLabelText(/^Birth Year:/).fill('1959');
    });
    Then('the replaced type has no stale birth year and the independent title and position survive', async () => {
      expect(current()).not.toHaveProperty('birth_year');
      expect(current()).toMatchObject({ type_name: 'musician', label: 'Independent title', position_x: 400, position_y: 600 });
      await expect.element(screen.getByLabelText(/^Birth Year:/)).toHaveValue(null);
      await expect.element(screen.getByRole('button', { name: 'Independent title', exact: true })).toBeVisible();
      await expect.element(screen.getByTestId('position')).toHaveTextContent('400,600');
    });
  });
  Scenario('Optional properties and the last subset tag can be cleared', ({ Given, When, Then }) => {
    Given('the musician properties contain a birth year and one selected subset tag', () => openEditor());
    When('I empty the birth year and remove the selected subset tag', async () => {
      await screen.getByLabelText(/^Birth Year:/).fill('');
      await screen.getByRole('button', { name: 'Remove Jazz', exact: true }).click();
    });
    Then('both controls show empty values and their collaborative fields are cleared', async () => {
      expect(current()).not.toHaveProperty('birth_year');
      expect(current().topics).toEqual([]);
      await expect.element(screen.getByLabelText(/^Birth Year:/)).toHaveValue(null);
      await expect.element(screen.getByRole('button', { name: 'Remove Jazz', exact: true })).not.toBeInTheDocument();
      await expect.element(screen.getByText('Choose at least one topics to finish this concept.', { exact: true })).toBeVisible();
    });
  });
  Scenario('Paused editing rejects property changes without showing an accepted value', ({ Given, When, Then }) => {
    Given('the musician properties are open while editing is paused', () => openEditor(true));
    When('I replace the birth year with another value', async () => { await screen.getByLabelText(/^Birth Year:/).fill('1959'); });
    Then('the original birth year remains visible and stored', async () => {
      expect(current().birth_year).toBe(1926);
      await expect.element(screen.getByLabelText(/^Birth Year:/)).toHaveValue(1926);
    });
  });
});
