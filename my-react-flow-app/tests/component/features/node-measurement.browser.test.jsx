import { StrictMode, useCallback, useEffect, useState } from 'react';
import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { render } from 'vitest-browser-react';

import { NodeMeasurementProvider, useNodeMeasurementRefresh } from '@/contexts/NodeMeasurementContext';
import { GraphApiProvider, useGraphApi } from '@/graph/GraphApiContext';
import { GraphCanvas } from '@/graph/GraphCanvas';

const feature = await loadFeature('./node-measurement.feature');

// The canvas anchors an edge at the middle of the card side its handle names
// (React Flow's bezier edge, src/graph/edgeGeometry.js), computed from the
// measured rectangle. Like CustomNode's, these connection handles sit at the
// middle of the card's top and bottom border, so they relocate when the card is
// resized, and the shared edge moves with the new rectangle. Each card
// asks for a measurement after every resize; the completion reports where the
// canvas then believes the handles are (half its measured width), or `null`
// when the canvas had not attached yet (its first draw is asynchronous, so the
// cards' mount-time requests can complete before there is any canvas geometry).
const HANDLE = { position: 'absolute', left: '50%', width: 10, height: 10, transform: 'translate(-50%, -50%)' };
const CARD_HEIGHT = 80;

function MeasurementNode({ id, data }) {
  const requestMeasurement = useNodeMeasurementRefresh();
  const api = useGraphApi();
  const { onReady, width } = data;
  useEffect(() => requestMeasurement(id, () => {
    const graph = api.getGraph();
    const measuredWidth = graph ? graph.getNodeData(id).style.size[0] : null;
    onReady({ id, width, measuredCenter: measuredWidth === null ? null : measuredWidth / 2 });
  }), [api, id, onReady, requestMeasurement, width]);
  return (
    <div style={{ position: 'relative', width, height: CARD_HEIGHT, boxSizing: 'border-box' }}>
      <div data-handle data-handle-type="target" data-handle-position="top" style={{ ...HANDLE, top: 0 }} />
      {id}
      <div data-handle data-handle-type="source" data-handle-position="bottom" style={{ ...HANDLE, top: '100%' }} />
    </div>
  );
}

const nodeTypes = { measurement: MeasurementNode };
const edges = [{ id: 'a-b', source: 'a', target: 'b', sourceHandle: 'bottom', targetHandle: 'target-top' }];

function MeasurementCanvas({ onReady }) {
  const [moved, setMoved] = useState(false);
  const report = useCallback((measurement) => onReady(measurement), [onReady]);
  const nodes = [
    { id: 'a', type: 'measurement', position: { x: 80, y: 80 }, data: { width: moved ? 320 : 200, onReady: report } },
    { id: 'b', type: 'measurement', position: { x: 400, y: 240 }, data: { width: moved ? 120 : 200, onReady: report } },
  ];
  return (
    <>
      <button onClick={() => setMoved(true)}>Relocate both handles</button>
      <div style={{ width: 760, height: 480 }}>
        <GraphApiProvider>
          <NodeMeasurementProvider>
            <GraphCanvas nodes={nodes} edges={edges} nodeTypes={nodeTypes} />
          </NodeMeasurementProvider>
        </GraphApiProvider>
      </div>
    </>
  );
}

/**
 * The drawn edge's end points in flow coordinates, rounded to whole pixels.
 * Edges have no DOM, so read the line G6 drew (its key shape).
 */
function edgeEndpoints() {
  const path = window.__graph?.context?.element?.getElement('a-b')?.getShape('key');
  if (!path || path.destroyed) return null;
  const start = path.getPoint(0, true);
  const end = path.getPoint(1, true);
  return { source: [Math.round(start.x), Math.round(start.y)], target: [Math.round(end.x), Math.round(end.y)] };
}

describeFeature(feature, ({ Scenario }) => {
  Scenario('Repositioned handles are measured before their refresh completes', ({ Then }) => {
    Then('relocating both connection handles updates the shared edge and completes only with current geometry', async () => {
      const completed = [];
      const screen = await render(<StrictMode><MeasurementCanvas onReady={(measurement) => completed.push(measurement)} /></StrictMode>);
      // a: 200 × 80 at (80, 80); b: 200 × 80 at (400, 240). The edge leaves the
      // middle of a's bottom side ('bottom') and enters the middle of b's top
      // side ('target-top'). Before the bezier port these were the straight
      // centre line's border crossings, (260, 160) and (420, 240).
      await expect.poll(() => edgeEndpoints()).toEqual({ source: [180, 160], target: [500, 240] });
      await expect.poll(() => completed.some((entry) => entry.id === 'a' && entry.width === 200)).toBe(true);
      // Never stale: before the canvas attached there is no geometry at all,
      // afterwards only the current one (never the 160 px default footprint).
      expect(completed.filter((entry) => entry.width === 200)
        .every((entry) => entry.measuredCenter === null || Math.abs(entry.measuredCenter - 100) < 0.001)).toBe(true);
      await screen.getByRole('button', { name: 'Relocate both handles' }).click();
      // a: 320 wide, b: 120 wide: the side middles move with the new widths.
      await expect.poll(() => edgeEndpoints()).toEqual({ source: [240, 160], target: [460, 240] });
      await expect.poll(() => completed.find((entry) => entry.id === 'a' && entry.width === 320)?.measuredCenter).toBeCloseTo(160, 3);
      await expect.poll(() => completed.find((entry) => entry.id === 'b' && entry.width === 120)?.measuredCenter).toBeCloseTo(60, 3);
      expect(completed.filter((entry) => entry.width === 320).every((entry) => Math.abs(entry.measuredCenter - 160) < 0.001)).toBe(true);
      expect(completed.filter((entry) => entry.width === 120).every((entry) => Math.abs(entry.measuredCenter - 60) < 0.001)).toBe(true);
    });
  });
});
