import { useCallback, useEffect, useMemo, useState } from 'react';
import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { Provider, createStore, useAtomValue } from 'jotai';
import { ReactFlow, ReactFlowProvider } from '@xyflow/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';
import * as Y from 'yjs';
import { CustomNode } from '@/components/CustomNode';
import { DetailPanel } from '@/components/DetailPanel';
import { InlineEdgeLabelInput } from '@/components/InlineEdgeLabelInput';
import { NodeMeasurementProvider } from '@/contexts/NodeMeasurementContext';
import { YjsProvider } from '@/contexts/YjsContext';
import { useGraphYjsBinding } from '@/hooks/useGraphYjsBinding';
import { useSchemaDiscovery } from '@/hooks/useSchemaDiscovery';
import { edgesDataAtom, entityAtomFamily } from '@/store/knowledgeGraphAtoms';
import { activeKnowledgebaseContextAtom } from '@/store/schemaAtom';
import { createEdgeRecord, createEntityRecord, readGraphRecord, replaceGraphType, setGraphField, setGraphPosition } from '@/yjs/graphRecords';
import { createGraphProjection } from '@/utils/graphProjection';
import musicSchema from '../../fixtures/musicSchema.json';
import { mswWorker } from '../msw-worker';
import { act as reactAct } from '../react-act';
import { GraphWorkspace } from '../renderers/render-graph-workspace';
import '@xyflow/react/dist/style.css';
import '@/App.css';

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

// Executable Gherkin steps each receive the shared MSW reset.
beforeEach(() => mswWorker.use(http.get('*/schema/knowledgebases/*/concept-types', () => HttpResponse.json(schema))));
let screen;
let ydoc;

let completionAvailable = true;
let completionCase;
const nodeTypes = { custom: CustomNode };

function completionOperations(binding) {
  return {
    commitLabelInput: (handle) => completionAvailable ? binding.commitLabelInput(handle) : false,
    cancelLabelInput: (handle, restore) => completionAvailable ? binding.cancelLabelInput(handle, restore) : false,
  };
}
function Editor({ document, blocked, surface }) {
  const discovery = useSchemaDiscovery();
  const guard = useCallback((mutation) => {
    if (blocked) return false;
    mutation();
    return true;
  }, [blocked]);
  const binding = useGraphYjsBinding(document, guard, discovery.schema);
  const entity = useAtomValue(entityAtomFamily('musician'));
  useEffect(() => () => document.destroy(), [document]);
  return <YjsProvider value={{ ...binding, ...completionOperations(binding), provider: null, canUserMutate: !blocked }}>
    <output data-testid="position">{entity?.position_x},{entity?.position_y}</output>
    {surface === 'canvas' ? <ReactFlowProvider><NodeMeasurementProvider>
      <div style={{ width: 800, height: 600 }}><ReactFlow
        nodes={[{ id: 'musician', type: 'custom', position: { x: 40, y: 60 }, data: { label: 'Luna' } }]}
        nodeTypes={nodeTypes} edges={[]} zoomOnDoubleClick={false}
        onNodeDoubleClick={(_event, node) => window.dispatchEvent(new CustomEvent('graph:rename-node', { detail: { nodeId: node.id } }))}
      /></div>
    </NodeMeasurementProvider></ReactFlowProvider> : <DetailPanel nodeId="musician" nodeTitle={entity?.label} onClose={() => {}} />}
  </YjsProvider>;
}

const arrowNodes = [
  { id: 'source', type: 'custom', position: { x: 100, y: 100 }, data: { label: 'Source' } },
  { id: 'target', type: 'custom', position: { x: 500, y: 200 }, data: { label: 'Target' } },
];

function ArrowEditor({ document }) {
  const discovery = useSchemaDiscovery();
  const guard = useCallback((mutation) => mutation() !== false, []);
  const binding = useGraphYjsBinding(document, guard, discovery.schema);
  const edges = useAtomValue(edgesDataAtom);
  const [editing, setEditing] = useState(true);
  const projection = useMemo(() => createGraphProjection(), []);
  const distances = useMemo(() => new Map(), []);
  const projectionInput = useMemo(() => {
    const normalized = edges.map((edge) => ({ ...edge, id: edge.arrow_uuid,
      source: edge.source_concept_uuid, target: edge.target_concept_uuid }));
    return { normalizedGraphEdges: normalized, topologyEdges: normalized };
  }, [edges]);
  const flowEdges = projection.projectEdges(projectionInput, arrowNodes, distances, null, editing ? 'arrow' : null);
  useEffect(() => () => document.destroy(), [document]);
  return <YjsProvider value={{ ...binding, ...completionOperations(binding), provider: null, canUserMutate: true }}>
    <ReactFlowProvider><NodeMeasurementProvider>
      <div style={{ width: 800, height: 600 }}>
        <ReactFlow nodes={arrowNodes} nodeTypes={nodeTypes} edges={flowEdges}
          onEdgeDoubleClick={() => setEditing(true)} />
        <InlineEdgeLabelInput edgeId={editing ? 'arrow' : null} nodes={arrowNodes} edges={edges}
          onClose={() => setEditing(false)} />
      </div>
    </NodeMeasurementProvider></ReactFlowProvider>
  </YjsProvider>;
}

async function openArrowEditor() {
  ydoc = new Y.Doc();
  for (const node of arrowNodes) {
    ydoc.getMap('entities').set(node.id, createEntityRecord({
      concept_uuid: node.id, type_name: 'musician', label: node.data.label,
      position_x: node.position.x, position_y: node.position.y,
    }, schema));
  }
  ydoc.getMap('edges').set('arrow', createEdgeRecord({
    arrow_uuid: 'arrow', type_name: 'generic_arrow', source_concept_uuid: 'source', target_concept_uuid: 'target',
    label_forward: 'member of', label_backward: 'has member', flipped_direction: false,
    description: 'Preserve endpoints and the other label.',
  }, schema));
  const store = createStore();
  store.set(activeKnowledgebaseContextAtom, { kbSlug: 'field-arrow-editing', teamId: 'team' });
  screen = await render(<Provider store={store}><ArrowEditor document={ydoc} /></Provider>);
  await expect.element(screen.getByLabelText('Edit edge label')).toHaveValue('member of');
}

async function openEditor(blocked = false, surface = 'detail') {
  ydoc = new Y.Doc();
  ydoc.getMap('entities').set('musician', createEntityRecord({
    concept_uuid: 'musician', type_name: 'musician', label: 'Luna', description: '', birth_year: 1926,
    topics: ['Jazz'], position_x: 40, position_y: 60,
  }, schema));
  const store = createStore();
  store.set(activeKnowledgebaseContextAtom, { kbSlug: 'field-editing', teamId: 'team' });
  screen = await render(<Provider store={store}><Editor document={ydoc} blocked={blocked} surface={surface} /></Provider>);
  if (surface === 'canvas') await expect.element(screen.getByTestId('node-title')).toHaveTextContent('Luna');
  else await expect.element(screen.getByLabelText(/^Birth Year:/)).toHaveValue(1926);
}

const current = () => readGraphRecord(ydoc.getMap('entities').get('musician'));
const labelInput = () => completionCase.surface === 'canvas' ? screen.getByRole('textbox', { name: /^Rename / })
  : screen.getByLabelText(completionCase.surface === 'arrow' ? 'Edit edge label' : 'Edit concept title');
const labelValue = () => completionCase.surface === 'arrow'
  ? readGraphRecord(ydoc.getMap('edges').get('arrow')).label_forward : current().label;

describeFeature(feature, ({ AfterEachScenario, Scenario, ScenarioOutline }) => {
  AfterEachScenario(async () => { await cleanup(); completionAvailable = true; completionCase = null; });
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
  Scenario('An open arrow label input keeps its original field when the displayed direction changes', ({ Given, When, And, Then }) => {
    Given('the forward arrow label input is open', openArrowEditor);
    When('another collaborator flips the arrow and changes its backward label', async () => {
      await reactAct(() => ydoc.transact(() => {
        const record = ydoc.getMap('edges').get('arrow');
        setGraphField(record, 'flipped_direction', true, schema);
        setGraphField(record, 'label_backward', 'Remote backward label', schema);
      }));
      await expect.element(screen.getByLabelText('Edit edge label')).toHaveValue('member of');
    });
    And('I continue editing the original forward label', async () => {
      await screen.getByLabelText('Edit edge label').fill('Updated forward label');
    });
    Then('only the forward label changes and the remote direction and backward label survive', () => {
      expect(readGraphRecord(ydoc.getMap('edges').get('arrow'))).toMatchObject({
        source_concept_uuid: 'source', target_concept_uuid: 'target', type_name: 'generic_arrow',
        label_forward: 'Updated forward label', label_backward: 'Remote backward label', flipped_direction: true,
        description: 'Preserve endpoints and the other label.',
      });
    });
    When('I cancel the still-open arrow label input with Escape', async () => {
      await screen.getByLabelText('Edit edge label').click();
      await userEvent.keyboard('{Escape}');
    });
    Then('the original forward label is restored without changing the remote backward label or direction', async () => {
      expect(readGraphRecord(ydoc.getMap('edges').get('arrow'))).toMatchObject({
        source_concept_uuid: 'source', target_concept_uuid: 'target', type_name: 'generic_arrow',
        label_forward: 'member of', label_backward: 'Remote backward label', flipped_direction: true,
        description: 'Preserve endpoints and the other label.',
      });
      await expect.element(screen.getByLabelText('Edit edge label')).not.toBeInTheDocument();
      await expect.element(screen.getByTestId('rf__edge-arrow')).toHaveTextContent('Remote backward label');
    });
  });
  ScenarioOutline('A refused label completion remains available for retry', ({ Given, When, Then }, { surface, operation, outcome }) => {
    Given('a "<surface>" label input contains a live provisional label', async () => {
      completionAvailable = true;
      if (surface === 'arrow') await openArrowEditor();
      else {
        await openEditor(false, surface);
        if (surface === 'canvas') await screen.getByTestId('node-title').dblClick();
        else await screen.getByRole('button', { name: 'Luna', exact: true }).click();
      }
      completionCase = { surface, original: surface === 'arrow' ? 'member of' : 'Luna' };
      const input = labelInput();
      await expect.element(input).toHaveValue(completionCase.original);
      await input.fill('Retriable draft');
      expect(labelValue()).toBe('Retriable draft');
    });
    When('collaboration refuses completion and I "<operation>" the input', async () => {
      completionAvailable = false;
      await labelInput().click();
      await userEvent.keyboard(operation === 'cancel' ? '{Escape}' : '{Enter}');
    });
    Then('the same input remains open with its live provisional label', async () => {
      await expect.element(labelInput()).toHaveValue('Retriable draft');
      expect(labelValue()).toBe('Retriable draft');
    });
    When('collaboration accepts completion and I retry "<operation>"', async () => {
      completionAvailable = true;
      await labelInput().click();
      await userEvent.keyboard(operation === 'cancel' ? '{Escape}' : '{Enter}');
    });
    Then('the input closes with the "<outcome>" collaborative label', async () => {
      await expect.element(labelInput()).not.toBeInTheDocument();
      expect(labelValue()).toBe(outcome === 'draft' ? 'Retriable draft' : completionCase.original);
      if (completionCase.surface === 'arrow') {
        await expect.element(screen.getByTestId('rf__edge-arrow')).toHaveTextContent(outcome === 'draft' ? 'Retriable draft' : completionCase.original);
      }
    });
  });
  ScenarioOutline('A press outside an open label input closes it and keeps the draft for every pointer type', ({ Given, When, Then }, { surface, pointer }) => {
    Given('an open "<surface>" label input contains a live provisional label', async () => {
      completionAvailable = true;
      if (surface === 'arrow') await openArrowEditor();
      else {
        await openEditor(false, surface);
        await screen.getByTestId('node-title').dblClick();
      }
      completionCase = { surface, original: surface === 'arrow' ? 'member of' : 'Luna' };
      await labelInput().fill('Pressed-away draft');
      expect(labelValue()).toBe('Pressed-away draft');
    });
    When('a "<pointer>" pointer presses outside the input', async () => {
      // The outside listener is (re)armed on the next animation frame after each render.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, pointerType: pointer }));
    });
    Then('the input closes and the provisional label stays stored', async () => {
      await expect.element(labelInput()).not.toBeInTheDocument();
      expect(labelValue()).toBe('Pressed-away draft');
    });
  });
  Scenario('Typing in a data field leaves the wiki text unchanged', ({ Given, When, Then }) => {
    const paragraph = 'Early recordings.';
    const linkedConcept = 'The Neon Collective';
    const birthPlace = () => screen.getByRole('textbox', { name: /^Birth Place:/ });
    const wiki = () => screen.getByTestId('detail-panel').element().querySelector('[contenteditable="true"]');

    Given("a musician's wiki contains an internal link and the caret is in the wiki text", async () => {
      screen = await render(<GraphWorkspace
        realDetailPanel
        schemaContext={{ kbSlug: 'field-editing', teamId: 'team' }}
        initialWiki={`${paragraph}\n\n[[${linkedConcept}]]`}
      />);
      await expect.element(screen.getByRole('link', { name: linkedConcept, exact: true })).toBeVisible();
      wiki().focus();
      window.getSelection().collapse(screen.getByText(paragraph, { exact: true }).element().firstChild, 1);
      await userEvent.keyboard('{ArrowRight}');
    });
    When('I switch to Birth Place and type Oslo', async () => {
      await birthPlace().click();
      await expect.element(birthPlace()).toHaveFocus();
      await userEvent.keyboard('O');
      await userEvent.keyboard('slo');
    });
    Then('Birth Place keeps focus and contains Oslo, and the wiki text is unchanged', async () => {
      expect({ birthPlace: birthPlace().element().value, wiki: wiki().textContent }).toEqual({
        birthPlace: 'Oslo', wiki: `${paragraph}${linkedConcept}`,
      });
      await expect.element(birthPlace()).toHaveFocus();
    });
  });

  Scenario('Rapid arrow label typing remains live and cancellable', ({ Given, When, Then }) => {
    const draft = 'A long forward arrow label typed rapidly without losing any provisional content';
    Given('the forward arrow label input is open', openArrowEditor);
    When('I replace the label with a long draft using native keystrokes without pauses', async () => {
      const input = screen.getByLabelText('Edit edge label');
      await expect.element(input).toHaveFocus();
      await input.fill('');
      await userEvent.keyboard(draft);
    });
    Then('the complete draft remains editable and stored on the forward field', async () => {
      await expect.element(screen.getByLabelText('Edit edge label')).toHaveValue(draft);
      expect(readGraphRecord(ydoc.getMap('edges').get('arrow'))).toMatchObject({
        label_forward: draft, label_backward: 'has member', flipped_direction: false,
      });
    });
    When('I cancel the rapid draft with Escape', async () => {
      await userEvent.keyboard('{Escape}');
    });
    Then('the original forward label and independent backward label remain stored', async () => {
      expect(readGraphRecord(ydoc.getMap('edges').get('arrow'))).toMatchObject({
        label_forward: 'member of', label_backward: 'has member', flipped_direction: false,
      });
      await expect.element(screen.getByLabelText('Edit edge label')).not.toBeInTheDocument();
      await expect.element(screen.getByTestId('rf__edge-arrow')).toHaveTextContent('member of');
    });
  });
});
