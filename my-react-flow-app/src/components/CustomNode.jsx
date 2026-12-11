import { memo, useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import { Handle, Position } from '@xyflow/react';
import { useAtomValue, useStore } from 'jotai';
import { entityAtomFamily } from '../store/knowledgeGraphAtoms';
import { isHeldAtomFamily, isHitAtomFamily } from '../store/searchAtoms';
import { reportDuplicateTitle } from '../store/duplicateTitleAtoms';
import { isNodeUnfinished } from '../utils/nodeValidation';
import { getEntityColor } from '../utils/colorUtils';
import { formatTypeName } from '../utils/labelUtils';
import { useEntityFieldMutation, useLabelInputMutations } from '../contexts/YjsContext';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { useNodeMeasurementRefresh } from '../contexts/NodeMeasurementContext';
import { Tooltip, TooltipTrigger, TooltipContent } from './ui/tooltip';
import { BorderBeam } from './ui/border-beam';
import { Hint } from './Hint';
import { HiddenNeighboursBadge } from './HiddenNeighboursBadge';

// `!z-10` keeps the connectable handles above the node's content. Handles sit
// centred on the node border, so their inner half overlaps the content div;
// without an explicit stacking order that content (which has pointer-events)
// paints on top and swallows the pointerdown, so a drag from the handle never
// starts a connection. This is most visible when zoomed out (handles render
// only a few pixels wide), and affects real users — not just E2E drags.
const handleBaseClass =
  '!w-2.5 !h-2.5 !border-0 !rounded-full transition-all duration-200 !opacity-0 group-hover:!opacity-100 !z-10';

const sourceHandleClass = `${handleBaseClass} !bg-sky-400/70 hover:!bg-sky-400 hover:!shadow-[0_0_10px_rgba(56,189,248,0.6)]`;
const targetHandleClass = `${handleBaseClass} !bg-violet-400/70 hover:!bg-violet-400 hover:!shadow-[0_0_10px_rgba(167,139,250,0.6)]`;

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

export function getSubtitleLines(entity, attributeNames) {
  if (!entity || !Array.isArray(attributeNames)) {
    return [];
  }
  return attributeNames.flatMap((attributeName) => {
    const value = formatSubtitleValue(entity[attributeName]);
    return value ? [{ attributeName, value }] : [];
  });
}

export function CustomNode({ id, data, selected }) {
  return <NodeCard id={id} data={data} selected={selected} />;
}

const NodeCard = memo(function NodeCard({ id, data, selected }) {
  const updateEntityField = useEntityFieldMutation();
  const { startLabelInput, commitLabelInput, cancelLabelInput } = useLabelInputMutations();
  const { schema, getSubtitleAttributes } = useSchemaDiscovery();
  const requestMeasurement = useNodeMeasurementRefresh();
  const entity = useAtomValue(entityAtomFamily(String(id)));
  // Read at commit time only (design section 8): the set of hidden concepts is never a subscription of a card.
  const store = useStore();
  // A match of what is typed in the search box (design section 4). Only a card whose answer flips renders again.
  const isSearchHit = useAtomValue(isHitAtomFamily(String(id)));
  // Shown although the filter does not match it (design section 6). Like the hit, only a card whose answer flips renders again.
  const isHeld = useAtomValue(isHeldAtomFamily(String(id)));
  const [heldTipOpen, setHeldTipOpen] = useState(false);

  const [isEditing, setIsEditing] = useState(false);
  // Local edit value for instant input feedback (avoids Y.js round-trip delay)
  const [editValue, setEditValue] = useState('');
  // Ref mirrors editValue for use in callbacks without stale closures
  const editValueRef = useRef('');
  const inputRef = useRef(null);
  const titleRef = useRef(null);
  const cardRef = useRef(null);
  const cardContentRef = useRef(null);
  // Store the title value at the moment editing started, for Escape revert
  const originalTitleRef = useRef('');
  const labelInputRef = useRef(null);
  const commitInputRef = useRef(commitLabelInput);
  commitInputRef.current = commitLabelInput;

  useEffect(() => () => {
    const handle = labelInputRef.current;
    labelInputRef.current = null;
    if (handle) commitInputRef.current(handle);
  }, [id]);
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

  // Measure natural content, not the rounded card: the content can shrink again
  // and observing it cannot feed the card's rounding back into its own size.
  useLayoutEffect(() => {
    const card = cardRef.current;
    const content = cardContentRef.current;
    let cancelMeasurement;
    let previousWidth;
    let previousHeight;
    const measure = (entries) => {
      const box = entries?.[0]?.borderBoxSize?.[0];
      const naturalSize = box ?? getComputedStyle(content);
      const width = Math.ceil((box ? box.inlineSize : parseFloat(naturalSize.width)) / 12) * 12;
      const height = Math.ceil((box ? box.blockSize : parseFloat(naturalSize.height)) / 12) * 12;
      if (width === previousWidth && height === previousHeight) return;
      previousWidth = width;
      previousHeight = height;
      card.style.width = `${width}px`;
      card.style.height = `${height}px`;
      cancelMeasurement?.();
      cancelMeasurement = requestMeasurement(String(id), () => {
        data.onSubtitleMeasured?.(String(id), subtitleMeasurementRequestKey);
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => {
      observer.disconnect();
      cancelMeasurement?.();
    };
  }, [data.onSubtitleMeasured, entityType, id, isEditing, requestMeasurement, subtitleMeasurementRequestKey, title, unfinished]);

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
    if (isEditing) return;
    labelInputRef.current = startLabelInput({ objectKind: 'concept', objectId: String(id), property: 'label' });
    // Store current title for Escape revert
    originalTitleRef.current = entityTitle;
    setEditValue(entityTitle);
    editValueRef.current = entityTitle;
    setIsEditing(true);
  }, [entityTitle, id, isEditing, startLabelInput]);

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
    updateEntityField(String(id), 'label', finalValue, { labelInput: labelInputRef.current });
    if (commitLabelInput(labelInputRef.current) === false) return false;
    labelInputRef.current = null;
    setIsEditing(false);
    if (finalValue !== originalTitleRef.current) reportDuplicateTitle(store, finalValue, id);
    return true;
  }, [id, store, updateEntityField, commitLabelInput]);

  const revertEdit = useCallback(() => {
    const handle = labelInputRef.current;
    if (cancelLabelInput(handle, () => (
      updateEntityField(String(id), 'label', originalTitleRef.current, { labelInput: handle })
    )) === false) return false;
    labelInputRef.current = null;
    setEditValue(originalTitleRef.current);
    editValueRef.current = originalTitleRef.current;
    setIsEditing(false);
    return true;
  }, [id, updateEntityField, cancelLabelInput]);

  const handleChange = useCallback((e) => {
    const newValue = e.target.value;
    if (updateEntityField(String(id), 'label', newValue, { labelInput: labelInputRef.current }) === false) return;
    // Update local state immediately for instant input feedback
    setEditValue(newValue);
    editValueRef.current = newValue;
    // Guard against focus theft: the Y.js write triggers entity atom updates
    // which re-render the DetailPanel + MarkdownEditor (Lexical), and Lexical
    // can steal focus during its re-render cycle. Re-focus the input on next frame.
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [id, updateEntityField]);

  const handleKeyDown = useCallback((e) => {
    // Stop propagation to prevent React Flow keyboard shortcuts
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

  // Prevent mouse events from triggering node drag or canvas pan
  const stopMousePropagation = useCallback((e) => {
    e.stopPropagation();
  }, []);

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

  // Click-outside detection via document pointerdown (mouse, touch and pen; immune to React re-render blur)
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
      document.addEventListener('pointerdown', handleClickOutside, true);
    });

    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('pointerdown', handleClickOutside, true);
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
    <Hint
      label="Does not match the filter. Stays until you refresh."
      pointerOnly
      open={isHeld && heldTipOpen}
      onOpenChange={setHeldTipOpen}
    >
    <div
      className={`
        group relative transition-opacity duration-500 ease-in-out
        ${isDistant ? 'opacity-30 hover:opacity-100' : 'opacity-100'}
      `}
      role="group"
      aria-label={`${formatTypeName(entityType)}: ${title}`}
    >
      <Handle
        type="source"
        position={Position.Top}
        id="top"
        data-testid="node-source-handle-top"
        className={sourceHandleClass}
      />
      <Handle type="source" position={Position.Right} id="right" className={sourceHandleClass} />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom"
        data-testid="node-source-handle-bottom"
        className={sourceHandleClass}
      />
      <Handle type="source" position={Position.Left} id="left" className={sourceHandleClass} />

      <Handle type="target" position={Position.Top} id="target-top" className={targetHandleClass} />
      <Handle type="target" position={Position.Right} id="target-right" className={targetHandleClass} />
      <Handle type="target" position={Position.Bottom} id="target-bottom" className={targetHandleClass} />
      <Handle type="target" position={Position.Left} id="target-left" className={targetHandleClass} />

      <div
        // Test anchor for node-drag E2E: the whole card is draggable by React
        // Flow (only the rename input / handles opt out via `nodrag`), so this
        // is the element tests grab to move a node. Purely an attribute — no
        // visual or behavioural effect.
        data-testid="node-drag-handle"
        data-graph-card=""
        ref={cardRef}
        className={`
          relative min-w-[144px] overflow-hidden rounded-xl
          transition-all duration-200 ease-out cursor-pointer select-none
          ${isSearchHit ? 'outline-3 outline-sky-500 outline-offset-2' : ''}
          ${isHeld && !isSearchHit ? 'outline-2 outline-dashed outline-slate-400 outline-offset-2' : ''}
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
          transitionProperty: 'background-color, box-shadow, transform, translate, scale, opacity',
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
        data-search-hit={isSearchHit ? 'true' : undefined}
        data-held={isHeld ? 'true' : undefined}
      >
        <div
          className="pointer-events-none absolute left-0 top-0 right-3 h-[2px]"
          style={{ backgroundColor: entityColor }}
        />

        <div ref={cardContentRef} className="mx-auto w-max min-w-[140px] max-w-[220px]">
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
              ref={inputRef}
              value={editValue}
              onChange={handleChange}
              onKeyDown={handleKeyDown}
              onMouseDown={stopMousePropagation}
              onMouseUp={stopMousePropagation}
              onClick={stopMousePropagation}
              onPointerDown={stopMousePropagation}
              aria-label={`Rename ${title}`}
              className="nodrag nopan nowheel w-full bg-transparent border-b-2 border-primary/60 px-0 py-0.5 text-center text-[13px] font-semibold tracking-[-0.015em] text-foreground outline-none"
              style={{ caretColor: entityColor, ...fontStyle }}
            />
          ) : isTruncated ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <p
                  data-testid="node-title"
                  data-graph-title=""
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
              data-graph-title=""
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
      </div>

      <HiddenNeighboursBadge id={id} />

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
    </Hint>
  );
});
