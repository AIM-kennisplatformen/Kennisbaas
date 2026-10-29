import { useState, useRef, useEffect, useCallback } from 'react';
import { useGraphApi } from '@/graph/GraphApiContext';
import { useViewportChange } from '@/graph/useViewportChange';
import { useYjs } from '../contexts/YjsContext';

// Size of a card before the canvas measured it (GraphCanvas uses the same
// default, plans/g6-port-contract.md §3).
const DEFAULT_NODE_WIDTH = 160;
const DEFAULT_NODE_HEIGHT = 80;

function nodeCenter(node) {
  const width = node.measured?.width ?? node.width ?? DEFAULT_NODE_WIDTH;
  const height = node.measured?.height ?? node.height ?? DEFAULT_NODE_HEIGHT;
  return { x: node.position.x + width / 2, y: node.position.y + height / 2 };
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
 * @param {Array} props.nodes - Current graph nodes (for fallback midpoint calculation)
 * @param {Array} props.edges - Current graph edges (normalised, with source/target UUIDs)
 * @param {function} props.onClose - Callback when editing ends
 * @param {string|null} [props.tabFocusNodeId] - If set, Tab moves focus to this node's title (story 010 compound creation)
 * @param {function} [props.onTabComplete] - Called after Tab chain completes (clears compound state)
 */
export function InlineEdgeLabelInput({ edgeId, nodes, edges, onClose, tabFocusNodeId, onTabComplete }) {
  const { updateEdgeField, edgesMap } = useYjs();
  const graphApi = useGraphApi();

  // Local edit value for instant feedback
  const [editValue, setEditValue] = useState('');
  const editValueRef = useRef('');
  const originalValueRef = useRef('');
  const inputRef = useRef(null);
  // Track the edgeId we've initialised for, so the init effect runs once per edit session
  const initialisedForEdgeRef = useRef(null);
  const [screenPos, setScreenPos] = useState({ x: 0, y: 0 });

  // Story 014: Determine which label field to edit based on flipped_direction
  const edgeData = edgeId && edgesMap ? edgesMap.get(String(edgeId)) : null;
  const isFlipped = edgeData?.flipped_direction === true;
  const activeLabelField = isFlipped ? 'label_backward' : 'label_forward';

  // Resolve the edge data from the Y.js map (reading the direction-appropriate label)
  const currentLabelFromYjs =
    edgeId && edgeData ? (edgeData[activeLabelField] ?? '') : '';

  // --- Position calculation ---

  // Edges are drawn on the canvas and have no DOM: ask the graph for the
  // label's position, fall back to node-midpoint math. Both are client
  // coordinates, which is what the `position: fixed` overlay needs.
  const computeScreenPos = useCallback(() => {
    if (!edgeId) return;

    // 1) The rendered label centre (or edge midpoint) from the canvas
    const labelPosition = graphApi.getEdgeLabelScreenPosition(String(edgeId));
    if (labelPosition) {
      setScreenPos({ x: labelPosition.x, y: labelPosition.y });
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

    const sourceCenter = nodeCenter(sourceNode);
    const targetCenter = nodeCenter(targetNode);
    const midFlow = {
      x: (sourceCenter.x + targetCenter.x) / 2,
      y: (sourceCenter.y + targetCenter.y) / 2,
    };
    setScreenPos(graphApi.flowToScreenPosition(midFlow));
  }, [edgeId, nodes, edges, graphApi]);

  // Recompute screen position on viewport change (AC-2)
  useViewportChange(computeScreenPos);

  // --- Initialisation: runs ONCE when edgeId changes ---
  useEffect(() => {
    if (!edgeId || edgeId === initialisedForEdgeRef.current) return;

    initialisedForEdgeRef.current = edgeId;
    const label = currentLabelFromYjs;
    originalValueRef.current = label;
    setEditValue(label);
    editValueRef.current = label;

    // Position after a frame, so the canvas has drawn the edge and its label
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

  // Reset initialisation tracker when editing ends
  useEffect(() => {
    if (!edgeId) {
      initialisedForEdgeRef.current = null;
    }
  }, [edgeId]);

  // The edge's own label stays drawn underneath: the input's opaque
  // background covers it (edges have no DOM to hide with CSS any more).

  // --- Editing actions ---

  const exitEditMode = useCallback(() => {
    if (edgeId) {
      // Default empty labels to "????" so edges always have a visible label
      // Story 014: For label_backward when flipped, allow empty (AC-3 of story 014)
      const isEmpty = editValueRef.current.trim() === '';
      const finalValue = (isEmpty && activeLabelField === 'label_forward') ? '????' : editValueRef.current;
      editValueRef.current = finalValue;
      updateEdgeField(String(edgeId), activeLabelField, finalValue);
    }
    onClose();
  }, [edgeId, updateEdgeField, onClose, activeLabelField]);

  const revertEdit = useCallback(() => {
    if (edgeId) {
      updateEdgeField(String(edgeId), activeLabelField, originalValueRef.current);
    }
    setEditValue(originalValueRef.current);
    editValueRef.current = originalValueRef.current;
    onClose();
  }, [edgeId, updateEdgeField, onClose, activeLabelField]);

  const handleChange = useCallback(
    (e) => {
      const newValue = e.target.value;
      setEditValue(newValue);
      editValueRef.current = newValue;
      // Immediate Y.js write (AC-3)
      if (edgeId) {
        updateEdgeField(String(edgeId), activeLabelField, newValue);
      }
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
        exitEditMode();
        if (tabFocusNodeId) {
          // Story 010 AC-4: compound creation — Tab moves focus to the new node's title
          setTimeout(() => {
            window.dispatchEvent(
              new CustomEvent('graph:rename-node', { detail: { nodeId: tabFocusNodeId } }),
            );
            onTabComplete?.();
          }, 100);
        } else {
          const pane = document.querySelector('[data-testid="graph-pane"]')
            ?? document.querySelector('[data-testid="graph-canvas"]');
          pane?.focus?.({ preventScroll: true });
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

  // Click-outside detection: keeps value and exits (AC-7)
  useEffect(() => {
    if (!edgeId) return;

    const handleClickOutside = (e) => {
      if (inputRef.current && !inputRef.current.contains(e.target)) {
        exitEditMode();
      }
    };

    const rafId = requestAnimationFrame(() => {
      document.addEventListener('mousedown', handleClickOutside, true);
    });

    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('mousedown', handleClickOutside, true);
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
