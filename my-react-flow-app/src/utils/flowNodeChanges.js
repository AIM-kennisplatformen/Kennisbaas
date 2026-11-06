import { applyNodeChanges } from '@xyflow/react';

// React Flow clones records for select notifications even if the flag is
// already equal. Structural changes retain the library's own batch semantics.
export function applyFlowNodeChanges(changes, nodes) {
  if (!changes.some((change) => change.type === 'select')
    || changes.some((change) => change.type === 'add' || change.type === 'remove' || change.type === 'replace')) {
    return applyNodeChanges(changes, nodes);
  }
  const selection = new Map();
  for (const node of nodes) selection.set(node.id, Boolean(node.selected));
  const effective = [];
  for (const change of changes) {
    if (change.type === 'select' && selection.has(change.id)) {
      if (selection.get(change.id) === change.selected) continue;
      selection.set(change.id, change.selected);
    }
    effective.push(change);
  }
  return effective.length > 0 ? applyNodeChanges(effective, nodes) : nodes;
}

export function applyNodeSelection(nodes, selectedId = null) {
  let next = nodes;
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    const selected = node.id === selectedId;
    if (Boolean(node.selected) === selected) continue;
    if (next === nodes) next = nodes.slice();
    next[index] = { ...node, selected };
  }
  return next;
}

/** Select exactly the nodes in `selectedIds` (a Set), keeping unchanged nodes by reference. */
export function applyNodeSelectionSet(nodes, selectedIds) {
  let next = nodes;
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    const selected = selectedIds.has(String(node.id));
    if (Boolean(node.selected) === selected) continue;
    if (next === nodes) next = nodes.slice();
    next[index] = { ...node, selected };
  }
  return next;
}

// Rejected writes must restore the current document, not the drag-start snapshot.
export function restoreNodePositions(nodes, rejectedIds, entitiesMap) {
  let changed = false;
  const restored = [];
  for (const node of nodes) {
    if (!rejectedIds.has(String(node.id))) {
      restored.push(node);
      continue;
    }
    const entity = entitiesMap.get(String(node.id));
    if (!entity) {
      changed = true;
      continue;
    }
    const x = Number.isFinite(entity.position_x) ? entity.position_x : 0;
    const y = Number.isFinite(entity.position_y) ? entity.position_y : 0;
    if (!node.dragging && node.position.x === x && node.position.y === y) {
      restored.push(node);
      continue;
    }
    changed = true;
    restored.push({ ...node, position: { x, y }, dragging: false });
  }
  return changed ? restored : nodes;
}
