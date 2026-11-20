const SNAP_PIXELS = 6;
const PARALLEL_PIXELS = 5;
const MAX_GUIDE_DISTANCE_FRACTION = 0.67;

function validBounds(bounds) {
  return bounds != null
    && Number.isFinite(bounds.x) && Number.isFinite(bounds.y)
    && Number.isFinite(bounds.width) && bounds.width > 0
    && Number.isFinite(bounds.height) && bounds.height > 0
    && Number.isFinite(bounds.x + bounds.width)
    && Number.isFinite(bounds.y + bounds.height);
}

function intervalGap(start, end, otherStart, otherEnd) {
  return Math.max(0, otherStart - end, start - otherEnd);
}

function compareSourceIds(a, b) {
  const left = String(a.source.id);
  const right = String(b.source.id);
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareAttraction(a, b) {
  return Math.abs(a.delta) - Math.abs(b.delta)
    || a.distance - b.distance
    || compareSourceIds(a, b)
    || a.coordinate - b.coordinate;
}

function addCandidates(candidates, axis, moving, source, distance, zoom) {
  const dimension = axis === 'x' ? 'width' : 'height';
  const movingBorders = [moving[axis], moving[axis] + moving[dimension]];
  const sourceBorders = [source[axis], source[axis] + source[dimension]];
  for (const coordinate of sourceBorders) {
    for (const border of movingBorders) {
      const delta = coordinate - border;
      if (Math.abs(delta) * zoom <= SNAP_PIXELS) {
        candidates.push({ axis, coordinate, delta, distance, source });
      }
    }
  }
  const coordinate = source[axis] + source[dimension] / 2;
  const delta = coordinate - moving[axis] - moving[dimension] / 2;
  if (Math.abs(delta) * zoom <= SNAP_PIXELS) {
    candidates.push({ axis, coordinate, delta, distance, source });
  }
}

function survivingCandidates(candidates, zoom) {
  // Source proximity along a guide decides which near-parallel guide survives,
  // even when that source's perpendicular alignment is a little less exact.
  candidates.sort((a, b) => a.distance - b.distance || compareAttraction(a, b));
  const surviving = [];
  for (const candidate of candidates) {
    if (!surviving.some((other) => Math.abs(candidate.coordinate - other.coordinate) * zoom < PARALLEL_PIXELS)) {
      surviving.push(candidate);
    }
  }
  return surviving;
}

/**
 * Resolve raw visible selection bounds against visible source borders and centres.
 * Coordinates and output segments are flow-space; every tolerance is screen-space.
 * `snapped` distinguishes an exact match from an axis with no attraction.
 */
export function resolveSnapLines({ movingBounds, targets, viewport, size }) {
  const result = { offset: { x: 0, y: 0 }, snapped: { x: false, y: false }, lines: [] };
  if (!validBounds(movingBounds)
    || !Number.isFinite(viewport?.x) || !Number.isFinite(viewport?.y)
    || !Number.isFinite(viewport?.zoom) || viewport.zoom <= 0
    || !Number.isFinite(size?.width) || size.width <= 0
    || !Number.isFinite(size?.height) || size.height <= 0) return result;

  const { zoom } = viewport;
  const visible = {
    left: -viewport.x / zoom,
    top: -viewport.y / zoom,
    right: (size.width - viewport.x) / zoom,
    bottom: (size.height - viewport.y) / zoom,
  };
  const candidates = { x: [], y: [] };
  for (const source of targets) {
    if (!validBounds(source)
      || source.x + source.width <= visible.left || source.x >= visible.right
      || source.y + source.height <= visible.top || source.y >= visible.bottom) continue;

    const verticalDistance = intervalGap(movingBounds.y, movingBounds.y + movingBounds.height, source.y, source.y + source.height);
    if (verticalDistance * zoom <= size.height * MAX_GUIDE_DISTANCE_FRACTION) {
      addCandidates(candidates.x, 'x', movingBounds, source, verticalDistance, zoom);
    }
    const horizontalDistance = intervalGap(movingBounds.x, movingBounds.x + movingBounds.width, source.x, source.x + source.width);
    if (horizontalDistance * zoom <= size.width * MAX_GUIDE_DISTANCE_FRACTION) {
      addCandidates(candidates.y, 'y', movingBounds, source, horizontalDistance, zoom);
    }
  }

  const surviving = {};
  for (const axis of ['x', 'y']) {
    surviving[axis] = survivingCandidates(candidates[axis], zoom);
    let closest;
    for (const candidate of surviving[axis]) {
      if (!closest || compareAttraction(candidate, closest) < 0) closest = candidate;
    }
    if (closest) {
      result.offset[axis] = closest.delta;
      result.snapped[axis] = true;
    }
  }

  for (const axis of ['x', 'y']) {
    const alongAxis = axis === 'x' ? 'y' : 'x';
    const dimension = axis === 'x' ? 'height' : 'width';
    const start = movingBounds[alongAxis] + result.offset[alongAxis];
    const end = start + movingBounds[dimension];
    surviving[axis].sort((a, b) => a.coordinate - b.coordinate || compareSourceIds(a, b));
    for (const candidate of surviving[axis]) {
      result.lines.push({
        axis,
        coordinate: candidate.coordinate,
        from: Math.min(start, candidate.source[alongAxis]),
        to: Math.max(end, candidate.source[alongAxis] + candidate.source[dimension]),
        sourceId: candidate.source.id,
      });
    }
  }
  return result;
}
