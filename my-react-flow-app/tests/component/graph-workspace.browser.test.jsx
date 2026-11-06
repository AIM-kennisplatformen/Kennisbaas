import { http, HttpResponse } from 'msw';
import { expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { GraphWorkspace } from './renderers/render-graph-workspace';
import { mswWorker } from './msw-worker';
import musicSchema from '../fixtures/musicSchema.json';


test('real graph workspace renders nodes and changes UUID-bound navigation', async () => {
  mswWorker.use(
    http.get('*/schema/catalog', () => HttpResponse.json({ schemas: [{ schema_name: 'music' }] })),
    http.get('*/schema/knowledgebases/*/concept-types', () => HttpResponse.json({
      ...musicSchema,
      graph_subset_field: null,
      graph_subset: null,
    })),
  );
  const onNavigate = vi.fn();
  const screen = await render(<GraphWorkspace onNavigate={onNavigate} />);

  const lunaNode = screen.getByTestId('rf__node-entity-a');
  const neonNode = screen.getByTestId('rf__node-entity-b');
  await expect.element(lunaNode.getByTestId('node-title')).toHaveTextContent('Luna Rivers');
  await expect.element(neonNode.getByTestId('node-title')).toHaveTextContent('The Neon Collective');
  await neonNode.click();

  await expect.poll(() => onNavigate.mock.calls).toContainEqual(['entity-b']);
  await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-b');
});


test('title editing updates one captured UUID and closes the rename input', async () => {
  const screen = await render(<GraphWorkspace />);
  const node = screen.getByTestId('rf__node-entity-a');
  await node.dblClick();
  const input = screen.getByLabelText('Rename Luna Rivers');
  await expect.element(input).toBeVisible();
  await input.fill('Luna Renamed');
  await screen.getByLabelText('Rename Luna Renamed').click();
  await userEvent.keyboard('{Enter}');

  await expect.element(screen.getByLabelText('Rename Luna Renamed')).not.toBeInTheDocument();
  await expect.element(node.getByTestId('node-title')).toHaveTextContent('Luna Renamed');
  await expect.element(screen.getByTestId('rf__node-entity-b').getByTestId('node-title'))
    .toHaveTextContent('The Neon Collective');
});


test('legacy-normalized records render without component errors', async () => {
  const screen = await render(<GraphWorkspace
    initialEntities={[
      { concept_uuid: 'legacy-a', type_name: 'musician', label: 'Legacy A', position_x: 0, position_y: 0 },
      { concept_uuid: 'legacy-b', type_name: 'band', label: 'Legacy B', position_x: 200, position_y: 80 },
    ]}
    initialEdges={[{
      arrow_uuid: 'legacy-edge', type_name: 'generic_arrow', source_concept_uuid: 'legacy-a', target_concept_uuid: 'legacy-b',
      label_forward: 'member of', label_backward: 'has member',
    }]}
  />);
  await expect.element(screen.getByTestId('rf__node-legacy-a')).toBeVisible();
  await expect.element(screen.getByTestId('rf__node-legacy-b')).toBeVisible();
  await expect.element(screen.getByTestId('rf__edge-legacy-edge')).toBeInTheDocument();
});
