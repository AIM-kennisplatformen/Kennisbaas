export function createNodeMeasurementQueue(refresh, {
  requestFrame = (callback) => requestAnimationFrame(callback),
  cancelFrame = (id) => cancelAnimationFrame(id),
} = {}) {
  const requests = new Map();
  let pending = new Map();
  let measurementFrame = null;
  const completionFrames = new Set();

  function cancelCompletions() {
    completionFrames.forEach(cancelFrame);
    completionFrames.clear();
  }

  function flush() {
    measurementFrame = null;
    const batch = pending;
    pending = new Map();
    if (batch.size === 0) return;

    // React Flow queues its actual measurement for the next frame. Queue one
    // completion after it, rather than announcing fresh geometry immediately.
    refresh([...batch.keys()]);
    const frame = requestFrame(() => {
      completionFrames.delete(frame);
      for (const [id, request] of batch) {
        if (requests.get(id) !== request) continue;
        requests.delete(id);
        request.complete();
      }
      if (requests.size === 0) cancelCompletions();
    });
    completionFrames.add(frame);
  }

  return {
    request(nodeId, complete) {
      const id = String(nodeId);
      const request = { complete };
      requests.set(id, request);
      pending.set(id, request);
      if (measurementFrame === null) {
        const frame = requestFrame(() => {
          if (measurementFrame === frame) flush();
        });
        measurementFrame = frame;
      }
      return () => {
        // An old Effect's cleanup must not cancel a newer request for this ID.
        if (requests.get(id) === request) requests.delete(id);
        if (pending.get(id) === request) pending.delete(id);
        if (pending.size === 0 && measurementFrame !== null) {
          cancelFrame(measurementFrame);
          measurementFrame = null;
        }
        if (requests.size === 0) cancelCompletions();
      };
    },
    cancelAll() {
      if (measurementFrame !== null) cancelFrame(measurementFrame);
      measurementFrame = null;
      cancelCompletions();
      pending.clear();
      requests.clear();
    },
  };
}
