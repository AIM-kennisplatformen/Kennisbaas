import { describe, expect, it } from 'vitest';

import { describeHistoryResult, historyShortcutLabel, historyTooltip } from '@/utils/graphHistoryText';
import { MAX_GRAPH_RECORDS } from '@/yjs/graphCapacity';

const result = (status, label, extra = {}) => ({ status, label, skipped: [], deadEdges: 0, ...extra });
const field = (id, name = 'label') => ({ kind: 'concept', id, field: name });

describe('describeHistoryResult', () => {
  it('says nothing about a step that was fully undone or redone, or when there was nothing to do', () => {
    expect(describeHistoryResult('undo', result('done', 'rename of “Jazz”', { affected: ['a'] }))).toBeNull();
    expect(describeHistoryResult('redo', result('done', 'layout', { affected: [] }))).toBeNull();
    expect(describeHistoryResult('undo', result('empty', null))).toBeNull();
  });

  it('tells which part of a partial undo was kept, with the singular and the plural', () => {
    expect(describeHistoryResult('undo', result('partial', 'rename of “Jazz”', { skipped: [field('a')] })))
      .toBe('Undid rename of “Jazz”; 1 change kept because it was edited later.');
    expect(describeHistoryResult('undo', result('partial', 'move of 3 concepts', { skipped: [field('a'), field('b'), field('c')] })))
      .toBe('Undid move of 3 concepts; 3 changes kept because they were edited later.');
  });

  it('tells how many arrows a partial undo did not restore', () => {
    expect(describeHistoryResult('undo', result('partial', 'delete of “Miles Davis” and 2 arrows', { deadEdges: 1 })))
      .toBe('Undid delete of “Miles Davis” and 2 arrows; 1 arrow not restored because a connected concept no longer exists.');
    expect(describeHistoryResult('undo', result('partial', 'delete of “Miles Davis” and 3 arrows', { deadEdges: 2 })))
      .toBe('Undid delete of “Miles Davis” and 3 arrows; 2 arrows not restored because a connected concept no longer exists.');
  });

  it('tells both kept changes and arrows that were not restored', () => {
    expect(describeHistoryResult('undo', result('partial', 'delete of “Miles Davis” and 3 arrows', {
      skipped: [field('a')], deadEdges: 2,
    }))).toBe('Undid delete of “Miles Davis” and 3 arrows; 1 change kept because it was edited later;'
      + ' 2 arrows not restored because a connected concept no longer exists.');
  });

  it('words a partial redo with "Redid"', () => {
    expect(describeHistoryResult('redo', result('partial', 'rename of “Jazz”', { skipped: [field('a')] })))
      .toBe('Redid rename of “Jazz”; 1 change kept because it was edited later.');
  });

  it('names the object of a step that a later edit overwrote entirely', () => {
    expect(describeHistoryResult('undo', result('blocked', 'rename of “Jazz”', { skipped: [field('a')] })))
      .toBe('Not undone: “Jazz” was changed by a later edit.');
    expect(describeHistoryResult('redo', result('blocked', 'rename of “Jazz”', { skipped: [field('a')] })))
      .toBe('Not redone: “Jazz” was changed by a later edit.');
  });

  it('falls back to the whole step when it has no single object', () => {
    expect(describeHistoryResult('undo', result('blocked', 'move of 3 concepts')))
      .toBe('Not undone: the move of 3 concepts was changed by a later edit.');
    expect(describeHistoryResult('undo', result('blocked', 'layout')))
      .toBe('Not undone: the layout was changed by a later edit.');
    expect(describeHistoryResult('undo', result('blocked', 'delete of an arrow', { deadEdges: 1 })))
      .toBe('Not undone: the delete of an arrow was changed by a later edit.');
  });

  it('keeps a name that contains quote marks whole', () => {
    expect(describeHistoryResult('undo', result('blocked', 'rename of “Say “hi” now”')))
      .toBe('Not undone: “Say “hi” now” was changed by a later edit.');
  });

  it('explains the capacity refusal with the real limit', () => {
    expect(MAX_GRAPH_RECORDS).toBe(10000);
    expect(describeHistoryResult('undo', result('refused', 'delete of “Jazz”', { reason: 'capacity' })))
      .toBe('Not undone: the graph is at its 10,000-item limit.');
    expect(describeHistoryResult('redo', result('refused', 'create of “Jazz”', { reason: 'capacity' })))
      .toBe('Not redone: the graph is at its 10,000-item limit.');
  });

  it('names the concept another arrow now connects to', () => {
    expect(describeHistoryResult('undo', result('refused', 'create of “Jazz” and 1 arrow', { reason: 'connected' })))
      .toBe('Not undone: another arrow now connects to “Jazz”.');
    expect(describeHistoryResult('undo', result('refused', 'create of “Jazz”', { reason: 'connected' })))
      .toBe('Not undone: another arrow now connects to “Jazz”.');
    expect(describeHistoryResult('redo', result('refused', 'delete of 2 concepts', { reason: 'connected' })))
      .toBe('Not redone: another arrow now connects to a concept of this step.');
  });

  it('explains a refusal while the graph cannot be changed or saved', () => {
    expect(describeHistoryResult('undo', result('refused', 'rename of “Jazz”', { reason: 'unavailable' })))
      .toBe('Not undone: changes cannot be saved right now. Try again in a moment.');
    expect(describeHistoryResult('redo', result('refused', null, { reason: 'read-only' })))
      .toBe('Not redone: the graph cannot be edited right now.');
  });
});

describe('historyTooltip', () => {
  it('puts the verb in front of the step label', () => {
    expect(historyTooltip('undo', 'rename of “Jazz”')).toBe('Undo rename of “Jazz”');
    expect(historyTooltip('redo', 'move of 3 concepts')).toBe('Redo move of 3 concepts');
    expect(historyTooltip('undo', 'delete of “Miles Davis” and 2 arrows')).toBe('Undo delete of “Miles Davis” and 2 arrows');
    expect(historyTooltip('undo', 'layout')).toBe('Undo layout');
    expect(historyTooltip('redo', 'direction flip')).toBe('Redo direction flip');
  });

  it('says there is nothing to do when the stack is empty', () => {
    expect(historyTooltip('undo', null)).toBe('Nothing to undo');
    expect(historyTooltip('redo', null)).toBe('Nothing to redo');
  });
});

describe('historyTooltip while editing is paused', () => {
  it('says undo and redo are unavailable when there is something to do', () => {
    expect(historyTooltip('undo', 'rename of “Jazz”', false)).toBe('Undo is unavailable while editing is paused');
    expect(historyTooltip('redo', 'rename of “Jazz”', false)).toBe('Redo is unavailable while editing is paused');
  });

  it('still says there is nothing to do when the stack is empty', () => {
    expect(historyTooltip('undo', null, false)).toBe('Nothing to undo');
  });
});

describe('historyShortcutLabel', () => {
  it('shows ⌘Z and ⌘⇧Z on a Mac', () => {
    expect(historyShortcutLabel('undo', true)).toBe('⌘Z');
    expect(historyShortcutLabel('redo', true)).toBe('⌘⇧Z');
  });

  it('shows Ctrl+Z and Ctrl+Y elsewhere', () => {
    expect(historyShortcutLabel('undo', false)).toBe('Ctrl+Z');
    expect(historyShortcutLabel('redo', false)).toBe('Ctrl+Y');
  });
});
