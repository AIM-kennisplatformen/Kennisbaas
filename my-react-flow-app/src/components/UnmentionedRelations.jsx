import { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $isLinkNode } from '@lexical/link';
import {
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getNearestNodeFromDOMNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isRootNode,
  $isTextNode,
  $setSelection,
  COMMAND_PRIORITY_HIGH,
  DRAGOVER_COMMAND,
  DROP_COMMAND,
} from 'lexical';
import { $createWikiLinkNode, $isWikiLinkNode } from '../nodes/WikiLinkNode';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { getWikiLinkChipStyle } from '../utils/colorUtils';

const UNRESOLVED_LABEL = '????';
const POPUP_GAP_PX = 6;
const POPUP_EDGE_MARGIN_PX = 8;
// Carries the concept id of a relation dragged from the list into the text.
const CONCEPT_DRAG_TYPE = 'application/x-kennisbaas-concept';
const WORD_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'word' });
const ENDS_IN_WORD = /[\p{L}\p{N}\p{M}]$/u;
const STARTS_WITH_WORD = /^[\p{L}\p{N}\p{M}]/u;

function caretAtPoint(x, y) {
  if (typeof document.caretPositionFromPoint === 'function') {
    const position = document.caretPositionFromPoint(x, y);
    return position ? { node: position.offsetNode, offset: position.offset } : null;
  }
  const range = document.caretRangeFromPoint?.(x, y);
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

/** The text nodes next to each other around `node`, which together hold its words. */
function $textRun(node) {
  let first = node;
  while ($isTextNode(first.getPreviousSibling())) first = first.getPreviousSibling();
  const run = [];
  for (let current = first; $isTextNode(current); current = current.getNextSibling()) run.push(current);
  return run;
}

/**
 * Move a point inside a word to that word's nearer edge (its end on a tie).
 * A word may span text nodes, for instance when part of it is bold.
 */
function $snapToWordBoundary(node, offset) {
  const run = $textRun(node);
  let position = offset;
  for (const current of run) {
    if (current.is(node)) break;
    position += current.getTextContentSize();
  }

  const word = WORD_SEGMENTER.segment(run.map((current) => current.getTextContent()).join('')).containing(position);
  if (word?.isWordLike && word.index < position) {
    const end = word.index + word.segment.length;
    position = position - word.index < end - position ? word.index : end;
  }

  let index = 0;
  while (position > run[index].getTextContentSize()) {
    position -= run[index].getTextContentSize();
    index += 1;
  }
  return { node: run[index], offset: position };
}

/** Put a space between `link` and a letter or digit right next to it. */
function $separateFromWords(link) {
  const before = link.getPreviousSibling();
  if (before && ENDS_IN_WORD.test(before.getTextContent())) {
    if ($isTextNode(before)) before.setTextContent(`${before.getTextContent()} `);
    else link.insertBefore($createTextNode(' '));
  }
  const after = link.getNextSibling();
  if (after && STARTS_WITH_WORD.test(after.getTextContent())) {
    if ($isTextNode(after)) after.setTextContent(` ${after.getTextContent()}`);
    else link.insertAfter($createTextNode(' '));
  }
}

/**
 * A collapsed selection where a drag was dropped. A drop inside a word lands
 * at the word's nearer edge; a drop inside a link lands just after it,
 * because links do not nest. Drops beside the text land at its end.
 */
function $selectionAtPoint(x, y, rootElement) {
  const hit = caretAtPoint(x, y);
  const node = hit && rootElement?.contains(hit.node) ? $getNearestNodeFromDOMNode(hit.node) : null;
  if (!node || $isRootNode(node)) {
    return $getRoot().selectEnd();
  }

  let link = null;
  for (let current = node; current && !$isRootNode(current); current = current.getParent()) {
    if ($isWikiLinkNode(current) || $isLinkNode(current)) link = current;
  }

  const selection = $createRangeSelection();
  if (link) {
    const offset = link.getIndexWithinParent() + 1;
    selection.anchor.set(link.getParentOrThrow().getKey(), offset, 'element');
  } else if ($isTextNode(node)) {
    const point = $snapToWordBoundary(node, Math.min(hit.offset, node.getTextContentSize()));
    selection.anchor.set(point.node.getKey(), point.offset, 'text');
  } else if ($isElementNode(node)) {
    selection.anchor.set(node.getKey(), Math.min(hit.offset, node.getChildrenSize()), 'element');
  } else {
    const offset = node.getIndexWithinParent() + 1;
    selection.anchor.set(node.getParentOrThrow().getKey(), offset, 'element');
  }
  selection.focus.set(selection.anchor.key, selection.anchor.offset, selection.anchor.type);
  return selection;
}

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

export function getUnmentionedRelations({
  entities,
  edges,
  ccnId,
  visibleEntityIds = null,
  mentionedIds = new Set(),
  mentionedTitles = new Set(),
}) {
  const normalizedCcnId = ccnId == null ? null : String(ccnId);
  if (!normalizedCcnId) return [];
  const index = buildEntityIndex(entities);
  const visibleIds = visibleEntityIds == null
    ? null
    : visibleEntityIds instanceof Set
      ? visibleEntityIds
      : new Set(Array.from(visibleEntityIds, (id) => String(id)));
  const seen = new Set();
  const result = [];
  for (const edge of Array.isArray(edges) ? edges : []) {
    const relation = resolveRelation(edge, normalizedCcnId);
    if (!relation) continue;
    const { otherConceptId, relationLabel } = relation;
    if (visibleIds && !visibleIds.has(otherConceptId)) continue;
    if (seen.has(otherConceptId)) continue;
    const entity = index.byId.get(otherConceptId);
    if (!entity) continue;
    const targetTitle = typeof entity.label === 'string' ? entity.label : '';
    if (!targetTitle || targetTitle === UNRESOLVED_LABEL) continue;
    if (mentionedIds.has(otherConceptId) || mentionedTitles.has(targetTitle.toLowerCase())) continue;
    seen.add(otherConceptId);
    result.push({
      conceptId: otherConceptId,
      title: targetTitle,
      relationLabel,
      typeName: entity.type_name || null,
    });
  }
  return result;
}

/**
 * UnmentionedRelations ("Relations not (yet) mentioned") — Phase 7.
 *
 * Mounted INSIDE the LexicalComposer (so it can both scan WikiLinkNodes for
 * already-mentioned targets and insert a link at the caret). Shows, below the
 * editor content, the visible concepts related to the current concept (CCN) by
 * a full-graph edge that are NOT yet linked anywhere in the wiki text.
 *
 * Each item is a colour-coded chip reading "<relation> <target>". Pointing at
 * a chip opens a small popup with:
 *   - "Insert in text" → inserts a WikiLinkNode (display text = target title)
 *     at the last caret position, or appends a trailing paragraph if the editor
 *     was never focused.
 *   - "Go to …"        → navigates to the related concept (makes it the CCN).
 * While the text is editable, a chip can also be dragged into it: the link is
 * inserted where it is dropped, moved out of a word to its nearer edge, with a
 * space wherever it would touch a letter or digit.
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
  const [editable, setEditable] = useState(() => editor.isEditable());

  useEffect(() => editor.registerEditableListener(setEditable), [editor]);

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
  const items = useMemo(() => getUnmentionedRelations({
    entities,
    edges,
    ccnId: normalizedCcnId,
    visibleEntityIds: visibleIds,
    mentionedIds: mentioned.ids,
    mentionedTitles: mentioned.titles,
  }), [edges, entities, mentioned, normalizedCcnId, visibleIds]);

  // A drop resolves its concept against the current list, so only a relation
  // still listed (and visible) can be dropped into the text.
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  // Lexical dispatches these only while the text is editable, inside an update.
  useEffect(() => {
    const isConceptDrag = (event) => event.dataTransfer?.types.includes(CONCEPT_DRAG_TYPE) ?? false;

    const removeDragOver = editor.registerCommand(DRAGOVER_COMMAND, (event) => {
      if (!isConceptDrag(event)) return false;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      return true;
    }, COMMAND_PRIORITY_HIGH);

    const removeDrop = editor.registerCommand(DROP_COMMAND, (event) => {
      if (!isConceptDrag(event)) return false;
      event.preventDefault();
      const conceptId = event.dataTransfer.getData(CONCEPT_DRAG_TYPE);
      const item = itemsRef.current.find((candidate) => candidate.conceptId === conceptId);
      if (!item) return true;

      const selection = $selectionAtPoint(event.clientX, event.clientY, editor.getRootElement());
      $setSelection(selection);
      const link = $createWikiLinkNode(item.title, null, item.conceptId);
      selection.insertNodes([link]);
      $separateFromWords(link);
      window.requestAnimationFrame(() => editor.focus());
      return true;
    }, COMMAND_PRIORITY_HIGH);

    return () => {
      removeDragOver();
      removeDrop();
    };
  }, [editor]);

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

  const handleChipDragStart = useCallback((event, item) => {
    closeMenu();
    event.dataTransfer.setData(CONCEPT_DRAG_TYPE, item.conceptId);
    // Elsewhere, such as a text field, the drag reads as the concept's title.
    event.dataTransfer.setData('text/plain', item.title);
    event.dataTransfer.effectAllowed = 'copy';
  }, [closeMenu]);

  /**
   * Insert a WikiLinkNode for the related concept at the last known caret. If
   * the editor was never focused (no remembered selection), append the link as
   * a new trailing paragraph so the action always succeeds predictably.
   */
  const handleInsert = useCallback(() => {
    if (!editor.isEditable()) return;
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
                <span
                  className="wiki-chip"
                  style={chipStyle}
                  draggable={editable}
                  onDragStart={(event) => handleChipDragStart(event, item)}
                >
                  {item.title}
                </span>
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
