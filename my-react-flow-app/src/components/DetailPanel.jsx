import { useState, useEffect, useRef, useCallback } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { MarkdownEditor } from './MarkdownEditor';
import { AttributeForm } from './AttributeForm';
import { useKnowledgeGraph } from '../contexts/KnowledgeGraphContext';
import { getEntityColor } from '../utils/colorUtils';

const PANEL_WIDTH_STORAGE_KEY = 'knowledge-graph:detail-panel-width';
const PROPERTIES_COLLAPSED_STORAGE_KEY = 'knowledge-graph:detail-panel-properties-collapsed';
const PANEL_MIN_WIDTH = 540;

function getPanelMaxWidth() {
  if (typeof window === 'undefined') return 760;
  return Math.max(PANEL_MIN_WIDTH, Math.min(window.innerWidth - 120, Math.floor(window.innerWidth * 0.72)));
}

function clampPanelWidth(width) {
  return Math.min(Math.max(width, PANEL_MIN_WIDTH), getPanelMaxWidth());
}

function getStoredPanelWidth() {
  if (typeof window === 'undefined') return 760;
  const saved = window.localStorage.getItem(PANEL_WIDTH_STORAGE_KEY);
  const fallback = Math.round(window.innerWidth * 0.46);
  return clampPanelWidth(saved ? Number(saved) : fallback);
}

function getStoredPropertiesCollapsed() {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(PROPERTIES_COLLAPSED_STORAGE_KEY) === 'true';
}

export function DetailPanel({ nodeTitle, wikiContent, onClose, onWikiLinkClick, nodeId, nodePosition, viewport }) {
  const [isAnimating, setIsAnimating] = useState(true);
  const [panelWidth, setPanelWidth] = useState(getStoredPanelWidth);
  const [propertiesCollapsed, setPropertiesCollapsed] = useState(getStoredPropertiesCollapsed);
  const panelRef = useRef(null);
  const resizeStateRef = useRef(null);
  const { entities, getEntityById, updateEntity } = useKnowledgeGraph();
  const entity = getEntityById(nodeId);

  useEffect(() => {
    setIsAnimating(true);
    const timer = setTimeout(() => setIsAnimating(false), 50);
    return () => clearTimeout(timer);
  }, [nodeId]);

  if (!entity) return null;

  const displayTitle = entity.title || nodeTitle;
  const entityColor = getEntityColor(entity.type);

  useEffect(() => {
    const handleWindowResize = () => {
      setPanelWidth((prev) => {
        const next = clampPanelWidth(prev);
        return next;
      });
    };

    window.addEventListener('resize', handleWindowResize);
    return () => window.removeEventListener('resize', handleWindowResize);
  }, []);

  useEffect(() => {
    window.localStorage.setItem(PANEL_WIDTH_STORAGE_KEY, String(panelWidth));
  }, [panelWidth]);

  useEffect(() => {
    window.localStorage.setItem(PROPERTIES_COLLAPSED_STORAGE_KEY, String(propertiesCollapsed));
  }, [propertiesCollapsed]);

  const handleResizeMove = useCallback((event) => {
    const resizeState = resizeStateRef.current;
    if (!resizeState) return;

    const nextWidth = clampPanelWidth(resizeState.startWidth + (event.clientX - resizeState.startX));
    setPanelWidth(nextWidth);
  }, []);

  const handleResizeEnd = useCallback(() => {
    resizeStateRef.current = null;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    window.removeEventListener('pointermove', handleResizeMove);
    window.removeEventListener('pointerup', handleResizeEnd);
  }, [handleResizeMove]);

  const handleResizeStart = useCallback((event) => {
    event.preventDefault();
    resizeStateRef.current = {
      startX: event.clientX,
      startWidth: panelWidth,
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', handleResizeMove);
    window.addEventListener('pointerup', handleResizeEnd);
  }, [handleResizeEnd, handleResizeMove, panelWidth]);

  useEffect(() => {
    return () => {
      window.removeEventListener('pointermove', handleResizeMove);
      window.removeEventListener('pointerup', handleResizeEnd);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [handleResizeEnd, handleResizeMove]);

  const getInitialStyle = () => {
    if (!nodePosition || !viewport || !isAnimating) return {};
    const nodeScreenX = (nodePosition.x + 80) * viewport.zoom + viewport.x;
    const nodeScreenY = (nodePosition.y + 40) * viewport.zoom + viewport.y;
    const finalPanelLeft = 32;
    const finalPanelTop = 32;
    const finalPanelWidth = panelWidth;
    const finalPanelHeight = window.innerHeight - 64;
    const panelCenterX = finalPanelLeft + finalPanelWidth / 2;
    const panelCenterY = finalPanelTop + finalPanelHeight / 2;
    const translateX = nodeScreenX - panelCenterX;
    const translateY = nodeScreenY - panelCenterY;
    return {
      transform: `translate(${translateX}px, ${translateY}px) scale(0.05)`,
      opacity: 0.6,
    };
  };

  return (
    <div
      ref={panelRef}
      className="absolute left-6 top-6 bottom-6 z-10 flex flex-col overflow-hidden rounded-2xl border border-border/30 shadow-2xl backdrop-blur-xl bg-[#f3efe8]/92 dark:bg-[#242320]/92 transition-all duration-500 ease-out"
      style={{ width: panelWidth, ...getInitialStyle() }}
    >
      <button
        type="button"
        aria-label="Resize wiki panel"
        onPointerDown={handleResizeStart}
        className="absolute right-0 top-0 bottom-0 w-3 cursor-col-resize bg-transparent group"
      >
        <span className="absolute right-0 top-1/2 h-16 w-1 -translate-y-1/2 rounded-full bg-border/40 transition-colors group-hover:bg-primary/40" />
      </button>

      {/* Header */}
      <div className="px-6 pt-5 pb-4 border-b border-border/20 pr-8">
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1.5">
              <span
                className="inline-flex items-center rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.14em] text-white/90"
                style={{ backgroundColor: entityColor }}
              >
                {entity.type}
              </span>
            </div>
            <h1 className="truncate font-serif text-[2.05rem] font-semibold leading-tight tracking-[-0.03em] text-foreground">
              {displayTitle}
            </h1>
            {entity.description && (
              <p className="mt-1 text-[15px] leading-6 text-muted-foreground/90 line-clamp-2">{entity.description}</p>
            )}
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-muted transition-colors shrink-0"
            aria-label="Close panel"
          >
            <X className="w-4 h-4 text-muted-foreground" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col">
        <div className="flex-1 min-h-0 overflow-hidden bg-[#f7f3ed]/88 dark:bg-[#2b2926]/78 flex flex-col">
          <div className="px-6 pt-4 pb-1">
            <h2 className="text-[10px] font-medium uppercase tracking-[0.18em] text-muted-foreground/80">Wiki</h2>
          </div>
          {wikiContent ? (
            <div className="flex-1 min-h-0">
              <MarkdownEditor markdown={wikiContent} onLinkClick={onWikiLinkClick} entities={entities} />
            </div>
          ) : (
            <div className="px-6 py-4 text-muted-foreground text-sm italic">
              No wiki content available.
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-border/10 px-6 py-4">
          <div className="overflow-hidden rounded-xl border border-border/20 bg-[#ebe4da]/78 dark:bg-[#1f1e1b]/72">
            <button
              type="button"
              onClick={() => setPropertiesCollapsed(prev => !prev)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.03]"
              aria-expanded={!propertiesCollapsed}
              aria-label={`${propertiesCollapsed ? 'Expand' : 'Collapse'} properties`}
            >
              <span className="h-px flex-1 bg-border/45" />
              <span className="text-[10px] font-medium uppercase tracking-[0.18em] text-muted-foreground/80">Properties</span>
              <ChevronDown
                className={`h-4 w-4 text-muted-foreground/75 transition-transform duration-200 ${propertiesCollapsed ? '-rotate-90' : 'rotate-0'}`}
              />
            </button>

            {!propertiesCollapsed && (
              <div className="px-4 pb-3">
                <AttributeForm
                  entity={entity}
                  onUpdate={(field, value) => {
                    updateEntity(nodeId, { [field]: value });
                  }}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
