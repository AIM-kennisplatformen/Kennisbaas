import { memo, useState, useRef, useEffect, useCallback } from 'react';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, useInternalNode, Position } from '@xyflow/react';
import { useKnowledgeGraph } from '../contexts/KnowledgeGraphContext';

function getNodeCenter(node) {
  const w = node.measured?.width ?? 160;
  const h = node.measured?.height ?? 60;
  const pos = node.internals.positionAbsolute;
  return { x: pos.x + w / 2, y: pos.y + h / 2, w, h };
}

function getNodeIntersection(node, otherNode) {
  const { x: cx, y: cy, w, h } = getNodeCenter(node);
  const { x: ocx, y: ocy } = getNodeCenter(otherNode);

  const dx = ocx - cx;
  const dy = ocy - cy;

  if (dx === 0 && dy === 0) return { x: cx, y: cy };

  const hw = w / 2;
  const hh = h / 2;
  const tx = dx !== 0 ? hw / Math.abs(dx) : Infinity;
  const ty = dy !== 0 ? hh / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);

  return { x: cx + dx * t, y: cy + dy * t };
}

function getEdgePosition(node, intersectionPoint) {
  const { x: cx, y: cy, w, h } = getNodeCenter(node);
  const dx = intersectionPoint.x - cx;
  const dy = intersectionPoint.y - cy;

  if (Math.abs(Math.abs(dx) - w / 2) < Math.abs(Math.abs(dy) - h / 2)) {
    return dx > 0 ? Position.Right : Position.Left;
  }
  return dy > 0 ? Position.Bottom : Position.Top;
}

export const CustomEdge = memo(function CustomEdge({
  id,
  source,
  target,
  data,
  selected,
  style,
}) {
  const { updateRelationship } = useKnowledgeGraph();
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);

  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState('');
  const inputRef = useRef(null);

  const label = data?.labelForward || data?.label || '';
  const isHighlighted = data?.isHighlighted;
  const isDistant = data?.isDistant;

  if (!sourceNode || !targetNode) return null;

  const sourceIntersection = getNodeIntersection(sourceNode, targetNode);
  const targetIntersection = getNodeIntersection(targetNode, sourceNode);
  const sourcePosition = getEdgePosition(sourceNode, sourceIntersection);
  const targetPosition = getEdgePosition(targetNode, targetIntersection);

  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX: sourceIntersection.x,
    sourceY: sourceIntersection.y,
    targetX: targetIntersection.x,
    targetY: targetIntersection.y,
    sourcePosition,
    targetPosition,
  });

  const strokeColor = isHighlighted
    ? 'var(--color-primary)'
    : 'var(--color-muted-foreground)';
  const strokeWidth = isHighlighted ? 2.5 : selected ? 2 : 1.5;
  const strokeOpacity = isDistant ? 0.15 : 1;

  const startEditing = useCallback(() => {
    setEditValue(label);
    setIsEditing(true);
  }, [label]);

  const commitEdit = useCallback(() => {
    const trimmed = editValue.trim();
    if (trimmed && trimmed !== label) {
      const relId = data?.relationshipId || id;
      updateRelationship(relId, { labelForward: trimmed });
    }
    setIsEditing(false);
  }, [editValue, label, id, data, updateRelationship]);

  const cancelEdit = useCallback(() => {
    setIsEditing(false);
  }, []);

  const handleKeyDown = useCallback((e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitEdit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelEdit();
    }
  }, [commitEdit, cancelEdit]);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  return (
    <>
      <BaseEdge
        path={edgePath}
        style={{
          ...style,
          stroke: strokeColor,
          strokeWidth,
          opacity: strokeOpacity,
          transition: 'stroke 300ms ease-out, stroke-width 200ms ease-out, opacity 300ms ease-out',
        }}
      />

      {label && (
        <EdgeLabelRenderer>
          <div
            className={`
              absolute pointer-events-auto nodrag nopan
              transition-opacity duration-200
              ${isDistant ? 'opacity-0' : 'opacity-100'}
            `}
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              startEditing();
            }}
          >
            {isEditing ? (
              <input
                ref={inputRef}
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                onBlur={commitEdit}
                onKeyDown={handleKeyDown}
                className="min-w-[60px] rounded-full border border-primary/50 bg-[#f7f3ed]/96 px-2.5 py-0.5 text-center text-xs text-foreground outline-none shadow-lg dark:bg-[#2b2926]/96"
              />
            ) : (
              <div
                className={`
                  rounded-full px-2.5 py-0.5 text-[11px] font-medium leading-none
                  border cursor-pointer whitespace-nowrap
                  transition-colors duration-150
                  ${selected || isHighlighted
                    ? 'bg-primary/10 text-primary border-primary/30 shadow-sm'
                    : 'bg-[#f7f3ed]/92 dark:bg-[#2b2926]/92 text-muted-foreground border-[#d8cfc3]/55 dark:border-white/8 hover:bg-[#fbf8f4] dark:hover:bg-[#312d29] hover:border-[#c8bdae]/75 dark:hover:border-white/12 hover:text-foreground'
                  }
                `}
              >
                {label}
              </div>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});
