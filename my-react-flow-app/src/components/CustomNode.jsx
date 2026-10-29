import { memo, useState, useRef, useEffect, useCallback } from 'react';
import { useAtomValue } from 'jotai';
import { entityAtomFamily } from '../store/knowledgeGraphAtoms';
import { isNodeUnfinished } from '../utils/nodeValidation';
import { getEntityColor } from '../utils/colorUtils';
import { formatTypeName } from '../utils/labelUtils';
import { useEntityFieldMutation } from '../contexts/YjsContext';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { useNodeMeasurementRefresh } from '../contexts/NodeMeasurementContext';
import { Tooltip, TooltipTrigger, TooltipContent } from './ui/tooltip';
import { BorderBeam } from './ui/border-beam';

// Connection handles (plans/g6-port-contract.md §5): plain DOM dots centred on
// the card border, read by src/graph/connection/ConnectionLayer.jsx through
// their data attributes. 10px circles, hidden until the card is hovered.
//
// The z-index keeps them above the node's content. Handles sit centred on the
// node border, so their inner half overlaps the content div; without an
// explicit stacking order that content (which has pointer-events) paints on
// top and swallows the pointerdown, so a drag from the handle never starts a
// connection. This is most visible when zoomed out (handles render only a few
// pixels wide), and affects real users — not just E2E drags.
//
// Source and target handles share each border position. The source handle is
// stacked above the target handle (z-20 over z-10) so a press lands on the
// source: the edge then runs from the card the drag started on to the card it
// is dropped on, which is what users got under React Flow too. (A drag from a
// target handle connects in reverse, so a target on top would flip every new
// edge.) Target handles remain the drop targets the layer prefers.
const HANDLE_POSITIONS = ['top', 'right', 'bottom', 'left'];

const handlePositionClass = {
  top: 'left-1/2 top-0',
  right: 'left-full top-1/2',
  bottom: 'left-1/2 top-full',
  left: 'left-0 top-1/2',
};

const handleBaseClass =
  'absolute w-2.5 h-2.5 border-0 rounded-full -translate-x-1/2 -translate-y-1/2 cursor-crosshair transition-all duration-200 opacity-0 group-hover:opacity-100';

const sourceHandleClass = `${handleBaseClass} z-20 bg-sky-400/70 hover:bg-sky-400 hover:shadow-[0_0_10px_rgba(56,189,248,0.6)]`;
const targetHandleClass = `${handleBaseClass} z-10 bg-violet-400/70 hover:bg-violet-400 hover:shadow-[0_0_10px_rgba(167,139,250,0.6)]`;

function stopNativePropagation(event) {
  event.stopPropagation();
}

// Native listeners, not React props: G6 forwards DOM events from the node's
// HTML container to its drag/click behaviours with listeners on that container,
// which run before React's delegated handlers at the root. Only a listener on
// the element itself stops the event first. (When the ConnectionLayer is
// enabled it claims handle presses even earlier, in the capture phase.)
function guardEvents(element, eventTypes) {
  eventTypes.forEach((type) => element.addEventListener(type, stopNativePropagation));
  return () => eventTypes.forEach((type) => element.removeEventListener(type, stopNativePropagation));
}

const HANDLE_GUARDED_EVENTS = ['pointerdown', 'mousedown'];
const RENAME_INPUT_GUARDED_EVENTS = ['pointerdown', 'mousedown', 'mouseup', 'click'];

function guardHandlePress(element) {
  return element ? guardEvents(element, HANDLE_GUARDED_EVENTS) : undefined;
}

function ConnectionHandle({ type, position }) {
  const handleId = type === 'source' ? position : `target-${position}`;
  return (
    <div
      ref={guardHandlePress}
      data-handle
      data-handle-type={type}
      data-handle-position={position}
      data-handleid={handleId}
      data-testid={`node-${type}-handle-${position}`}
      className={`${type === 'source' ? sourceHandleClass : targetHandleClass} ${handlePositionClass[position]}`}
    />
  );
}

function formatSubtitleValue(value) {
  if (value == null) {
    return '';
  }
  if (Array.isArray(value)) {
    return value
      .map(formatSubtitleValue)
      .filter(Boolean)
      .join(', ');
  }
  if (typeof value === 'string') {
    return value.trim();
  }
  return String(value);
}

// Exported for tests/unit/nodeSubtitles.test.js; it is pure and only used here.
// eslint-disable-next-line react-refresh/only-export-components
export function getSubtitleLines(entity, attributeNames) {
  if (!entity || !Array.isArray(attributeNames)) {
    return [];
  }
  return attributeNames.flatMap((attributeName) => {
    const value = formatSubtitleValue(entity[attributeName]);
    return value ? [{ attributeName, value }] : [];
  });
}

// Rendered by GraphCanvas through a portal into the node's host element
// (`[data-graph-node]`), with the React-Flow-style props `{ id, data, selected,
// dragging }`; `dragging` is not used by the card.
export function CustomNode({ id, data, selected }) {
  return <NodeCard id={id} data={data} selected={selected} />;
}

const NodeCard = memo(function NodeCard({ id, data, selected }) {
  const updateEntityField = useEntityFieldMutation();
  const { schema, getSubtitleAttributes } = useSchemaDiscovery();
  const requestMeasurement = useNodeMeasurementRefresh();
  const entity = useAtomValue(entityAtomFamily(String(id)));

  const [isEditing, setIsEditing] = useState(false);
  // Local edit value for instant input feedback (avoids Y.js round-trip delay)
  const [editValue, setEditValue] = useState('');
  // Ref mirrors editValue for use in callbacks without stale closures
  const editValueRef = useRef('');
  const inputRef = useRef(null);
  // The rename input must never start a node drag, canvas pan or node click
  // (see guardEvents); keep `inputRef` pointing at it for focus handling.
  const attachRenameInput = useCallback((element) => {
    inputRef.current = element;
    if (!element) return undefined;
    const release = guardEvents(element, RENAME_INPUT_GUARDED_EVENTS);
    return () => {
      release();
      inputRef.current = null;
    };
  }, []);
  const titleRef = useRef(null);
  // Store the title value at the moment editing started, for Escape revert
  const originalTitleRef = useRef('');
  const [isTruncated, setIsTruncated] = useState(false);

  const distance = data.distance ?? null;
  const isCCN = distance === 0;
  const isFlowSelected = selected && !isCCN;
  const isNeighbor = distance === 1;
  const isDistant = distance !== null && distance > 1;

  const entityType = entity?.type_name || 'nugget';
  const entityColor = getEntityColor(entityType, schema);
  // Unplaced nodes (created via the wiki "Create new…" flow, §15) get a simple
  // yellow background until a user manually drags them. The richer treatment
  // (floating shadow, wobble) is deferred to a later user story.
  const isUnplaced = entity?.is_unplaced === true;
  // Display title: when editing, show local state; otherwise, entity label from Y.js
  const entityTitle = entity?.label ?? data.label ?? 'Untitled';
  const title = isEditing ? editValue : entityTitle;
  const unfinished = isNodeUnfinished(entity, schema);
  const subtitleLines = getSubtitleLines(entity, getSubtitleAttributes(entityType));
  const subtitleSignature = JSON.stringify(subtitleLines);
  const subtitleMeasurementRequestKey = data.subtitleMeasurementRequestKey ?? subtitleSignature;

  // Subtitle values and schema metadata arrive outside the canvas's node
  // measurement cycle. Refresh after the DOM changes so the measured
  // dimensions (and with them the edge anchors on the card boundary) reflect
  // the current rendered content.
  const onSubtitleMeasured = data.onSubtitleMeasured;
  useEffect(() => requestMeasurement(String(id), () => {
    onSubtitleMeasured?.(String(id), subtitleMeasurementRequestKey);
  }), [onSubtitleMeasured, id, requestMeasurement, subtitleMeasurementRequestKey]);

  // Sync remote Y.js changes into local edit value while editing
  // (so collaborator edits appear in the input)
  useEffect(() => {
    if (isEditing && entity?.label != null) {
      // Only update if the remote change differs from what we have locally
      // This avoids overwriting the user's in-progress keystroke
      setEditValue((prev) => {
        // If entity label was changed by a remote collaborator (not our own write),
        // update local state. We detect "remote" by comparing with what we last wrote.
        // For simplicity, always sync from entity — our own writes will match anyway.
        if (prev !== entity.label) {
          return entity.label;
        }
        return prev;
      });
    }
  }, [isEditing, entity?.label]);

  // Detect whether the title text is truncated (overflows 2 lines)
  useEffect(() => {
    if (!isEditing && titleRef.current) {
      const el = titleRef.current;
      setIsTruncated(el.scrollHeight > el.clientHeight);
    }
  }, [entityTitle, isEditing]);

  const startEditing = useCallback(() => {
    // Store current title for Escape revert
    originalTitleRef.current = entityTitle;
    setEditValue(entityTitle);
    editValueRef.current = entityTitle;
    setIsEditing(true);
  }, [entityTitle]);

  const exitEditMode = useCallback(() => {
    // If the user cleared the title, replace with placeholder
    let finalValue = editValueRef.current;
    if (!finalValue || finalValue.trim() === '') {
      finalValue = '????';
      setEditValue(finalValue);
      editValueRef.current = finalValue;
    }
    // Ensure the final value is persisted to Y.js before exiting.
    // This guards against the atom not having propagated the last keystroke yet.
    updateEntityField(String(id), 'label', finalValue);
    setIsEditing(false);
  }, [id, updateEntityField]);

  const revertEdit = useCallback(() => {
    // Write the original value back to Y.js
    updateEntityField(String(id), 'label', originalTitleRef.current);
    setEditValue(originalTitleRef.current);
    editValueRef.current = originalTitleRef.current;
    setIsEditing(false);
  }, [id, updateEntityField]);

  const handleChange = useCallback((e) => {
    const newValue = e.target.value;
    // Update local state immediately for instant input feedback
    setEditValue(newValue);
    editValueRef.current = newValue;
    // Write to Y.js for collaborative sync (async round-trip is fine since
    // the input reads from local editValue, not from the entity atom)
    updateEntityField(String(id), 'label', newValue);
    // Guard against focus theft: the Y.js write triggers entity atom updates
    // which re-render the DetailPanel + MarkdownEditor (Lexical), and Lexical
    // can steal focus during its re-render cycle. Re-focus the input on next frame.
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [id, updateEntityField]);

  const handleKeyDown = useCallback((e) => {
    // Stop propagation to prevent the canvas's keyboard shortcuts
    e.stopPropagation();

    if (e.key === 'Enter') {
      e.preventDefault();
      // Value is already persisted in Y.js; just exit edit mode
      exitEditMode();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      // Value is already persisted in Y.js; exit edit mode and return focus to canvas
      exitEditMode();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      // Revert to pre-edit value
      revertEdit();
    }
  }, [exitEditMode, revertEdit]);

  // Focus and select on initial edit entry
  const hasSelectedOnEntryRef = useRef(false);
  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      if (!hasSelectedOnEntryRef.current) {
        inputRef.current.select();
        hasSelectedOnEntryRef.current = true;
      }
    }
    if (!isEditing) {
      hasSelectedOnEntryRef.current = false;
    }
  }, [isEditing]);

  // Click-outside detection via document mousedown (immune to React re-render blur)
  useEffect(() => {
    if (!isEditing) return;

    const handleClickOutside = (e) => {
      if (inputRef.current && !inputRef.current.contains(e.target)) {
        // Click-away: value is already persisted in Y.js, just exit
        exitEditMode();
      }
    };

    // Use a microtask delay so the listener isn't triggered by the same
    // double-click that opened editing
    const rafId = requestAnimationFrame(() => {
      document.addEventListener('mousedown', handleClickOutside, true);
    });

    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('mousedown', handleClickOutside, true);
    };
  }, [isEditing, exitEditMode]);

  useEffect(() => {
    const handleRename = (e) => {
      if (e.detail?.nodeId === id) startEditing();
    };
    window.addEventListener('graph:rename-node', handleRename);
    return () => window.removeEventListener('graph:rename-node', handleRename);
  }, [id, startEditing]);

  const fontStyle = unfinished
    ? { fontFamily: 'var(--font-handwritten)', fontWeight: 300 }
    : undefined;

  return (
    <div
      className={`
        group relative transition-opacity duration-500 ease-in-out
        ${isDistant ? 'opacity-30 hover:opacity-100' : 'opacity-100'}
      `}
      role="group"
      aria-label={`${formatTypeName(entityType)}: ${title}`}
    >
      {HANDLE_POSITIONS.map((position) => (
        <ConnectionHandle key={`source-${position}`} type="source" position={position} />
      ))}
      {HANDLE_POSITIONS.map((position) => (
        <ConnectionHandle key={`target-${position}`} type="target" position={position} />
      ))}

      <div
        // Test anchor for node-drag E2E: the whole card is draggable by the
        // canvas (only the rename input and the handles opt out, by stopping
        // their presses), so this is the element tests grab to move a node.
        // Purely an attribute — no visual or behavioural effect.
        data-testid="node-drag-handle"
        className={`
          relative min-w-[140px] max-w-[220px] overflow-hidden rounded-xl
          transition-all duration-200 ease-out cursor-pointer select-none
          ${isCCN
            ? 'bg-[#ebe4da] dark:bg-[#2b2926]/92 scale-[1.2]'
            : isFlowSelected
              ? 'bg-[#dce6f0] dark:bg-[#1e2a38]/92 scale-105'
              : isNeighbor
                ? 'bg-[#f7f3ed]/92 dark:bg-[#2b2926]/88 shadow-md'
                : isDistant
                  ? 'bg-[#ece5db]/55 dark:bg-[#24211e]/55 shadow-none'
                  : 'bg-[#f7f3ed]/92 dark:bg-[#2b2926]/88 shadow-sm hover:shadow-md hover:-translate-y-px'
          }
        `}
        style={{
          ...(isCCN ? {
            boxShadow: `0 4px 20px ${entityColor}25, 0 1px 6px rgba(0,0,0,0.06)`,
          } : isFlowSelected ? {
            boxShadow: '0 8px 25px rgba(37, 99, 235, 0.15), 0 4px 12px rgba(0,0,0,0.08)',
          } : {}),
          // Simple unplaced treatment: yellow background (overrides the
          // state-based Tailwind bg class). §15 — richer visuals deferred.
          ...(isUnplaced ? { backgroundColor: '#fdf3c4' } : {}),
        }}
        data-unplaced={isUnplaced ? 'true' : undefined}
      >
        <div
          className="pointer-events-none absolute left-0 top-0 right-3 h-[2px]"
          style={{ backgroundColor: entityColor }}
        />

        <div className="flex">
          <span
            className="inline-flex items-center rounded-br-md px-2.5 pb-0.75 pt-1.5 text-[9px] font-semibold uppercase leading-none tracking-[0.16em] text-white/95"
            style={{ backgroundColor: entityColor }}
          >
            <span style={{ wordSpacing: '0.15em' }}>
              {entityType === 'unidentified_flying_concept' ? 'UFC' : formatTypeName(entityType)}
            </span>
          </span>
        </div>

        <div className="flex min-h-[48px] flex-col items-center justify-center px-3 pb-2.5 pt-1.5">
          {isEditing ? (
            <input
              ref={attachRenameInput}
              value={editValue}
              onChange={handleChange}
              onKeyDown={handleKeyDown}
              aria-label={`Rename ${title}`}
              className="nodrag nopan nowheel w-full bg-transparent border-b-2 border-primary/60 px-0 py-0.5 text-center text-[13px] font-semibold tracking-[-0.015em] text-foreground outline-none"
              style={{ caretColor: entityColor, ...fontStyle }}
            />
          ) : isTruncated ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <p
                  data-testid="node-title"
                  ref={titleRef}
                  className={`w-full text-center text-[13px] font-semibold leading-snug tracking-[-0.015em] line-clamp-2 ${isDistant ? 'text-muted-foreground' : 'text-foreground'}`}
                  style={fontStyle}
                >
                  {title}
                </p>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={4}>
                {title}
              </TooltipContent>
            </Tooltip>
          ) : (
            <p
              data-testid="node-title"
              ref={titleRef}
              className={`w-full text-center text-[13px] font-semibold leading-snug tracking-[-0.015em] line-clamp-2 ${isDistant ? 'text-muted-foreground' : 'text-foreground'}`}
              style={fontStyle}
            >
              {title}
            </p>
          )}
          {subtitleLines.length > 0 && (
            <div data-testid="node-subtitle" className="mt-1.5 w-full space-y-0.5 text-center">
              {subtitleLines.map(({ attributeName, value }) => (
                <p
                  key={attributeName}
                  data-testid="node-subtitle-line"
                  data-subtitle-attribute={attributeName}
                  className={`text-[11px] font-normal leading-snug ${isDistant ? 'text-muted-foreground/80' : 'text-muted-foreground'}`}
                >
                  {value}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>

      {unfinished && (
        <div className="absolute -inset-[4px] rounded-[16px] pointer-events-none overflow-hidden">
          <BorderBeam
            size={30}
            duration={4}
            colorFrom="#ef4444"
            colorTo="rgba(239, 68, 68, 0.2)"
            borderWidth={1.5}
          />
        </div>
      )}
    </div>
  );
});
