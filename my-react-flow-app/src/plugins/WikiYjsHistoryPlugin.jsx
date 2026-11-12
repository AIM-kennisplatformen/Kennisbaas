import { useEffect } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import {
  CAN_REDO_COMMAND,
  CAN_UNDO_COMMAND,
  COMMAND_PRIORITY_EDITOR,
  COMMAND_PRIORITY_LOW,
  KEY_DOWN_COMMAND,
  REDO_COMMAND,
  UNDO_COMMAND,
} from 'lexical';
import { isMod } from '../utils/platform';
import { createWikiUndoManager } from '../yjs/wikiHistory';

/**
 * Which history command a key press asks for, or null. Mod+Z undoes;
 * Mod+Shift+Z and Mod+Y redo, on every platform (Lexical itself only maps
 * Ctrl+Y outside Apple platforms).
 */
function getHistoryCommand(event) {
  if (!isMod(event) || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? REDO_COMMAND : UNDO_COMMAND;
  if (key === 'y' && !event.shiftKey) return REDO_COMMAND;
  return null;
}

/**
 * Wiki-local undo/redo over the collaborative Yjs binding.
 *
 * `createUndoManager` tracks only transactions whose origin is this binding
 * (the user's own typing) or null. Remote updates arrive with the provider as
 * origin, and bootstrap/seeding use string origins (`typedb:hydrate`,
 * `wiki:register`, `wiki:bulk-seed`), so none of them enter the history and a
 * collaborator's edit is never undone. The manager lives exactly as long as the
 * binding; unmounting the editor (closing the wiki panel) or rebinding to
 * another document clears and destroys it. The manager is published through
 * `undoManagerRef` for the code that writes Lexical updates to Yjs.
 *
 * Lexical's `useYjsHistoryV2`, which does this for `CollaborationPlugin`, is
 * internal, and Kennisbaas binds Yjs itself.
 */
export function WikiYjsHistoryPlugin({ binding, undoManagerRef }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    const undoManager = createWikiUndoManager(binding);
    undoManagerRef.current = undoManager;

    const publishStackState = () => {
      editor.dispatchCommand(CAN_UNDO_COMMAND, undoManager.undoStack.length > 0);
      editor.dispatchCommand(CAN_REDO_COMMAND, undoManager.redoStack.length > 0);
    };
    undoManager.on('stack-item-added', publishStackState);
    undoManager.on('stack-item-popped', publishStackState);
    undoManager.on('stack-cleared', publishStackState);

    const unregisterUndo = editor.registerCommand(
      UNDO_COMMAND,
      () => {
        undoManager.undo();
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    );
    const unregisterRedo = editor.registerCommand(
      REDO_COMMAND,
      () => {
        undoManager.redo();
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    );
    // The wiki owns these shortcuts while it has focus: stop the event so a
    // canvas/window-level graph shortcut can never see it. Lexical's own
    // key-down handler sits at EDITOR priority and always claims the event, so
    // this must run above it; it also adds the Mod+Y redo Lexical lacks on Apple.
    const unregisterKeys = editor.registerCommand(
      KEY_DOWN_COMMAND,
      (event) => {
        const command = getHistoryCommand(event);
        if (!command) return false;
        event.preventDefault();
        event.stopPropagation();
        editor.dispatchCommand(command, undefined);
        return true;
      },
      COMMAND_PRIORITY_LOW,
    );

    return () => {
      unregisterKeys();
      unregisterRedo();
      unregisterUndo();
      undoManager.off('stack-item-added', publishStackState);
      undoManager.off('stack-item-popped', publishStackState);
      undoManager.off('stack-cleared', publishStackState);
      if (undoManagerRef.current === undoManager) undoManagerRef.current = null;
      // destroy() alone leaves Yjs retaining everything the history could still
      // restore; clear() releases it so deleted wiki content can be collected.
      undoManager.clear();
      undoManager.destroy();
    };
  }, [binding, editor, undoManagerRef]);

  return null;
}
