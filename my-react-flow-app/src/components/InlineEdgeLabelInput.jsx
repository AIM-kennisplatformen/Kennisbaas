import { useState, useRef, useEffect, useCallback } from 'react';
import { useReactFlow, useOnViewportChange } from '@xyflow/react';
import { useYjs } from '../contexts/YjsContext';
import { readGraphRecord } from '../yjs/graphRecords';

/**
 * Read the screen-space bounding box of an edge's label from the DOM.
 * React Flow renders each edge inside `[data-testid="rf__edge-{id}"]`.
 * The label text sits inside a `<text>` or `<tspan>` element there,
 * but the visible rectangle is the `<rect>` sibling (label background).
 * Falling back to the `<text>` element, then to node-midpoint math.
 */
function getEdgeLabelScreenRect(edgeId) {
  // React Flow's edge wrapper: data-testid="rf__edge-{id}"
  const edgeGroup = document.querySelector(`[data-testid="rf__edge-${edgeId}"]`);
  if (!edgeGroup) return null;

  // The label background <rect> inside .react-flow__edge-textbg
  const textBg = edgeGroup.querySelector('.react-flow__edge-textbg');
  if (textBg) {
    const rect = textBg.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return rect;
  }

  // Fallback: the <text> element itself
  const textEl = edgeGroup.querySelector('.react-flow__edge-text');
  if (textEl) {
    const rect = textEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return rect;
  }

  return null;
}

/**
 * Inline text input that appears at the midpoint of an edge on the canvas,
 * positioned in screen space so it tracks correctly with pan and zoom.
 *
 * Follows the General Editing Model (UX spec §1):
 * - Immediate Y.js writes as the user types
 * - Enter / Tab keep the value and exit
 * - Escape reverts to the pre-edit value
 * - Click-away keeps the current value
 *
 * @param {Object} props
 * @param {string|null} props.edgeId - The ID of the edge being edited, or null if inactive
 * @param {Array} props.nodes - Current React Flow nodes (for fallback midpoint calculation)
 * @param {Array} props.edges - Current graph edges (normalised, with source/target UUIDs)
 * @param {function} props.onClose - Callback when editing ends
 * @param {string|null} [props.tabFocusNodeId] - If set, Tab moves focus to this node's title (story 010 compound creation)
 * @param {function} [props.onTabComplete] - Called after Tab chain completes (clears compound state)
 */
export function InlineEdgeLabelInput({ edgeId, nodes, edges, onClose, tabFocusNodeId, onTabComplete }) {
  const { updateEdgeField, edgesMap, startLabelInput, commitLabelInput, cancelLabelInput } = useYjs();
  const { flowToScreenPosition } = useReactFlow();

  // Local edit value for instant feedback
  const [editValue, setEditValue] = useState('');
  const editValueRef = useRef('');
  const originalValueRef = useRef('');
  const labelFieldRef = useRef(null);
  const labelInputRef = useRef(null);
  const commitInputRef = useRef(commitLabelInput);
  commitInputRef.current = commitLabelInput;
  const inputRef = useRef(null);
  // Track the edgeId we've initialised for, so the init effect runs once per edit session
  const initialisedForEdgeRef = useRef(null);
  const [screenPos, setScreenPos] = useState({ x: 0, y: 0 });

  // Direction selects the field only when this particular input opens.
  const edgeData = edgeId && edgesMap ? readGraphRecord(edgesMap.get(String(edgeId))) : null;
  const isFlipped = edgeData?.flipped_direction === true;
  const activeLabelField = initialisedForEdgeRef.current === edgeId && labelFieldRef.current
    ? labelFieldRef.current : isFlipped ? 'label_backward' : 'label_forward';

  // Resolve the edge data from the Y.js map (reading the direction-appropriate label)
  const currentLabelFromYjs =
    edgeId && edgeData ? (edgeData[activeLabelField] ?? '') : '';

  // --- Position calculation ---

  // Try DOM-first positioning, fall back to node-midpoint math
  const computeScreenPos = useCallback(() => {
    if (!edgeId) return;

    // 1) Try to read the real label position from the DOM
    const domRect = getEdgeLabelScreenRect(edgeId);
    if (domRect) {
      setScreenPos({ x: domRect.x + domRect.width / 2, y: domRect.y + domRect.height / 2 });
      return;
    }

    // 2) Fallback: compute from node positions
    if (!nodes || !edges) return;
    const edge = edges.find((e) => String(e.arrow_uuid ?? e.id) === String(edgeId));
    if (!edge) return;

    const sourceId = String(edge.source_concept_uuid ?? edge.source);
    const targetId = String(edge.target_concept_uuid ?? edge.target);
    const sourceNode = nodes.find((n) => n.id === sourceId);
    const targetNode = nodes.find((n) => n.id === targetId);
    if (!sourceNode || !targetNode) return;

    const NODE_WIDTH = 160;
    const NODE_HEIGHT = 80;
    const midFlow = {
      x: (sourceNode.position.x + targetNode.position.x) / 2 + NODE_WIDTH / 2,
      y: (sourceNode.position.y + targetNode.position.y) / 2 + NODE_HEIGHT / 2,
    };
    const screen = flowToScreenPosition(midFlow);
    setScreenPos(screen);
  }, [edgeId, nodes, edges, flowToScreenPosition]);

  // Recompute screen position on viewport change (AC-2)
  useOnViewportChange({ onChange: computeScreenPos });

  // --- Initialisation: runs ONCE when edgeId changes ---
  useEffect(() => {
    if (!edgeId || edgeId === initialisedForEdgeRef.current) return;

    initialisedForEdgeRef.current = edgeId;
    labelFieldRef.current = activeLabelField;
    labelInputRef.current = startLabelInput({ objectKind: 'arrow', objectId: String(edgeId), property: activeLabelField });
    const label = currentLabelFromYjs;
    originalValueRef.current = label;
    setEditValue(label);
    editValueRef.current = label;

    // Position immediately (needs a frame for DOM to have the edge label rendered)
    requestAnimationFrame(() => {
      computeScreenPos();
      // Focus + select after position is settled
      requestAnimationFrame(() => {
        if (inputRef.current) {
          inputRef.current.focus();
          inputRef.current.select();
        }
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally only on edgeId change
  }, [edgeId]);

  // Switching objects or unmounting keeps the value, just like click-away.
  useEffect(() => () => {
    const handle = labelInputRef.current;
    labelInputRef.current = null;
    if (handle) commitInputRef.current(handle);
    initialisedForEdgeRef.current = null;
    labelFieldRef.current = null;
  }, [edgeId]);

  // --- Hide the default React Flow label while editing (AC visual) ---
  useEffect(() => {
    if (!edgeId) return;
    const edgeGroup = document.querySelector(`[data-testid="rf__edge-${edgeId}"]`);
    if (edgeGroup) {
      edgeGroup.classList.add('edge-label-hidden');
    }
    return () => {
      if (edgeGroup) {
        edgeGroup.classList.remove('edge-label-hidden');
      }
    };
  }, [edgeId]);

  // --- Editing actions ---

  const exitEditMode = useCallback(() => {
    if (edgeId) {
      // Default empty labels to "????" so edges always have a visible label
      // Story 014: For label_backward when flipped, allow empty (AC-3 of story 014)
      const isEmpty = editValueRef.current.trim() === '';
      const finalValue = (isEmpty && activeLabelField === 'label_forward') ? '????' : editValueRef.current;
      editValueRef.current = finalValue;
      updateEdgeField(String(edgeId), activeLabelField, finalValue, { labelInput: labelInputRef.current });
      if (commitLabelInput(labelInputRef.current) === false) return false;
      labelInputRef.current = null;
    }
    onClose();
    return true;
  }, [edgeId, updateEdgeField, commitLabelInput, onClose, activeLabelField]);

  const revertEdit = useCallback(() => {
    if (edgeId) {
      const handle = labelInputRef.current;
      if (cancelLabelInput(handle, () => (
        updateEdgeField(String(edgeId), activeLabelField, originalValueRef.current, { labelInput: handle })
      )) === false) return false;
      labelInputRef.current = null;
    }
    setEditValue(originalValueRef.current);
    editValueRef.current = originalValueRef.current;
    onClose();
    return true;
  }, [edgeId, updateEdgeField, cancelLabelInput, onClose, activeLabelField]);

  const handleChange = useCallback(
    (e) => {
      const newValue = e.target.value;
      if (edgeId && updateEdgeField(String(edgeId), activeLabelField, newValue, { labelInput: labelInputRef.current }) === false) return;
      setEditValue(newValue);
      editValueRef.current = newValue;
    },
    [edgeId, updateEdgeField, activeLabelField],
  );

  const handleKeyDown = useCallback(
    (e) => {
      e.stopPropagation();

      if (e.key === 'Enter') {
        e.preventDefault();
        exitEditMode();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        if (exitEditMode() === false) return;
        if (tabFocusNodeId) {
          // Story 010 AC-4: compound creation — Tab moves focus to the new node's title
          setTimeout(() => {
            window.dispatchEvent(
              new CustomEvent('graph:rename-node', { detail: { nodeId: tabFocusNodeId } }),
            );
            onTabComplete?.();
          }, 100);
        } else {
          const pane = document.querySelector('.react-flow__pane');
          pane?.focus();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        revertEdit();
      }
    },
    [exitEditMode, revertEdit, tabFocusNodeId, onTabComplete],
  );

  // Prevent mouse events from triggering canvas pan / node drag (AC-8)
  const stopPropagation = useCallback((e) => {
    e.stopPropagation();
  }, []);

  // Click-outside detection (mouse, touch and pen): keeps value and exits (AC-7)
  useEffect(() => {
    if (!edgeId) return;

    const handleClickOutside = (e) => {
      if (inputRef.current && !inputRef.current.contains(e.target)) {
        exitEditMode();
      }
    };

    const rafId = requestAnimationFrame(() => {
      document.addEventListener('pointerdown', handleClickOutside, true);
    });

    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('pointerdown', handleClickOutside, true);
    };
  }, [edgeId, exitEditMode]);

  // Sync remote Y.js label changes into local edit value while editing
  // (only if it differs from what we wrote — i.e. a collaborator changed it)
  useEffect(() => {
    if (!edgeId || initialisedForEdgeRef.current !== edgeId) return;
    setEditValue((prev) => {
      // Only update if the Y.js value differs from our local value
      // (meaning a remote collaborator changed it)
      if (prev !== currentLabelFromYjs && editValueRef.current !== currentLabelFromYjs) {
        editValueRef.current = currentLabelFromYjs;
        return currentLabelFromYjs;
      }
      return prev;
    });
  }, [edgeId, currentLabelFromYjs]);

  if (!edgeId) return null;

  return (
    <div
      className="inline-edge-label-input-overlay"
      style={{
        position: 'fixed',
        left: screenPos.x,
        top: screenPos.y,
        transform: 'translate(-50%, -50%)',
        zIndex: 1000,
        pointerEvents: 'auto',
      }}
    >
      <input
        ref={inputRef}
        value={editValue}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onMouseDown={stopPropagation}
        onMouseUp={stopPropagation}
        onClick={stopPropagation}
        onPointerDown={stopPropagation}
        aria-label="Edit edge label"
        data-testid="inline-edge-label-input"
        className="nodrag nopan nowheel inline-edge-label-input"
      />
    </div>
  );
}
