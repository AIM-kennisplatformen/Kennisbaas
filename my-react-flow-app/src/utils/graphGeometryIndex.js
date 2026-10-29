import { FLOW_NODE_HEIGHT, FLOW_NODE_WIDTH } from './flowLayoutGeometry';

const EMPTY_NODES = [];

// Each live record has one slot in each heap. Updates and removals repair that
// slot, so pointer movement cannot accumulate stale entries or require sorting.
class ExtremumHeap {
  constructor(field, slot, maximum = false) {
    this.field = field;
    this.slot = slot;
    this.maximum = maximum;
    this.entries = [];
  }

  before(a, b) {
    return this.maximum ? a[this.field] > b[this.field] : a[this.field] < b[this.field];
  }

  update(entry) {
    if (entry[this.slot] === undefined) {
      entry[this.slot] = this.entries.length;
      this.entries.push(entry);
    }
    this.repair(entry);
  }

  repair(entry) {
    let index = entry[this.slot];
    while (index > 0) {
      const parentIndex = Math.floor((index - 1) / 2);
      const parent = this.entries[parentIndex];
      if (!this.before(entry, parent)) break;
      this.entries[index] = parent;
      parent[this.slot] = index;
      index = parentIndex;
    }
    while (index * 2 + 1 < this.entries.length) {
      let childIndex = index * 2 + 1;
      const rightIndex = childIndex + 1;
      if (rightIndex < this.entries.length && this.before(this.entries[rightIndex], this.entries[childIndex])) {
        childIndex = rightIndex;
      }
      const child = this.entries[childIndex];
      if (!this.before(child, entry)) break;
      this.entries[index] = child;
      child[this.slot] = index;
      index = childIndex;
    }
    this.entries[index] = entry;
    entry[this.slot] = index;
  }

  remove(entry) {
    const index = entry[this.slot];
    const last = this.entries.pop();
    entry[this.slot] = undefined;
    if (index === this.entries.length) return;
    this.entries[index] = last;
    last[this.slot] = index;
    this.repair(last);
  }

  value() {
    return this.entries[0]?.[this.field];
  }
}

/**
 * Per-canvas bounds and multi-selection for immutable graph nodes with
 * unique IDs (`applyNodeChanges` copies a record instead of mutating it). Each new array needs one identity pass; only replaced records
 * read geometry/selection and repair extrema in O(log n). Membership changes
 * additionally sweep removed records. Memory stays proportional to live nodes.
 */
export function createGraphGeometryIndex() {
  const records = new Map();
  const heaps = [
    new ExtremumHeap('minX', 'minXSlot'),
    new ExtremumHeap('minY', 'minYSlot'),
    new ExtremumHeap('maxX', 'maxXSlot', true),
    new ExtremumHeap('maxY', 'maxYSlot', true),
  ];
  let previousNodes = null;
  let generation = 0;
  let selectedCount = 0;
  let snapshot = { bounds: { x: 0, y: 0, width: 0, height: 0 }, selectedCount: 0 };

  function updateRecord(record, node) {
    const selected = Boolean(node.selected);
    selectedCount += Number(selected) - Number(record.selected);
    record.selected = selected;
    record.node = node;
    if (node.hidden) {
      if (record.visible) {
        for (const heap of heaps) heap.remove(record);
      }
      record.visible = false;
      return;
    }

    // Keep the same measured/explicit/default and nonfinite semantics as
    // getNodesFlowBounds, including zero/negative dimensions and overflow.
    const x = Number(node.position?.x ?? 0);
    const y = Number(node.position?.y ?? 0);
    const width = Number(node.measured?.width ?? node.width ?? FLOW_NODE_WIDTH);
    const height = Number(node.measured?.height ?? node.height ?? FLOW_NODE_HEIGHT);
    const visible = Number.isFinite(x) && Number.isFinite(y)
      && Number.isFinite(width) && Number.isFinite(height);

    if (!visible) {
      if (record.visible) {
        for (const heap of heaps) heap.remove(record);
      }
    } else if (!record.visible || record.minX !== x || record.minY !== y
      || record.maxX !== x + width || record.maxY !== y + height) {
      record.minX = x;
      record.minY = y;
      record.maxX = x + width;
      record.maxY = y + height;
      for (const heap of heaps) heap.update(record);
    }
    record.visible = visible;
  }

  return {
    update(nodes) {
      const nextNodes = Array.isArray(nodes) ? nodes : EMPTY_NODES;
      if (nextNodes === previousNodes) return snapshot;
      previousNodes = nextNodes;
      generation += 1;
      const previousSize = records.size;
      let retainedCount = 0;

      for (const node of nextNodes) {
        if (!node) continue;
        let record = records.get(node.id);
        if (record) {
          retainedCount += 1;
        } else {
          record = { selected: false, visible: false };
          records.set(node.id, record);
        }
        record.generation = generation;
        if (record.node !== node) updateRecord(record, node);
      }

      if (retainedCount < previousSize) {
        for (const [id, record] of records) {
          if (record.generation === generation) continue;
          selectedCount -= Number(record.selected);
          if (record.visible) {
            for (const heap of heaps) heap.remove(record);
          }
          records.delete(id);
        }
      }

      const minX = heaps[0].value();
      const minY = heaps[1].value();
      const maxX = heaps[2].value();
      const maxY = heaps[3].value();
      const finite = Number.isFinite(minX) && Number.isFinite(minY)
        && Number.isFinite(maxX) && Number.isFinite(maxY);
      const x = finite ? minX : 0;
      const y = finite ? minY : 0;
      const width = finite ? maxX - minX : 0;
      const height = finite ? maxY - minY : 0;
      const previousBounds = snapshot.bounds;
      const bounds = previousBounds.x === x && previousBounds.y === y
        && previousBounds.width === width && previousBounds.height === height
        ? previousBounds : { x, y, width, height };
      if (bounds !== previousBounds || selectedCount !== snapshot.selectedCount) {
        snapshot = { bounds, selectedCount };
      }
      return snapshot;
    },
  };
}
