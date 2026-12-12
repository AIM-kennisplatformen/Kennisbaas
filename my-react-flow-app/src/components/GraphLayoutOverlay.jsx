import { useLayoutEffect, useRef } from 'react';
import { Background, BackgroundVariant, useViewport } from '@xyflow/react';
import { GRAPH_GRID_SIZE, gridFitsViewport } from '../utils/graphLayoutGeometry';

const GRID_COLOR = 'color-mix(in oklch, var(--muted-foreground) 60%, var(--background))';
// Double each sRGB channel's difference from the white graph canvas.
const GRID_PEAK_COLOR = `rgb(from ${GRID_COLOR} calc(2 * r - 255) calc(2 * g - 255) calc(2 * b - 255))`;
const GRID_DOT_SIZE = 1.5;

/** Guides are screen-space strokes over graph-space alignments, and never intercept input. */
export function GraphLayoutOverlay({ gridEnabled, gridPulse, lines }) {
  const viewport = useViewport();
  const layer = useRef(null);
  const fitsViewport = gridFitsViewport(viewport.zoom);

  useLayoutEffect(() => {
    if (!gridPulse) return;
    const { atPeak, finish } = gridPulse;
    const rest = atPeak ? { opacity: 0, color: GRID_PEAK_COLOR } : { opacity: 1, color: GRID_COLOR };
    const animation = layer.current.animate([rest, { opacity: 1, color: GRID_PEAK_COLOR }, rest], {
      duration: 500,
      fill: 'both',
    });

    // Sample the same animation that paints the peak, not a second clock.
    let frame;
    function reachPeak() {
      if (frame === undefined) return;
      cancelAnimationFrame(frame);
      frame = undefined;
      atPeak();
    }
    function checkPeak() {
      if (animation.effect.getComputedTiming().progress >= 0.5) reachPeak();
      else frame = requestAnimationFrame(checkPeak);
    }
    if (atPeak) frame = requestAnimationFrame(checkPeak);
    animation.onfinish = () => {
      reachPeak();
      finish();
    };
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      animation.onfinish = null;
      animation.cancel();
    };
  }, [gridPulse]);
  return <>
    {((gridEnabled && fitsViewport) || gridPulse) && <div ref={layer}
      data-testid={fitsViewport ? 'snap-grid' : undefined}
      className="pointer-events-none absolute inset-0"
      style={{ color: GRID_COLOR, visibility: fitsViewport ? undefined : 'hidden' }}
    >
      <Background id="snap-grid" variant={BackgroundVariant.Dots} gap={GRAPH_GRID_SIZE}
        size={GRID_DOT_SIZE} offset={GRID_DOT_SIZE / 2} color="currentColor" />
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
