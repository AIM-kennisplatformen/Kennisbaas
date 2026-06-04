import { useEffect } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import {
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_LOW,
  KEY_DOWN_COMMAND,
} from 'lexical';
import {
  toggleBulletList,
  toggleInlineFormat,
  toggleNumberedList,
  toggleQuote,
} from './formatUtils';

/**
 * Registers the wiki editor's formatting keyboard shortcuts.
 *
 * Bold (Ctrl/Cmd+B) and Italic (Ctrl/Cmd+I) are already handled natively by
 * Lexical core's key handler, so we deliberately do NOT re-bind them (that
 * would double-toggle). We add the shortcuts core does not provide and block
 * the ones excluded by design.
 *
 * - Ctrl/Cmd+E            -> toggle inline code
 * - Ctrl/Cmd+Shift+K      -> insert "[[" to open the internal wiki-link picker
 * - Ctrl/Cmd+Shift+7      -> toggle numbered list  (Google Docs convention)
 * - Ctrl/Cmd+Shift+8      -> toggle bulleted list  (Google Docs convention)
 * - Ctrl/Cmd+Shift+9      -> toggle blockquote      (Google Docs convention)
 * - Ctrl/Cmd+U            -> swallowed: underline is unsupported (decision D-2)
 *
 * Lexical core dispatches KEY_DOWN_COMMAND before its built-in formatting
 * shortcuts and bails out early if a listener returns true, so returning true
 * here both applies our shortcut and prevents the default behaviour.
 */
export function KeyboardShortcutPlugin() {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    return editor.registerCommand(
      KEY_DOWN_COMMAND,
      (event) => {
        const mod = event.ctrlKey || event.metaKey;
        if (!mod) {
          return false;
        }

        const key = event.key.toLowerCase();

        // Block underline (decision D-2): consume without applying any format.
        if (!event.shiftKey && key === 'u') {
          event.preventDefault();
          return true;
        }

        // Inline code: Ctrl/Cmd+E.
        if (!event.shiftKey && key === 'e') {
          event.preventDefault();
          toggleInlineFormat(editor, 'code');
          return true;
        }

        // Internal wiki link: Ctrl/Cmd+Shift+K inserts "[[" to open the wiki
        // autocomplete (Ctrl/Cmd+K is external links, handled by LinkEditPlugin).
        if (event.shiftKey && key === 'k') {
          event.preventDefault();
          editor.update(() => {
            const selection = $getSelection();
            if ($isRangeSelection(selection)) {
              selection.insertText('[[');
            }
          });
          return true;
        }

        // Block shortcuts use event.code so they are keyboard-layout independent.
        if (event.shiftKey) {
          if (event.code === 'Digit7') {
            event.preventDefault();
            toggleNumberedList(editor);
            return true;
          }
          if (event.code === 'Digit8') {
            event.preventDefault();
            toggleBulletList(editor);
            return true;
          }
          if (event.code === 'Digit9') {
            event.preventDefault();
            toggleQuote(editor);
            return true;
          }
        }

        return false;
      },
      COMMAND_PRIORITY_LOW,
    );
  }, [editor]);

  return null;
}
