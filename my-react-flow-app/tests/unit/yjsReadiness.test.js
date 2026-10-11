import { describe, expect, it } from 'vitest';

import { isYjsConnectionReady } from '../../e2e/support/yjs-helpers';

describe('isYjsConnectionReady', () => {
  it('rejects stale synchronized state while disconnected', () => {
    expect(isYjsConnectionReady({
      providerPresent: true,
      status: 'disconnected',
      synced: true,
    })).toBe(false);
  });

  it.each([
    { providerPresent: true, status: 'connected', synced: true, expected: true },
    { providerPresent: false, status: 'connected', synced: true, expected: false },
    { providerPresent: true, status: 'connected', synced: false, expected: false },
    { providerPresent: true, status: null, synced: true, expected: false },
  ])('accepts only a present, connected, synchronized provider: $providerPresent/$status/$synced', ({ expected, ...state }) => {
    expect(isYjsConnectionReady(state)).toBe(expected);
  });
});
