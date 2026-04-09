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

function getLabelSide(edgeId) {
  let hash = 0;
  const value = String(edgeId || '');

  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }

  return hash % 2 === 0 ? 1 : -1;
}

function estimateLabelMetrics(text) {
  return {
    width: Math.min(128, Math.max(68, String(text || '').length * 6.8 + 32)),
    height: 28,
  };
}

function getExpandedNodeBounds(node, paddingX, paddingY) {
  const { x, y, w, h } = getNodeCenter(node);

  return {
    left: x - w / 2 - paddingX,
    right: x + w / 2 + paddingX,
    top: y - h / 2 - paddingY,
    bottom: y + h / 2 + paddingY,
  };
}

function isPointInsideBounds(point, bounds) {
  return (
    point.x >= bounds.left &&
    point.x <= bounds.right &&
    point.y >= bounds.top &&
    point.y <= bounds.bottom
  );
}

function pushPointOutsideBounds(point, bounds, margin = 6) {
  const candidates = [
    { distance: Math.abs(point.x - bounds.left), point: { x: bounds.left - margin, y: point.y } },
    { distance: Math.abs(bounds.right - point.x), point: { x: bounds.right + margin, y: point.y } },
    { distance: Math.abs(point.y - bounds.top), point: { x: point.x, y: bounds.top - margin } },
    { distance: Math.abs(bounds.bottom - point.y), point: { x: point.x, y: bounds.bottom + margin } },
  ];

  candidates.sort((a, b) => a.distance - b.distance);
  return candidates[0].point;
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
  const edgeDx = targetIntersection.x - sourceIntersection.x;
  const edgeDy = targetIntersection.y - sourceIntersection.y;
  const edgeLength = Math.hypot(edgeDx, edgeDy);
  const labelSide = getLabelSide(data?.relationshipId || id);
  const labelMetrics = estimateLabelMetrics(isEditing ? editValue || label : label);
  const normal = edgeLength > 0
    ? { x: -edgeDy / edgeLength, y: edgeDx / edgeLength }
    : { x: 0, y: -1 };
  const labelOffsetDistance = selected || isHighlighted ? 16 : 12;
  const preferredPoint = {
    x: labelX + normal.x * labelOffsetDistance * labelSide,
    y: labelY + normal.y * labelOffsetDistance * labelSide,
  };
  const alternatePoint = {
    x: labelX - normal.x * labelOffsetDistance * labelSide,
    y: labelY - normal.y * labelOffsetDistance * labelSide,
  };
  const avoidanceBounds = [
    getExpandedNodeBounds(sourceNode, labelMetrics.width / 2 + 18, labelMetrics.height / 2 + 12),
    getExpandedNodeBounds(targetNode, labelMetrics.width / 2 + 18, labelMetrics.height / 2 + 12),
  ];
  const overlapsNodeZone = (point) => avoidanceBounds.some((bounds) => isPointInsideBounds(point, bounds));
  const resolvePointAwayFromNodes = (point) => {
    let nextPoint = point;

    for (let i = 0; i < 4; i += 1) {
      let moved = false;

      avoidanceBounds.forEach((bounds) => {
        if (isPointInsideBounds(nextPoint, bounds)) {
          nextPoint = pushPointOutsideBounds(nextPoint, bounds);
          moved = true;
        }
      });

      if (!moved) break;
    }

    return nextPoint;
  };
  const labelPoint = overlapsNodeZone(preferredPoint)
    ? overlapsNodeZone(alternatePoint)
      ? resolvePointAwayFromNodes(preferredPoint)
      : alternatePoint
    : preferredPoint;
  const labelOpacity = isDistant
    ? 0
    : selected || isHighlighted
      ? 1
      : edgeLength < 140
        ? 0.52
        : edgeLength < 220
          ? 0.72
          : 0.9;
  const labelScale = selected || isHighlighted
    ? 1
    : edgeLength < 140
      ? 0.94
      : 0.975;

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
              transition-[opacity,transform] duration-200
            `}
            style={{
              opacity: labelOpacity,
              transform: `translate(-50%, -50%) translate(${labelPoint.x}px, ${labelPoint.y}px) scale(${labelScale})`,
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
                className="min-w-[68px] rounded-full border border-primary/45 bg-[#fdfaf4] px-3 py-[0.2rem] text-center text-[11.5px] font-medium text-foreground outline-none shadow-[0_8px_20px_rgba(15,23,42,0.1)] dark:bg-[#342f29] dark:text-[#f2ece2] dark:shadow-[0_10px_26px_rgba(0,0,0,0.34)]"
              />
            ) : (
              <div
                className={`
                  max-w-[128px] truncate rounded-full px-3 py-[0.2rem] text-[11px] font-semibold leading-none tracking-[0.01em]
                  border cursor-pointer whitespace-nowrap
                  transition-[background-color,border-color,color,box-shadow] duration-150
                  ${selected || isHighlighted
                    ? 'bg-[#fffaf2] text-primary border-primary/35 shadow-[0_8px_18px_rgba(15,23,42,0.1)] dark:bg-[#37312c] dark:text-[#f4ddbd] dark:border-primary/30 dark:shadow-[0_10px_24px_rgba(0,0,0,0.34)]'
                    : 'bg-[#fcf8f1] text-[#667085] border-[#d8cfc3]/88 shadow-[0_6px_16px_rgba(15,23,42,0.08)] dark:bg-[#312c27] dark:text-[#d9d1c5] dark:border-[#8f8578]/22 dark:shadow-[0_10px_24px_rgba(0,0,0,0.3)] hover:bg-[#fffaf4] dark:hover:bg-[#38322d] hover:border-[#c8bdae]/85 dark:hover:border-[#a69a8a]/28 hover:text-foreground dark:hover:text-[#f4ede4]'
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
