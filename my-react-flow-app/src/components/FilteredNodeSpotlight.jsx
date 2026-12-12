import { memo, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getBezierPath, useViewport } from '@xyflow/react';
import { getEntityColor } from '../utils/colorUtils';
import { FLOW_NODE_HEIGHT, FLOW_NODE_WIDTH } from '../utils/flowLayoutGeometry';
import { getEdgeHandles } from '../utils/graphProjection';
import { formatTypeName } from '../utils/labelUtils';

const RADIUS = 200;
const TILE = RADIUS;
const MASK = `radial-gradient(circle ${RADIUS}px at var(--spot-x) var(--spot-y), black 80%, transparent 100%)`;

const Preview = memo(function Preview({ entity, x, y, schema, hovered }) {
  const type = entity.type_name;
  const color = getEntityColor(type, schema);
  return (
    <div data-filtered-preview="" data-hovered={hovered || undefined}
      className="absolute flex flex-col overflow-hidden rounded-xl border border-foreground bg-[#f7f3ed] text-foreground opacity-10 transition-opacity duration-400 ease-out data-[hovered=true]:opacity-80 data-[hovered=true]:duration-1500 data-[hovered=true]:ease-in-out data-[hovered=true]:starting:opacity-10 motion-reduce:transition-none dark:bg-[#2b2926]"
      style={{ left: x, top: y, width: FLOW_NODE_WIDTH, height: FLOW_NODE_HEIGHT }}>
      <div className="absolute inset-x-0 top-0 h-0.5" style={{ backgroundColor: color }} />
      <span className="max-w-full self-start truncate rounded-br-md px-2.5 pb-0.75 pt-1.5 text-[9px] font-semibold uppercase leading-none tracking-[0.16em] text-white"
        style={{ backgroundColor: color }}>
        {type === 'unidentified_flying_concept' ? 'UFC' : formatTypeName(type)}
      </span>
      <div className="flex grow items-center justify-center px-3 pb-2.5 pt-1.5">
        <p className="line-clamp-2 text-center font-mono text-[13px] leading-snug">{entity.label ?? 'Untitled'}</p>
      </div>
    </div>
  );
});

function anchor({ position: { x, y }, width, height }, side) {
  return {
    x: x + (side === 'left' ? 0 : side === 'right' ? width : width / 2),
    y: y + (side === 'top' ? 0 : side === 'bottom' ? height : height / 2),
  };
}

const SpotlightEdges = memo(function SpotlightEdges({ relations, nodes, hidden, shownIds, bounds }) {
  const marker = useId();
  const occlusionMask = useId();
  const endpoints = useMemo(() => {
    const byId = new Map();
    for (const node of nodes) {
      if (!shownIds.has(node.id)) continue;
      byId.set(node.id, {
        position: node.position,
        width: node.measured?.width || node.width || FLOW_NODE_WIDTH,
        height: node.measured?.height || node.height || FLOW_NODE_HEIGHT,
        scale: node.data?.distance === 0 ? 1.2 : node.selected ? 1.05 : 1,
      });
    }
    for (const { id, x, y } of hidden) {
      byId.set(id, { position: { x, y }, width: FLOW_NODE_WIDTH, height: FLOW_NODE_HEIGHT, scale: 1 });
    }
    return byId;
  }, [nodes, shownIds, hidden]);
  const paths = useMemo(() => {
    const result = [];
    for (const relation of relations) {
      const sourceId = String(relation.source_concept_uuid);
      const targetId = String(relation.target_concept_uuid);
      if (shownIds.has(sourceId) && shownIds.has(targetId)) continue;
      const source = endpoints.get(sourceId);
      const target = endpoints.get(targetId);
      if (!source || !target) continue;

      // Cull even long relations by their path bounds, not by the spotlighted cards.
      // Include outward Bézier bends and the arrowhead beyond either endpoint.
      const left = Math.min(source.position.x, target.position.x);
      const top = Math.min(source.position.y, target.position.y);
      const right = Math.max(source.position.x + source.width, target.position.x + target.width);
      const bottom = Math.max(source.position.y + source.height, target.position.y + target.height);
      const pad = 12 + 6.25 * Math.sqrt(Math.max(right - left, bottom - top));
      if (right + pad < bounds.left || left - pad > bounds.right
        || bottom + pad < bounds.top || top - pad > bounds.bottom) continue;

      const { sourceHandle, targetHandle } = getEdgeHandles(source, target);
      const targetSide = targetHandle.slice('target-'.length);
      const start = anchor(source, sourceHandle);
      const end = anchor(target, targetSide);
      const [d] = getBezierPath({
        sourceX: start.x, sourceY: start.y, sourcePosition: sourceHandle,
        targetX: end.x, targetY: end.y, targetPosition: targetSide,
      });
      result.push({ id: String(relation.arrow_uuid), d, flipped: relation.flipped_direction === true });
    }
    return result;
  }, [bounds, endpoints, relations, shownIds]);
  if (paths.length === 0) return null;
  const markerUrl = `url(#${marker})`;
  const maskBox = { x: bounds.left, y: bounds.top, width: bounds.right - bounds.left, height: bounds.bottom - bounds.top };
  const blockers = [];
  for (const [id, { position, width, height, scale }] of endpoints) {
    const w = width * scale;
    const h = height * scale;
    const x = position.x + (width - w) / 2;
    const y = position.y + (height - h) / 2;
    if (x + w < bounds.left || x > bounds.right || y + h < bounds.top || y > bounds.bottom) continue;
    blockers.push(<rect key={id} x={x} y={y} width={w} height={h}
      style={{ rx: `calc((var(--radius) + 4px) * ${scale})` }} fill="black" />);
  }
  return <svg className="absolute inset-0 h-full w-full overflow-visible text-foreground" aria-hidden="true">
    <defs>
      <marker id={marker} viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8"
        markerUnits="userSpaceOnUse" orient="auto-start-reverse">
        <path d="M0 0L8 4L0 8Z" fill="currentColor" />
      </marker>
      {/* Cut out card silhouettes before drawing edges so strokes cannot bleed through translucent cards. */}
      <mask id={occlusionMask} maskUnits="userSpaceOnUse" {...maskBox}>
        <rect {...maskBox} fill="white" />
        {blockers}
      </mask>
    </defs>
    <g mask={`url(#${occlusionMask})`}>
      {paths.map(({ id, d, flipped }) => (
        <path key={id} data-filtered-preview-edge={id} d={d} fill="none" stroke="currentColor" strokeWidth="1.5" opacity=".1"
          markerStart={flipped ? markerUrl : undefined} markerEnd={flipped ? undefined : markerUrl} />
      ))}
    </g>
  </svg>;
});

function SpotlightLayer({ entities, shownIds, schema, nodes, relations, ref }) {
  const layerRef = useRef(null);
  const hitTestRef = useRef(null);
  const scheduleRef = useRef(null);
  const [tile, setTile] = useState(null);
  const [hoveredId, setHoveredId] = useState(null);
  const { x, y, zoom } = useViewport();
  const hidden = useMemo(() => {
    const previews = [];
    for (const entity of entities) {
      const id = String(entity.concept_uuid);
      if (shownIds.has(id)) continue;
      const positioned = Number.isFinite(entity.position_x) && Number.isFinite(entity.position_y);
      previews.push({ id, entity, x: positioned ? entity.position_x : 0, y: positioned ? entity.position_y : 0 });
    }
    return previews;
  }, [entities, shownIds]);

  const bounds = useMemo(() => tile && ({
    left: (tile.x - RADIUS - x) / zoom,
    top: (tile.y - RADIUS - y) / zoom,
    right: (tile.x + TILE + RADIUS - x) / zoom,
    bottom: (tile.y + TILE + RADIUS - y) / zoom,
  }), [tile, x, y, zoom]);
  // Include the whole tile plus the spotlight radius. The mask hides the excess.
  const cards = useMemo(() => bounds ? hidden.filter((card) =>
    card.x + FLOW_NODE_WIDTH >= bounds.left && card.x <= bounds.right
    && card.y + FLOW_NODE_HEIGHT >= bounds.top && card.y <= bounds.bottom) : [], [bounds, hidden]);

  const findCard = useCallback((px, py) => {
    const gx = (px - x) / zoom;
    const gy = (py - y) / zoom;
    // The last matching card is painted on top.
    for (let index = cards.length - 1; index >= 0; index--) {
      const card = cards[index];
      if (gx >= card.x && gx < card.x + FLOW_NODE_WIDTH && gy >= card.y && gy < card.y + FLOW_NODE_HEIGHT) return card.id;
    }
    return null;
  }, [cards, x, y, zoom]);

  useImperativeHandle(ref, () => ({
    conceptAt(event) {
      const layer = layerRef.current;
      if (!tile || layer.style.visibility !== 'visible' || event.nativeEvent.pointerType === 'touch') return null;
      const { left, top } = layer.getBoundingClientRect();
      return findCard(event.clientX - left, event.clientY - top);
    },
  }), [findCard, tile]);

  useLayoutEffect(() => {
    hitTestRef.current = findCard;
    // Zoom, pan and graph updates can move a card under a stationary pointer.
    scheduleRef.current?.();
  }, [findCard]);

  useEffect(() => {
    const layer = layerRef.current;
    const canvas = layer.closest('.react-flow');
    let frame = 0;
    let pointer = null;
    let activeTile = null;
    let activeId = null;
    const highlight = (id) => {
      if (activeId === id) return;
      activeId = id;
      setHoveredId(id);
    };

    const hide = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      pointer = null;
      layer.style.visibility = 'hidden';
      highlight(null);
      if (activeTile !== null) {
        activeTile = null;
        setTile(null);
      }
    };
    const position = () => {
      frame = 0;
      const { left, top, width, height } = canvas.getBoundingClientRect();
      const px = pointer.clientX - left;
      const py = pointer.clientY - top;
      if (px < 0 || px >= width || py < 0 || py >= height) {
        hide();
        return;
      }
      const id = hitTestRef.current(px, py);
      const target = id === null ? null : document.elementFromPoint(pointer.clientX, pointer.clientY);
      highlight(target && canvas.contains(target) && !target.closest('.react-flow__node') ? id : null);
      layer.style.setProperty('--spot-x', `${px}px`);
      layer.style.setProperty('--spot-y', `${py}px`);
      layer.style.visibility = 'visible';
      // Move the mask every frame without re-rendering except when the hovered card or tile changes.
      const tx = Math.floor(px / TILE) * TILE;
      const ty = Math.floor(py / TILE) * TILE;
      if (activeTile?.x !== tx || activeTile?.y !== ty) {
        activeTile = { x: tx, y: ty };
        setTile(activeTile);
      }
    };
    const schedule = () => {
      if (pointer && !frame) frame = requestAnimationFrame(position);
    };
    scheduleRef.current = schedule;
    const move = (event) => {
      if (event.pointerType === 'touch') {
        hide();
        return;
      }
      pointer = event;
      schedule();
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(canvas);
    canvas.addEventListener('pointermove', move, { capture: true, passive: true });
    canvas.addEventListener('pointerleave', hide);
    canvas.addEventListener('pointercancel', hide);
    window.addEventListener('blur', hide);
    return () => {
      scheduleRef.current = null;
      cancelAnimationFrame(frame);
      resize.disconnect();
      canvas.removeEventListener('pointermove', move, true);
      canvas.removeEventListener('pointerleave', hide);
      canvas.removeEventListener('pointercancel', hide);
      window.removeEventListener('blur', hide);
    };
  }, []);

  // In front of the grid, behind React Flow's interactive renderer. Not part of its node or edge stores.
  return <div ref={layerRef} data-testid="filtered-node-spotlight" aria-hidden="true" inert
    className="pointer-events-none absolute inset-0 z-0 overflow-hidden" style={{ maskImage: MASK }}>
    {bounds && <div className="absolute inset-0 origin-top-left" style={{ transform: `translate(${x}px, ${y}px) scale(${zoom})` }}>
      <SpotlightEdges relations={relations} nodes={nodes} hidden={hidden} shownIds={shownIds} bounds={bounds} />
      {cards.map(({ id, entity, x, y }) => (
        <Preview key={id} entity={entity} x={x} y={y} schema={schema} hovered={id === hoveredId} />
      ))}
    </div>}
  </div>;
}

export function FilteredNodeSpotlight({ filter, schema, nodes, relations, ref }) {
  if (!filter.active || filter.shownIds.size === filter.subsetEntities.length) return null;
  return <SpotlightLayer entities={filter.subsetEntities} shownIds={filter.shownIds} schema={schema}
    nodes={nodes} relations={relations} ref={ref} />;
}
