import { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import {
  $createParagraphNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $setSelection,
} from 'lexical';
import { $createWikiLinkNode, $isWikiLinkNode } from '../nodes/WikiLinkNode';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { getWikiLinkChipStyle } from '../utils/colorUtils';

const UNRESOLVED_LABEL = '????';
const POPUP_GAP_PX = 6;
const POPUP_EDGE_MARGIN_PX = 8;

/**
 * Build a lookup of every concept by UUID + a case-insensitive title index.
 */
function buildEntityIndex(entities) {
  const byId = new Map();
  const byLabel = new Map();

  (Array.isArray(entities) ? entities : []).forEach((entity) => {
    const id = entity?.concept_uuid != null ? String(entity.concept_uuid) : null;
    const label = typeof entity?.label === 'string' ? entity.label : '';
    if (id) {
      byId.set(id, entity);
    }
    if (label && !byLabel.has(label.toLowerCase())) {
      byLabel.set(label.toLowerCase(), entity);
    }
  });

  return { byId, byLabel };
}

/**
 * Resolve the *other* concept of an edge relative to the CCN, returning the
 * relation label that reads correctly from the CCN's perspective.
 *
 * - When the CCN is the edge SOURCE, the forward label applies.
 * - When the CCN is the edge TARGET, the backward label applies.
 * - `flipped_direction` swaps which stored label is "forward" for rendering, so
 *   we honour it the same way the graph edge rendering does.
 *
 * The `????` placeholder label is treated as "no label" so chips stay readable
 * (decision: show the target title only for unlabeled relations).
 */
function resolveRelation(edge, ccnId) {
  const source = edge?.source_concept_uuid != null ? String(edge.source_concept_uuid) : null;
  const target = edge?.target_concept_uuid != null ? String(edge.target_concept_uuid) : null;

  if (!source || !target || !ccnId) {
    return null;
  }

  // Self-edges never produce an unmentioned item.
  if (source === target) {
    return null;
  }

  const ccnIsSource = source === ccnId;
  const ccnIsTarget = target === ccnId;

  if (!ccnIsSource && !ccnIsTarget) {
    return null;
  }

  const otherConceptId = ccnIsSource ? target : source;

  const forwardLabel = typeof edge?.label_forward === 'string' ? edge.label_forward.trim() : '';
  const backwardLabel = typeof edge?.label_backward === 'string' ? edge.label_backward.trim() : '';
  const flipped = edge?.flipped_direction === true;

  // From the CCN's perspective, pick the label that describes the outgoing
  // direction. `flipped_direction` swaps which side reads as forward.
  let relationLabel;
  if (ccnIsSource) {
    relationLabel = flipped ? backwardLabel : forwardLabel;
  } else {
    relationLabel = flipped ? forwardLabel : backwardLabel;
  }

  if (relationLabel === UNRESOLVED_LABEL) {
    relationLabel = '';
  }

  return { otherConceptId, relationLabel };
}

/**
 * UnmentionedRelations ("Relations not (yet) mentioned") — Phase 7.
 *
 * Mounted INSIDE the LexicalComposer (so it can both scan WikiLinkNodes for
 * already-mentioned targets and insert a link at the caret). Shows, below the
 * editor content, the visible concepts related to the current concept (CCN) by
 * a full-graph edge that are NOT yet linked anywhere in the wiki text.
 *
 * Each item is a colour-coded chip reading "<relation> <target>". Clicking a
 * chip opens a small popup with:
 *   - "Insert in text" → inserts a WikiLinkNode (display text = target title)
 *     at the last caret position, or appends a trailing paragraph if the editor
 *     was never focused.
 *   - "Go to …"        → navigates to the related concept (makes it the CCN).
 *
 * The list updates live for both editor links and active subset projection
 * changes.
 */
export function UnmentionedRelations({
  entities = [],
  edges = [],
  visibleEntityIds = null,
  ccnId = null,
  onWikiLinkClick,
}) {
  const [editor] = useLexicalComposerContext();
  const { schema } = useSchemaDiscovery();

  // Set of concept ids (UUID, plus lower-cased title for legacy links) already
  // referenced by a WikiLinkNode anywhere in the document.
  const [mentioned, setMentioned] = useState(() => ({ ids: new Set(), titles: new Set() }));
  // The hovered chip's popup state ({ item, rect }). Shown on hover (B), kept
  // open while the pointer is over the chip or the popup.
  const [openMenu, setOpenMenu] = useState(null);
  const menuRef = useRef(null);
  const hideTimeoutRef = useRef(null);

  // Remember the last non-null range selection inside the editor so
  // "Insert in text" can place the link where the user last had their caret,
  // even after the chip steals focus.
  const lastSelectionRef = useRef(null);

  const normalizedCcnId = ccnId != null ? String(ccnId) : null;
  const index = useMemo(() => buildEntityIndex(entities), [entities]);
  const visibleIds = useMemo(
    () => (visibleEntityIds == null
      ? null
      : visibleEntityIds instanceof Set
        ? visibleEntityIds
        : new Set(Array.from(visibleEntityIds, (id) => String(id)))),
    [visibleEntityIds],
  );

  // Track mentioned targets + the last caret selection on every editor update.
  useEffect(() => {
    const scan = () => {
      const ids = new Set();
      const titles = new Set();
      editor.getEditorState().read(() => {
        const root = $getRoot();
        const walk = (node) => {
          if ($isWikiLinkNode(node)) {
            const targetId = node.getTargetId();
            const target = node.getTarget();
            if (targetId) {
              ids.add(String(targetId));
            }
            if (target) {
              titles.add(String(target).toLowerCase());
            }
          }
          if (typeof node.getChildren === 'function') {
            node.getChildren().forEach(walk);
          }
        };
        root.getChildren().forEach(walk);
      });
      setMentioned({ ids, titles });
    };

    // Initial scan for already-present links.
    scan();

    const removeUpdateListener = editor.registerUpdateListener(({ editorState }) => {
      editorState.read(() => {
        const selection = $getSelection();
        if ($isRangeSelection(selection)) {
          lastSelectionRef.current = selection.clone();
        }
      });
      scan();
    });

    return removeUpdateListener;
  }, [editor]);

  // Compute the unmentioned related concepts (excluding already-linked targets,
  // "????"-titled concepts, self-edges and unresolved targets).
  const items = useMemo(() => {
    if (!normalizedCcnId) {
      return [];
    }

    const seen = new Set();
    const result = [];

    (Array.isArray(edges) ? edges : []).forEach((edge) => {
      const relation = resolveRelation(edge, normalizedCcnId);
      if (!relation) {
        return;
      }

      const { otherConceptId, relationLabel } = relation;

      // The edge and target remain in the shared graph, but this list is part
      // of the active subset projection and must not expose out-of-view chips.
      if (visibleIds && !visibleIds.has(otherConceptId)) {
        return;
      }

      // De-duplicate multiple edges to the same concept.
      if (seen.has(otherConceptId)) {
        return;
      }

      const entity = index.byId.get(otherConceptId);
      if (!entity) {
        // Target concept no longer exists — not an "unmentioned" relation, it's
        // a broken edge; skip it (handled elsewhere).
        return;
      }

      const targetTitle = typeof entity.label === 'string' ? entity.label : '';

      // Exclude "????"-titled concepts (consistent with autocomplete exclusion).
      if (!targetTitle || targetTitle === UNRESOLVED_LABEL) {
        return;
      }

      // Exclude targets already linked anywhere in the text (by UUID or title).
      if (mentioned.ids.has(otherConceptId) || mentioned.titles.has(targetTitle.toLowerCase())) {
        return;
      }

      seen.add(otherConceptId);
      result.push({
        conceptId: otherConceptId,
        title: targetTitle,
        relationLabel,
        typeName: entity.type_name || null,
      });
    });

    return result;
  }, [edges, index, mentioned, normalizedCcnId, visibleIds]);

  // If a live subset update hides the open chip, dismiss its portalled actions
  // too; otherwise an invisible relation would remain actionable until blur.
  useEffect(() => {
    if (
      openMenu
      && !items.some((item) => item.conceptId === openMenu.item.conceptId)
    ) {
      setOpenMenu(null);
    }
  }, [items, openMenu]);

  const clearHideTimeout = useCallback(() => {
    if (hideTimeoutRef.current !== null) {
      window.clearTimeout(hideTimeoutRef.current);
      hideTimeoutRef.current = null;
    }
  }, []);

  const closeMenu = useCallback(() => {
    clearHideTimeout();
    setOpenMenu(null);
  }, [clearHideTimeout]);

  // Hide the popup after a short grace period so the pointer can travel from
  // the chip to the popup without it disappearing (matches WikiLinkHoverPlugin).
  const scheduleHide = useCallback(() => {
    clearHideTimeout();
    hideTimeoutRef.current = window.setTimeout(() => {
      hideTimeoutRef.current = null;
      setOpenMenu(null);
    }, 200);
  }, [clearHideTimeout]);

  useEffect(() => () => clearHideTimeout(), [clearHideTimeout]);

  // Show the popup when the pointer enters a chip (B).
  const handleChipEnter = useCallback((event, item) => {
    clearHideTimeout();
    const rect = event.currentTarget.getBoundingClientRect();
    setOpenMenu({ item, rect });
  }, [clearHideTimeout]);

  /**
   * Insert a WikiLinkNode for the related concept at the last known caret. If
   * the editor was never focused (no remembered selection), append the link as
   * a new trailing paragraph so the action always succeeds predictably.
   */
  const handleInsert = useCallback(() => {
    if (!openMenu) {
      return;
    }
    const { item } = openMenu;

    editor.update(() => {
      const linkNode = $createWikiLinkNode(item.title, null, item.conceptId);
      const saved = lastSelectionRef.current;

      if (saved) {
        // Re-apply the saved selection inside this update, then insert at it.
        const restored = saved.clone();
        $setSelection(restored);
        const selection = $getSelection();
        if ($isRangeSelection(selection)) {
          selection.insertNodes([linkNode]);
        } else {
          const paragraph = $createParagraphNode();
          paragraph.append(linkNode);
          $getRoot().append(paragraph);
        }
      } else {
        // No caret was ever set — append a trailing paragraph with the link.
        const paragraph = $createParagraphNode();
        paragraph.append(linkNode);
        $getRoot().append(paragraph);
      }
    });

    closeMenu();
    window.requestAnimationFrame(() => editor.focus());
  }, [closeMenu, editor, openMenu]);

  const handleGoTo = useCallback(() => {
    if (!openMenu || typeof onWikiLinkClick !== 'function') {
      closeMenu();
      return;
    }
    const { item } = openMenu;
    onWikiLinkClick({ targetId: item.conceptId, target: item.title });
    closeMenu();
  }, [closeMenu, onWikiLinkClick, openMenu]);

  const activeMenu = openMenu && items.some(
    (item) => item.conceptId === openMenu.item.conceptId,
  ) ? openMenu : null;

  if (!normalizedCcnId || items.length === 0) {
    return null;
  }

  return (
    <>
      <div
        className="unmentioned-relations"
        data-testid="unmentioned-relations"
      >
        <div className="unmentioned-relations-heading">Relations not (yet) mentioned</div>
        <div className="unmentioned-relations-list">
          {items.map((item) => {
            const chipStyle = getWikiLinkChipStyle(item.typeName, schema);
            return (
              <span
                key={item.conceptId}
                className="unmentioned-relation-item"
                data-testid="unmentioned-relation-item"
                data-concept-id={item.conceptId}
                onMouseEnter={(event) => handleChipEnter(event, item)}
                onMouseLeave={scheduleHide}
              >
                {item.relationLabel ? (
                  <span className="unmentioned-relation-label">{item.relationLabel}</span>
                ) : null}
                <span className="wiki-chip" style={chipStyle}>{item.title}</span>
              </span>
            );
          })}
        </div>
      </div>
      {activeMenu
        ? createPortal(
          <UnmentionedRelationMenu
            ref={menuRef}
            rect={activeMenu.rect}
            onInsert={handleInsert}
            onGoTo={handleGoTo}
            targetTitle={activeMenu.item.title}
            chipStyle={getWikiLinkChipStyle(activeMenu.item.typeName, schema)}
            onMouseEnter={clearHideTimeout}
            onMouseLeave={scheduleHide}
          />,
          document.body,
        )
        : null}
    </>
  );
}

/**
 * The "Insert in text" / "Go to …" popup for a single unmentioned chip,
 * portalled to <body> and positioned beneath the chip (flipping above when
 * there is no room below).
 */
const UnmentionedRelationMenu = forwardRef(function UnmentionedRelationMenu(
  { rect, onInsert, onGoTo, targetTitle, chipStyle, onMouseEnter, onMouseLeave },
  ref,
) {
  const [style, setStyle] = useState({ top: -9999, left: -9999, visibility: 'hidden' });

  useEffect(() => {
    if (!ref || typeof ref === 'function' || !ref.current || !rect) {
      return;
    }
    const menuRect = ref.current.getBoundingClientRect();
    const width = menuRect.width || 180;
    const height = menuRect.height || 80;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    const minLeft = POPUP_EDGE_MARGIN_PX;
    const maxLeft = Math.max(minLeft, viewportWidth - width - POPUP_EDGE_MARGIN_PX);
    const left = Math.min(Math.max(rect.left, minLeft), maxLeft);

    const belowTop = rect.bottom + POPUP_GAP_PX;
    const flipsAbove = belowTop + height > viewportHeight - POPUP_EDGE_MARGIN_PX;
    const top = flipsAbove
      ? Math.max(POPUP_EDGE_MARGIN_PX, rect.top - POPUP_GAP_PX - height)
      : belowTop;

    setStyle({ top, left, visibility: 'visible' });
  }, [rect, ref]);

  return (
    <div
      ref={ref}
      // Reuse the hover-popup container look for visual consistency (C).
      className="wiki-link-hover-popup unmentioned-relation-menu"
      data-testid="unmentioned-relation-menu"
      style={{ position: 'fixed', ...style }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <button
        type="button"
        className="unmentioned-relation-menu-item"
        data-testid="unmentioned-relation-insert"
        onClick={onInsert}
      >
        Insert in text
      </button>
      {/* "Go to <chip>" looks identical to the normal wiki-link hover popup (C). */}
      <button
        type="button"
        className="wiki-link-goto"
        data-testid="unmentioned-relation-goto"
        onClick={onGoTo}
      >
        <span className="wiki-link-goto-label">Go to</span>
        <span className="wiki-chip" style={chipStyle || undefined}>{targetTitle}</span>
      </button>
    </div>
  );
});
