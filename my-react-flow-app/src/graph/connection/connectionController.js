/**
 * DOM-free parts of the handle-drag connection gesture
 * (plans/g6-port-contract.md §5). `ConnectionLayer.jsx` owns the listeners and
 * the preview overlay; everything that decides *what* a drag means lives here
 * so it can be unit-tested without a browser.
 */

/** Selector of the connection handles CustomNode renders on the card border. */
export const HANDLE_SELECTOR = '[data-handle]';
/** Selector of the per-node host element GraphCanvas creates. */
export const NODE_SELECTOR = '[data-graph-node]';

/**
 * React Flow's default `connectionDragThreshold`: a press on a handle becomes a
 * connection only after the pointer moved further than this (client pixels).
 * A plain click on a handle therefore never fires `onConnectStart`/`onConnectEnd`,
 * exactly as before the port.
 */
export const CONNECTION_DRAG_THRESHOLD_PX = 1;

const toId = (value) => (value == null ? null : String(value));

/**
 * @param {{x: number, y: number}} start
 * @param {{x: number, y: number}} point
 * @param {number} [threshold]
 */
export function hasExceededDragThreshold(start, point, threshold = CONNECTION_DRAG_THRESHOLD_PX) {
  const dx = point.x - start.x;
  const dy = point.y - start.y;
  return dx * dx + dy * dy > threshold * threshold;
}

/**
 * Decide which node (and handle) a drop landed on.
 *
 * @param {Array<{nodeId: string|number|null, handleId?: string|null, handleType?: string|null}>} hits
 *   Everything under the pointer in paint order (topmost first), already mapped
 *   to the node it belongs to (`nodeId: null` for elements outside any node).
 * @param {'source'|'target'} fromHandleType Type of the handle the drag started on.
 * @returns {{nodeId: string, handleId: string|null, handleType: string|null} | null}
 *
 * The topmost node wins. Source and target handles sit on the same spot of the
 * card border; where both are under the pointer the opposite type of the
 * dragged handle is preferred (React Flow's `getClosestHandle` rule).
 */
export function resolveDropTarget(hits, fromHandleType) {
  const nodeHit = hits.find((entry) => entry?.nodeId != null);
  if (!nodeHit) return null;
  const nodeId = toId(nodeHit.nodeId);
  const handles = hits.filter((entry) => toId(entry?.nodeId) === nodeId && entry.handleId != null);
  const oppositeType = fromHandleType === 'target' ? 'source' : 'target';
  const handle = handles.find((entry) => entry.handleType === oppositeType) ?? handles[0] ?? null;
  return {
    nodeId,
    handleId: toId(handle?.handleId),
    handleType: handle?.handleType ?? null,
  };
}

/**
 * Build the React Flow `Connection` for a drag from `from` dropped on `to`.
 * A drag that started on a **target** handle connects in reverse: the dropped
 * node becomes the source (React Flow `isValidHandle` semantics).
 *
 * @param {{nodeId: string, handleId: string|null, handleType: 'source'|'target'}} from
 * @param {{nodeId: string, handleId: string|null}} to
 */
export function buildConnection(from, to) {
  const fromNode = toId(from.nodeId);
  const fromHandle = toId(from.handleId);
  const toNode = toId(to.nodeId);
  const toHandle = toId(to.handleId);
  if (from.handleType === 'target') {
    return { source: toNode, sourceHandle: toHandle, target: fromNode, targetHandle: fromHandle };
  }
  return { source: fromNode, sourceHandle: fromHandle, target: toNode, targetHandle: toHandle };
}

/**
 * One handle drag, from pointerdown to pointerup / Escape. Enforces the
 * React Flow call order:
 *
 *   onConnectStart(pointerdownEvent, { nodeId, handleId, handleType })   once the threshold is passed
 *   isValidConnection(connection)                                         only when a node was hit
 *   onConnect(connection)                                                 only when valid
 *   onConnectEnd(event, connectionState)                                  always, last
 *
 * `connectionState` (second `onConnectEnd` argument; React Flow passes its own
 * final connection state there) is
 * `{ cancelled, isValid, connection, fromNodeId, fromHandleId, fromHandleType, toNodeId, toHandleId }`.
 * `cancelled: true` means Escape / pointercancel: the gesture must be treated
 * as abandoned (no drop position exists).
 *
 * @param {object} options
 * @param {{nodeId: string, handleId: string|null, handleType: 'source'|'target'}} options.from
 * @param {Event|object} options.startEvent The pointerdown event (first `onConnectStart` argument).
 * @param {{x: number, y: number}} options.startPoint Pointer position at pointerdown (client px).
 * @param {() => {onConnectStart?: Function, onConnect?: Function, onConnectEnd?: Function, isValidConnection?: Function}} options.getCallbacks
 *   Read at every step so the latest props are used.
 * @param {number} [options.threshold]
 */
export function createConnectionSession({
  from,
  startEvent,
  startPoint,
  getCallbacks,
  threshold = CONNECTION_DRAG_THRESHOLD_PX,
}) {
  const origin = {
    nodeId: toId(from.nodeId),
    handleId: toId(from.handleId),
    handleType: from.handleType === 'target' ? 'target' : 'source',
  };
  /** @type {'pending'|'active'|'ended'} */
  let phase = 'pending';

  function finalState({ cancelled, isValid = false, connection = null, to = null }) {
    return {
      cancelled,
      isValid,
      connection,
      fromNodeId: origin.nodeId,
      fromHandleId: origin.handleId,
      fromHandleType: origin.handleType,
      toNodeId: to?.nodeId ?? null,
      toHandleId: to?.handleId ?? null,
    };
  }

  return {
    get phase() {
      return phase;
    },
    get from() {
      return origin;
    },
    /**
     * Report a pointer move. Returns true while the connection is active (the
     * preview should be drawn), false before the threshold and after the end.
     */
    move(point) {
      if (phase === 'ended') return false;
      if (phase === 'pending') {
        if (!hasExceededDragThreshold(startPoint, point, threshold)) return false;
        phase = 'active';
        getCallbacks().onConnectStart?.(startEvent, { ...origin });
      }
      return true;
    },
    /**
     * Finish on pointerup. `drop` is the result of `resolveDropTarget` (null on
     * empty canvas). Returns the connection state passed to `onConnectEnd`, or
     * null when nothing had started (click without drag, or already ended).
     */
    end(event, drop) {
      if (phase === 'ended') return null;
      const wasActive = phase === 'active';
      phase = 'ended';
      if (!wasActive) return null;

      const callbacks = getCallbacks();
      const to = drop?.nodeId != null ? { nodeId: toId(drop.nodeId), handleId: toId(drop.handleId) } : null;
      const connection = to ? buildConnection(origin, to) : null;
      const isValid = Boolean(connection)
        && (typeof callbacks.isValidConnection === 'function' ? Boolean(callbacks.isValidConnection(connection)) : true);
      const state = finalState({ cancelled: false, isValid, connection, to });
      try {
        if (isValid) callbacks.onConnect?.(connection);
      } finally {
        // React Flow order: onConnect first, onConnectEnd always afterwards —
        // App's onConnectEnd resets its connection refs, so it must run even
        // when the edge write throws.
        callbacks.onConnectEnd?.(event, state);
      }
      return state;
    },
    /** Abandon the drag (Escape, pointercancel). Ends without connecting. */
    cancel(event) {
      if (phase === 'ended') return null;
      const wasActive = phase === 'active';
      phase = 'ended';
      if (!wasActive) return null;
      const state = finalState({ cancelled: true });
      getCallbacks().onConnectEnd?.(event, state);
      return state;
    },
  };
}

/**
 * @param {{x: number, y: number}} clientPoint
 * @param {{left: number, top: number}} containerRect
 */
export function toContainerPoint(clientPoint, containerRect) {
  return { x: clientPoint.x - containerRect.left, y: clientPoint.y - containerRect.top };
}

/** SVG path data for the preview: a straight line from the handle to the pointer. */
export function previewLinePath(from, to) {
  return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
}
