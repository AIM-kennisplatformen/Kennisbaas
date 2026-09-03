import { describe, expect, it } from 'vitest';

import {
  MAX_DOCUMENT_RESETS,
  hasExceededResetBudget,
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
});
