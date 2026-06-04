import { useEffect } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $getRoot } from 'lexical';
import { WikiLinkNode, $isWikiLinkNode } from '../nodes/WikiLinkNode';

/**
 * Classifies each WikiLinkNode's health and stores it on `__linkStatus`
 * (rendered as `data-link-status` for styling and the repair menu), per §9:
 *
 * - 'healthy'  — the target concept resolves AND an edge connects the current
 *                concept (CCN) to it.
 * - 'orphaned' — the target concept resolves but no such edge exists.
 * - 'broken'   — the target concept can no longer be resolved (deleted).
 *
 * Runs as a node transform (like WikiLinkColorPlugin) so it re-evaluates as the
 * graph's entities and edges change.
 */
export function WikiLinkStatusPlugin({ entities = [], edges = [], ccnId }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    const entityById = new Map();
    const entityByTitle = new Map();
    entities.forEach((entity) => {
      if (entity.concept_uuid) entityById.set(String(entity.concept_uuid), entity);
      if (entity.label) entityByTitle.set(entity.label.toLowerCase(), entity);
    });
    const ccn = ccnId ? String(ccnId) : null;

    const edgeConnects = (a, b) =>
      edges.some((edge) => {
        const source = String(edge?.source_concept_uuid ?? edge?.source ?? '');
        const target = String(edge?.target_concept_uuid ?? edge?.target ?? '');
        return (source === a && target === b) || (source === b && target === a);
      });

    const resolveEntity = (node) => {
      const targetId = node.getTargetId?.();
      if (targetId && entityById.has(String(targetId))) {
        return entityById.get(String(targetId));
      }
      const target = node.getTarget();
      if (target && entityByTitle.has(target.toLowerCase())) {
        return entityByTitle.get(target.toLowerCase());
      }
      return null;
    };

    const statusOf = (node) => {
      const entity = resolveEntity(node);
      if (!entity) {
        return 'broken';
      }
      const targetUuid = entity.concept_uuid ? String(entity.concept_uuid) : null;
      if (!ccn || !targetUuid || targetUuid === ccn) {
        return 'healthy';
      }
      return edgeConnects(ccn, targetUuid) ? 'healthy' : 'orphaned';
    };

    const applyToNode = (node) => {
      const status = statusOf(node);
      if (status !== node.getLinkStatus()) {
        node.setLinkStatus(status);
      }
    };

    const removeTransform = editor.registerNodeTransform(WikiLinkNode, applyToNode);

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
  }, [editor, entities, edges, ccnId]);

  return null;
}
