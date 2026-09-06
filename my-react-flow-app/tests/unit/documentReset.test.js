import { describe, expect, it } from 'vitest';

import {
  MAX_DOCUMENT_RESETS,
  createDocumentResetState,
  hasExceededResetBudget,
  reduceDocumentResetState,
  roomDocumentKey,
} from '../../src/utils/documentReset';

describe('document reset policy', () => {
  it('allows the legitimate reloads and stops once they stop helping', () => {
    expect(hasExceededResetBudget(0)).toBe(false);
    // A reconnect into an unloaded room, plus one racing retry.
    expect(hasExceededResetBudget(MAX_DOCUMENT_RESETS)).toBe(false);
    expect(hasExceededResetBudget(MAX_DOCUMENT_RESETS + 1)).toBe(true);
  });

  it('changes the room key on every reset so React remounts with a fresh document', () => {
    const keys = [0, 1, 2].map((resetCount) => roomDocumentKey('music', resetCount));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('returns to the initial key when the user retries, which also remounts', () => {
    expect(roomDocumentKey('music', 0)).not.toBe(roomDocumentKey('music', 3));
    expect(roomDocumentKey('music', 0)).toBe('music:0');
  });

  it('clears consecutive failures after a replacement document syncs', () => {
    let state = createDocumentResetState('music');
    state = reduceDocumentResetState(state, { type: 'stale' });
    state = reduceDocumentResetState(state, { type: 'stale' });
    state = reduceDocumentResetState(state, { type: 'synced' });
    state = reduceDocumentResetState(state, { type: 'stale' });

    expect(state).toEqual({ slug: 'music', generation: 3, consecutiveFailures: 1 });
    expect(hasExceededResetBudget(state.consecutiveFailures)).toBe(false);
    expect(roomDocumentKey('music', state.generation)).toBe('music:3');
  });

  it('starts each knowledgebase with a fresh failure budget without reusing a document key', () => {
    let state = createDocumentResetState('music');
    state = reduceDocumentResetState(state, { type: 'stale' });
    state = reduceDocumentResetState(state, { type: 'stale' });
    state = reduceDocumentResetState(state, { type: 'stale' });

    state = reduceDocumentResetState(state, { type: 'slug', slug: 'culinary' });

    expect(state).toEqual({ slug: 'culinary', generation: 3, consecutiveFailures: 0 });
    expect(roomDocumentKey(state.slug, state.generation)).toBe('culinary:3');
  });
});
