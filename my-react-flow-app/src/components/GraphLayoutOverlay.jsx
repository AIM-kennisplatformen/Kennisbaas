import { Background, BackgroundVariant, useViewport } from '@xyflow/react';
import { GRAPH_GRID_SIZE } from '../utils/graphLayoutGeometry';

const GRID_COLOR = 'color-mix(in oklch, var(--muted-foreground) 60%, var(--background))';
const GRID_DOT_SIZE = 1.5;
const MIN_GRID_SPACING_PX = 3;

/** Guides are screen-space strokes over graph-space alignments, and never intercept input. */
export function GraphLayoutOverlay({ gridEnabled, lines }) {
  const viewport = useViewport();
  const showGrid = gridEnabled && GRAPH_GRID_SIZE * viewport.zoom >= MIN_GRID_SPACING_PX;
  return <>
    {showGrid && <div data-testid="snap-grid" className="pointer-events-none absolute inset-0">
      <Background id="snap-grid" variant={BackgroundVariant.Dots} gap={GRAPH_GRID_SIZE}
        size={GRID_DOT_SIZE} offset={GRID_DOT_SIZE / 2} color={GRID_COLOR} />
    </div>}
    {lines.length > 0 && <svg
      data-testid="graph-snap-lines"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
      style={{ zIndex: 9, color: GRID_COLOR }}
    >
      {lines.map((line) => {
        const fixed = line.coordinate * viewport.zoom + (line.axis === 'x' ? viewport.x : viewport.y);
        const from = line.from * viewport.zoom + (line.axis === 'x' ? viewport.y : viewport.x);
        const to = line.to * viewport.zoom + (line.axis === 'x' ? viewport.y : viewport.x);
        return <line key={`${line.axis}:${line.coordinate}:${line.sourceId}`} data-snap-axis={line.axis}
          x1={line.axis === 'x' ? fixed : from} y1={line.axis === 'x' ? from : fixed}
          x2={line.axis === 'x' ? fixed : to} y2={line.axis === 'x' ? to : fixed}
          stroke="currentColor" strokeWidth="1.5" strokeDasharray="6 3" />;
      })}
    </svg>}
  </>;
}
