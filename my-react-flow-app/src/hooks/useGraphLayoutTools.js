import { useCallback, useEffect, useRef, useState } from 'react';
import { useReactFlow } from '@xyflow/react';
import { GRAPH_GRID_SIZE, arrangeSelectedNodes, gridFitsViewport, snapPositionToGrid } from '../utils/graphLayoutGeometry';
import { resolveSnapLines } from '../utils/graphSnapLines';
import { getNodesFlowBounds } from '../utils/flowLayoutGeometry';
import { claimLayout, completeLayoutClaim, ownsLayoutClaim, releaseLayoutClaim } from '../utils/layoutClaim';
import { readGraphRecord } from '../yjs/graphRecords';
import { createFcoseAnimation } from '../utils/fcoseAnimation';

const EMPTY_LINES = Object.freeze([]);
const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function visualBounds(node, element, viewport, canvas) {
  const card = element?.querySelector('[data-graph-card]');
  if (!card) return {
    x: node.position.x, y: node.position.y,
    width: node.measured?.width ?? node.width ?? 216,
    height: node.measured?.height ?? node.height ?? 84,
  };
  const rect = card.getBoundingClientRect();
  return {
    x: (rect.left - canvas.left - viewport.x) / viewport.zoom,
    y: (rect.top - canvas.top - viewport.y) / viewport.zoom,
    width: rect.width / viewport.zoom,
    height: rect.height / viewport.zoom,
  };
}

function unionBounds(rectangles) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const rect of rectangles) {
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.width);
    bottom = Math.max(bottom, rect.y + rect.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Shared canvas behavior. Drag corrections are local; the canvas publishes once on release. */
export function useGraphLayoutTools({
  ydoc, nodes, edges, setNodes, selectedCount, canUserMutate, isAnimating = false, isDragging = false,
  containerRef, syncAllPositions, onBusy, onMenuOpen,
}) {
  const { getNodes, getEdges, getViewport, setViewport } = useReactFlow();
  const [gridEnabled, setGridEnabled] = useState(false);
  const [gridPulse, setGridPulse] = useState(null);
  const [smartGuidesEnabled, setSmartGuidesEnabled] = useState(true);
  const [guides, setGuides] = useState(null);
  const dragRef = useRef(null);
  const documentRef = useRef(ydoc);
  documentRef.current = ydoc;
  const graphRef = useRef({ nodes, edges });
  graphRef.current = { nodes, edges };
  const mutationAllowedRef = useRef(canUserMutate);
  mutationAllowedRef.current = canUserMutate;
  const animationRef = useRef(null);
  const [selectionAnimation, setSelectionAnimation] = useState(null);
  const [completionSequence, setCompletionSequence] = useState(0);
  const selectionAnimating = selectionAnimation?.document === ydoc;
  const stopSelectionAnimation = useCallback((reason = 'stopped') => animationRef.current?.cancel(reason), []);
  const canArrange = canUserMutate && !isAnimating && !selectionAnimating && !isDragging;

  const pulseGrid = useCallback((atPeak) => {
    const pulse = { atPeak, finish: () => setGridPulse((current) => current === pulse ? null : current) };
    setGridPulse(pulse);
    return pulse;
  }, []);

  const changeGridEnabled = useCallback((enabled) => {
    setGridEnabled(enabled);
    if (enabled && gridFitsViewport(getViewport().zoom) && !prefersReducedMotion()) {
      // Let an already requested snap reach its peak rather than replacing it.
      if (!gridPulse?.atPeak) pulseGrid();
    } else {
      setGridPulse((current) => current?.atPeak ? current : null);
    }
  }, [getViewport, gridPulse, pulseGrid]);

  const changeSmartGuides = useCallback((enabled) => {
    setSmartGuidesEnabled(enabled);
    if (!enabled) setGuides(null);
  }, []);
  const arrange = useCallback((options) => {
    if (!canArrange || !ydoc || documentRef.current !== ydoc) return false;
    onMenuOpen?.();
    const selected = getNodes().filter((node) => node.selected && !node.hidden);
    if (selected.length < (options.type === 'snap' ? 1 : 2) || selected.some((node) => node.dragging)) return false;
    const claim = claimLayout(ydoc);
    if (!claim) { onBusy?.(); return false; }
    let animating = false;
    try {
      if (options.type === 'snap') {
        const positions = arrangeSelectedNodes(selected, [], options);
        const publish = () => {
          if (syncAllPositions(positions, { kind: 'layout' }) === false) return false;
          completeLayoutClaim(ydoc, claim);
          return true;
        };
        if (gridEnabled || !gridFitsViewport(getViewport().zoom) || prefersReducedMotion()) return publish();

        const entities = ydoc.getMap('entities');
        const isCurrent = () => documentRef.current === ydoc && !ydoc.isDestroyed
          && mutationAllowedRef.current && ownsLayoutClaim(ydoc, claim)
          && selected.every(({ id, position }) => {
            const record = readGraphRecord(entities.get(String(id)));
            return record?.position_x === position.x && record?.position_y === position.y;
          });
        const settle = () => {
          releaseLayoutClaim(ydoc, claim);
          if (animationRef.current === request) {
            animationRef.current = null;
            setSelectionAnimation(null);
          }
        };
        const request = {
          cancel: () => {
            pulse.finish();
            settle();
          },
          afterCommit: () => {
            if (!isCurrent()) request.cancel();
          },
        };
        const pulse = pulseGrid(() => {
          if (animationRef.current !== request) return;
          if (!isCurrent()) {
            request.cancel();
            return;
          }
          try { publish(); } finally { settle(); }
        });
        animationRef.current = request;
        setSelectionAnimation({ document: ydoc, request });
        animating = true;
        return true;
      }
      const ids = new Set(selected.map((node) => String(node.id)));
      const edges = getEdges().filter((edge) => ids.has(String(edge.source)) && ids.has(String(edge.target)));
      const positions = arrangeSelectedNodes(selected, edges, { ...options, gridEnabled });
      const includesNode = (node) => ids.has(String(node.id));
      const includesEdge = (edge) => ids.has(String(edge.source)) && ids.has(String(edge.target));
      const request = createFcoseAnimation({
        getGraph: () => ({ nodes: graphRef.current.nodes.filter(includesNode), edges: graphRef.current.edges.filter(includesEdge) }),
        getDocument: () => documentRef.current,
        ydoc,
        // The engine operates on the original selection; other nodes retain
        // their exact objects and positions throughout every local frame.
        setNodes: (update) => setNodes((current) => {
          const scope = current.filter(includesNode);
          const next = update(scope);
          if (next === scope) return current;
          const byId = new Map(next.map((node) => [String(node.id), node]));
          return current.map((node) => byId.get(String(node.id)) ?? node);
        }),
        getViewport,
        setViewport,
        syncAllPositions,
        options: {
          source: 'selection-layout',
          animateViewport: false,
          expectedNodeIds: Array.from(ids),
          isCurrent: () => documentRef.current === ydoc && mutationAllowedRef.current && ownsLayoutClaim(ydoc, claim),
          onCancel: () => releaseLayoutClaim(ydoc, claim),
          onComplete: () => completeLayoutClaim(ydoc, claim),
        },
        onFinish: () => {
          if (animationRef.current !== request) return;
          animationRef.current = null;
          setSelectionAnimation(null);
        },
        onFinalFrame: () => setCompletionSequence((sequence) => sequence + 1),
      });
      animationRef.current = request;
      setSelectionAnimation({ document: ydoc, request });
      if (!request.check()) return false;
      request.start(Object.fromEntries(positions.map(({ id, position }) => [id, position])), getViewport(),
        prefersReducedMotion());
      animating = true;
      return true;
    } finally {
      if (!animating) releaseLayoutClaim(ydoc, claim);
    }
  }, [canArrange, getEdges, getNodes, getViewport, gridEnabled, onBusy, onMenuOpen, pulseGrid, setNodes, setViewport, syncAllPositions, ydoc]);

  // Publish only after the final selected positions have reached the canvas.
  useEffect(() => {
    animationRef.current?.afterCommit();
  }, [nodes, edges, ydoc, canUserMutate, selectionAnimation, completionSequence]);

  useEffect(() => () => {
    const request = animationRef.current;
    animationRef.current = null;
    request?.cancel('unmounted', false);
  }, []);

  const beginDrag = useCallback((nodeId) => {
    stopSelectionAnimation('drag-start');
    const nodes = getNodes();
    const primary = nodes.find((node) => String(node.id) === String(nodeId));
    const canvas = containerRef.current?.querySelector('.react-flow') ?? containerRef.current;
    if (!primary || !canvas) return;
    const moving = primary.selected ? nodes.filter((node) => node.selected && !node.hidden) : [primary];
    let guideGeometry;
    const origins = new Map(moving.map((node) => [String(node.id), { ...node.position }]));
    if (smartGuidesEnabled) {
      const viewport = getViewport();
      const frame = canvas.getBoundingClientRect();
      const elements = new Map(Array.from(canvas.querySelectorAll('.react-flow__node'), (element) => [element.dataset.id, element]));
      const movingBounds = unionBounds(moving.map((node) => visualBounds(node, elements.get(String(node.id)), viewport, frame)));
      const targets = nodes.filter((node) => !origins.has(String(node.id)) && !node.hidden).map((node) => ({
        id: String(node.id), ...visualBounds(node, elements.get(String(node.id)), viewport, frame),
      }));
      guideGeometry = { movingBounds, targets, size: { width: frame.width, height: frame.height } };
    }
    dragRef.current = {
      document: ydoc, origins, logicalBounds: getNodesFlowBounds(moving), guideGeometry, positions: origins,
    };
    setGuides(null);
  }, [containerRef, getNodes, getViewport, smartGuidesEnabled, stopSelectionAnimation, ydoc]);

  // Runs before the canvas's state updater, never from inside a replayable React updater.
  const adjustChanges = useCallback((changes) => {
    const positions = changes.filter((change) => change.type === 'position' && change.position);
    if (positions.length === 0) return changes;
    const drag = dragRef.current;
    if (drag && drag.document !== ydoc) return changes.filter((change) => change.type !== 'position');
    if (!drag) {
      // React Flow's arrow keys report non-dragging position batches too.
      // Publish them once, preserving the selection's spacing and ensuring a
      // five-unit key step cannot repeatedly round back to the same grid point.
      if (!ydoc || positions.some((change) => change.dragging)) return changes;
      const origins = new Map();
      for (const change of positions) {
        const record = readGraphRecord(ydoc.getMap('entities').get(String(change.id)));
        if (!record) return changes;
        origins.set(String(change.id), { x: record.position_x, y: record.position_y });
      }
      let dx = 0, dy = 0;
      if (gridEnabled) {
        const origin = origins.get(String(positions[0].id));
        const base = unionBounds(Array.from(origins.values(), (point) => ({ ...point, width: 0, height: 0 })));
        const deltaX = positions[0].position.x - origin.x;
        const deltaY = positions[0].position.y - origin.y;
        const next = snapPositionToGrid(base);
        if (deltaX !== 0) next.x = (deltaX > 0 ? Math.ceil((base.x + deltaX) / GRAPH_GRID_SIZE) : Math.floor((base.x + deltaX) / GRAPH_GRID_SIZE)) * GRAPH_GRID_SIZE;
        if (deltaY !== 0) next.y = (deltaY > 0 ? Math.ceil((base.y + deltaY) / GRAPH_GRID_SIZE) : Math.floor((base.y + deltaY) / GRAPH_GRID_SIZE)) * GRAPH_GRID_SIZE;
        dx = next.x - base.x;
        dy = next.y - base.y;
      }
      const updates = positions.map((change) => ({ id: String(change.id), position: gridEnabled
        ? { x: origins.get(String(change.id)).x + dx, y: origins.get(String(change.id)).y + dy } : change.position }));
      const accepted = canUserMutate && syncAllPositions(updates) !== false;
      const final = accepted ? new Map(updates.map(({ id, position }) => [id, position])) : origins;
      return changes.map((change) => change.type === 'position' && final.has(String(change.id))
        ? { ...change, position: final.get(String(change.id)) } : change);
    }
    const primary = positions.find((change) => drag.origins.has(String(change.id)));
    if (!primary) return changes;
    const origin = drag.origins.get(String(primary.id));
    const dx = primary.position.x - origin.x;
    const dy = primary.position.y - origin.y;
    let correctionX = 0, correctionY = 0;
    if (gridEnabled) {
      const logical = { x: drag.logicalBounds.x + dx, y: drag.logicalBounds.y + dy };
      const grid = snapPositionToGrid(logical);
      correctionX = grid.x - logical.x;
      correctionY = grid.y - logical.y;
    }
    if (smartGuidesEnabled && drag.guideGeometry) {
      const { movingBounds, targets, size } = drag.guideGeometry;
      // Pointer-derived bounds let the node leave a snap as the pointer moves farther away.
      const rawBounds = { ...movingBounds, x: movingBounds.x + dx, y: movingBounds.y + dy };
      const result = resolveSnapLines({ movingBounds: rawBounds, targets, viewport: getViewport(), size });
      if (result.snapped.x) correctionX = result.offset.x;
      if (result.snapped.y) correctionY = result.offset.y;
      setGuides(result.lines.length ? { document: ydoc, lines: result.lines } : null);
    }
    const corrected = new Map();
    for (const [id, start] of drag.origins) corrected.set(id, { x: start.x + dx + correctionX, y: start.y + dy + correctionY });
    drag.positions = corrected;
    return changes.map((change) => change.type === 'position' && change.position && corrected.has(String(change.id))
      ? { ...change, position: corrected.get(String(change.id)) } : change);
  }, [canUserMutate, getViewport, gridEnabled, smartGuidesEnabled, syncAllPositions, ydoc]);

  const endDrag = useCallback(() => {
    const drag = dragRef.current;
    dragRef.current = null;
    setGuides(null);
    if (!drag || drag.document !== ydoc) return null;
    return Array.from(drag.positions, ([id, position]) => ({ id, position }));
  }, [ydoc]);

  return {
    gridEnabled, changeGridEnabled, gridPulse, smartGuidesEnabled, changeSmartGuides,
    selectedCount, canArrange, arrange, onMenuOpen,
    beginDrag, adjustChanges, endDrag,
    layoutRun: { isAnimating: selectionAnimating, stopAnimation: stopSelectionAnimation },
    lines: canUserMutate && guides?.document === ydoc ? guides.lines : EMPTY_LINES,
  };
}
