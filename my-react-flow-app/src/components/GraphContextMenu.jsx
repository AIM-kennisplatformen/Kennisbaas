import { useEffect, useRef } from 'react';
import {
  Plus,
  Maximize,
  ZoomIn,
  Pencil,
  ArrowLeftRight,
  Trash2,
  SquareDashedMousePointer,
  Copy,
  Scissors,
  CopyPlus,
  ClipboardPaste,
} from 'lucide-react';

import { IS_MAC, formatShortcut } from '../utils/platform';
import { SHORTCUTS } from '../help/shortcuts';

/** Visible hint plus the `aria-keyshortcuts` value for a Mod+key combination from shortcuts.js. */
function modShortcut([, key]) {
  return { hint: formatShortcut(key), aria: `${IS_MAC ? 'Meta' : 'Control'}+${key}` };
}

const DELETE_SHORTCUT = IS_MAC
  ? { hint: '⌫', aria: 'Backspace' }
  : { hint: 'Del', aria: 'Delete' };

const SEPARATOR = { separator: true };

function countedLabel(verb, count) {
  return count > 1 ? `${verb} ${count} concepts` : verb;
}

/**
 * Absolutely-positioned context menu rendered over the React Flow canvas.
 *
 * Uses the same visual classes as shadcn's ContextMenuContent / ContextMenuItem
 * but does NOT wrap ReactFlow with a Radix ContextMenu primitive (which would
 * conflict with React Flow's own right-click handling).
 *
 * Node actions apply to `targetCount` concepts: the whole selection when the
 * right-clicked concept is part of it, otherwise that concept alone. Clipboard
 * items appear only when their handlers are given.
 */
export function GraphContextMenu({
  menuState,
  selectedCount = 0,
  targetCount = 1,
  canMutate = true,
  canPaste = false,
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
  onCopy,
  onCut,
  onDuplicate,
  onPaste,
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
      label: 'Add concept',
      icon: Plus,
      action: () => onAddNode(flowPosition),
    },
    ...(onPaste
      ? [{
          label: 'Paste here',
          testid: 'context-menu-paste-here',
          icon: ClipboardPaste,
          shortcut: modShortcut(SHORTCUTS.paste),
          disabled: !canMutate || !canPaste,
          action: () => onPaste(flowPosition),
        }]
      : []),
    {
      label: 'Fit map',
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
    ...(onCopy
      ? [
          {
            label: countedLabel('Copy', targetCount),
            testid: 'context-menu-copy',
            icon: Copy,
            shortcut: modShortcut(SHORTCUTS.copy),
            action: () => onCopy(nodeId),
          },
          {
            label: countedLabel('Cut', targetCount),
            testid: 'context-menu-cut',
            icon: Scissors,
            shortcut: modShortcut(SHORTCUTS.cut),
            disabled: !canMutate,
            action: () => onCut(nodeId),
          },
          {
            label: countedLabel('Duplicate', targetCount),
            testid: 'context-menu-duplicate',
            icon: CopyPlus,
            shortcut: modShortcut(SHORTCUTS.duplicate),
            disabled: !canMutate,
            action: () => onDuplicate(nodeId),
          },
          SEPARATOR,
        ]
      : []),
    // Renaming and retyping apply to one concept only.
    ...(targetCount === 1
      ? [
          {
            label: 'Edit title',
            testid: 'context-menu-edit-title',
            icon: Pencil,
            action: () => onEditTitle(nodeId),
          },
          {
            label: 'Change type',
            testid: 'context-menu-change-type',
            icon: ArrowLeftRight,
            action: () => onChangeType(nodeId),
          },
          ...(onCopy ? [SEPARATOR] : []),
        ]
      : []),
    {
      label: targetCount > 1 ? `Delete ${targetCount} concepts` : 'Delete concept',
      testid: 'context-menu-delete-concept',
      icon: Trash2,
      destructive: true,
      shortcut: onCopy ? DELETE_SHORTCUT : undefined,
      action: () => onDeleteNode(nodeId),
    },
  ];

  const edgeItems = [
    {
      label: 'Edit label',
      icon: Pencil,
      action: () => onEditLabel(edgeId),
    },
    {
      label: 'Flip direction',
      icon: ArrowLeftRight,
      action: () => onFlipDirection(edgeId),
    },
    {
      label: 'Delete relation',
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
      {items.map((item, index) => {
        if (item.separator) {
          return <div key={`separator-${index}`} role="separator" className="bg-border -mx-1 my-1 h-px" />;
        }
        const Icon = item.icon;
        return (
          <button
            key={item.testid ?? item.label}
            type="button"
            data-testid={item.testid ?? `context-menu-${item.label.toLowerCase().replace(/\s+/g, '-')}`}
            aria-disabled={item.disabled ? 'true' : undefined}
            aria-keyshortcuts={item.shortcut?.aria}
            className={[
              'flex w-full cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none',
              'hover:bg-accent hover:text-accent-foreground',
              item.destructive
                ? 'text-destructive hover:bg-destructive/10'
                : '',
              item.disabled ? 'pointer-events-none opacity-50' : '',
            ].join(' ')}
            onClick={item.disabled ? undefined : item.action}
          >
            <Icon className="size-4 shrink-0" />
            <span data-slot="label">{item.label}</span>
            {item.shortcut && (
              <span data-slot="shortcut" className="text-muted-foreground ml-auto pl-4 text-xs tracking-widest">
                {item.shortcut.hint}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
