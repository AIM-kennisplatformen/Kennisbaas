import { StrictMode, useCallback, useEffect, useState } from 'react';
import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { Handle, Position, ReactFlow, ReactFlowProvider, useStoreApi } from '@xyflow/react';
import { expect } from 'vitest';
import { render } from 'vitest-browser-react';
import '@xyflow/react/dist/style.css';

import { NodeMeasurementProvider, useNodeMeasurementRefresh } from '@/contexts/NodeMeasurementContext';

const feature = await loadFeature('./node-measurement.feature');

function MeasurementNode({ id, data }) {
  const requestMeasurement = useNodeMeasurementRefresh();
  const store = useStoreApi();
  useEffect(() => requestMeasurement(id, () => {
    const node = store.getState().nodeLookup.get(id);
    const source = node.internals.handleBounds.source[0];
    data.onReady({ id, percent: data.percent, measuredCenter: source.x + source.width / 2 });
  }), [data.onReady, data.percent, id, requestMeasurement, store]);
  return (
    <div style={{ width: 200, height: 80 }}>
      <Handle id="target" type="target" position={Position.Top} style={{ left: `${data.percent}%` }} />
      {id}
      <Handle id="source" type="source" position={Position.Bottom} style={{ left: `${data.percent}%` }} />
    </div>
  );
}

const nodeTypes = { measurement: MeasurementNode };
const edges = [{ id: 'a-b', source: 'a', target: 'b', sourceHandle: 'source', targetHandle: 'target' }];

function MeasurementCanvas({ onReady }) {
  const [moved, setMoved] = useState(false);
  const report = useCallback((measurement) => onReady(measurement), [onReady]);
  const nodes = [
    { id: 'a', type: 'measurement', position: { x: 80, y: 80 }, data: { percent: moved ? 80 : 10, onReady: report } },
    { id: 'b', type: 'measurement', position: { x: 400, y: 240 }, data: { percent: moved ? 20 : 90, onReady: report } },
  ];
  return (
    <>
      <button onClick={() => setMoved(true)}>Relocate both handles</button>
      <div style={{ width: 760, height: 480 }}>
        <ReactFlowProvider>
          <NodeMeasurementProvider>
            <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} />
          </NodeMeasurementProvider>
        </ReactFlowProvider>
      </div>
    </>
  );
}

function edgeEndpoints() {
  const path = document.querySelector('.react-flow__edge-path')?.getAttribute('d');
  if (!path) return null;
  const coordinates = path.match(/[-+]?\d*\.?\d+(?:e[-+]?\d+)?/gi).map(Number);
  return { sourceX: coordinates[0], targetX: coordinates.at(-2) };
}

describeFeature(feature, ({ Scenario }) => {
  Scenario('Repositioned handles are measured before their refresh completes', ({ Then }) => {
    Then('relocating both connection handles updates the shared edge and completes only with current geometry', async () => {
      const completed = [];
      const screen = await render(<StrictMode><MeasurementCanvas onReady={(measurement) => completed.push(measurement)} /></StrictMode>);
      await expect.poll(() => edgeEndpoints()).toEqual({ sourceX: 100, targetX: 580 });
      await expect.poll(() => completed.find((entry) => entry.id === 'a' && entry.percent === 10)?.measuredCenter).toBeCloseTo(20, 3);
      await screen.getByRole('button', { name: 'Relocate both handles' }).click();
      await expect.poll(() => edgeEndpoints()).toEqual({ sourceX: 240, targetX: 440 });
      await expect.poll(() => completed.find((entry) => entry.id === 'a' && entry.percent === 80)?.measuredCenter).toBeCloseTo(160, 3);
      await expect.poll(() => completed.find((entry) => entry.id === 'b' && entry.percent === 20)?.measuredCenter).toBeCloseTo(40, 3);
      expect(completed.filter((entry) => entry.percent === 80).every((entry) => Math.abs(entry.measuredCenter - 160) < 0.001)).toBe(true);
      expect(completed.filter((entry) => entry.percent === 20).every((entry) => Math.abs(entry.measuredCenter - 40) < 0.001)).toBe(true);
    });
  });
});
