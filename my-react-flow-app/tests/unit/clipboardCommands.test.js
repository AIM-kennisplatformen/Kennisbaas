import { describe, expect, it, vi } from 'vitest';

import { contextMenuTargetIds, resolveTargetNodeIds } from '../../src/commands/targeting';
import {
  copyNodesCommand,
  cutNodesCommand,
  duplicateNodesCommand,
  pasteNodesCommand,
  selectAllNodesCommand,
} from '../../src/commands/clipboardCommands';
import { deleteNodeCommand } from '../../src/commands/nodeCommands';

function context(overrides = {}) {
  return {
    selectedNode: null,
    selectedNodeIds: [],
    nodes: [],
    canMutate: true,
    clipboard: {
      copy: vi.fn(),
      cut: vi.fn(),
      duplicate: vi.fn(),
      pasteFromMemory: vi.fn(),
      canPaste: vi.fn(() => true),
    },
    yjs: { deleteEntities: vi.fn(() => true) },
    ui: { clearCcn: vi.fn() },
    flow: { setNodes: vi.fn() },
    ...overrides,
  };
}

describe('resolveTargetNodeIds', () => {
  it.each([
    ['explicit ids from the context menu', { nodeIds: ['b', 'c'] }, { selectedNodeIds: ['a'] }, ['b', 'c']],
    ['one explicit id', { nodeId: 'b' }, { selectedNodeIds: ['a'] }, ['b']],
    ['the selection', undefined, { selectedNodeIds: ['a', 'b'], selectedNode: { id: 'c' } }, ['a', 'b']],
    ['the focused concept without a selection', undefined, { selectedNode: { id: 'c' } }, ['c']],
    ['nothing', undefined, {}, []],
  ])('targets %s', (_name, args, overrides, expected) => {
    expect(resolveTargetNodeIds(context(overrides), args)).toEqual(expected);
  });
});

describe('contextMenuTargetIds', () => {
  it('targets the whole selection when the right-clicked concept is part of it', () => {
    expect(contextMenuTargetIds('b', ['a', 'b'])).toEqual(['a', 'b']);
  });

  it('targets only the right-clicked concept when it is not selected', () => {
    expect(contextMenuTargetIds('c', ['a', 'b'])).toEqual(['c']);
  });
});

describe('clipboard commands', () => {
  it('copies the resolved targets', () => {
    const ctx = context({ selectedNodeIds: ['a', 'b'] });
    copyNodesCommand.execute(ctx, { via: 'menu' });
    expect(ctx.clipboard.copy).toHaveBeenCalledWith(['a', 'b'], { via: 'menu' });
  });

  it('allows copying while editing is paused but not cutting, duplicating or pasting', () => {
    const ctx = context({ selectedNodeIds: ['a'], canMutate: false });
    expect(copyNodesCommand.canExecute(ctx)).toBe(true);
    expect(cutNodesCommand.canExecute(ctx)).toBe(false);
    expect(duplicateNodesCommand.canExecute(ctx)).toBe(false);
    expect(pasteNodesCommand.canExecute(ctx)).toBe(false);
  });

  it('needs a target to copy, cut or duplicate', () => {
    const ctx = context();
    expect(copyNodesCommand.canExecute(ctx)).toBe(false);
    expect(cutNodesCommand.canExecute(ctx)).toBe(false);
    expect(duplicateNodesCommand.canExecute(ctx)).toBe(false);
  });

  it('cuts and duplicates the menu targets', () => {
    const ctx = context();
    cutNodesCommand.execute(ctx, { nodeIds: ['x', 'y'], via: 'menu' });
    duplicateNodesCommand.execute(ctx, { nodeIds: ['x'] });
    expect(ctx.clipboard.cut).toHaveBeenCalledWith(['x', 'y'], { via: 'menu' });
    expect(ctx.clipboard.duplicate).toHaveBeenCalledWith(['x']);
  });

  it('pastes the in-memory clipboard at the requested point only when there is one', () => {
    const ctx = context();
    pasteNodesCommand.execute(ctx, { flowPosition: { x: 4, y: 5 } });
    expect(ctx.clipboard.pasteFromMemory).toHaveBeenCalledWith({ x: 4, y: 5 });
    ctx.clipboard.canPaste.mockReturnValue(false);
    expect(pasteNodesCommand.canExecute(ctx)).toBe(false);
  });

  it('selects every rendered concept', () => {
    const ctx = context({ nodes: [{ id: 'a' }, { id: 'b', selected: true }] });
    selectAllNodesCommand.execute(ctx);
    const updater = ctx.flow.setNodes.mock.calls[0][0];
    expect(updater(ctx.nodes).map(({ selected }) => selected)).toEqual([true, true]);
  });
});

describe('deleteNodeCommand targeting', () => {
  it('deletes every menu target and clears the focused concept when it is among them', () => {
    const ctx = context({ selectedNode: { id: 'b' } });
    deleteNodeCommand.execute(ctx, { nodeIds: ['a', 'b'] });
    expect(ctx.yjs.deleteEntities).toHaveBeenCalledWith(['a', 'b']);
    expect(ctx.ui.clearCcn).toHaveBeenCalledTimes(1);
  });
});
