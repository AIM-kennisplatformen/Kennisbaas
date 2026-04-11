import { useState, useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useAtomValue } from 'jotai';
import { MarkdownEditor } from './MarkdownEditor';
import { AttributeForm } from './AttributeForm';
import { entityAtomFamily, allEntitiesAtom } from '../store/knowledgeGraphAtoms';
import { isNodeUnfinished } from '../utils/nodeValidation';
import { ensureUniqueLabel } from '../utils/labelUtils';
import { useYjs } from '../contexts/YjsContext';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';

export function DetailPanel({
  nodeTitle,
  wikiContent,
  onClose,
  onWikiLinkClick,
  nodeId,
  nodePosition,
  viewport,
  fieldToHighlight,
  onHighlightComplete
}) {
  const [isAnimating, setIsAnimating] = useState(true);
  const [highlightedField, setHighlightedField] = useState(null);
  const panelRef = useRef(null);
  const fieldRefs = useRef({});

  // Y.js operations - writes go through Y.js, which syncs to Jotai
  const { updateEntityField } = useYjs();
  const { schema } = useSchemaDiscovery();

  // Jotai atoms - read-only subscription for fine-grained updates
  // Writes now go through Y.js (see handleAttributeUpdate below)
  const entity = useAtomValue(entityAtomFamily(String(nodeId)));
  // All entities needed for MarkdownEditor wiki link resolution
  const entities = useAtomValue(allEntitiesAtom);
  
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

  if (!nodeTitle || !entity) return null;

  // Calculate initial position based on node's screen position BEFORE viewport animation
  const getInitialStyle = () => {
    if (!nodePosition || !viewport || !isAnimating) return {};
    
    // Convert node world coordinates to screen coordinates using CURRENT viewport
    // Formula: screenPos = (worldPos + nodeSize/2) * zoom + viewportPos
    const nodeScreenX = (nodePosition.x + 80) * viewport.zoom + viewport.x; // +80 for node width/2
    const nodeScreenY = (nodePosition.y + 40) * viewport.zoom + viewport.y; // +40 for node height/2
    
    // Calculate panel's normal center position (before transform)
    const finalPanelLeft = 24; // left-6 = 1.5rem = 24px
    const finalPanelTop = 32; // top-8 = 2rem = 32px
    const finalPanelWidth = window.innerWidth / 2 - 64; // 50% - 4rem
    const finalPanelHeight = window.innerHeight - 64; // bottom-8 to top-8
    
    const panelCenterX = finalPanelLeft + finalPanelWidth / 2;
    const panelCenterY = finalPanelTop + finalPanelHeight / 2;
    
    // Calculate translation needed to move panel center to node's current screen position
    const translateX = nodeScreenX - panelCenterX;
    const translateY = nodeScreenY - panelCenterY;
    
    return {
      transform: `translate(${translateX}px, ${translateY}px) scale(0.05)`,
      opacity: 0.6,
    };
  };

  const initialStyle = getInitialStyle();

  const handleAttributeUpdate = (field, value) => {
    let finalValue = value;
    if (field === 'label') {
      finalValue = ensureUniqueLabel(value, entities, String(nodeId));
    }
    // Update through Y.js - Y.js observers will sync to Jotai
    updateEntityField(String(nodeId), field, finalValue);
  };

  return (
    <div
      ref={panelRef}
      data-testid="detail-panel"
      className="@container absolute left-6 top-8 bottom-8 w-[calc(50%-3.5rem)] bg-white border border-gray-200 rounded-lg shadow-lg flex flex-col overflow-hidden z-10 transition-all duration-500 ease-out"
      style={initialStyle}
    >
      {/* Header - Spans full width */}
      <div className="px-8 pb-4 pt-8 flex items-center justify-between border-b border-gray-100">
        <h1
          className="text-6xl font-normal text-gray-900 mt-2"
          style={{ fontFamily: isNodeUnfinished(entity, schema) ? 'var(--font-handwritten)' : 'var(--font-serif)' }}
        >
          {nodeTitle}
        </h1>
        <button
          onClick={onClose}
          className="p-2 hover:bg-gray-100 rounded-full transition-colors"
          aria-label="Close panel"
        >
          <X className="w-6 h-6 text-gray-500" />
        </button>
      </div>

      {/* Content Area - Vertical by default, horizontal at 336px+ (21rem, where 1/3 > 7rem) */}
      <div className="flex flex-1 overflow-hidden flex-col @[336px]:flex-row">
        {/* Attribute Form - Bottom (max 25% height) by default, left column (33%) at 336px+ */}
        <div className="order-2 max-h-[25%] w-full p-4 border-t border-gray-100 overflow-y-auto shrink-0 @[336px]:order-1 @[336px]:max-h-none @[336px]:w-1/3 @[336px]:border-t-0 @[336px]:border-r">
          <AttributeForm
            entity={entity}
            onUpdate={handleAttributeUpdate}
            highlightedField={highlightedField}
            fieldRefs={fieldRefs}
          />
        </div>

        {/* Wiki Editor - Top (flex-1) by default, right column (67%) at 336px+ */}
        <div className="order-1 flex-1 overflow-auto bg-white @[336px]:order-2 @[336px]:w-2/3">
          <MarkdownEditor
            key={nodeId}
            entityId={nodeId}
            markdown={wikiContent}
            onWikiLinkClick={onWikiLinkClick}
            entities={entities}
            isUnfinished={isNodeUnfinished(entity, schema)}
          />
        </div>
      </div>
    </div>
  );
}
