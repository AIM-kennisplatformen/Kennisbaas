import { applyAvsdfLayout, applyFcoseLayout } from './cytoscapeLayout';

export const GRAPH_GRID_SIZE = 12;
export const GRAPH_LAYOUT_GAP = 36;
export const GRID_COLUMN_OPTIONS = [1, 2, 3, 4, 5, 10, 15, 20];

const AUTOMATIC_LAYOUT_GAP = 24;
const MIN_GRID_SPACING_PX = 3;

export function gridFitsViewport(zoom) {
  return GRAPH_GRID_SIZE * zoom >= MIN_GRID_SPACING_PX;
}

export function snapPositionToGrid(position) {
  return {
    x: Math.round(position.x / GRAPH_GRID_SIZE) * GRAPH_GRID_SIZE,
    y: Math.round(position.y / GRAPH_GRID_SIZE) * GRAPH_GRID_SIZE,
  };
}

function dimension(measured, explicit, fallback) {
  for (const value of [measured, explicit]) {
    const number = Number(value);
    if (Number.isFinite(number) && number > 0) return number;
  }
  return fallback;
}

function compareIds(a, b) {
  const left = String(a.id);
  const right = String(b.id);
  return left < right ? -1 : left > right ? 1 : 0;
}

function algorithmPositions(nodes, edges, type) {
  if (type === 'fcose') return applyFcoseLayout(nodes, edges);

  // AVSDF uses centre coordinates and headless 1x1
  // dimensions. Reserve enough spacing for the real card footprints.
  let maximumDiagonal = 0;
  const centered = nodes.map((node) => {
    maximumDiagonal = Math.max(maximumDiagonal, Math.hypot(node.measured.width, node.measured.height));
    return {
      ...node,
      position: {
        x: node.position.x + node.measured.width / 2,
        y: node.position.y + node.measured.height / 2,
      },
    };
  });
  const positions = applyAvsdfLayout(centered, edges, { nodeSeparation: maximumDiagonal + AUTOMATIC_LAYOUT_GAP });
  for (const node of nodes) {
    const position = positions[node.id];
    if (!position) throw new Error(`Layout ${type} omitted node ${node.id}`);
    positions[node.id] = {
      x: position.x - node.measured.width / 2,
      y: position.y - node.measured.height / 2,
    };
  }
  return positions;
}

/** Arrange only the supplied logical node footprints; never mutate the nodes. */
export function arrangeSelectedNodes(nodes, edges, { type, columns = 2, gridEnabled = false }) {
  if (!['snap', 'row', 'grid', 'fcose', 'avsdf'].includes(type)) {
    throw new TypeError(`Unknown selection layout: ${type}`);
  }
  if (type === 'grid' && !GRID_COLUMN_OPTIONS.includes(columns)) {
    throw new RangeError(`Unsupported grid column count: ${columns}`);
  }
  if (nodes.length === 0) return [];
  if (type === 'snap') {
    return nodes.map(({ id, position }) => ({ id, position: snapPositionToGrid(position) }));
  }

  let anchorX = Infinity;
  let anchorY = Infinity;
  const sized = nodes.map((node) => {
    if (!Number.isFinite(node.position.x) || !Number.isFinite(node.position.y)) {
      throw new TypeError(`Node ${node.id} has a nonfinite position`);
    }
    anchorX = Math.min(anchorX, node.position.x);
    anchorY = Math.min(anchorY, node.position.y);
    return {
      ...node,
      measured: {
        width: dimension(node.measured?.width, node.width, 204),
        height: dimension(node.measured?.height, node.height, 120),
      },
    };
  });
  const positions = new Map();
  if (type === 'row' || type === 'grid') {
    const ordered = [...sized].sort(type === 'row'
      ? (a, b) => a.position.x - b.position.x || a.position.y - b.position.y || compareIds(a, b)
      : (a, b) => a.position.y - b.position.y || a.position.x - b.position.x || compareIds(a, b));
    if (type === 'grid') {
      const columnCount = Math.min(columns, ordered.length);
      const widths = Array(columnCount).fill(0);
      ordered.forEach((node, index) => {
        widths[index % columnCount] = Math.max(widths[index % columnCount], node.measured.width);
      });
      const xPositions = [anchorX];
      for (let column = 1; column < columnCount; column += 1) {
        xPositions[column] = xPositions[column - 1] + widths[column - 1] + GRAPH_LAYOUT_GAP;
      }
      let y = anchorY;
      let rowHeight = 0;
      ordered.forEach((node, index) => {
        if (index > 0 && index % columnCount === 0) {
          y += rowHeight + GRAPH_LAYOUT_GAP;
          rowHeight = 0;
        }
        positions.set(node.id, { x: xPositions[index % columnCount], y });
        rowHeight = Math.max(rowHeight, node.measured.height);
      });
    } else {
      let x = anchorX;
      for (const node of ordered) {
        positions.set(node.id, { x, y: anchorY });
        x += node.measured.width + GRAPH_LAYOUT_GAP;
      }
    }
  } else if (sized.length === 1) {
    positions.set(sized[0].id, { x: anchorX, y: anchorY });
  } else {
    const computed = algorithmPositions(sized, edges, type);
    let left = Infinity;
    let top = Infinity;
    for (const node of sized) {
      const position = computed[node.id];
      if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) {
        throw new Error(`Layout ${type} returned a nonfinite position for ${node.id}`);
      }
      left = Math.min(left, position.x);
      top = Math.min(top, position.y);
    }
    for (const node of sized) {
      positions.set(node.id, {
        x: anchorX + computed[node.id].x - left,
        y: anchorY + computed[node.id].y - top,
      });
    }
  }
  return nodes.map(({ id }) => ({
    id,
    position: gridEnabled ? snapPositionToGrid(positions.get(id)) : positions.get(id),
  }));
}
