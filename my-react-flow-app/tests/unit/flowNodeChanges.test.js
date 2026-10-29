import { describe, expect, it } from 'vitest';
import { applyFlowNodeChanges, applyNodeChanges } from '../../src/utils/flowNodeChanges';

// Native replacement for React Flow 12's `applyNodeChanges` (G6 port contract
// §4). Effective changes produce the same values React Flow produced; changes
// that alter nothing keep the record and the array reference, so a controlled
// `setNodes` bails out instead of re-rendering every card.

function node(id, fields = {}) {
  return { id, type: 'custom', position: { x: 0, y: 0 }, selected: false, data: { label: id }, ...fields };
}

function frozen(nodes) {
  for (const item of nodes) {
    Object.freeze(item.position);
    if (item.measured) Object.freeze(item.measured);
    Object.freeze(item);
  }
  return Object.freeze(nodes);
}

describe('applyNodeChanges: position', () => {
  it('sets the position and the dragging flag carried by the change, retaining unrelated records', () => {
    const a = node('a'), b = node('b', { position: { x: 5, y: 5 } });
    const nodes = frozen([a, b]);
    const position = { x: 40, y: -60 };
    const next = applyNodeChanges([{ type: 'position', id: 'a', position, dragging: true }], nodes);
    expect(next).not.toBe(nodes);
    expect(next[0]).toEqual({ ...a, position: { x: 40, y: -60 }, dragging: true });
    expect(next[0].position).toBe(position);
    expect(next[0].data).toBe(a.data);
    expect(next[1]).toBe(b);
  });

  it.each([
    ['without a dragging flag keeps the current flag', { position: { x: 1, y: 2 } }, { position: { x: 1, y: 2 }, dragging: true }],
    ['with only a dragging flag keeps the position', { dragging: false }, { position: { x: 0, y: 0 }, dragging: false }],
    ['ending a drag on the last pointer position clears only the flag', { position: { x: 0, y: 0 }, dragging: false }, { position: { x: 0, y: 0 }, dragging: false }],
  ])('a change %s', (_name, change, expected) => {
    const a = node('a', { dragging: true });
    const next = applyNodeChanges([{ type: 'position', id: 'a', ...change }], frozen([a]));
    expect(next[0]).toMatchObject(expected);
  });

  it.each([
    ['an equal position', { position: { x: 0, y: 0 } }],
    ['an equal position and dragging flag', { position: { x: 0, y: 0 }, dragging: false }],
    ['an absent dragging flag reported as false', { dragging: false }],
    ['no position and no flag', {}],
  ])('keeps the array for %s', (_name, change) => {
    const nodes = frozen([node('a'), node('b')]);
    expect(applyNodeChanges([{ type: 'position', id: 'a', ...change }], nodes)).toBe(nodes);
  });

  it('applies sequential moves of one record into a single copy and keeps the array when they return to the start', () => {
    const nodes = frozen([node('a'), node('b')]);
    const moved = applyNodeChanges([
      { type: 'position', id: 'a', position: { x: 10, y: 10 }, dragging: true },
      { type: 'position', id: 'a', position: { x: 20, y: 30 }, dragging: true },
    ], nodes);
    expect(moved[0]).toMatchObject({ position: { x: 20, y: 30 }, dragging: true });
    expect(applyNodeChanges([
      { type: 'position', id: 'a', position: { x: 10, y: 10 }, dragging: true },
      { type: 'position', id: 'a', position: { x: 0, y: 0 }, dragging: false },
    ], nodes)).toBe(nodes);
  });
});

describe('applyNodeChanges: select', () => {
  it('sets a changed selection flag and keeps every other record', () => {
    const a = node('a'), b = node('b', { selected: true });
    const nodes = frozen([a, b]);
    const next = applyNodeChanges([{ type: 'select', id: 'a', selected: true }, { type: 'select', id: 'b', selected: false }], nodes);
    expect(next.map((item) => item.selected)).toEqual([true, false]);
    expect(next[0].data).toBe(a.data);
    expect(next[0].position).toBe(a.position);
  });

  it.each([
    ['an equal true flag', { selected: true }, true],
    ['an equal false flag', { selected: false }, false],
    ['an absent flag reported as false', {}, false],
  ])('keeps the record and the array for %s', (_name, fields, selected) => {
    const nodes = frozen([node('a', { selected: undefined, ...fields }), node('b')]);
    expect(applyNodeChanges([{ type: 'select', id: 'a', selected }], nodes)).toBe(nodes);
  });

  it('keeps the array when a batch toggles a record and toggles it back', () => {
    const nodes = frozen([node('a', { selected: true })]);
    expect(applyNodeChanges([
      { type: 'select', id: 'a', selected: false },
      { type: 'select', id: 'a', selected: true },
    ], nodes)).toBe(nodes);
  });
});

describe('applyNodeChanges: dimensions', () => {
  it('stores measured dimensions without mutating the previous measurement', () => {
    const measured = { width: 160, height: 80 };
    const a = node('a', { measured });
    const next = applyNodeChanges([{ type: 'dimensions', id: 'a', dimensions: { width: 200, height: 95 } }], frozen([a]));
    expect(next[0].measured).toEqual({ width: 200, height: 95 });
    expect(next[0].measured).not.toBe(measured);
    expect(measured).toEqual({ width: 160, height: 80 });
    expect(next[0]).not.toHaveProperty('width');
    expect(next[0]).not.toHaveProperty('height');
  });

  it('measures a record that had no measurement yet', () => {
    const next = applyNodeChanges([{ type: 'dimensions', id: 'a', dimensions: { width: 210, height: 64 } }], frozen([node('a')]));
    expect(next[0].measured).toEqual({ width: 210, height: 64 });
  });

  it('keeps the array when the reported dimensions equal the stored measurement', () => {
    const nodes = frozen([node('a', { measured: { width: 200, height: 95 } })]);
    expect(applyNodeChanges([{ type: 'dimensions', id: 'a', dimensions: { width: 200, height: 95 } }], nodes)).toBe(nodes);
  });

  it.each([
    [true, { width: 300, height: 120 }],
    ['width', { width: 300, height: undefined }],
    ['height', { width: undefined, height: 120 }],
  ])('copies the dimensions to explicit attributes for setAttributes=%s', (setAttributes, expected) => {
    const next = applyNodeChanges([
      { type: 'dimensions', id: 'a', dimensions: { width: 300, height: 120 }, setAttributes },
    ], frozen([node('a')]));
    expect({ width: next[0].width, height: next[0].height }).toEqual(expected);
    expect(next[0].measured).toEqual({ width: 300, height: 120 });
  });

  it('sets a boolean resizing flag and ignores a non-boolean one', () => {
    const nodes = frozen([node('a', { measured: { width: 10, height: 10 } })]);
    const resizing = applyNodeChanges([{ type: 'dimensions', id: 'a', resizing: true }], nodes);
    expect(resizing[0]).toMatchObject({ resizing: true, measured: { width: 10, height: 10 } });
    expect(applyNodeChanges([{ type: 'dimensions', id: 'a', resizing: 'yes' }], nodes)).toBe(nodes);
  });
});

describe('applyNodeChanges: remove, add and replace', () => {
  it('removes a record and keeps the rest in order', () => {
    const a = node('a'), b = node('b'), c = node('c');
    const next = applyNodeChanges([{ type: 'remove', id: 'b' }], frozen([a, b, c]));
    expect(next).toEqual([a, c]);
    expect(next[0]).toBe(a);
    expect(next[1]).toBe(c);
  });

  it('lets a removal win over every other change for the same record, queued before or after it', () => {
    const nodes = frozen([node('a'), node('b')]);
    const next = applyNodeChanges([
      { type: 'select', id: 'a', selected: true },
      { type: 'remove', id: 'a' },
      { type: 'position', id: 'a', position: { x: 9, y: 9 } },
    ], nodes);
    expect(next.map((item) => item.id)).toEqual(['b']);
    expect(next[0]).toBe(nodes[1]);
  });

  it('appends a copy of an added record after applying the other changes', () => {
    const item = node('c', { position: { x: 3, y: 4 } });
    const nodes = frozen([node('a'), node('b')]);
    const next = applyNodeChanges([{ type: 'add', item }, { type: 'remove', id: 'a' }], nodes);
    expect(next.map((entry) => entry.id)).toEqual(['b', 'c']);
    expect(next[1]).toEqual(item);
    expect(next[1]).not.toBe(item);
    expect(next[0]).toBe(nodes[1]);
  });

  it('inserts an added record at its index in the updated array', () => {
    const nodes = frozen([node('a'), node('b'), node('c')]);
    const next = applyNodeChanges([
      { type: 'remove', id: 'a' },
      { type: 'add', item: node('x'), index: 1 },
      { type: 'add', item: node('y') },
    ], nodes);
    expect(next.map((entry) => entry.id)).toEqual(['b', 'x', 'c', 'y']);
  });

  it('replaces a record by id with a copy of the item and keeps the others', () => {
    const a = node('a'), b = node('b');
    const replacement = node('a', { data: { label: 'Replacement' } });
    const next = applyNodeChanges([{ type: 'replace', id: 'a', item: replacement }], frozen([a, b]));
    expect(next[0]).toEqual(replacement);
    expect(next[0]).not.toBe(replacement);
    expect(next[1]).toBe(b);
  });

  it('applies only the last replacement and ignores later field changes for that record', () => {
    const first = node('a', { data: { label: 'First' } });
    const second = node('a', { data: { label: 'Second' } });
    const next = applyNodeChanges([
      { type: 'replace', id: 'a', item: first },
      { type: 'replace', id: 'a', item: second },
      { type: 'select', id: 'a', selected: true },
    ], frozen([node('a')]));
    expect(next).toEqual([second]);
  });
});

describe('applyNodeChanges: batches and identity', () => {
  it('keeps the array for an empty batch and for changes to unknown ids', () => {
    const nodes = frozen([node('a'), node('b')]);
    expect(applyNodeChanges([], nodes)).toBe(nodes);
    expect(applyNodeChanges([
      { type: 'position', id: 'missing', position: { x: 1, y: 1 }, dragging: true },
      { type: 'select', id: 'missing', selected: true },
      { type: 'dimensions', id: 'missing', dimensions: { width: 1, height: 1 } },
      { type: 'remove', id: 'missing' },
      { type: 'replace', id: 'missing', item: node('missing') },
    ], nodes)).toBe(nodes);
  });

  it('merges several changes for one record into one copy and applies a mixed batch per record', () => {
    const a = node('a'), b = node('b', { selected: true }), c = node('c'), d = node('d'), e = node('e');
    const nodes = frozen([a, b, c, d, e]);
    const next = applyNodeChanges([
      { type: 'position', id: 'a', position: { x: 7, y: 8 }, dragging: true },
      { type: 'select', id: 'a', selected: true },
      { type: 'dimensions', id: 'a', dimensions: { width: 220, height: 90 } },
      { type: 'select', id: 'b', selected: false },
      { type: 'select', id: 'c', selected: false },
      { type: 'remove', id: 'd' },
      { type: 'add', item: node('f') },
    ], nodes);
    expect(next.map((item) => item.id)).toEqual(['a', 'b', 'c', 'e', 'f']);
    expect(next[0]).toEqual({ ...a, position: { x: 7, y: 8 }, dragging: true, selected: true, measured: { width: 220, height: 90 } });
    expect(next[1]).toEqual({ ...b, selected: false });
    expect(next[2]).toBe(c);
    expect(next[3]).toBe(e);
  });

  it('applies changes to every record that shares an id, like React Flow', () => {
    const nodes = frozen([node('a'), node('a', { position: { x: 1, y: 1 } })]);
    const next = applyNodeChanges([{ type: 'select', id: 'a', selected: true }], nodes);
    expect(next.map((item) => item.selected)).toEqual([true, true]);
  });
});

describe('applyFlowNodeChanges: controlled-array guarantees for App', () => {
  it('returns the controlled array for redundant selection notifications', () => {
    const nodes = frozen([node('a'), node('b', { selected: true })]);
    expect(applyFlowNodeChanges([
      { type: 'select', id: 'a', selected: false },
      { type: 'select', id: 'b', selected: true },
    ], nodes)).toBe(nodes);
  });

  it('does not copy records whose selection notification is redundant inside a structural batch', () => {
    const a = node('a'), b = node('b', { selected: true }), c = node('c');
    const next = applyFlowNodeChanges([
      { type: 'select', id: 'a', selected: false },
      { type: 'select', id: 'b', selected: true },
      { type: 'remove', id: 'c' },
    ], frozen([a, b, c]));
    expect(next).toEqual([a, b]);
    expect(next[0]).toBe(a);
    expect(next[1]).toBe(b);
  });

  it('applies real transitions and positions while skipping unrelated records', () => {
    const a = node('a'), b = node('b', { selected: true }), c = node('c');
    const next = applyFlowNodeChanges([
      { type: 'select', id: 'a', selected: false },
      { type: 'position', id: 'a', position: { x: 40, y: 60 }, dragging: true },
      { type: 'select', id: 'b', selected: false },
    ], frozen([a, b, c]));
    expect(next[0]).toMatchObject({ position: { x: 40, y: 60 }, dragging: true, selected: false });
    expect(next[1].selected).toBe(false);
    expect(next[2]).toBe(c);
  });
});
