import { useState, useEffect, useRef } from 'react';
import {
  Pencil, Trash2, Plus, Copy, CirclePlus, Palette,
} from 'lucide-react';
import { getEntityColor, ENTITY_TYPES } from '../utils/colorUtils';

export function GraphContextMenu({
  x,
  y,
  type,
  entity,
  onClose,
  onRename,
  onDelete,
  onChangeType,
  onCreateNode,
  onDuplicate,
}) {
  const ref = useRef(null);
  const [showTypeSelector, setShowTypeSelector] = useState(false);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (ref.current && !ref.current.contains(e.target)) {
        onClose();
      }
    };
    const handleEscape = (e) => {
      if (e.key === 'Escape') onClose();
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [onClose]);

  const menuX = Math.min(x, window.innerWidth - 220);
  const menuY = Math.min(y, window.innerHeight - 300);

  const itemClass =
    'flex items-center gap-2.5 w-full px-3 py-2 text-left text-sm rounded-lg transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[#e8e0d5]/85 dark:hover:bg-[#2d2a26]';

  if (type === 'canvas') {
    return (
      <div
        ref={ref}
        className="fixed z-[100] min-w-[180px] rounded-xl border border-[#d8cfc3]/70 bg-[#f3efe8]/96 p-1.5 shadow-2xl backdrop-blur-xl animate-in fade-in zoom-in-95 duration-100 dark:border-white/8 dark:bg-[#242320]/94"
        style={{ left: menuX, top: menuY }}
      >
        <button className={itemClass} onClick={onCreateNode}>
          <CirclePlus className="w-4 h-4 text-primary" />
          <span className="font-medium text-foreground">New Node</span>
        </button>
      </div>
    );
  }

  if (type === 'node' && entity) {
    const color = getEntityColor(entity.type);

    return (
      <div
        ref={ref}
        className="fixed z-[100] min-w-[200px] rounded-xl border border-[#d8cfc3]/70 bg-[#f3efe8]/96 p-1.5 shadow-2xl backdrop-blur-xl animate-in fade-in zoom-in-95 duration-100 dark:border-white/8 dark:bg-[#242320]/94"
        style={{ left: menuX, top: menuY }}
      >
        {/* Header */}
        <div className="mb-1 border-b border-border/20 px-3 py-2">
          <div className="flex items-center gap-2">
            <span
              className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium text-white/90"
              style={{ backgroundColor: color }}
            >
              {entity.type}
            </span>
            <span className="text-xs font-medium text-foreground truncate">{entity.title}</span>
          </div>
        </div>

        {/* Actions */}
        <button className={itemClass} onClick={onRename}>
          <Pencil className="w-3.5 h-3.5 text-muted-foreground" />
          <span>Rename</span>
          <span className="ml-auto text-[10px] text-muted-foreground/60">dbl-click</span>
        </button>

        <button className={itemClass} onClick={() => setShowTypeSelector(prev => !prev)}>
          <Palette className="w-3.5 h-3.5 text-muted-foreground" />
          <span>Change Type</span>
        </button>

        {showTypeSelector && (
          <div className="px-3 py-2 flex flex-wrap gap-1.5">
            {ENTITY_TYPES.map((t) => {
              const c = getEntityColor(t);
              const isActive = t === entity.type;
              return (
                <button
                  key={t}
                  onClick={() => {
                    onChangeType(t);
                    onClose();
                  }}
                  className={`
                    rounded-full px-2 py-0.5 text-[11px] font-medium transition-all duration-150 capitalize
                    ${isActive
                      ? 'text-white shadow-sm scale-105'
                      : 'border border-[#d8cfc3]/60 bg-[#e8e0d5] text-muted-foreground hover:border-[#c9beb0] hover:text-foreground dark:border-white/8 dark:bg-[#2d2a26] dark:hover:border-white/14'
                    }
                  `}
                  style={isActive ? { backgroundColor: c } : undefined}
                >
                  {t}
                </button>
              );
            })}
          </div>
        )}

        <button className={itemClass} onClick={onCreateNode}>
          <Plus className="w-3.5 h-3.5 text-muted-foreground" />
          <span>Create Connected Node</span>
        </button>

        <button className={itemClass} onClick={onDuplicate}>
          <Copy className="w-3.5 h-3.5 text-muted-foreground" />
          <span>Duplicate</span>
        </button>

        <div className="border-t border-border/20 my-1" />

        <button
          className={`${itemClass} text-destructive hover:bg-destructive/10`}
          onClick={onDelete}
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Delete</span>
        </button>
      </div>
    );
  }

  return null;
}
