import { useEffect, useRef, useState } from 'react';
import {
  HANDLE_SELECTOR,
  NODE_SELECTOR,
  createConnectionSession,
  previewLinePath,
  resolveDropTarget,
  toContainerPoint,
} from './connectionController';

const PREVIEW_STYLE = {
  position: 'absolute',
  left: 0,
  top: 0,
  width: '100%',
  height: '100%',
  overflow: 'visible',
  pointerEvents: 'none',
  // React Flow drew its connection line above the nodes (z-index 1001).
  zIndex: 1001,
};

const PREVIEW_PATH_STYLE = {
  fill: 'none',
  stroke: 'var(--graph-connection-preview-color, #b1b1b7)',
  strokeWidth: 1.5,
};

function centerOf(element) {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function readHit(element, container) {
  const nodeElement = element.closest?.(NODE_SELECTOR);
  if (!nodeElement || !container.contains(nodeElement)) return { nodeId: null, handleId: null, handleType: null };
  const handleElement = element.matches?.(HANDLE_SELECTOR) ? element : null;
  return {
    nodeId: nodeElement.getAttribute('data-id'),
    handleId: handleElement?.getAttribute('data-handleid') ?? null,
    handleType: handleElement?.getAttribute('data-handle-type') ?? null,
  };
}

/**
 * Handle-drag connections over a `GraphCanvas` root (plans/g6-port-contract.md §5).
 *
 * A capture-phase `pointerdown` on the root claims presses on `[data-handle]`
 * elements before G6's HTML-node forwarding sees them, so a handle drag never
 * becomes a node drag. Moves and the release are followed on the document
 * (no `setPointerCapture`: the `pointerup` must target the element under the
 * pointer, because App's `onConnectEnd` hit-tests from `event.target`).
 *
 * Callbacks keep React Flow's names and order:
 * `onConnectStart(pointerdownEvent, { nodeId, handleId, handleType })` once the
 * pointer moved past the drag threshold, `onConnect(connection)` only for a
 * valid drop on a node, then always `onConnectEnd(event, connectionState)`.
 * Escape cancels: `onConnectEnd(keydownEvent, { cancelled: true, … })`.
 */
export function ConnectionLayer({
  containerRef,
  api = null,
  enabled = true,
  onConnectStart,
  onConnect,
  onConnectEnd,
  isValidConnection,
}) {
  const [preview, setPreview] = useState(null);
  const callbacksRef = useRef(null);
  callbacksRef.current = { onConnectStart, onConnect, onConnectEnd, isValidConnection };
  const apiRef = useRef(api);
  apiRef.current = api;

  useEffect(() => {
    const container = containerRef?.current;
    if (!enabled || !container) return undefined;
    const doc = container.ownerDocument;
    const view = doc.defaultView ?? window;
    let drag = null;

    function updatePreview() {
      if (!drag || drag.session.phase !== 'active') return;
      if (drag.handle.isConnected) drag.handleCenter = centerOf(drag.handle);
      const rect = container.getBoundingClientRect();
      setPreview({
        from: toContainerPoint(drag.handleCenter, rect),
        to: toContainerPoint(drag.pointer, rect),
      });
    }

    function stopFollowing() {
      if (!drag) return;
      doc.removeEventListener('pointermove', onPointerMove, true);
      doc.removeEventListener('pointerup', onPointerUp, true);
      doc.removeEventListener('pointercancel', onPointerCancel, true);
      view.removeEventListener('keydown', onKeyDown, true);
      drag.unsubscribeViewport?.();
      drag = null;
      setPreview(null);
    }

    function onPointerMove(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      drag.pointer = { x: event.clientX, y: event.clientY };
      if (drag.session.move(drag.pointer)) updatePreview();
    }

    function onPointerUp(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const { session } = drag;
      const hits = doc.elementsFromPoint(event.clientX, event.clientY)
        .filter((element) => container.contains(element))
        .map((element) => readHit(element, container));
      stopFollowing();
      session.end(event, resolveDropTarget(hits, session.from.handleType));
    }

    function cancel(event) {
      const { session } = drag;
      stopFollowing();
      session.cancel(event);
    }

    function onPointerCancel(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      cancel(event);
    }

    function onKeyDown(event) {
      if (!drag || event.key !== 'Escape') return;
      // While a drag runs it owns Escape; App's window-level Escape handling
      // (deselect, close panels) must not also react to it.
      if (drag.session.phase === 'active') {
        event.preventDefault();
        event.stopPropagation();
      }
      cancel(event);
    }

    function onPointerDown(event) {
      if (event.button !== 0 || event.isPrimary === false) return;
      const handle = event.target?.closest?.(HANDLE_SELECTOR);
      if (!handle || !container.contains(handle)) return;
      const nodeElement = handle.closest(NODE_SELECTOR);
      const nodeId = nodeElement && container.contains(nodeElement) ? nodeElement.getAttribute('data-id') : null;
      if (!nodeId) return;

      // Claim the press: G6's HTML node forwards pointerdown into drag-element,
      // and the card itself would otherwise start a node drag.
      event.stopPropagation();
      event.preventDefault();

      // A press while an earlier drag never saw its release (e.g. the window
      // lost the pointerup) silently drops that earlier drag.
      stopFollowing();

      const startPoint = { x: event.clientX, y: event.clientY };
      drag = {
        pointerId: event.pointerId,
        handle,
        handleCenter: centerOf(handle),
        pointer: startPoint,
        unsubscribeViewport: null,
        session: createConnectionSession({
          from: {
            nodeId,
            handleId: handle.getAttribute('data-handleid'),
            handleType: handle.getAttribute('data-handle-type') === 'target' ? 'target' : 'source',
          },
          startEvent: event,
          startPoint,
          getCallbacks: () => callbacksRef.current,
        }),
      };
      // The handle moves with the viewport (wheel pan, zoom) while the
      // pointer stays put; redraw the preview's start when that happens.
      const onViewportChange = apiRef.current?.onViewportChange;
      if (typeof onViewportChange === 'function') {
        drag.unsubscribeViewport = onViewportChange.call(apiRef.current, updatePreview);
      }
      doc.addEventListener('pointermove', onPointerMove, true);
      doc.addEventListener('pointerup', onPointerUp, true);
      doc.addEventListener('pointercancel', onPointerCancel, true);
      view.addEventListener('keydown', onKeyDown, true);
    }

    container.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      container.removeEventListener('pointerdown', onPointerDown, true);
      // Unmount or disable mid-drag: drop the gesture without reporting a
      // drop, since there is no drop position to report.
      stopFollowing();
    };
  }, [containerRef, enabled]);

  if (!enabled || !preview) return null;
  return (
    <svg data-testid="connection-preview" className="graph-connection-preview" style={PREVIEW_STYLE} aria-hidden="true">
      <path d={previewLinePath(preview.from, preview.to)} style={PREVIEW_PATH_STYLE} />
    </svg>
  );
}

export default ConnectionLayer;
