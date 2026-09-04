import { describe, expect, it } from 'vitest';

import { createStartupTimeline } from '../../src/utils/startupTimeline';

// Opening a knowledgebase is three waits in a row (status probe, WebSocket
// handshake, initial sync of every entity and wiki root). Users only ever see
// the sum, so a slow open cannot be attributed without measuring the parts.
describe('createStartupTimeline', () => {
  function clockOf(...values) {
    const times = [...values];
    return () => (times.length > 1 ? times.shift() : times[0]);
  }

  it('measures each phase against the end of the previous one', () => {
    const timeline = createStartupTimeline(clockOf(1000, 1400, 1600, 4600));

    expect(timeline.mark('startup-status').duration_ms).toBe(400);
    expect(timeline.mark('connected').duration_ms).toBe(200);
    expect(timeline.mark('synced').duration_ms).toBe(3000);
  });

  it('summarises the phases and the total wait a user actually felt', () => {
    const timeline = createStartupTimeline(clockOf(1000, 1400, 1600, 4600, 4600));
    timeline.mark('startup-status');
    timeline.mark('connected');
    timeline.mark('synced');

    expect(timeline.summary()).toEqual({
      total_ms: 3600,
      phases: [
        { phase: 'startup-status', duration_ms: 400 },
        { phase: 'connected', duration_ms: 200 },
        { phase: 'synced', duration_ms: 3000 },
      ],
    });
  });

  it('reports an empty timeline as no time spent rather than as a broken total', () => {
    expect(createStartupTimeline(clockOf(1000, 1000)).summary()).toEqual({ total_ms: 0, phases: [] });
  });
});
