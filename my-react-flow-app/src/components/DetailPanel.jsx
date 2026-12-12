import { useState, useEffect, useRef, useCallback } from 'react';

import { X } from 'lucide-react';
import { Hint } from './Hint';
import { useAtomValue, useStore } from 'jotai';
import { MarkdownEditor } from './MarkdownEditor';
import { AttributeForm } from './AttributeForm';
import { SubsetTagControl } from './SubsetTagControl';
import { entityAtomFamily, allEntitiesAtom } from '../store/knowledgeGraphAtoms';
import { reportDuplicateTitle } from '../store/duplicateTitleAtoms';
import { isNodeUnfinished, validateNode } from '../utils/nodeValidation';
import { getEntityColor } from '../utils/colorUtils';
import { ensureUniqueLabel, formatTypeName } from '../utils/labelUtils';
import {
  getDefaultDetailPanelWidth,
  getDetailPanelFrame,
  getNodeCenterScreenPosition,
} from '../utils/flowLayoutGeometry';
import { useYjs } from '../contexts/YjsContext';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';

export function DetailPanel({
  nodeTitle,
  onClose,
  onWikiLinkClick,
  onCreateEntityFromWiki,
  onEnsureRelationFromWiki,
  graphEdges = [],
  visibleEntityIds = null,
  onCreateEdge,
  nodeId,
  nodePosition,
  viewport,
  fieldToHighlight,
  onHighlightComplete,
  onPanelWidthChange,
}) {
  const [isAnimating, setIsAnimating] = useState(true);
  const [highlightedField, setHighlightedField] = useState(null);
  const [panelWidth, setPanelWidth] = useState(null); // null = default width
  const [isDragging, setIsDragging] = useState(false);
  // Inline title editing state
  const [isTitleEditing, setIsTitleEditing] = useState(false);
  const [titleEditValue, setTitleEditValue] = useState('');
  const titleEditRef = useRef(''); // mirrors titleEditValue for use in callbacks
  const titleOriginalRef = useRef(''); // value at focus time for Escape revert
  const labelInputRef = useRef(null);
  const titleInputRef = useRef(null);
  const panelRef = useRef(null);
  const fieldRefs = useRef({});
  const dragStartXRef = useRef(0);
  const dragStartWidthRef = useRef(0);

  // Min/max constraints for panel resize
  const MIN_PANEL_WIDTH = 320;
  const getMaxPanelWidth = () => Math.round(window.innerWidth * 0.75);
  const getDefaultPanelWidth = () => getDefaultDetailPanelWidth(window.innerWidth);

  // Y.js operations - writes go through Y.js, which syncs to Jotai
  const { updateEntityField, getEntityTypedScope, startLabelInput, commitLabelInput, cancelLabelInput } = useYjs();
  const commitInputRef = useRef(commitLabelInput);
  commitInputRef.current = commitLabelInput;
  const { schema, graphSubset, getSchemaForType } = useSchemaDiscovery();

  // Jotai atoms - read-only subscription for fine-grained updates
  // Writes now go through Y.js (see handleAttributeUpdate below)
  const entity = useAtomValue(entityAtomFamily(String(nodeId)));
  // All entities needed for MarkdownEditor wiki link resolution
  const entities = useAtomValue(allEntitiesAtom);
  // Read at commit time only (design section 8).
  const store = useStore();

  const entityType = entity?.type_name || 'nugget';
  const entityColor = getEntityColor(entityType, schema);
  const subsetField = getSchemaForType(entityType).find(
    (attribute) => attribute.name === graphSubset.fieldName,
  );
  const getEditScope = useCallback(() => getEntityTypedScope(String(nodeId)), [getEntityTypedScope, nodeId]);

  // Reset animation when node changes - start immediately
  useEffect(() => {
    setIsAnimating(true);
    const timer = setTimeout(() => setIsAnimating(false), 50);
    return () => clearTimeout(timer);
  }, [nodeId]);

  // Handle field highlighting when a todo item is clicked
  useEffect(() => {
    if (fieldToHighlight && fieldRefs.current[fieldToHighlight]) {
      const element = fieldRefs.current[fieldToHighlight];
      
      // Set the highlighted field for visual feedback
      setHighlightedField(fieldToHighlight);
      
      // Focus the element
      if (element.focus) {
        element.focus();
      }
      
      // Scroll into view if needed
      if (element.scrollIntoView) {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      
      // Clear highlight after animation
      const timer = setTimeout(() => {
        setHighlightedField(null);
        onHighlightComplete?.();
      }, 1500);
      
      return () => clearTimeout(timer);
    }
  }, [fieldToHighlight, onHighlightComplete]);

  // Drag-to-resize handler
  const handleResizeMouseDown = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
    dragStartXRef.current = e.clientX;
    dragStartWidthRef.current = panelRef.current?.offsetWidth || getDefaultPanelWidth();

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const maxWidth = getMaxPanelWidth();

    const handleMouseMove = (moveEvent) => {
      const deltaX = moveEvent.clientX - dragStartXRef.current;
      const newWidth = Math.min(
        maxWidth,
        Math.max(MIN_PANEL_WIDTH, dragStartWidthRef.current + deltaX),
      );
      setPanelWidth(newWidth);
    };

    const handleMouseUp = () => {
      setIsDragging(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }, []);

  // Double-click resize handle to reset to default width
  const handleResizeDoubleClick = useCallback(() => {
    setPanelWidth(null);
  }, []);

  // --- Inline title editing handlers (hooks must be before early return) ---
  const startTitleEdit = useCallback(() => {
    if (isTitleEditing) return;
    labelInputRef.current = startLabelInput({ objectKind: 'concept', objectId: String(nodeId), property: 'label' });
    const currentLabel = entity?.label || nodeTitle || '';
    titleOriginalRef.current = currentLabel;
    setTitleEditValue(currentLabel);
    titleEditRef.current = currentLabel;
    setIsTitleEditing(true);
  }, [entity?.label, nodeTitle, nodeId, isTitleEditing, startLabelInput]);

  const exitTitleEdit = useCallback(() => {
    // If the user cleared the title, replace with placeholder
    let finalValue = titleEditRef.current;
    if (!finalValue || finalValue.trim() === '') {
      finalValue = '????';
      setTitleEditValue(finalValue);
      titleEditRef.current = finalValue;
    }
    // Ensure final value is persisted. A title that another concept already has becomes "Title (2)".
    updateEntityField(String(nodeId), 'label', ensureUniqueLabel(finalValue, entities, String(nodeId)), { labelInput: labelInputRef.current });
    if (commitLabelInput(labelInputRef.current) === false) return false;
    labelInputRef.current = null;
    setIsTitleEditing(false);
    // The title as typed: a concept that the filter hides may have it (design section 8).
    if (finalValue !== titleOriginalRef.current) reportDuplicateTitle(store, finalValue, nodeId);
    return true;
  }, [nodeId, entities, store, updateEntityField, commitLabelInput]);

  const revertTitleEdit = useCallback(() => {
    const handle = labelInputRef.current;
    if (cancelLabelInput(handle, () => (
      updateEntityField(String(nodeId), 'label', titleOriginalRef.current, { labelInput: handle })
    )) === false) return false;
    labelInputRef.current = null;
    setTitleEditValue(titleOriginalRef.current);
    titleEditRef.current = titleOriginalRef.current;
    setIsTitleEditing(false);
    return true;
  }, [nodeId, updateEntityField, cancelLabelInput]);

  const handleTitleChange = useCallback((e) => {
    const newValue = e.target.value;
    if (updateEntityField(String(nodeId), 'label', newValue, { labelInput: labelInputRef.current }) === false) return;
    setTitleEditValue(newValue);
    titleEditRef.current = newValue;
  }, [nodeId, updateEntityField]);

  const handleTitleKeyDown = useCallback((e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      exitTitleEdit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      // #18 AC-7: Escape here reverts the typed title (the keystrokes already
      // reached Y.js) and closes the panel, so one Escape undoes the edit and
      // the focus context in a single gesture.
      if (revertTitleEdit() === false) return;
      onClose?.();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      exitTitleEdit();
    }
  }, [exitTitleEdit, revertTitleEdit, onClose]);

  // Focus input when entering title edit mode
  useEffect(() => {
    if (isTitleEditing && titleInputRef.current) {
      titleInputRef.current.focus();
      titleInputRef.current.select();
    }
  }, [isTitleEditing]);

  // Reset title editing when node changes
  useEffect(() => {
    setIsTitleEditing(false);
    return () => {
      const handle = labelInputRef.current;
      labelInputRef.current = null;
      if (handle) commitInputRef.current(handle);
    };
  }, [nodeId]);

  useEffect(() => {
    onPanelWidthChange?.(panelWidth);
  }, [onPanelWidthChange, panelWidth]);

  useEffect(() => {
    return () => {
      onPanelWidthChange?.(null);
    };
  }, [onPanelWidthChange]);

  if (!nodeTitle || !entity) return null;

  // Calculate initial position based on node's screen position BEFORE viewport animation
  const getInitialStyle = () => {
    if (!nodePosition || !viewport || !isAnimating) return {};
    
    const nodeScreenPosition = getNodeCenterScreenPosition(nodePosition, viewport);
    const panelFrame = getDetailPanelFrame({
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      panelWidth,
    });
    
    // Calculate translation needed to move panel center to node's current screen position
    const translateX = nodeScreenPosition.x - panelFrame.centerX;
    const translateY = nodeScreenPosition.y - panelFrame.centerY;
    
    return {
      transform: `translate(${translateX}px, ${translateY}px) scale(0.05)`,
      opacity: 0.6,
    };
  };

  const initialStyle = getInitialStyle();

  const handleAttributeUpdate = (field, value, options) => {
    let finalValue = value;
    if (field === 'label') {
      finalValue = ensureUniqueLabel(value, entities, String(nodeId));
    }
    // Update through Y.js - Y.js observers will sync to Jotai
    return updateEntityField(String(nodeId), field, finalValue, options);
  };

  return (
    <div
      ref={panelRef}
      data-testid="detail-panel"
      data-node-id={nodeId}
      className={`@container absolute left-6 top-8 bottom-8 rounded-lg flex flex-col overflow-hidden z-10 ${isDragging ? '' : 'transition-all duration-500 ease-out'}`}
      style={{
        ...initialStyle,
        width: `${panelWidth ?? getDefaultPanelWidth()}px`,
        backgroundColor: 'rgba(243, 239, 232, 0.92)',
        boxShadow: '0 8px 30px rgba(0, 0, 0, 0.12), -4px 0 16px rgba(0, 0, 0, 0.06), 4px 0 16px rgba(0, 0, 0, 0.06)',
      }}
    >
      {/* Header with colored title bar overlay */}
      <div className="relative px-8 pb-4 pt-8" style={{ backgroundColor: '#ebe4da' }}>
        {/* Colored line — extends across top, stops before border-radius */}
        <div
          className="pointer-events-none absolute left-0 top-0 right-3 h-[2px]"
          style={{ backgroundColor: entityColor }}
        />
        {/* Type badge — overlaps top-left corner */}
        <span
          className="absolute left-0 top-0 inline-flex items-center rounded-br-md px-3 pb-1 pt-1.5 text-[10px] font-semibold uppercase leading-none tracking-[0.14em] text-white/95"
          style={{ backgroundColor: entityColor }}
        >
          <span style={{ wordSpacing: '0.15em' }}>{formatTypeName(entityType)}</span>
        </span>
        {isTitleEditing ? (
          <input
            ref={titleInputRef}
            value={titleEditValue}
            onChange={handleTitleChange}
            onKeyDown={handleTitleKeyDown}
            onBlur={exitTitleEdit}
            className="w-full text-4xl font-bold text-gray-900 pr-10 bg-transparent border-b-2 border-primary/60 outline-none"
            style={{ fontFamily: isNodeUnfinished(entity, schema) ? 'var(--font-handwritten)' : 'var(--font-sans)' }}
            aria-label="Edit concept title"
          />
        ) : (
          <Hint label="Rename" combo={['Enter']} side="bottom" describes>
          <h1
            className="text-4xl font-bold text-gray-900 pr-10 cursor-text hover:bg-black/[0.03] rounded-sm transition-colors"
            style={{ fontFamily: isNodeUnfinished(entity, schema) ? 'var(--font-handwritten)' : 'var(--font-sans)' }}
            onClick={startTitleEdit}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') startTitleEdit(); }}
          >
            {entity?.label || nodeTitle}
          </h1>
          </Hint>
        )}
        {isNodeUnfinished(entity, schema) && (() => {
          const issues = validateNode(entity, schema);
          const isUFC = entityType === 'unidentified_flying_concept';
          const wikiIssue = issues.find(i => i.field === 'has_wiki');
          const neededLabels = issues
            .filter(i => i.field !== 'type_name' && i.field !== 'label' && i.field !== 'has_wiki')
            .map(i => `'${i.label}'`);
          const listText = neededLabels.length > 1
            ? neededLabels.slice(0, -1).join(', ') + ' and ' + neededLabels[neededLabels.length - 1]
            : neededLabels[0];
          return (
            <div className="mt-2 text-xs leading-relaxed" style={{ fontFamily: 'var(--font-sans)', color: '#64748E' }}>
              <div>This concept is not finished yet.</div>
              {isUFC && <div>What type should it be?</div>}
              {neededLabels.length > 0 && (
                <div>{neededLabels.length === 1 ? 'Data field' : 'Data fields'} {listText} {neededLabels.length === 1 ? 'needs' : 'need'} to be filled out.</div>
              )}
              {wikiIssue && <div>It does not have a wiki article yet.</div>}
            </div>
          );
        })()}
        {subsetField && (
          <SubsetTagControl
            fieldName={graphSubset.fieldName}
            label={subsetField.label || graphSubset.fieldName.replace(/_/g, ' ')}
            value={entity[graphSubset.fieldName]}
            assignedValues={graphSubset.assignedValues}
            onEditStart={getEditScope}
            onChange={(value, options) => handleAttributeUpdate(graphSubset.fieldName, value, options)}
            fieldRef={(element) => { fieldRefs.current[graphSubset.fieldName] = element; }}
            highlighted={highlightedField === graphSubset.fieldName}
          />
        )}
        <Hint label="Close panel" side="bottom">
          <button
            onClick={onClose}
            className="absolute top-3 right-3 p-1.5 rounded-full text-gray-400 hover:text-gray-600 transition-all duration-200 hover:scale-110 hover:bg-black/5"
            aria-label="Close panel"
          >
            <X className="w-5 h-5" />
          </button>
        </Hint>
      </div>

      {/* Content area with wiki editor and bottom-anchored properties */}
      <div className="relative flex-1 overflow-hidden">
        {/* Wiki Editor - Full height, scrollable */}
        <div className="h-full overflow-auto" style={{ backgroundColor: 'rgba(247, 243, 237, 0.88)' }}>
          <MarkdownEditor
            key={nodeId}
            entityId={nodeId}
            onWikiLinkClick={onWikiLinkClick}
            onCreateEntityFromWiki={onCreateEntityFromWiki}
            onEnsureRelationFromWiki={onEnsureRelationFromWiki}
            entities={entities}
            edges={graphEdges}
            visibleEntityIds={visibleEntityIds}
            onCreateEdge={onCreateEdge}
            isUnfinished={isNodeUnfinished(entity, schema)}
          />
        </div>

        {/* Properties panel - anchored at bottom */}
        <div className="absolute bottom-0 left-0 right-0 z-10 px-4">
          <AttributeForm
            entity={entity}
            onUpdate={handleAttributeUpdate}
            onEditStart={getEditScope}
            highlightedField={highlightedField}
            fieldRefs={fieldRefs}
            excludeFields={graphSubset.fieldName ? [graphSubset.fieldName] : []}
          />
        </div>
      </div>

      {/* Drag handle — right edge (inside panel boundary) */}
      <Hint label="Drag to resize" detail="Double-click to reset" side="right" pointerOnly>
      <div
        className="absolute top-0 right-0 bottom-0 w-2 cursor-col-resize z-20 group/resize"
        onMouseDown={handleResizeMouseDown}
        onDoubleClick={handleResizeDoubleClick}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize editor panel"
        tabIndex={0}
      >
        {/* Visual indicator — appears on hover */}
        <div className="absolute top-1/2 -translate-y-1/2 right-0 w-[3px] h-10 rounded-full bg-gray-400/0 group-hover/resize:bg-gray-400/60 transition-colors duration-150" />
      </div>
      </Hint>
    </div>
  );
}
