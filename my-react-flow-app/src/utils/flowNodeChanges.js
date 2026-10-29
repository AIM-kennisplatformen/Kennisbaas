// Native replacement for React Flow 12's `applyNodeChanges` (G6 port contract
// §4). Batch semantics follow React Flow: a `remove` or `replace` for an id
// discards every other change queued for that id (the last one wins), field
// changes apply in order to one copy per record, changes for unknown ids are
// ignored, and `add` items are inserted after everything else, at `index` when
// given. One deliberate difference: a record whose changes alter nothing keeps
// its identity, and the array keeps its identity when no record changed. React
// Flow copied a record for every notification (a redundant `select` included),
// so each pointer move re-rendered every card and fed new identities into the
// projection and geometry caches.

// Absent selection/drag/resize flags read as false, as every consumer does.
function sameFlag(left, right) {
  return Boolean(left) === Boolean(right);
}

function sameNodeState(left, right) {
  return sameFlag(left.selected, right.selected)
    && sameFlag(left.dragging, right.dragging)
    && sameFlag(left.resizing, right.resizing)
    && left.position?.x === right.position?.x
    && left.position?.y === right.position?.y
    && left.measured?.width === right.measured?.width
    && left.measured?.height === right.measured?.height
    && left.width === right.width
    && left.height === right.height;
}

// Mutates `draft`, a private copy; never the caller's record or its objects.
function applyChange(change, draft) {
  switch (change.type) {
    case 'select':
      draft.selected = change.selected;
      break;
    case 'position':
      if (change.position !== undefined) draft.position = change.position;
      if (change.dragging !== undefined) draft.dragging = change.dragging;
      break;
    case 'dimensions': {
      const { dimensions, setAttributes } = change;
      if (dimensions !== undefined) {
        draft.measured = { ...draft.measured, width: dimensions.width, height: dimensions.height };
        if (setAttributes === true || setAttributes === 'width') draft.width = dimensions.width;
        if (setAttributes === true || setAttributes === 'height') draft.height = dimensions.height;
      }
      if (typeof change.resizing === 'boolean') draft.resizing = change.resizing;
      break;
    }
    default:
      break;
  }
}

export function applyNodeChanges(changes, nodes) {
  if (changes.length === 0) return nodes;
  const changesById = new Map();
  const additions = [];
  for (const change of changes) {
    if (change.type === 'add') {
      additions.push(change);
    } else if (change.type === 'remove' || change.type === 'replace') {
      changesById.set(change.id, [change]);
    } else {
      const queued = changesById.get(change.id);
      if (queued) queued.push(change);
      else changesById.set(change.id, [change]);
    }
  }

  let changed = additions.length > 0;
  const updated = [];
  for (const node of nodes) {
    const queued = changesById.get(node.id);
    if (!queued) {
      updated.push(node);
      continue;
    }
    if (queued[0].type === 'remove') {
      changed = true;
      continue;
    }
    if (queued[0].type === 'replace') {
      changed = true;
      updated.push({ ...queued[0].item });
      continue;
    }
    const draft = { ...node };
    for (const change of queued) applyChange(change, draft);
    if (sameNodeState(draft, node)) {
      updated.push(node);
    } else {
      changed = true;
      updated.push(draft);
    }
  }
  if (!changed) return nodes;

  for (const change of additions) {
    if (change.index !== undefined) updated.splice(change.index, 0, { ...change.item });
    else updated.push({ ...change.item });
  }
  return updated;
}

// App's entry point for `onNodesChange`. With React Flow this wrapper dropped
// redundant `select` notifications before calling the library, because the
// library copied a record for each of them; `applyNodeChanges` above now keeps
// unchanged records itself, so redundant selections in any batch (structural
// ones included) leave the controlled array untouched.
export function applyFlowNodeChanges(changes, nodes) {
  return applyNodeChanges(changes, nodes);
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
