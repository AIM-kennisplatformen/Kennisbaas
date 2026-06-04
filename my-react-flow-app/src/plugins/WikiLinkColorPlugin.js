import { useEffect } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $getRoot } from 'lexical';
import { WikiLinkNode, $isWikiLinkNode } from '../nodes/WikiLinkNode';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { getEntityColor } from '../utils/colorUtils';

/**
 * Plugin that applies entity type colors to WikiLinkNodes.
 * Uses node transforms to dynamically update the entityType property
 * and resolved color based on the target entity's type and schema.
 */
export function WikiLinkColorPlugin({ entities }) {
  const [editor] = useLexicalComposerContext();
  const { schema } = useSchemaDiscovery();

  useEffect(() => {
    if (!entities || entities.length === 0) {
      return;
    }

    // Lookups: by title (case-insensitive) and by stable concept UUID.
    const entityByTitle = new Map();
    const entityById = new Map();
    entities.forEach(entity => {
      if (entity.label) {
        entityByTitle.set(entity.label.toLowerCase(), entity);
      }
      if (entity.concept_uuid) {
        entityById.set(String(entity.concept_uuid), entity);
      }
    });

    /**
     * Resolve a WikiLinkNode to an entity. Priority (decision D-7): the stable
     * UUID (survives renames) first, then the title for legacy / freshly typed
     * links that have not been UUID-resolved yet.
     */
    function resolveEntity(node) {
      const targetId = node.getTargetId?.();
      if (targetId && entityById.has(String(targetId))) {
        return entityById.get(String(targetId));
      }
      const target = node.getTarget();
      if (target && entityByTitle.has(target.toLowerCase())) {
        return entityByTitle.get(target.toLowerCase());
      }
      return null;
    }

    /**
     * Apply resolved type/color and UUID targeting to a WikiLinkNode if changed.
     */
    function applyToNode(node) {
      const target = node.getTarget();
      if (!target) return;

      const entity = resolveEntity(node);
      const entityType = entity ? (entity.type_name ?? null) : null;
      const color = entityType ? getEntityColor(entityType, schema) : null;

      if (entityType !== node.getEntityType()) {
        node.setEntityType(entityType);
      }
      if (color !== node.getColor()) {
        node.setColor(color);
      }

      // UUID targeting: set the stable id + self-heal the cached title. Only set
      // when resolved — never clear a known targetId on a temporary miss, so a
      // deleted concept's link can still be classified as broken (Block 5).
      if (entity) {
        const uuid = entity.concept_uuid ? String(entity.concept_uuid) : null;
        if (uuid && uuid !== node.getTargetId()) {
          node.setTargetId(uuid);
        }
        if (entity.label && entity.label !== node.getTargetTitle()) {
          node.setTargetTitle(entity.label);
        }
      }
    }

    // Register a node transform for WikiLinkNode
    const removeTransform = editor.registerNodeTransform(WikiLinkNode, applyToNode);

    // Also run through existing nodes to apply colors
    editor.update(() => {
      const root = $getRoot();
      const processNode = (node) => {
        if ($isWikiLinkNode(node)) {
          applyToNode(node);
        }
        // Process children if the node has them
        if (typeof node.getChildren === 'function') {
          node.getChildren().forEach(processNode);
        }
      };
      root.getChildren().forEach(processNode);
    });

    return removeTransform;
  }, [editor, entities, schema]);

  return null;
}
