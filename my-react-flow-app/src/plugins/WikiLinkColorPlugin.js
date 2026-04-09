import { useEffect } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $getRoot } from 'lexical';
import { WikiLinkNode, $isWikiLinkNode } from '../nodes/WikiLinkNode';

/**
 * Plugin that applies entity type colors to WikiLinkNodes.
 * Uses node transforms to dynamically update the entityType property
 * based on the target entity's type.
 */
export function WikiLinkColorPlugin({ entities }) {
  const [editor] = useLexicalComposerContext();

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

    // Register a node transform for WikiLinkNode
    const removeTransform = editor.registerNodeTransform(WikiLinkNode, (node) => {
      const target = node.getTarget();
      if (!target) return;

      // Look up the entity type by target title (case-insensitive)
      const entityType = entityTypeMap.get(target.toLowerCase());
      
      // Only update if the entity type has changed
      const currentType = node.getEntityType();
      if (entityType !== currentType) {
        node.setEntityType(entityType || null);
      }
    });

    // Also run through existing nodes to apply colors
    editor.update(() => {
      const root = $getRoot();
      const processNode = (node) => {
        if ($isWikiLinkNode(node)) {
          const target = node.getTarget();
          if (target) {
            const entityType = entityTypeMap.get(target.toLowerCase());
            const currentType = node.getEntityType();
            if (entityType !== currentType) {
              node.setEntityType(entityType || null);
            }
          }
        }
        // Process children if the node has them
        if (typeof node.getChildren === 'function') {
          node.getChildren().forEach(processNode);
        }
      };
      root.getChildren().forEach(processNode);
    });

    return removeTransform;
  }, [editor, entities]);

  return null;
}
