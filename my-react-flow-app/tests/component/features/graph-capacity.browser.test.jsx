import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { Provider, createStore } from 'jotai';
import { expect } from 'vitest';
import { cleanup, render } from 'vitest-browser-react/pure';
import * as Y from 'yjs';

import { CollaborationStatus } from '@/components/CollaborationStatus';
import { createCollaborationSession } from '@/collaboration/collaborationSession';
import { useGraphYjsBinding } from '@/hooks/useGraphYjsBinding';
import { createEntityRecord, createEdgeRecord, readGraphRecord } from '@/yjs/graphRecords';
import schema from '../../fixtures/musicSchema.json';

const feature = await loadFeature('./graph-capacity.feature');
let document;
let binding;
let screen;

function Harness({ ydoc }) {
  binding = useGraphYjsBinding(ydoc, null, schema);
  return <CollaborationStatus session={createCollaborationSession()} capacityError={binding.capacityError} />;
}

async function release() {
  await cleanup();
  document?.destroy();
  document = null;
}

async function graph(nodes, edges) {
  await release();
  document = new Y.Doc();
  document.transact(() => {
    for (let i = 0; i < nodes; i += 1) document.getMap('entities').set(`n${i}`, createEntityRecord({ concept_uuid: `n${i}`, type_name: 'musician', label: `Node ${i}`, birth_year: 1980, birth_place: 'Amsterdam' }, schema));
    for (let i = 0; i < edges; i += 1) {
      document.getMap('edges').set(`e${i}`, createEdgeRecord({ arrow_uuid: `e${i}`, type_name: 'generic_arrow', source_concept_uuid: 'n0', target_concept_uuid: 'n1', label_forward: 'connects', label_backward: 'connected by' }, schema));
    }
  });
  screen = await render(<Provider store={createStore()}><Harness ydoc={document} /></Provider>);
}

function counts() {
  return { nodes: document.getMap('entities').size, edges: document.getMap('edges').size };
}

const relatedNode = { concept_uuid: 'related', type_name: 'musician', label: 'Related' };
const relatedEdge = { arrow_uuid: 'related-edge', type_name: 'generic_arrow', source_concept_uuid: 'n0', target_concept_uuid: 'related' };

async function expectCapacityMessage() {
  await expect.element(screen.getByRole('alert')).toHaveTextContent('Delete a node or edge before adding more.');
}

describeFeature(feature, ({ AfterAllScenarios, Scenario }) => {
  AfterAllScenarios(release);

  Scenario('The final slot is shared by nodes and edges', ({ Given, When, Then, And }) => {
    Given('a graph with 5000 nodes and 4999 edges', () => graph(5_000, 4_999));
    When('I add a node', () => expect(binding.createEntity({ concept_uuid: 'last', type_name: 'musician', label: 'Last' })).toBe(true));
    Then('the graph contains 5001 nodes and 4999 edges', () => expect(counts()).toEqual({ nodes: 5_001, edges: 4_999 }));
    When('I try to add an edge', () => expect(binding.createEdge({ arrow_uuid: 'over', type_name: 'generic_arrow', source_concept_uuid: 'n0', target_concept_uuid: 'n2' })).toBe(false));
    Then('the edge is not created and the graph still contains 5001 nodes and 4999 edges', () => {
      expect(document.getMap('edges').has('over')).toBe(false);
      expect(counts()).toEqual({ nodes: 5_001, edges: 4_999 });
    });
    And('the capacity message tells me to delete a node or edge', expectCapacityMessage);
  });

  Scenario('A related node and edge must both fit', ({ Given, When, Then, And }) => {
    Given('a graph with 5000 nodes and 4999 edges', () => graph(5_000, 4_999));
    When('I try to add a related node and edge', () => {
      expect(binding.createEntityAndEdge(relatedNode, relatedEdge, { registerWiki: true })).toBe(false);
    });
    Then('neither the related node nor its edge or wiki is created', () => {
      expect(document.getMap('entities').has('related')).toBe(false);
      expect(document.getMap('edges').has('related-edge')).toBe(false);
      expect(document.getMap('wikis').has('related')).toBe(false);
    });
    And('the capacity message tells me to delete a node or edge', expectCapacityMessage);
    When('I delete an edge and add the related node and edge', () => {
      binding.deleteEdge('e0');
      expect(binding.createEntityAndEdge(relatedNode, relatedEdge, { registerWiki: true })).toBe(true);
    });
    Then('the graph contains 5001 nodes and 4999 edges', () => expect(counts()).toEqual({ nodes: 5_001, edges: 4_999 }));
    And('the related node and edge exist together', async () => {
      expect(document.getMap('entities').has('related')).toBe(true);
      expect(document.getMap('edges').has('related-edge')).toBe(true);
      await expect.element(screen.getByTestId('collaboration-status')).not.toHaveTextContent('Delete a node or edge');
    });
  });

  Scenario('Existing records remain editable at capacity', ({ Given, When, Then, And }) => {
    Given('a graph with 5000 nodes and 5000 edges', () => graph(5_000, 5_000));
    When('I rename an existing node', () => expect(binding.updateEntityField('n0', 'label', 'Renamed')).toBe(true));
    Then('the existing node has the new title', () => expect(readGraphRecord(document.getMap('entities').get('n0')).label).toBe('Renamed'));
    And('the graph contains 5000 nodes and 5000 edges', () => expect(counts()).toEqual({ nodes: 5_000, edges: 5_000 }));
  });
});
