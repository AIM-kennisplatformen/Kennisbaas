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

    // Create a lookup map for entity labels to types (case-insensitive)
    const entityTypeMap = new Map();
    entities.forEach(entity => {
      if (entity.label) {
        entityTypeMap.set(entity.label.toLowerCase(), entity.type_name);
      }
    });

    /**
     * Resolve entity type and color for a wiki link target.
     */
    function resolveTypeAndColor(target) {
      const entityType = entityTypeMap.get(target.toLowerCase()) || null;
      const color = entityType ? getEntityColor(entityType, schema) : null;
      return { entityType, color };
    }

    /**
     * Apply resolved type and color to a WikiLinkNode if changed.
     */
    function applyToNode(node) {
      const target = node.getTarget();
      if (!target) return;

      const { entityType, color } = resolveTypeAndColor(target);

      const currentType = node.getEntityType();
      const currentColor = node.getColor();

      if (entityType !== currentType) {
        node.setEntityType(entityType);
      }
      if (color !== currentColor) {
        node.setColor(color);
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
