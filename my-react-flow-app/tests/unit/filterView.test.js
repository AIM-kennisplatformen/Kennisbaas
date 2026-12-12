import { describe, expect, it } from 'vitest';
import { advanceFilterView } from '../../src/search/filterView';

const ids = (...values) => new Set(values);
const view = (filterKey, shown, held = []) => ({
  filterKey,
  shownIds: new Set(shown),
  heldIds: new Set(held),
});
const sorted = (set) => [...set].sort();

const advance = (previous, input) =>
  advanceFilterView(previous, {
    filterKey: 'type:band',
    subsetIds: ids('a', 'b', 'c', 'd'),
    matchIds: ids(),
    openId: null,
    holdIds: ids(),
    ...input,
  });

describe('advanceFilterView: no filter', () => {
  it.each([
    ['no previous view', null],
    ['a previous filtered view', view('type:band', ['a'], ['a'])],
  ])('shows the whole subset and holds nothing (%s)', (_name, previous) => {
    const next = advanceFilterView(previous, {
      filterKey: '',
      subsetIds: ids('a', 'b', 'c'),
      matchIds: ids(),
      openId: 'a',
      holdIds: ids('b'),
    });
    expect(next.filterKey).toBe('');
    expect(sorted(next.shownIds)).toEqual(['a', 'b', 'c']);
    expect(next.heldIds.size).toBe(0);
  });

  it('keeps no-filter state stable while the subset is unchanged', () => {
    const previous = view('', ['a', 'b']);
    const next = advance(previous, { filterKey: '', subsetIds: ids('b', 'a') });
    expect(next).toBe(previous);
  });

  it('follows the subset when concepts are added or removed', () => {
    const previous = view('', ['a', 'b']);
    const next = advance(previous, { filterKey: '', subsetIds: ids('b', 'c') });
    expect(sorted(next.shownIds)).toEqual(['b', 'c']);
  });
});

describe('advanceFilterView: state diagram arrows', () => {
  it('[*] -> Matching: a concept that matches is shown, not held', () => {
    const next = advance(null, { matchIds: ids('a', 'b') });
    expect(sorted(next.shownIds)).toEqual(['a', 'b']);
    expect(next.heldIds.size).toBe(0);
  });

  it('[*] -> Hidden: a concept that does not match is neither shown nor held', () => {
    const next = advance(null, { matchIds: ids('a') });
    expect(next.shownIds.has('b')).toBe(false);
    expect(next.heldIds.has('b')).toBe(false);
  });

  it('[*] -> Held: a created, pasted or duplicated concept is shown and held', () => {
    const previous = view('type:band', ['a']);
    const next = advance(previous, { matchIds: ids('a'), holdIds: ids('b') });
    expect(sorted(next.shownIds)).toEqual(['a', 'b']);
    expect(sorted(next.heldIds)).toEqual(['b']);
  });

  it('Hidden -> Matching: an edit that makes it match shows it, not held', () => {
    const previous = view('type:band', ['a']);
    const next = advance(previous, { matchIds: ids('a', 'b') });
    expect(sorted(next.shownIds)).toEqual(['a', 'b']);
    expect(next.heldIds.size).toBe(0);
  });

  it('Hidden -> Held: opening or showing a hidden concept holds it', () => {
    const previous = view('type:band', ['a']);
    const opened = advance(previous, { matchIds: ids('a'), openId: 'b' });
    expect(sorted(opened.shownIds)).toEqual(['a', 'b']);
    expect(sorted(opened.heldIds)).toEqual(['b']);
    const shown = advance(previous, { matchIds: ids('a'), holdIds: ids('c', 'd') });
    expect(sorted(shown.shownIds)).toEqual(['a', 'c', 'd']);
    expect(sorted(shown.heldIds)).toEqual(['c', 'd']);
  });

  it('Matching -> Held: a shown concept that stops matching stays, held', () => {
    const previous = view('type:band', ['a', 'b']);
    const next = advance(previous, { matchIds: ids('a') });
    expect(sorted(next.shownIds)).toEqual(['a', 'b']);
    expect(sorted(next.heldIds)).toEqual(['b']);
  });

  it('Held -> Matching: an edit that makes a held concept match releases it', () => {
    const previous = view('type:band', ['a', 'b'], ['b']);
    const next = advance(previous, { matchIds: ids('a', 'b') });
    expect(sorted(next.shownIds)).toEqual(['a', 'b']);
    expect(next.heldIds.size).toBe(0);
  });

  it('Held stays held while nothing changes', () => {
    const previous = view('type:band', ['a', 'b'], ['b']);
    const next = advance(previous, { matchIds: ids('a') });
    expect(next).toBe(previous);
  });

  it.each([
    ['filter change', { filterKey: 'type:person' }, ['a', 'c']],
    ['refresh (new filter key token)', { filterKey: 'type:band\u0000r1' }, ['a', 'c']],
    ['reload (no previous view)', null, ['a', 'c']],
  ])('Held -> Hidden: %s releases held concepts that do not match', (_name, change, matches) => {
    const previous = view('type:band', ['a', 'b'], ['b']);
    const input = change === null ? {} : change;
    const next = advance(change === null ? null : previous, { ...input, matchIds: ids(...matches) });
    expect(sorted(next.shownIds)).toEqual(['a', 'c']);
    expect(next.heldIds.size).toBe(0);
  });
});

describe('advanceFilterView: edge cases', () => {
  it('a collaborator-created concept that does not match stays hidden', () => {
    const previous = view('type:band', ['a']);
    const next = advance(previous, {
      subsetIds: ids('a', 'b', 'c', 'd'),
      matchIds: ids('a'),
    });
    expect(next).toBe(previous);
    expect(next.shownIds.has('d')).toBe(false);
  });

  it('a held concept that is deleted drops out of shown and held', () => {
    const previous = view('type:band', ['a', 'b'], ['b']);
    const next = advance(previous, { subsetIds: ids('a', 'c', 'd'), matchIds: ids('a') });
    expect(sorted(next.shownIds)).toEqual(['a']);
    expect(next.heldIds.size).toBe(0);
  });

  it('a concept that stops matching and is deleted in one step does not linger', () => {
    const previous = view('type:band', ['a', 'b']);
    const next = advance(previous, { subsetIds: ids('a'), matchIds: ids('a') });
    expect(sorted(next.shownIds)).toEqual(['a']);
    expect(next.heldIds.size).toBe(0);
  });

  it('a held concept that leaves the team subset drops out', () => {
    const previous = view('type:band', ['a', 'b'], ['b']);
    const next = advance(previous, { subsetIds: ids('a', 'c'), matchIds: ids('a') });
    expect(sorted(next.shownIds)).toEqual(['a']);
    expect(next.heldIds.size).toBe(0);
  });

  it('a matching concept outside the subset is not shown', () => {
    const next = advance(null, { subsetIds: ids('a'), matchIds: ids('a', 'z') });
    expect(sorted(next.shownIds)).toEqual(['a']);
  });

  it('holdIds outside the subset are ignored', () => {
    const next = advance(null, { matchIds: ids('a'), holdIds: ids('z') });
    expect(sorted(next.shownIds)).toEqual(['a']);
    expect(next.heldIds.size).toBe(0);
  });

  it('an open concept outside the subset is ignored', () => {
    const next = advance(null, { matchIds: ids('a'), openId: 'z' });
    expect(sorted(next.shownIds)).toEqual(['a']);
    expect(next.heldIds.size).toBe(0);
  });

  it('an open concept that matches is shown but not held', () => {
    const next = advance(null, { matchIds: ids('a'), openId: 'a' });
    expect(sorted(next.shownIds)).toEqual(['a']);
    expect(next.heldIds.size).toBe(0);
  });

  it.each([
    ['same filter, a hidden concept is opened', view('type:band', ['a', 'b'], ['b']), 'type:band'],
    ['filter changed', view('type:band', ['a', 'b'], ['b']), 'type:person'],
    ['refresh token', view('type:band', ['a', 'b'], ['b']), 'type:band\u0000r1'],
    ['no previous view', null, 'type:band'],
  ])('the open concept survives: %s', (_name, previous, filterKey) => {
    const next = advance(previous, { filterKey, matchIds: ids('a'), openId: 'c' });
    expect(next.shownIds.has('c')).toBe(true);
    expect(next.heldIds.has('c')).toBe(true);
  });

  it('on a filter change only the open concept and holdIds are kept; old held ones go', () => {
    const previous = view('type:band', ['a', 'b', 'c'], ['b', 'c']);
    const next = advance(previous, {
      filterKey: 'type:person',
      matchIds: ids('a'),
      openId: 'c',
      holdIds: ids('d'),
    });
    expect(sorted(next.shownIds)).toEqual(['a', 'c', 'd']);
    expect(sorted(next.heldIds)).toEqual(['c', 'd']);
  });

  it('the open concept stays held after it was edited away from matching', () => {
    const previous = view('type:band', ['a', 'b']);
    const next = advance(previous, { matchIds: ids('a'), openId: 'b' });
    expect(sorted(next.heldIds)).toEqual(['b']);
  });

  it('records the filter key it was computed for', () => {
    expect(advance(null, { filterKey: 'x' }).filterKey).toBe('x');
  });
});

describe('advanceFilterView: reference stability', () => {
  it('returns the previous object when sets are equal regardless of order', () => {
    const previous = view('type:band', ['b', 'a'], ['b']);
    const next = advance(previous, { matchIds: ids('a'), holdIds: ids('b') });
    expect(next).toBe(previous);
    expect(next.shownIds).toBe(previous.shownIds);
    expect(next.heldIds).toBe(previous.heldIds);
  });

  it.each([
    ['a concept starts matching', { matchIds: ids('a', 'c') }],
    ['a held concept is released', { matchIds: ids('a', 'b') }],
    ['a concept is held', { matchIds: ids('a'), holdIds: ids('d') }],
    ['the filter key changes', { filterKey: 'type:person', matchIds: ids('a') }],
  ])('returns a new object when %s', (_name, input) => {
    const previous = view('type:band', ['a', 'b'], ['b']);
    expect(advance(previous, input)).not.toBe(previous);
  });

  it('does not return the previous object when only the key changed with equal sets', () => {
    const previous = view('type:band', ['a']);
    const next = advance(previous, { filterKey: 'type:band\u0000r1', matchIds: ids('a') });
    expect(next).not.toBe(previous);
    expect(next.filterKey).toBe('type:band\u0000r1');
  });
});
