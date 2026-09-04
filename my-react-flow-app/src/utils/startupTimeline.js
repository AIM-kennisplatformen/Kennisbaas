/**
 * Measure the phases a client goes through before a knowledgebase is usable.
 *
 * Opening a graph is three consecutive waits — the startup-status probe, the
 * WebSocket handshake, and the initial sync of every entity and wiki root — and
 * the user only experiences their sum. When "opening demant is slow" is
 * reported, the timeline is what says which of the three was slow, so the
 * search can start at the right service instead of at the whole stack.
 *
 * @param {() => number} [now] - Clock, injectable so tests stay deterministic.
 */
export function createStartupTimeline(now = () => Date.now()) {
  const startedAt = now();
  const marks = [];

  return {
    /**
     * Close the phase that was running and return it.
     * @param {string} phase
     */
    mark(phase) {
      const at = now();
      const previousEndedAt = marks.length > 0 ? marks[marks.length - 1].at : startedAt;
      const entry = { phase, at, duration_ms: at - previousEndedAt };
      marks.push(entry);
      return entry;
    },

    summary() {
      const endedAt = marks.length > 0 ? marks[marks.length - 1].at : startedAt;
      return {
        total_ms: endedAt - startedAt,
        phases: marks.map(({ phase, duration_ms }) => ({ phase, duration_ms })),
      };
    },
  };
}
