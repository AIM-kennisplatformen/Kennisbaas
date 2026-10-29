import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { graphNode, graphPane, renderedGraphEdges } from '../graph-dom';
import { mswWorker } from '../msw-worker';

const feature = await loadFeature('./wiki-broken-links.feature');
let screen;
let ydoc;

function wikiLink() {
  return screen.getByTestId('component-detail-panel').getByRole('link', {
    name: 'The Neon Collective', exact: true,
  });
}

async function deleteNode() {
  await graphNode('entity-b').click({ button: 'right' });
  await screen.getByTestId('context-menu-delete-concept').click();
  await expect.element(graphNode('entity-b')).not.toBeInTheDocument();
}

const RENDERED_EDGE = { id: 'edge-a-b', source: 'entity-a', target: 'entity-b' };

/**
 * Edges are drawn on the canvas and cannot take focus, so the focused-edge
 * action is a click on the drawn edge (which selects it) followed by Delete.
 */
async function deleteEdge() {
  await expect.poll(renderedGraphEdges).toEqual([RENDERED_EDGE]);
  const pane = graphPane();
  expect(pane).toBeInstanceOf(HTMLCanvasElement);
  // The edge has no label here, so this is the midpoint of the drawn line.
  const point = window.__graphApi.getEdgeLabelScreenPosition('edge-a-b');
  expect(point).not.toBeNull();
  // Nothing (no card) covers that point of the line.
  expect(document.elementFromPoint(point.x, point.y)).toBe(pane);
  const bounds = pane.getBoundingClientRect();
  await userEvent.click(pane, { position: { x: point.x - bounds.left, y: point.y - bounds.top } });
  await userEvent.keyboard('{Delete}');
  await expect.poll(renderedGraphEdges).toEqual([]);
  expect(ydoc.getMap('edges').has('edge-a-b')).toBe(false);
}

async function openRepair(status) {
  await expect.element(wikiLink()).toHaveAttribute('data-link-status', status);
  await wikiLink().click();
  await expect.element(screen.getByTestId('wiki-link-repair-menu')).toHaveAttribute('data-link-status', status);
}

describeFeature(feature, ({ AfterEachScenario, Background, Scenario }) => {
  AfterEachScenario(() => cleanup());
  Background(({ Given }) => {
    Given('an isolated graph wiki with a UUID-bound link to "The Neon Collective"', async () => {
      mswWorker.use(http.get('*/schema/knowledgebases/*/concept-types', () => HttpResponse.json({
        schema_name: 'music',
        graph_subset_field: null,
        graph_subset: { field_name: null, values: [], assigned_values: [] },
        concept_types: [],
        arrow_types: [{ type_name: 'generic_arrow' }],
        base_attributes: [],
      })));
      screen = await render(<GraphWorkspace
        initialWiki="[[The Neon Collective]]"
        schemaContext={{ kbSlug: 'music', teamId: 'team-a' }}
        onDocumentReady={(document) => { ydoc = document; }}
      />);
      await expect.element(wikiLink()).toHaveAttribute('data-wiki-target-id', 'entity-b');
      await expect.element(wikiLink()).not.toHaveAttribute('data-link-status');
    });
  });

  Scenario('Deleting the target concept marks the link as broken', ({ When, Then }) => {
    When('I delete target UUID "entity-b" through the visible graph context menu', deleteNode);
    Then('the UUID-bound wiki link has status "broken"', async () => {
      await expect.element(wikiLink()).toHaveAttribute('data-link-status', 'broken');
    });
  });

  Scenario('Deleting only the connecting edge marks the link as orphaned', ({ When, Then }) => {
    When('I delete edge UUID "edge-a-b" with the focused-edge Delete action', deleteEdge);
    Then('the UUID-bound wiki link has status "orphaned"', async () => {
      await expect.element(wikiLink()).toHaveAttribute('data-link-status', 'orphaned');
    });
  });

  Scenario('The repair menu opens for a broken link and Remove link unlinks it', ({ Given, When, Then }) => {
    Given('target UUID "entity-b" was deleted through the graph UI', deleteNode);
    When('I open the broken link repair menu and activate Remove link', async () => {
      await openRepair('broken');
      await screen.getByTestId('wiki-link-repair-remove').click();
    });
    Then('no wiki link remains but exact text "The Neon Collective" remains', async () => {
      await expect.element(screen.getByTestId('component-detail-panel').getByRole('link')).not.toBeInTheDocument();
      expect(document.querySelector('[data-testid="component-detail-panel"] [contenteditable="true"]')?.textContent)
        .toContain('The Neon Collective');
    });
  });

  Scenario('Recreate relation restores the missing edge for an orphaned link', ({ Given, When, Then }) => {
    Given('edge UUID "edge-a-b" was deleted with the focused-edge Delete action', deleteEdge);
    When('I open the orphaned link repair menu and activate Re-link', async () => {
      await openRepair('orphaned');
      await screen.getByTestId('wiki-link-repair-recreate-relation').click();
    });
    Then('the UUID-bound link is healthy and exactly one rendered edge exists', async () => {
      await expect.element(wikiLink()).not.toHaveAttribute('data-link-status');
      await expect.poll(() => renderedGraphEdges()?.map(({ source, target }) => ({ source, target })))
        .toEqual([{ source: 'entity-a', target: 'entity-b' }]);
      expect([...ydoc.getMap('edges').values()][0].type_name).toBe('generic_arrow');
    });
  });
});
