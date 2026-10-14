import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import {
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isRangeSelection,
} from 'lexical';
import { WikiLinkNode, $isWikiLinkNode } from '../nodes/WikiLinkNode';
import { OPEN_WIKI_LINK_AUTOCOMPLETE_COMMAND } from './WikiLinkAutocompletePlugin';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { getDefaultArrowTypeFromSchema } from '../store/schemaAtom';
import { getEntityColor } from '../utils/colorUtils';

const UNRESOLVED_LABEL = '????';
const MENU_GAP_PX = 8;
const MENU_EDGE_MARGIN_PX = 8;
const MENU_MIN_WIDTH_PX = 220;

function generateUuid(prefix) {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

/**
 * Build lookup structures from the complete shared graph plus the active UI
 * projection. Link health is classified from this one index so projection and
 * persistence semantics cannot drift:
 *   - 'broken'   → its target concept no longer exists in the shared graph,
 *   - 'filtered' → the concept exists but is outside the visible projection,
 *   - 'orphaned' → the visible concept exists but has no shared-graph edge to
 *     the CCN (in either direction),
 *   - 'healthy'  → the visible concept exists and is connected to the CCN.
 */
function buildGraphIndex(entities, edges, ccnId, visibleEntityIds) {
  const visibleIds = visibleEntityIds == null
    ? null
    : visibleEntityIds instanceof Set
      ? visibleEntityIds
      : new Set(Array.from(visibleEntityIds, (id) => String(id)));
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

  // Set of concept_uuids connected to the CCN by any edge (either direction).
  const connectedToCcn = new Set();
  const normalizedCcnId = ccnId != null ? String(ccnId) : null;

  (Array.isArray(edges) ? edges : []).forEach((edge) => {
    const source = edge?.source_concept_uuid != null ? String(edge.source_concept_uuid) : null;
    const target = edge?.target_concept_uuid != null ? String(edge.target_concept_uuid) : null;
    if (!normalizedCcnId || !source || !target) {
      return;
    }
    if (source === normalizedCcnId && target) {
      connectedToCcn.add(target);
    } else if (target === normalizedCcnId && source) {
      connectedToCcn.add(source);
    }
  });

  return {
    byId,
    byLabel,
    connectedToCcn,
    ccnId: normalizedCcnId,
    visibleEntityIds: visibleIds,
  };
}

/**
 * Resolve the entity a wiki link points at (UUID first, then title fallback).
 */
function resolveLinkEntity(targetId, target, index) {
  if (targetId && index.byId.has(String(targetId))) {
    return index.byId.get(String(targetId));
  }
  if (target && index.byLabel.has(target.toLowerCase())) {
    return index.byLabel.get(target.toLowerCase());
  }
  return null;
}

/**
 * Authoritative runtime classification for one wiki link. Full-graph existence
 * is checked before projection membership, and full edges decide connectivity.
 */
function computeStatus(targetId, target, index) {
  const entity = resolveLinkEntity(targetId, target, index);

  if (!entity) {
    return 'broken';
  }

  const targetUuid = entity.concept_uuid != null ? String(entity.concept_uuid) : null;

  if (
    targetUuid
    && index.visibleEntityIds
    && !index.visibleEntityIds.has(targetUuid)
  ) {
    return 'filtered';
  }

  // Self-links (target === CCN) cannot have an edge to themselves.
  if (targetUuid && index.ccnId && targetUuid === index.ccnId) {
    return 'healthy';
  }

  if (targetUuid && index.connectedToCcn.has(targetUuid)) {
    return 'healthy';
  }

  return 'orphaned';
}

function computeMenuPosition(anchorRect, menuElement) {
  const menuRect = menuElement?.getBoundingClientRect();
  const width = menuRect?.width || MENU_MIN_WIDTH_PX;
  const height = menuRect?.height || 132;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  const minLeft = MENU_EDGE_MARGIN_PX;
  const maxLeft = Math.max(minLeft, viewportWidth - width - MENU_EDGE_MARGIN_PX);
  const left = Math.min(Math.max(anchorRect.left, minLeft), maxLeft);

  const belowTop = anchorRect.bottom + MENU_GAP_PX;
  const flipsAbove = belowTop + height > viewportHeight - MENU_EDGE_MARGIN_PX;
  const top = flipsAbove
    ? Math.max(MENU_EDGE_MARGIN_PX, anchorRect.top - MENU_GAP_PX - height)
    : belowTop;

  return { top, left };
}

/**
 * WikiLinkStatusPlugin (Phase 6).
 *
 * 1. Node transform sets each WikiLinkNode's runtime status from the complete
 *    graph and active visible-entity projection.
 * 2. Filtered links remain readable but inert.
 * 3. Clicking broken/orphaned links opens the repair menu. The menu offers:
 *      - broken:   Create new entity · Link to existing concept · Remove link
 *      - orphaned: + Recreate relation (re-adds the CCN→target edge, '????')
 *
 * Repair actions reuse Phase 4 (`onCreateEntityFromWiki`,
 * `OPEN_WIKI_LINK_AUTOCOMPLETE_COMMAND`) and the same unlink logic as
 * LinkEditPlugin.
 */
export function WikiLinkStatusPlugin({
  entities = [],
  edges = [],
  ccnId = null,
  visibleEntityIds = null,
  createEdge,
  onCreateEntityFromWiki,
}) {
  const [editor] = useLexicalComposerContext();
  const { schema } = useSchemaDiscovery();
  const [menuState, setMenuState] = useState(null);
  const menuRef = useRef(null);

  const index = useMemo(
    () => buildGraphIndex(entities, edges, ccnId, visibleEntityIds),
    [entities, edges, ccnId, visibleEntityIds],
  );
  const indexRef = useRef(index);
  indexRef.current = index;

  // A repair popover must disappear if live graph/projection changes make the
  // link healthy or filtered. Reclassification uses the same authority as the
  // node transform rather than reimplementing status precedence here.
  useEffect(() => {
    setMenuState((current) => {
      if (!current) {
        return current;
      }
      const nextStatus = computeStatus(current.targetId, current.target, index);
      if (nextStatus !== 'broken' && nextStatus !== 'orphaned') {
        return null;
      }
      return nextStatus === current.status ? current : { ...current, status: nextStatus };
    });
  }, [index]);

  // Register the status node transform + re-run on graph changes.
  useEffect(() => {
    const applyToNode = (node) => {
      const nextStatus = computeStatus(
        node.getTargetId(),
        node.getTarget(),
        indexRef.current,
      );
      if (node.getLinkStatus() !== nextStatus) {
        node.setLinkStatus(nextStatus);
      }
    };

    const removeTransform = editor.registerNodeTransform(WikiLinkNode, applyToNode);

    // Re-evaluate all existing links whenever entities/edges/CCN change.
    editor.update(() => {
      const root = $getRoot();
      const walk = (node) => {
        if ($isWikiLinkNode(node)) {
          applyToNode(node);
        }
        if (typeof node.getChildren === 'function') {
          node.getChildren().forEach(walk);
        }
      };
      root.getChildren().forEach(walk);
    });

    return removeTransform;
  }, [editor, index]);

  // Intercept non-healthy links before navigation: filtered links are inert,
  // while broken/orphaned links open the repair menu.
  useEffect(() => {
    const handleClick = (event) => {
      const targetEl = event.target instanceof Element
        ? event.target.closest('.wiki-link')
        : null;

      if (!targetEl) {
        return;
      }

      const status = targetEl.getAttribute('data-link-status');
      if (!status || status === 'healthy') {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      if (status === 'filtered') {
        setMenuState(null);
        return;
      }

      let info = null;
      // Resolve the node key via Lexical's element registry.
      const nodeKey = findWikiLinkKeyForElement(editor, targetEl);
      if (!nodeKey) {
        return;
      }

      editor.getEditorState().read(() => {
        const node = $getNodeByKey(nodeKey);
        if ($isWikiLinkNode(node)) {
          info = {
            key: nodeKey,
            status,
            target: node.getTarget(),
            targetId: node.getTargetId(),
            displayText: node.getTextContent() || node.getTarget() || '',
          };
        }
      });

      if (!info) {
        return;
      }

      setMenuState({
        ...info,
        rect: targetEl.getBoundingClientRect(),
      });
    };

    const removeRootListener = editor.registerRootListener((rootElement, prevRootElement) => {
      if (prevRootElement) {
        prevRootElement.removeEventListener('click', handleClick, true);
      }
      if (rootElement) {
        rootElement.addEventListener('click', handleClick, true);
      }
    });

    return removeRootListener;
  }, [editor]);

  const hideMenu = useCallback(() => {
    setMenuState(null);
  }, []);

  // Dismiss the repair menu on outside click.
  useEffect(() => {
    if (!menuState) {
      return undefined;
    }
    const handlePointerDown = (event) => {
      const target = event.target instanceof Node ? event.target : null;
      if (target && menuRef.current?.contains(target)) {
        return;
      }
      hideMenu();
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => document.removeEventListener('pointerdown', handlePointerDown, true);
  }, [hideMenu, menuState]);

  /**
   * Replace the unhealthy wiki link with a plain text node of its display text.
   * Mirrors LinkEditPlugin's unlink behaviour.
   */
  const removeLink = useCallback(() => {
    if (!editor.isEditable()) return;
    if (!menuState) {
      return;
    }
    const { key } = menuState;
    editor.update(() => {
      const node = $getNodeByKey(key);
      if ($isWikiLinkNode(node)) {
        const plainText = node.getTextContent() || node.getTarget() || '';
        const textNode = $createTextNode(plainText);
        node.insertBefore(textNode);
        node.remove();
      }
    });
    hideMenu();
    window.requestAnimationFrame(() => editor.focus());
  }, [editor, hideMenu, menuState]);

  /**
   * Place the caret inside the link (so a freshly inserted link lands there),
   * remove the unhealthy link, then open the Phase-4 autocomplete to pick a new
   * target ("Link to existing concept"). The new link replaces the old text.
   */
  const linkToExisting = useCallback(() => {
    if (!editor.isEditable()) return;
    if (!menuState) {
      return;
    }
    const { key } = menuState;
    editor.update(() => {
      const node = $getNodeByKey(key);
      if ($isWikiLinkNode(node)) {
        // Replace with plain text and select it so the autocomplete insertion
        // replaces the selected text with a new wiki link.
        const plainText = node.getTextContent() || node.getTarget() || '';
        const textNode = $createTextNode(plainText);
        node.insertBefore(textNode);
        node.remove();
        textNode.select(0, textNode.getTextContentSize());
      }
    });
    hideMenu();
    window.requestAnimationFrame(() => {
      editor.focus();
      // Open the picker with an EMPTY search field (observation I): the selected
      // text becomes the new link's display text, but the user searches fresh.
      editor.dispatchCommand(OPEN_WIKI_LINK_AUTOCOMPLETE_COMMAND, { seedFromSelection: false });
    });
  }, [editor, hideMenu, menuState]);

  /**
   * Create a brand-new concept (+ CCN→new edge) from the link's display text
   * and retarget the existing link node at it. Reuses Phase 4's
   * onCreateEntityFromWiki.
   */
  const createNewEntity = useCallback(() => {
    if (!editor.isEditable()) return;
    if (!menuState || typeof onCreateEntityFromWiki !== 'function') {
      hideMenu();
      return;
    }
    const { key, displayText, rect } = menuState;
    const label = (displayText && displayText.trim()) || UNRESOLVED_LABEL;

    const result = onCreateEntityFromWiki({
      label,
      screenPosition: { x: rect.left, y: rect.bottom },
    });
    const conceptUuid = result?.conceptUuid != null ? String(result.conceptUuid) : null;

    if (conceptUuid) {
      editor.update(() => {
        const node = $getNodeByKey(key);
        if ($isWikiLinkNode(node)) {
          node.setTargetId(conceptUuid);
          node.setTarget(label);
        }
      });
    }
    hideMenu();
    window.requestAnimationFrame(() => editor.focus());
  }, [editor, hideMenu, menuState, onCreateEntityFromWiki]);

  /**
   * Recreate the missing relation: a CCN→target edge labelled '????'. Only
   * offered for orphaned links (the target concept still exists).
   */
  const recreateRelation = useCallback(() => {
    if (!editor.isEditable()) return;
    if (!menuState || typeof createEdge !== 'function') {
      hideMenu();
      return;
    }

    const liveIndex = indexRef.current;
    const entity = liveIndex.byId.get(String(menuState.targetId))
      || (menuState.target && liveIndex.byLabel.get(menuState.target.toLowerCase()));
    const targetUuid = entity?.concept_uuid != null ? String(entity.concept_uuid) : null;

    if (targetUuid && liveIndex.ccnId) {
      createEdge({
        arrow_uuid: generateUuid('edge'),
        type_name: getDefaultArrowTypeFromSchema(schema),
        source_concept_uuid: liveIndex.ccnId,
        target_concept_uuid: targetUuid,
        label_forward: UNRESOLVED_LABEL,
        label_backward: '',
        flipped_direction: false,
        description: '',
      });
    }

    hideMenu();
    window.requestAnimationFrame(() => editor.focus());
  }, [createEdge, editor, hideMenu, menuState, schema]);

  const liveMenuStatus = menuState
    ? computeStatus(menuState.targetId, menuState.target, index)
    : null;
  if (
    !menuState
    || (liveMenuStatus !== 'broken' && liveMenuStatus !== 'orphaned')
  ) {
    return null;
  }

  const position = computeMenuPosition(menuState.rect, menuRef.current);
  const isOrphaned = liveMenuStatus === 'orphaned';

  // Resolve the orphaned target so the "Re-link to …" item can render a chip in
  // the concept's type colour.
  let chipColor = '#6b7280';
  if (isOrphaned) {
    const entity = (menuState.targetId && index.byId.get(String(menuState.targetId)))
      || (menuState.target && index.byLabel.get(String(menuState.target).toLowerCase()));
    if (entity) {
      chipColor = getEntityColor(entity.type_name, schema);
    }
  }

  return createPortal(
    <div
      ref={menuRef}
      className="wiki-link-repair-menu"
      data-testid="wiki-link-repair-menu"
      data-link-status={liveMenuStatus}
      style={{ position: 'fixed', top: position.top, left: position.left }}
      role="dialog"
      aria-label="Repair wiki link"
      onMouseDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) {
          event.preventDefault();
        }
      }}
    >
      <div className="wiki-link-repair-header">
        {isOrphaned ? 'Relation missing' : 'Concept not found'}
      </div>
      {isOrphaned && (
        <button
          type="button"
          className="wiki-link-repair-action wiki-link-repair-action-relink"
          data-testid="wiki-link-repair-recreate-relation"
          onClick={recreateRelation}
        >
          <span>Re-link to</span>
          <span
            className="wiki-link-repair-chip"
            style={{ borderColor: chipColor, color: chipColor }}
          >
            <span
              className="wiki-link-repair-chip-dot"
              style={{ backgroundColor: chipColor }}
              aria-hidden="true"
            />
            {menuState.target}
          </span>
        </button>
      )}
      <button
        type="button"
        className="wiki-link-repair-action"
        data-testid="wiki-link-repair-link-existing"
        onClick={linkToExisting}
      >
        Link to other concept
      </button>
      <button
        type="button"
        className="wiki-link-repair-action"
        data-testid="wiki-link-repair-create-entity"
        onClick={createNewEntity}
      >
        Create new concept
      </button>
      <button
        type="button"
        className="wiki-link-repair-action wiki-link-repair-action-danger"
        data-testid="wiki-link-repair-remove"
        onClick={removeLink}
      >
        Remove link
      </button>
    </div>,
    document.body,
  );
}

/**
 * Map a `.wiki-link` DOM element back to its Lexical node key by scanning the
 * editor's registered elements. Lexical stores `__lexicalKey_<namespace>` on
 * the DOM node it created, so prefer that when present.
 */
function findWikiLinkKeyForElement(editor, element) {
  // Lexical tags created DOM nodes with a property like `__lexicalKey_<ns>`.
  for (const prop of Object.keys(element)) {
    if (prop.startsWith('__lexicalKey_')) {
      const key = element[prop];
      if (typeof key === 'string') {
        return key;
      }
    }
  }

  // Fallback: scan the current node map for a WikiLinkNode whose element matches.
  let found = null;
  editor.getEditorState().read(() => {
    const root = $getRoot();
    const walk = (node) => {
      if (found) {
        return;
      }
      if ($isWikiLinkNode(node)) {
        const dom = editor.getElementByKey(node.getKey());
        if (dom === element) {
          found = node.getKey();
          return;
        }
      }
      if (typeof node.getChildren === 'function') {
        node.getChildren().forEach(walk);
      }
    };
    root.getChildren().forEach(walk);
  });
  return found;
}
