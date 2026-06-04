import { useEffect, useMemo, useState } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $createParagraphNode, $getRoot, $getSelection, $isRangeSelection } from 'lexical';
import { $createWikiLinkNode, $isWikiLinkNode } from '../nodes/WikiLinkNode';

const PLACEHOLDER_TITLE = '????';

/**
 * Minimal bridge mounted INSIDE the Lexical editor. It only exposes an
 * imperative API (insert a wiki link, read currently-linked targets) on a ref —
 * no update listener and no React state driven by editor updates, so it never
 * destabilises the collaborative editor. The visible "Overige relaties" list is
 * rendered by {@link UnmentionedRelations} in the DetailPanel, outside the
 * editor's render tree.
 */
export function WikiInsertBridge({ apiRef }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    if (!apiRef) return undefined;
    apiRef.current = {
      insertWikiLink: (label, id) => {
        editor.update(() => {
          const node = $createWikiLinkNode(label, null);
          if (id) node.setTargetId(String(id));
          node.setTargetTitle(label);
          const selection = $getSelection();
          if ($isRangeSelection(selection)) {
            selection.insertNodes([node]);
          } else {
            const root = $getRoot();
            let last = root.getLastChild();
            if (!last || typeof last.append !== 'function') {
              last = $createParagraphNode();
              root.append(last);
            }
            last.append(node);
          }
        });
      },
      getMentioned: () => {
        const targets = [];
        try {
          editor.getEditorState().read(() => {
            const walk = (node) => {
              if ($isWikiLinkNode(node)) {
                const target = node.getTarget();
                if (target) targets.push(target.toLowerCase());
              }
              if (typeof node.getChildren === 'function') {
                node.getChildren().forEach(walk);
              }
            };
            $getRoot().getChildren().forEach(walk);
          });
        } catch {
          /* ignore */
        }
        return targets;
      },
    };
    return () => {
      if (apiRef.current) apiRef.current = null;
    };
  }, [editor, apiRef]);

  return null;
}

/**
 * "Overige relaties" (§10): the current concept's graph relations not yet
 * wiki-linked in the text. Rendered in the DetailPanel (outside the editor).
 * Clicking an item inserts a wiki link for it via the editor bridge
 * (click-to-insert, decision D-8).
 */
export function UnmentionedRelations({ entities = [], edges = [], ccnId, apiRef }) {
  const [insertedIds, setInsertedIds] = useState(() => new Set());
  const [mentioned, setMentioned] = useState(() => new Set());

  // Reset per concept, then read already-linked targets once the editor (and
  // its bridge) have mounted. No editor subscription — a single deferred read.
  useEffect(() => {
    setInsertedIds(new Set());
    setMentioned(new Set());
    let cancelled = false;
    const read = () => {
      const api = apiRef?.current;
      if (!api?.getMentioned) return;
      const found = api.getMentioned();
      if (!cancelled) {
        setMentioned(new Set(found.map((value) => value.toLowerCase())));
      }
    };
    const timer = setTimeout(read, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [ccnId, apiRef]);

  const items = useMemo(() => {
    const ccn = ccnId ? String(ccnId) : null;
    if (!ccn || !Array.isArray(edges) || !Array.isArray(entities)) {
      return [];
    }
    const byId = new Map();
    entities.forEach((entity) => {
      if (entity && entity.concept_uuid != null) {
        byId.set(String(entity.concept_uuid), entity);
      }
    });
    const seen = new Set();
    const result = [];
    edges.forEach((edge) => {
      if (!edge) return;
      const source = String(edge.source_concept_uuid ?? '');
      const target = String(edge.target_concept_uuid ?? '');
      let otherId = null;
      let relation = '';
      if (source === ccn) {
        otherId = target;
        relation = edge.label_forward || '';
      } else if (target === ccn) {
        otherId = source;
        relation = edge.label_backward || edge.label_forward || '';
      } else {
        return;
      }
      if (!otherId || seen.has(otherId) || insertedIds.has(otherId)) return;
      const entity = byId.get(otherId);
      if (!entity || !entity.label || entity.label === PLACEHOLDER_TITLE) return;
      if (mentioned.has(entity.label.toLowerCase())) return;
      seen.add(otherId);
      result.push({
        id: otherId,
        label: entity.label,
        relation: relation && relation !== PLACEHOLDER_TITLE ? relation : '',
      });
    });
    return result;
  }, [entities, edges, ccnId, mentioned, insertedIds]);

  const handleInsert = (item) => {
    apiRef?.current?.insertWikiLink?.(item.label, item.id);
    setInsertedIds((prev) => {
      const next = new Set(prev);
      next.add(item.id);
      return next;
    });
  };

  if (items.length === 0) {
    return null;
  }

  return (
    <div className="unmentioned-relations" data-testid="unmentioned-relations">
      <div className="unmentioned-heading">Overige relaties</div>
      <div className="unmentioned-items">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            data-testid="unmentioned-item"
            data-title={item.label}
            className="unmentioned-item"
            title="Insert in text"
            onClick={() => handleInsert(item)}
          >
            {item.relation ? `${item.relation}: ` : ''}
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}
