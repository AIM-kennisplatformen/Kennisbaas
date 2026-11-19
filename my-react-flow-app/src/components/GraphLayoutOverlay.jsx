import { Background, BackgroundVariant, useViewport } from '@xyflow/react';
import { GRAPH_GRID_SIZE } from '../utils/graphLayoutGeometry';

/** Guides are screen-space strokes over graph-space borders, and never intercept input. */
export function GraphLayoutOverlay({ gridEnabled, lines }) {
  const viewport = useViewport();
  return <>
    {gridEnabled && <div data-testid="snap-grid" className="pointer-events-none absolute inset-0">
      <Background id="snap-grid" variant={BackgroundVariant.Lines} gap={GRAPH_GRID_SIZE} lineWidth={0.5} color="var(--border)" />
    </div>}
    {lines.length > 0 && <svg
      data-testid="graph-snap-lines"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full text-sky-600 dark:text-sky-400"
      style={{ zIndex: 9 }}
    >
      {lines.map((line) => {
        const fixed = line.coordinate * viewport.zoom + (line.axis === 'x' ? viewport.x : viewport.y);
        const from = line.from * viewport.zoom + (line.axis === 'x' ? viewport.y : viewport.x);
        const to = line.to * viewport.zoom + (line.axis === 'x' ? viewport.y : viewport.x);
        return <line key={`${line.axis}:${line.coordinate}:${line.sourceId}`} data-snap-axis={line.axis}
          x1={line.axis === 'x' ? fixed : from} y1={line.axis === 'x' ? from : fixed}
          x2={line.axis === 'x' ? fixed : to} y2={line.axis === 'x' ? to : fixed}
          stroke="currentColor" strokeWidth="1" />;
      })}
    </svg>}
  </>;
}
