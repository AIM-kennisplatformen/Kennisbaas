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
