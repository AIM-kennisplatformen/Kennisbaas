import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { GraphWorkspace } from './renderers/render-graph-workspace';
import { SEARCH_CONCEPTS, SEARCH_RELATIONS } from '../fixtures/searchMapConcepts';

/**
 * Steps shared by the search box and map filter scenarios: the map of seven concepts rendered with the
 * production search box, and reads of what its cards show.
 */

const ID_BY_NAME = Object.fromEntries(SEARCH_CONCEPTS.map((concept) => [concept.label, String(concept.concept_uuid)]));
let screen = null;

export const getScreen = () => screen;

/** The ids of the concepts that carry a name, in the order of the names. */
export function idsOf(names) {
  return names.map((name) => {
    const id = ID_BY_NAME[name];
    if (!id) throw new Error(`Unknown concept "${name}"`);
    return id;
  });
}

/**
 * Renders the seven-concept map with the search box. Nothing is open at the start, so that an open concept never
 * stays on the map for a filter that hides it.
 */
export async function openMap(props = {}) {
  await cleanup();
  await page.viewport(1280, 800);
  screen = await render(
    <GraphWorkspace
      searchBox
      clipboard
      initialEntities={SEARCH_CONCEPTS}
      initialEdges={SEARCH_RELATIONS}
      initialOpenId={null}
      initialWiki=""
      {...props}
    />,
  );
  if (props.initialFilter) await expect.element(searchHandle()).toHaveAccessibleName(/Search and filter: \d+ of \d+ shown/);
  else await expect.element(screen.getByTestId('rf__node-miles')).toBeVisible();
  return screen;
}

export const searchHandle = () => page.getByTestId('search-handle');

export async function openSearchPanel() {
  const handle = searchHandle();
  if (handle.element().getAttribute('aria-expanded') !== 'true') await handle.click();
}

export const searchInput = () => screen.getByRole('combobox', { name: 'Search or filter the map', exact: true });

export async function dismissSearchSuggestions() {
  if (searchInput().element().getAttribute('aria-expanded') === 'true') await userEvent.keyboard('{Escape}');
}

const dataIds = (selector) => [...document.querySelectorAll(selector)].map((node) => node.getAttribute('data-id')).sort();

/** Concepts on the canvas. */
export const shownIds = () => dataIds('.react-flow__node');
export const selectedIds = () => dataIds('.react-flow__node.selected');
/** Concepts whose card carries the search ring. */
export const ringedIds = () => [...document.querySelectorAll('[data-search-hit="true"]')]
  .map((card) => card.closest('.react-flow__node').getAttribute('data-id')).sort();
export const sorted = (ids) => [...ids].sort();

/** The rows of the field and value dropdown: group, kind, title and count. */
export function listRows() {
  return [...document.querySelectorAll('[role="listbox"] [role="option"][data-kind]')].map((item) => ({
    group: item.closest('[role="group"]')?.getAttribute('aria-label') ?? null,
    kind: item.getAttribute('data-kind'),
    title: item.querySelector('span.truncate')?.textContent ?? '',
    count: item.querySelector('.tabular-nums')?.textContent ?? null,
  }));
}

/** A frame or two, for a change that React Flow or Lexical applies after the DOM commit. */
export const frames = (count = 2) => new Promise((resolve) => {
  const step = (left) => (left === 0 ? resolve() : requestAnimationFrame(() => step(left - 1)));
  step(count);
});
