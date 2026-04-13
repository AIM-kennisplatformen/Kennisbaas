import { memo, useState, useRef, useEffect, useCallback } from 'react';
import { Handle, Position } from '@xyflow/react';
import { useAtomValue } from 'jotai';
import { entityAtomFamily } from '../store/knowledgeGraphAtoms';
import { isNodeUnfinished } from '../utils/nodeValidation';
import { getEntityColor } from '../utils/colorUtils';
import { formatTypeName } from '../utils/labelUtils';
import { useYjs } from '../contexts/YjsContext';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';

const handleBaseClass =
  '!w-2.5 !h-2.5 !border-0 !rounded-full transition-all duration-200 !opacity-0 group-hover:!opacity-100';

const sourceHandleClass = `${handleBaseClass} !bg-sky-400/70 hover:!bg-sky-400 hover:!shadow-[0_0_10px_rgba(56,189,248,0.6)]`;
const targetHandleClass = `${handleBaseClass} !bg-violet-400/70 hover:!bg-violet-400 hover:!shadow-[0_0_10px_rgba(167,139,250,0.6)]`;

export const CustomNode = memo(function CustomNode({ id, data, selected }) {
  const { updateEntityField } = useYjs();
  const { schema } = useSchemaDiscovery();
  const entity = useAtomValue(entityAtomFamily(String(id)));

  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState('');
  const inputRef = useRef(null);

  const distance = data.distance ?? null;
  const isSelected = distance === 0 || selected;
  const isNeighbor = distance === 1;
  const isDistant = distance !== null && distance > 1;

  const entityType = entity?.type_name || 'nugget';
  const entityColor = getEntityColor(entityType, schema);
  const title = entity?.label || data.label || 'Untitled';
  const unfinished = isNodeUnfinished(entity, schema);

  const startEditing = useCallback(() => {
    setEditValue(title);
    setIsEditing(true);
  }, [title]);

  const commitEdit = useCallback(() => {
    const trimmed = editValue.trim();
    if (trimmed && trimmed !== title) {
      updateEntityField(String(id), 'label', trimmed);
    }
    setIsEditing(false);
  }, [editValue, title, id, updateEntityField]);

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

  useEffect(() => {
    const handleRename = (e) => {
      if (e.detail?.nodeId === id) startEditing();
    };
    window.addEventListener('graph:rename-node', handleRename);
    return () => window.removeEventListener('graph:rename-node', handleRename);
  }, [id, startEditing]);

  return (
    <div
      className={`
        group relative transition-opacity duration-500 ease-in-out
        ${isDistant ? 'opacity-30 hover:opacity-100' : 'opacity-100'}
      `}
      role="group"
      aria-label={`${formatTypeName(entityType)}: ${title}`}
      onDoubleClick={(e) => {
        e.stopPropagation();
        startEditing();
      }}
    >
      <Handle type="source" position={Position.Top} id="top" className={sourceHandleClass} />
      <Handle type="source" position={Position.Right} id="right" className={sourceHandleClass} />
      <Handle type="source" position={Position.Bottom} id="bottom" className={sourceHandleClass} />
      <Handle type="source" position={Position.Left} id="left" className={sourceHandleClass} />

      <Handle type="target" position={Position.Top} id="target-top" className={targetHandleClass} />
      <Handle type="target" position={Position.Right} id="target-right" className={targetHandleClass} />
      <Handle type="target" position={Position.Bottom} id="target-bottom" className={targetHandleClass} />
      <Handle type="target" position={Position.Left} id="target-left" className={targetHandleClass} />

      <div
        className={`
          relative min-w-[140px] max-w-[220px] overflow-hidden rounded-xl
          transition-all duration-200 ease-out cursor-pointer select-none
          ${isSelected
            ? 'bg-[#ebe4da] dark:bg-[#2b2926]/92 scale-110'
            : isNeighbor
              ? 'bg-[#f7f3ed]/92 dark:bg-[#2b2926]/88 shadow-md'
              : isDistant
                ? 'bg-[#ece5db]/55 dark:bg-[#24211e]/55 shadow-none'
                : 'bg-[#f7f3ed]/92 dark:bg-[#2b2926]/88 shadow-sm hover:shadow-md hover:-translate-y-px'
          }
        `}
        style={isSelected ? {
          boxShadow: `0 4px 20px ${entityColor}25, 0 1px 6px rgba(0,0,0,0.06)`,
        } : undefined}
      >
        <div
          className="pointer-events-none absolute left-0 top-0 right-3 h-[2px]"
          style={{ backgroundColor: entityColor }}
        />

        <div className="flex">
          <span
            className="inline-flex items-center rounded-br-md px-2.5 pb-0.75 pt-1.5 text-[9px] font-semibold uppercase leading-none tracking-[0.16em] text-white/95"
            style={{ backgroundColor: entityColor }}
          >
            <span style={{ wordSpacing: '0.15em' }}>
              {entityType === 'unidentified_flying_concept' ? 'UFC' : formatTypeName(entityType)}
            </span>
          </span>
        </div>

        <div className="flex min-h-[48px] items-center justify-center px-3 pb-2.5 pt-1.5">
          {isEditing ? (
            <input
              ref={inputRef}
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onBlur={commitEdit}
              onKeyDown={handleKeyDown}
              aria-label={`Rename ${title}`}
              className="nodrag nopan w-full bg-transparent border-b-2 border-primary/60 px-0 py-0.5 text-center text-[13px] font-semibold tracking-[-0.015em] text-foreground outline-none"
              style={{ caretColor: entityColor, ...(unfinished ? { fontFamily: 'var(--font-handwritten)', fontWeight: 300 } : {}) }}
            />
          ) : (
            <p
              className={`w-full truncate text-center text-[13px] font-semibold leading-snug tracking-[-0.015em] ${isDistant ? 'text-muted-foreground' : 'text-foreground'}`}
              style={unfinished ? { fontFamily: 'var(--font-handwritten)', fontWeight: 300 } : undefined}
            >
              {title}
            </p>
          )}
        </div>
      </div>
    </div>
  );
});
