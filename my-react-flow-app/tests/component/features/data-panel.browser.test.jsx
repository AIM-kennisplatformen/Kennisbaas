import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { cleanup, render } from 'vitest-browser-react/pure';
import { http, HttpResponse } from 'msw';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { mswWorker } from '../msw-worker';
import musicSchema from '../../fixtures/musicSchema.json';

const feature = await loadFeature('./data-panel.feature');
let screen;
// The Data panel reads the type's fields from this knowledge base's schema.
const SCHEMA_CONTEXT = { kbSlug: 'music', teamId: 'team-a' };
let emptyHeight;

const bandStatus = () => screen.getByRole('combobox', { name: /Band Status/ });
const origin = () => screen.getByRole('textbox', { name: /Origin/ });
// Layout height, unaffected by the panel's opening transform.
const height = (locator) => locator.element().offsetHeight;

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(() => cleanup());

  Scenario('A choice field without a value keeps the height of a field', ({ Given, Then, When }) => {
    Given('the open concept "The Neon Collective" has no "Band Status"', async () => {
      mswWorker.use(http.get('*/schema/knowledgebases/*/concept-types', () => HttpResponse.json({
        ...musicSchema,
        graph_subset_field: null,
        graph_subset: { field_name: null, values: [], assigned_values: [] },
      })));
      screen = await render(<GraphWorkspace realDetailPanel schemaContext={SCHEMA_CONTEXT} />);
      await screen.getByTestId('rf__node-entity-b').click();
      await expect.element(screen.getByTestId('detail-panel')).toHaveAttribute('data-node-id', 'entity-b');
      await expect.element(bandStatus()).toHaveValue('');
    });
    Then('its empty "Band Status" choice field is as tall as its "Origin" field', () => {
      emptyHeight = height(bandStatus());
      expect(emptyHeight).toBe(height(origin()));
    });
    When('I choose "Active" for "Band Status"', async () => {
      await bandStatus().selectOptions('active');
      await expect.element(bandStatus()).toHaveValue('active');
    });
    Then('its "Band Status" choice field keeps that height', () => {
      expect(height(bandStatus())).toBe(emptyHeight);
    });
  });
});
