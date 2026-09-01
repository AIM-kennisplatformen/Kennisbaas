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

  it('accepts only a present, connected, synchronized provider', () => {
    expect(isYjsConnectionReady({
      providerPresent: true,
      status: 'connected',
      synced: true,
    })).toBe(true);
  });
});
