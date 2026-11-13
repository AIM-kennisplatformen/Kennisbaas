import { useEffect } from 'react';
import { CMD_EDIT_REDO, CMD_EDIT_UNDO } from '../commands';
import { historyShortcutDirection, keyTargetKind } from '../utils/keyTarget';

const COMMANDS = Object.freeze({ undo: CMD_EDIT_UNDO, redo: CMD_EDIT_REDO });

// Presses inside these belong to them, not to the graph behind: modal dialogs, and the wiki's formatting
// toolbar, which is portaled to the body and holds a `<select>` that keyTargetKind takes for the canvas.
const OWN_SHORTCUT_SURFACES = '[role="dialog"], [role="alertdialog"], .wiki-floating-toolbar';

/**
 * Mod+Z, Mod+Shift+Z and Mod+Y dispatch `edit.undo` and `edit.redo`, but only
 * for presses on the canvas. In a text field the key stays native text undo,
 * the wiki editor has its own history that handles these keys itself, and
 * nothing happens in a modal dialog or on the wiki formatting toolbar.
 *
 * @param {(commandId: string) => unknown} dispatch
 */
export function useHistoryShortcuts(dispatch) {
  useEffect(() => {
    const onKeyDown = (event) => {
      const direction = historyShortcutDirection(event);
      if (!direction || keyTargetKind(event) !== 'canvas') return;
      if ((event.composedPath?.()[0] ?? event.target)?.closest?.(OWN_SHORTCUT_SURFACES)) return;
      event.preventDefault();
      dispatch(COMMANDS[direction]);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dispatch]);
}
