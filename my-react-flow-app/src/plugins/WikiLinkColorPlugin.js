import { useEffect } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $getNodeByKey, $getRoot, $isTextNode } from 'lexical';
import { WikiLinkNode, $isWikiLinkNode } from '../nodes/WikiLinkNode';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { getEntityColor } from '../utils/colorUtils';

/**
 * Resolves WikiLinkNodes against the complete shared entity list (including
 * subset-filtered targets) and keeps their UUID, title, display text, entity
 * type, and color in sync.
 *
 * Resolution priority (D-7 Option C):
 *   1. If `__targetId` resolves to an entity, that wins — the link "self-heals"
 *      its `__target` title on rename, and (when no custom display text is set)
 *      updates the rendered child text to the entity's current title.
 *   2. Otherwise fall back to a case-insensitive title lookup, and backfill
 *      `__targetId` so future renames are rename-safe.
 */
export function WikiLinkColorPlugin({ entities }) {
  const [editor] = useLexicalComposerContext();
  const { schema } = useSchemaDiscovery();

  useEffect(() => {
    if (!entities || entities.length === 0) {
      return;
    }

    // entity label (case-insensitive) -> type_name
    const entityTypeMap = new Map();
    // entity label (case-insensitive) -> concept_uuid (for backfilling targetId)
    const titleToIdMap = new Map();
    // concept_uuid -> { title, type_name }
    const entityById = new Map();

    entities.forEach((entity) => {
      const id = entity?.concept_uuid != null ? String(entity.concept_uuid) : null;
      const label = typeof entity?.label === 'string' ? entity.label : '';

      if (label) {
        entityTypeMap.set(label.toLowerCase(), entity.type_name);
        if (id && !titleToIdMap.has(label.toLowerCase())) {
          titleToIdMap.set(label.toLowerCase(), id);
        }
      }

      if (id) {
        entityById.set(id, { title: label, type_name: entity.type_name });
      }
    });

    /**
     * Resolve entity type and color for a resolved type_name.
     */
    function colorForType(entityType) {
      return entityType ? getEntityColor(entityType, schema) : null;
    }

    /**
     * Update the child TextNode so the rendered link text matches `nextText`.
     * Only used when the link has no custom display text.
     */
    function syncChildText(node, nextText) {
      if (!nextText) return;

      const firstChild = node.getFirstChild();
      if ($isTextNode(firstChild)) {
        if (firstChild.getTextContent() !== nextText) {
          firstChild.setTextContent(nextText);
        }
      }
    }

    /**
     * Apply UUID-first resolution to a WikiLinkNode if anything changed.
     */
    function applyToNode(node) {
      const targetId = node.getTargetId();
      const target = node.getTarget();
      const displayText = node.getDisplayText();
      const hasCustomDisplayText = Boolean(displayText && displayText !== target);
      let resolvedType = null;
      let writableNode = node;
      const byId = targetId ? entityById.get(String(targetId)) : null;

      if (byId) {
        if (byId.title && byId.title !== target) {
          writableNode = writableNode.setTarget(byId.title);
        }
        if (!hasCustomDisplayText) syncChildText(writableNode, byId.title);
        resolvedType = byId.type_name ?? null;
      } else if (target) {
        const lowerTarget = target.toLowerCase();
        resolvedType = entityTypeMap.get(lowerTarget) || null;
        const resolvedId = titleToIdMap.get(lowerTarget) || null;
        if (resolvedId && resolvedId !== targetId) {
          writableNode = writableNode.setTargetId(resolvedId);
        }
      }

      const color = colorForType(resolvedType);
      if (resolvedType !== writableNode.getEntityType()) {
        writableNode = writableNode.setEntityType(resolvedType);
      }
      if (color !== writableNode.getColor()) writableNode.setColor(color);
    }

    // Register a node transform for WikiLinkNode
    const removeTransform = editor.registerNodeTransform(WikiLinkNode, applyToNode);
    // V2 hydration skips transforms; resolve only its newly created link nodes.
    const removeCreatedListener = editor.registerMutationListener(WikiLinkNode, (mutations) => {
      let createdKeys = null;
      for (const [key, mutation] of mutations) {
        if (mutation !== 'created') continue;
        createdKeys ??= [];
        createdKeys.push(key);
      }
      if (createdKeys === null) return;
      editor.update(() => {
        for (const key of createdKeys) {
          const node = $getNodeByKey(key);
          if ($isWikiLinkNode(node)) applyToNode(node);
        }
      }, { tag: 'wiki-link-resolution' });
    }, { skipInitialization: true });
    const processLinks = () => {
      const walk = (current) => {
        if ($isWikiLinkNode(current)) applyToNode(current);
        if (typeof current.getChildren === 'function') current.getChildren().forEach(walk);
      };
      $getRoot().getChildren().forEach(walk);
    };

    editor.update(processLinks, { tag: 'wiki-link-resolution' });

    return () => {
      removeCreatedListener();
      removeTransform();
    };
  }, [editor, entities, schema]);
  return null;
}
