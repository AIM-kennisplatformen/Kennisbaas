/**
 * Graph API object — the `useReactFlow()` replacement
 * (plans/g6-port-contract.md §7).
 *
 * Shape: a stable object created once per provider. `GraphCanvas` calls
 * `api._attach(attachment)` once its G6 graph has rendered and
 * `api._detach(attachment)` on unmount. Every public method is safe to call
 * while detached: getters return identity values, setters resolve immediately.
 *
 * Methods never use `this`, so callers may destructure the object the way
 * `App.jsx` destructured `useReactFlow()`. Setters never reject: animation
 * frames call `setViewport` without awaiting it, and a destroyed canvas must
 * not surface as an unhandled rejection.
 */
const IDENTITY_VIEWPORT = { x: 0, y: 0, zoom: 1 };

function identityPoint(point) {
  return { x: Number(point?.x ?? 0), y: Number(point?.y ?? 0) };
}

function settle(run) {
  try {
    return Promise.resolve(run()).then(() => undefined, () => undefined);
  } catch {
    return Promise.resolve();
  }
}

export function createGraphApi() {
  let attachment = null;
  const viewportListeners = new Set();

  const getNodes = () => attachment?.getNodes?.() ?? [];

  return {
    // --- viewport -----------------------------------------------------------
    getViewport() {
      return attachment?.getViewport?.() ?? { ...IDENTITY_VIEWPORT };
    },
    setViewport(viewport, options) {
      return attachment?.setViewport ? settle(() => attachment.setViewport(viewport, options)) : Promise.resolve();
    },
    fitView(options) {
      return attachment?.fitView ? settle(() => attachment.fitView(options)) : Promise.resolve();
    },
    zoomTo(zoom, options) {
      return attachment?.zoomTo ? settle(() => attachment.zoomTo(zoom, options)) : Promise.resolve();
    },
    screenToFlowPosition(point) {
      return attachment?.screenToFlowPosition?.(point) ?? identityPoint(point);
    },
    flowToScreenPosition(point) {
      return attachment?.flowToScreenPosition?.(point) ?? identityPoint(point);
    },
    onViewportChange(listener) {
      viewportListeners.add(listener);
      return () => {
        viewportListeners.delete(listener);
      };
    },

    // --- model access -------------------------------------------------------
    getNodes,
    getNode(id) {
      const normalizedId = String(id);
      return getNodes().find((node) => String(node.id) === normalizedId);
    },
    getEdges() {
      return attachment?.getEdges?.() ?? [];
    },
    updateNodeInternals(ids) {
      if (ids == null) return;
      attachment?.updateNodeInternals?.((Array.isArray(ids) ? ids : [ids]).map(String));
    },
    getEdgeLabelScreenPosition(edgeId) {
      return attachment?.getEdgeLabelScreenPosition?.(String(edgeId)) ?? null;
    },
    /** Clear the canvas's internal edge selection (reported through onEdgesChange). */
    deselectEdges() {
      attachment?.deselectEdges?.();
    },

    // --- instance -----------------------------------------------------------
    getGraph() {
      return attachment?.graph ?? null;
    },
    isAttached() {
      return attachment !== null;
    },

    // --- GraphCanvas-only wiring (not for app code) --------------------------
    _attach(nextAttachment) {
      attachment = nextAttachment;
    },
    /** Detaches only `expected` (when given), so a late cleanup of an earlier
     *  StrictMode mount cannot detach the canvas that replaced it. */
    _detach(expected) {
      if (expected === undefined || attachment === expected) attachment = null;
    },
    _emitViewportChange(viewport) {
      for (const listener of [...viewportListeners]) listener(viewport);
    },
  };
}
