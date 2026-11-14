import { describe, expect, it } from 'vitest';

import {
  PENDING_SELECTION_TIMEOUT_MS,
  nextAnnouncement,
  resolvePendingSelection,
  selectGraphMessage,
  visibleGraphArea,
} from '../../src/clipboard/canvasClipboardHelpers';

describe('resolvePendingSelection', () => {
  const pending = { ids: new Set(['a', 'b']), at: 1_000 };

  it('applies as soon as every pasted concept is rendered', () => {
    expect(resolvePendingSelection(pending, new Set(['a', 'b', 'x']), 1_100)).toEqual({ status: 'apply', ids: new Set(['a', 'b']) });
  });

  it('waits while some are still missing within the time limit', () => {
    expect(resolvePendingSelection(pending, new Set(['a']), 1_000 + PENDING_SELECTION_TIMEOUT_MS - 1)).toEqual({ status: 'wait' });
  });

  it('selects whatever rendered once the time limit passes', () => {
    expect(resolvePendingSelection(pending, new Set(['a']), 1_000 + PENDING_SELECTION_TIMEOUT_MS)).toEqual({ status: 'apply', ids: new Set(['a']) });
  });

  it('drops the selection when nothing rendered in time, never applying it later', () => {
    expect(resolvePendingSelection(pending, new Set(['x']), 1_000 + PENDING_SELECTION_TIMEOUT_MS)).toEqual({ status: 'drop' });
  });

  it('has nothing to do without a pending selection', () => {
    expect(resolvePendingSelection(null, new Set(), 0)).toEqual({ status: 'none' });
  });
});

describe('nextAnnouncement', () => {
  it('announces new text as it is', () => {
    expect(nextAnnouncement('', '2 concepts copied')).toBe('2 concepts copied');
  });

  it('changes the text of a repeated announcement so screen readers read it again', () => {
    const first = nextAnnouncement('', '2 concepts copied');
    const second = nextAnnouncement(first, '2 concepts copied');
    const third = nextAnnouncement(second, '2 concepts copied');
    expect(second).not.toBe(first);
    expect(third).not.toBe(second);
    expect(second.replace(/\u200b/g, '')).toBe('2 concepts copied');
  });
});

describe('selectGraphMessage', () => {
  it.each([
    [{ capacityError: 'full', graphNotice: 'notice', serverCapacityError: 'server' }, 'full'],
    [{ capacityError: null, graphNotice: 'notice', serverCapacityError: 'server' }, 'notice'],
    [{ capacityError: null, graphNotice: null, serverCapacityError: 'server' }, 'server'],
    [{}, null],
  ])('shows the most urgent message (%j)', (input, expected) => {
    expect(selectGraphMessage(input)).toBe(expected);
  });
});

describe('visibleGraphArea', () => {
  const container = { left: 0, top: 50, right: 1200, bottom: 850 };

  it('is the whole canvas without an open wiki panel', () => {
    expect(visibleGraphArea(container, null)).toEqual(container);
  });

  it('starts right of an open wiki panel', () => {
    expect(visibleGraphArea(container, 480)).toEqual({ left: 480, top: 50, right: 1200, bottom: 850 });
  });

  it('never starts left of the canvas', () => {
    expect(visibleGraphArea({ ...container, left: 600 }, 480).left).toBe(600);
  });

  it('is unknown without a canvas', () => {
    expect(visibleGraphArea(null, null)).toBeNull();
  });
});
