import { useEffect, useRef, useState } from 'react';

import { typeStyle } from './typeStyle';

const IDENTITY = { x: 0, y: 0, k: 1 };
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 6;
const LABEL_LIMIT = 30;
const DRAG_THRESHOLD = 4;

const clampZoom = (k) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));

function shortened(edge) {
  const dx = edge.x2 - edge.x1;
  const dy = edge.y2 - edge.y1;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  return {
    x1: edge.x1 + ux * edge.fromR,
    y1: edge.y1 + uy * edge.fromR,
    x2: edge.x2 - ux * (edge.toR + 3),
    y2: edge.y2 - uy * (edge.toR + 3),
    px: -uy,
    py: ux,
  };
}

function truncate(text, length) {
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

/**
 * The picture of the snapshot. It is a visual aid: everything it shows is also
 * reachable as links and buttons in the lists beside it, so the nodes are not
 * tab stops. The canvas itself takes the keyboard for pan (arrows), zoom (+/-)
 * and reset (0); with a pointer, drag to pan and pinch or Ctrl/Cmd+wheel to zoom.
 */
export function GraphView({ scene, types, selectedUuid, label, onSelectConcept, onOpenGroup }) {
  const [view, setView] = useState(IDENTITY);
  const svgRef = useRef(null);
  const drag = useRef(null);

  useEffect(() => {
    setView(IDENTITY);
  }, [scene]);

  function toViewBox(clientX, clientY) {
    const svg = svgRef.current;
    const matrix = svg.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const mapped = point.matrixTransform(matrix.inverse());
    return { x: mapped.x, y: mapped.y };
  }

  function zoomAt(factor, anchor) {
    setView((current) => {
      const k = clampZoom(current.k * factor);
      const ratio = k / current.k;
      const point = anchor ?? {
        x: scene.bounds.x + scene.bounds.width / 2,
        y: scene.bounds.y + scene.bounds.height / 2,
      };
      return { k, x: point.x - (point.x - current.x) * ratio, y: point.y - (point.y - current.y) * ratio };
    });
  }

  useEffect(() => {
    const svg = svgRef.current;
    function onWheel(event) {
      if (!event.ctrlKey && !event.metaKey) return; // plain wheel keeps scrolling the page
      event.preventDefault();
      zoomAt(Math.exp(-event.deltaY * 0.01), toViewBox(event.clientX, event.clientY));
    }
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene]);

  function onPointerDown(event) {
    if (event.button !== 0 || event.target.closest('[data-graph-target]')) return;
    drag.current = { pointerId: event.pointerId, start: toViewBox(event.clientX, event.clientY), origin: view, moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }
  function onPointerMove(event) {
    const gesture = drag.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const point = toViewBox(event.clientX, event.clientY);
    if (!gesture.moved && Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) < DRAG_THRESHOLD) return;
    gesture.moved = true;
    setView({ ...gesture.origin, x: gesture.origin.x + point.x - gesture.start.x, y: gesture.origin.y + point.y - gesture.start.y });
  }
  function onPointerUp(event) {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  }

  function onKeyDown(event) {
    const step = 40;
    const moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[event.key]) {
      const [dx, dy] = moves[event.key];
      setView((current) => ({ ...current, x: current.x + dx, y: current.y + dy }));
    } else if (event.key === '+' || event.key === '=') zoomAt(1.25);
    else if (event.key === '-') zoomAt(0.8);
    else if (event.key === '0') setView(IDENTITY);
    else return;
    event.preventDefault();
  }

  const { bounds } = scene;
  const showAllLabels = scene.kind === 'focus' || scene.nodes.length <= LABEL_LIMIT;

  return (
    <div className="relative h-full min-h-[320px] w-full overflow-hidden rounded-lg border border-slate-200 bg-white">
      <svg
        ref={svgRef}
        viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={label}
        tabIndex={0}
        data-testid="graph-view"
        className="h-full w-full touch-none select-none outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-blue-600"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
      >
        <defs>
          <marker id="published-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#64748b" />
          </marker>
        </defs>
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {scene.bundles.map((bundle) => (
            <g key={bundle.id} data-testid={`graph-bundle-${bundle.id}`}>
              <line
                x1={bundle.x1}
                y1={bundle.y1}
                x2={bundle.x2}
                y2={bundle.y2}
                stroke="#94a3b8"
                strokeOpacity="0.55"
                strokeWidth={Math.min(8, 1 + Math.log2(bundle.count + 1))}
              />
              <text
                x={(bundle.x1 + bundle.x2) / 2}
                y={(bundle.y1 + bundle.y2) / 2}
                textAnchor="middle"
                dominantBaseline="middle"
                fontSize="11"
                className="fill-slate-600"
                paintOrder="stroke"
                stroke="#fff"
                strokeWidth="4"
              >
                {bundle.count}
              </text>
            </g>
          ))}

          {scene.edges.map((edge) => {
            const line = shortened(edge);
            const midX = (line.x1 + line.x2) / 2 + line.px * 10 * (edge.slot + 1);
            const midY = (line.y1 + line.y2) / 2 + line.py * 10 * (edge.slot + 1);
            return (
              <g key={edge.id}>
                <line x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} stroke="#64748b" strokeWidth="1.4" markerEnd="url(#published-arrow)" />
                <text x={midX} y={midY} textAnchor="middle" fontSize="10" className="fill-slate-700" paintOrder="stroke" stroke="#fff" strokeWidth="3">
                  {truncate(edge.label ?? '', 28)}
                </text>
              </g>
            );
          })}

          {scene.clusters.map((cluster) => {
            const closed = !cluster.drawn;
            const caption = `${cluster.label} · ${cluster.count}`;
            return (
              <g key={cluster.key}>
                {closed ? (
                  <g
                    data-graph-target
                    data-testid={`graph-group-${cluster.key}`}
                    className="cursor-pointer"
                    onClick={() => onOpenGroup(cluster.key)}
                  >
                    <title>{`${caption} — open group`}</title>
                    <circle cx={cluster.x} cy={cluster.y} r={cluster.r} fill="#e2e8f0" stroke="#475569" strokeWidth="1.5" />
                    <text x={cluster.x} y={cluster.y + 4} textAnchor="middle" fontSize="12" className="fill-slate-800 font-semibold">
                      {cluster.count}
                    </text>
                  </g>
                ) : (
                  <circle cx={cluster.x} cy={cluster.y} r={cluster.r} fill="none" stroke="#cbd5e1" strokeDasharray="4 4" />
                )}
                <text
                  x={cluster.x}
                  y={cluster.y - cluster.r - 8}
                  textAnchor="middle"
                  fontSize="13"
                  className="fill-slate-700 font-semibold"
                  paintOrder="stroke"
                  stroke="#fff"
                  strokeWidth="4"
                >
                  {caption}
                </text>
              </g>
            );
          })}

          {scene.nodes.map((node) => {
            const style = typeStyle(types, node.type_name);
            const selected = node.uuid === selectedUuid;
            const labelled = showAllLabels || selected;
            return (
              <g
                key={node.id}
                data-graph-target
                data-testid={`graph-node-${node.uuid}`}
                data-selected={selected ? 'true' : undefined}
                className="cursor-pointer"
                onClick={() => onSelectConcept(node.uuid)}
              >
                <title>{`${node.label} (${style.label})`}</title>
                {selected && <circle cx={node.x} cy={node.y} r={node.r + 5} fill="none" stroke="#0f172a" strokeWidth="2" />}
                <circle cx={node.x} cy={node.y} r={node.r} fill={style.color} stroke="#fff" strokeWidth="1.5" />
                {labelled && (
                  <text
                    x={node.x}
                    y={node.y + node.r + 12}
                    textAnchor="middle"
                    fontSize={node.focus ? 13 : 11}
                    className={node.focus ? 'fill-slate-900 font-semibold' : 'fill-slate-800'}
                    paintOrder="stroke"
                    stroke="#fff"
                    strokeWidth="3"
                  >
                    {truncate(node.label, 26)}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      <div className="absolute right-2 top-2 flex flex-col gap-1">
        <button type="button" aria-label="Zoom in" className="size-8 rounded border border-slate-300 bg-white text-lg leading-none hover:bg-slate-100" onClick={() => zoomAt(1.25)}>
          +
        </button>
        <button type="button" aria-label="Zoom out" className="size-8 rounded border border-slate-300 bg-white text-lg leading-none hover:bg-slate-100" onClick={() => zoomAt(0.8)}>
          −
        </button>
        <button type="button" aria-label="Reset view" className="size-8 rounded border border-slate-300 bg-white text-xs hover:bg-slate-100" onClick={() => setView(IDENTITY)}>
          Fit
        </button>
      </div>
    </div>
  );
}
