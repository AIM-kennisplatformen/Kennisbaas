import { useEffect, useRef } from 'react';
import {
  Plus,
  Maximize,
  ZoomIn,
  Pencil,
  ArrowLeftRight,
  Trash2,
  SquareDashedMousePointer,
} from 'lucide-react';

/**
 * Absolutely-positioned context menu rendered over the React Flow canvas.
 *
 * Uses the same visual classes as shadcn's ContextMenuContent / ContextMenuItem
 * but does NOT wrap ReactFlow with a Radix ContextMenu primitive (which would
 * conflict with React Flow's own right-click handling).
 */
export function GraphContextMenu({
  menuState,
  selectedCount = 0,
  onDeselectAll,
  onClose,
  onFitMap,
  onZoomTo100,
  onAddNode,
  onEditTitle,
  onChangeType,
  onDeleteNode,
  onEditLabel,
  onFlipDirection,
  onDeleteEdge,
}) {
  const menuRef = useRef(null);

  // Close on click-outside and Escape key
  useEffect(() => {
    if (!menuState) return;

    function handleClickOutside(event) {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        onClose();
      }
    }

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        onClose();
      }
    }

    // Use a microtask delay so the same right-click event doesn't immediately
    // close the menu via the click-outside listener.
    const id = requestAnimationFrame(() => {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('click', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    });

    return () => {
      cancelAnimationFrame(id);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('click', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuState, onClose]);

  if (!menuState) return null;

  const { type, position, nodeId, edgeId, flowPosition } = menuState;

  // --- Menu item definitions per target type ---

  const canvasItems = [
    {
      label: 'Add Concept',
      icon: Plus,
      action: () => onAddNode(flowPosition),
    },
    {
      label: 'Fit Map',
      icon: Maximize,
      action: () => onFitMap(),
    },
    {
      label: 'Zoom to 100%',
      icon: ZoomIn,
      action: () => onZoomTo100(),
    },
    // Only offered while a multi-selection exists (#17 AC-6/7).
    ...(selectedCount > 0
      ? [
          {
            label: `Deselect ${selectedCount} ${selectedCount === 1 ? 'concept' : 'concepts'}`,
            testid: 'context-menu-deselect-all',
            icon: SquareDashedMousePointer,
            action: () => onDeselectAll?.(),
          },
        ]
      : []),
  ];

  const nodeItems = [
    {
      label: 'Edit Title',
      icon: Pencil,
      action: () => onEditTitle(nodeId),
    },
    {
      label: 'Change Type',
      icon: ArrowLeftRight,
      action: () => onChangeType(nodeId),
    },
    {
      label: 'Delete Concept',
      icon: Trash2,
      destructive: true,
      action: () => onDeleteNode(nodeId),
    },
  ];

  const edgeItems = [
    {
      label: 'Edit Label',
      icon: Pencil,
      action: () => onEditLabel(edgeId),
    },
    {
      label: 'Flip Direction',
      icon: ArrowLeftRight,
      action: () => onFlipDirection(edgeId),
    },
    {
      label: 'Delete Relation',
      icon: Trash2,
      destructive: true,
      action: () => onDeleteEdge(edgeId),
    },
  ];

  const items =
    type === 'canvas' ? canvasItems : type === 'node' ? nodeItems : edgeItems;

  // Keep the menu within the viewport
  const style = {
    position: 'fixed',
    top: position.y,
    left: position.x,
    zIndex: 50,
  };

  return (
    <div
      ref={menuRef}
      data-testid="graph-context-menu"
      className="bg-popover text-popover-foreground z-50 min-w-[8rem] rounded-md border p-1 shadow-md animate-in fade-in-0 zoom-in-95"
      style={style}
    >
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.label}
            type="button"
            data-testid={item.testid ?? `context-menu-${item.label.toLowerCase().replace(/\s+/g, '-')}`}
            className={[
              'flex w-full cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none',
              'hover:bg-accent hover:text-accent-foreground',
              item.destructive
                ? 'text-destructive hover:bg-destructive/10'
                : '',
            ].join(' ')}
            onClick={item.action}
          >
            <Icon className="size-4 shrink-0" />
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
