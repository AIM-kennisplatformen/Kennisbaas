import { locators, page } from 'vitest/browser';

// The graph canvas as component tests see it (plans/g6-port-contract.md §6).
// Node cards are DOM, each inside a host `[data-graph-node][data-id]`. Edges,
// edge labels and the viewport are drawn on a <canvas>; they have no DOM and
// are read from the G6 graph of the most recently mounted canvas instead.

locators.extend({
  getByGraphNodeId(id) {
    return `css=[data-graph-node][data-id="${id}"]`;
  },
});

/** The canvas host of node `id`. Resolves lazily, like `getByTestId`. */
export function graphNode(id) {
  return page.getByGraphNodeId(String(id));
}

/**
 * The canvas root. It is the graph's one focusable element (a click on a card
 * focuses it), so it replaces React Flow's focusable node wrappers as the
 * target of graph keyboard shortcuts.
 */
export function graphCanvas() {
  return page.getByTestId('graph-canvas');
}

/** The <canvas> G6 draws on. A click on it hits empty canvas or an edge. */
export function graphPane() {
  return document.querySelector('[data-testid="graph-pane"]');
}

/** IDs of the nodes the canvas shows as selected, sorted. */
export function selectedGraphNodeIds() {
  return [...document.querySelectorAll('[data-graph-node][data-selected="true"]')]
    .map((host) => host.getAttribute('data-id'))
    .sort();
}

/**
 * The edges the canvas holds, as `{ id, source, target }`, or `null` while no
 * canvas is attached, so a missing graph never passes an assertion.
 */
export function renderedGraphEdges() {
  return window.__graph?.getEdgeData().map(({ id, source, target }) => ({ id, source, target })) ?? null;
}
