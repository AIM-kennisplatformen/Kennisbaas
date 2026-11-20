import { useEffect } from 'react';
import { CMD_EDIT_REDO, CMD_EDIT_UNDO } from '../commands';
import { historyShortcutDirection, isOwnKeySurface, keyTargetKind } from '../utils/keyTarget';

const COMMANDS = Object.freeze({ undo: CMD_EDIT_UNDO, redo: CMD_EDIT_REDO });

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
      if (isOwnKeySurface(event)) return;
      event.preventDefault();
      dispatch(COMMANDS[direction]);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dispatch]);
}
