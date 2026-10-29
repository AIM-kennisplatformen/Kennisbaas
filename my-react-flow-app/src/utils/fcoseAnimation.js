function dimension(node, name, fallback) {
  const measured = Number(node.measured?.[name]);
  if (Number.isFinite(measured) && measured > 0) return measured;
  const explicit = Number(node[name]);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const data = Number(node.data?.[name]);
  return Number.isFinite(data) && data > 0 ? data : fallback;
}

function samePosition(left, right) {
  return left?.x === right?.x && left?.y === right?.y;
}

// The graph api lands a requested viewport within ±0.5 px and ±0.001 zoom
// (G6 port contract §7), so "the canvas still shows our last frame" cannot be
// exact float equality. A user pan or zoom moves far more than that.
const VIEWPORT_PIXEL_TOLERANCE = 0.5;
const VIEWPORT_ZOOM_TOLERANCE = 0.001;

function sameViewport(left, right) {
  return Math.abs(left.x - right.x) <= VIEWPORT_PIXEL_TOLERANCE
    && Math.abs(left.y - right.y) <= VIEWPORT_PIXEL_TOLERANCE
    && Math.abs(left.zoom - right.zoom) <= VIEWPORT_ZOOM_TOLERANCE;
}

function edgeEndpoints(edge) {
  return [String(edge.source_concept_uuid ?? edge.source), String(edge.target_concept_uuid ?? edge.target)];
}

/** One local fCoSE interpolation; shared coordinates are written only after commit. */
export function createFcoseAnimation({
  getGraph, getDocument, ydoc, setNodes, getViewport, setViewport,
  syncAllPositions, options, onFinish, onFinalFrame,
}) {
  const { nodes, edges } = getGraph();
  const source = options.source ?? 'fcose';
  const records = new Map(nodes.map((node) => [String(node.id), {
    id: node.id,
    start: { ...node.position },
    width: dimension(node, 'width', 200),
    height: dimension(node, 'height', 120),
    schemaKey: node.data?.subtitleSchemaKey,
    measurementKey: node.data?.subtitleMeasurementKey,
    requestKey: node.data?.subtitleMeasurementRequestKey,
  }]));
  const topology = new Map(edges.map((edge) => [String(edge.id), edgeEndpoints(edge)]));
  const entitiesMap = ydoc?.getMap('entities');
  const edgesMap = ydoc?.getMap('edges');
  const entityIds = ydoc?.getArray('entityIds');
  const authoritativePositions = new Map(Array.from(entitiesMap ?? [], ([id, entity]) => [String(id), {
    x: entity.position_x, y: entity.position_y,
  }]));
  const authoritativeEdges = new Map(Array.from(edgesMap ?? [], ([id, edge]) => [String(id), edgeEndpoints(edge)]));
  const authoritativeIds = new Set(entityIds?.toArray().map(String));
  const expectedNodeIds = options.expectedNodeIds ? new Set(options.expectedNodeIds.map(String)) : authoritativeIds;
  const initialViewport = getViewport();
  let lastViewport = initialViewport;
  let lastPositions = new Map(Array.from(records, ([id, record]) => [id, record.start]));
  let previousPositions = lastPositions;
  let targetPositions;
  let targetViewport;
  let frame = null;
  let status = 'running';
  let finalPending = false;
  let subscribed = false;
  let startTime;

  function graphReason(currentNodes, currentEdges) {
    if (getDocument() !== ydoc || ydoc?.isDestroyed) return 'document-changed';
    if (options.isCurrent && !options.isCurrent()) return 'superseded';
    if (ydoc && !targetPositions) {
      if (records.size !== expectedNodeIds.size) return 'topology-changed';
      for (const [id, record] of records) {
        if (!expectedNodeIds.has(id) || !authoritativeIds.has(id) || !authoritativePositions.has(id)) return 'topology-changed';
        if (!samePosition(record.start, authoritativePositions.get(id))) return 'coordinates-changed';
      }
      let edgeCount = 0;
      for (const [id, endpoints] of authoritativeEdges) {
        if (!expectedNodeIds.has(endpoints[0]) || !expectedNodeIds.has(endpoints[1])) continue;
        const projected = topology.get(id);
        if (!projected || projected[0] !== endpoints[0] || projected[1] !== endpoints[1]) return 'topology-changed';
        edgeCount += 1;
      }
      if (edgeCount !== topology.size) return 'topology-changed';
    }
    if (currentNodes.length !== records.size || currentEdges.length !== topology.size) return 'topology-changed';
    for (const node of currentNodes) {
      const id = String(node.id);
      const record = records.get(id);
      if (!record) return 'topology-changed';
      if (node.dragging) return 'dragging';
      if (dimension(node, 'width', 200) !== record.width || dimension(node, 'height', 120) !== record.height
        || node.data?.subtitleSchemaKey !== record.schemaKey
        || node.data?.subtitleMeasurementKey !== record.measurementKey
        || node.data?.subtitleMeasurementRequestKey !== record.requestKey) return 'measurement-changed';
      if (!samePosition(node.position, lastPositions.get(id)) && !samePosition(node.position, previousPositions.get(id))) return 'coordinates-changed';
    }
    for (const edge of currentEdges) {
      const endpoints = topology.get(String(edge.id));
      if (!endpoints || String(edge.source) !== endpoints[0] || String(edge.target) !== endpoints[1]) return 'topology-changed';
    }
    return null;
  }

  function detach() {
    if (!subscribed) return;
    entitiesMap.unobserve(observeEntities);
    edgesMap.unobserve(observeEdges);
    entityIds.unobserve(observeIds);
    subscribed = false;
  }

  function restore(currentNodes) {
    const currentEntities = getDocument()?.getMap('entities');
    let changed = false;
    const restored = currentNodes.map((node) => {
      const id = String(node.id);
      const record = records.get(id);
      if (!record || node.dragging || (!samePosition(node.position, lastPositions.get(id))
        && !samePosition(node.position, previousPositions.get(id)))) return node;
      const entity = currentEntities?.get(id);
      const hasNewCoordinates = entity && (getDocument() !== ydoc
        || entity.position_x !== record.start.x || entity.position_y !== record.start.y);
      const position = hasNewCoordinates && Number.isFinite(entity.position_x) && Number.isFinite(entity.position_y)
        ? { x: entity.position_x, y: entity.position_y } : record.start;
      if (samePosition(node.position, position)) return node;
      changed = true;
      return { ...node, position };
    });
    return changed ? restored : currentNodes;
  }

  function cancel(reason = 'stopped', restorePresentation = true) {
    if (status !== 'running') return;
    status = 'cancelled';
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    detach();
    if (restorePresentation) {
      setNodes(restore);
      if (sameViewport(getViewport(), lastViewport)) setViewport(initialViewport, { duration: 0 });
    }
    onFinish();
    options.onCancel?.({ source, reason });
  }

  function observeEntities(event) {
    for (const id of event.keysChanged) {
      const entity = entitiesMap.get(id);
      const baseline = authoritativePositions.get(String(id));
      if (!entity || !baseline || entity.position_x !== baseline.x || entity.position_y !== baseline.y) {
        cancel(entity && baseline ? 'coordinates-changed' : 'topology-changed');
        return;
      }
    }
  }

  function observeEdges(event) {
    for (const id of event.keysChanged) {
      const edge = edgesMap.get(id);
      const baseline = authoritativeEdges.get(String(id));
      const endpoints = edge && edgeEndpoints(edge);
      if (!baseline || !endpoints || endpoints[0] !== baseline[0] || endpoints[1] !== baseline[1]) {
        cancel('topology-changed');
        return;
      }
    }
  }

  function observeIds() {
    const current = new Set(entityIds.toArray().map(String));
    if (current.size !== authoritativeIds.size || Array.from(current).some((id) => !authoritativeIds.has(id))) cancel('topology-changed');
  }

  function check() {
    if (status !== 'running') return false;
    const current = getGraph();
    const reason = graphReason(current.nodes, current.edges);
    if (reason) {
      cancel(reason);
      return false;
    }
    return true;
  }

  function afterCommit() {
    if (!check() || !finalPending) return;
    if (!getGraph().nodes.every((node) => samePosition(node.position, targetPositions.get(String(node.id))))) return;
    // Ignore our own final transaction, but not changes received before it.
    detach();
    const finalPositions = Array.from(records, ([id, record]) => ({ id: record.id, position: targetPositions.get(id) }));
    const written = syncAllPositions(finalPositions);
    const sharedMatches = !entitiesMap || finalPositions.every(({ id, position }) => {
      const entity = entitiesMap.get(String(id));
      return entity?.position_x === position.x && entity?.position_y === position.y;
    });
    if (written === false || !sharedMatches) {
      cancel('publication-blocked');
      return;
    }
    status = 'complete';
    onFinish();
    options.onComplete?.({ finalPositions, source });
  }

  function animate(reducedMotion = false) {
    frame = null;
    if (!check()) return;
    const progress = reducedMotion ? 1 : Math.min((Date.now() - startTime) / 1000, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    let maxRemainingMovement = 0;
    for (const [id, record] of records) {
      const target = targetPositions.get(id);
      maxRemainingMovement = Math.max(maxRemainingMovement,
        Math.abs((target.x - record.start.x) * (1 - eased)),
        Math.abs((target.y - record.start.y) * (1 - eased)));
    }
    const complete = progress === 1 || maxRemainingMovement < 0.5;
    const before = lastPositions;
    const next = new Map();
    records.forEach((record, id) => {
      const target = targetPositions.get(id);
      next.set(id, complete ? target : {
        x: record.start.x + (target.x - record.start.x) * eased,
        y: record.start.y + (target.y - record.start.y) * eased,
      });
    });
    previousPositions = before;
    lastPositions = next;
    // This updater may be replayed or consume newer state than the last render.
    // It has no side effects and never changes a node we no longer own.
    setNodes((currentNodes) => {
      if (status === 'cancelled' || graphReason(currentNodes, getGraph().edges)) return currentNodes;
      return currentNodes.map((node) => {
        const position = next.get(String(node.id));
        return samePosition(node.position, position) ? node : { ...node, position };
      });
    });
    lastViewport = complete ? targetViewport : {
      x: initialViewport.x + (targetViewport.x - initialViewport.x) * eased,
      y: initialViewport.y + (targetViewport.y - initialViewport.y) * eased,
      zoom: initialViewport.zoom + (targetViewport.zoom - initialViewport.zoom) * eased,
    };
    setViewport(lastViewport, { duration: 0 });
    if (complete) {
      finalPending = true;
      onFinalFrame();
    } else {
      frame = requestAnimationFrame(() => animate());
    }
  }

  function start(positions, viewport, reducedMotion) {
    if (!check()) return;
    targetPositions = new Map(Array.from(records, ([id, record]) => [id, positions[id] ?? record.start]));
    targetViewport = viewport;
    startTime = Date.now();
    if (ydoc) {
      entitiesMap.observe(observeEntities);
      edgesMap.observe(observeEdges);
      entityIds.observe(observeIds);
      subscribed = true;
    }
    if (reducedMotion) animate(true);
    else frame = requestAnimationFrame(() => animate());
  }

  return { check, start, afterCommit, cancel, restore };
}
