import { IS_MAC } from './platform';

/**
 * Where a key press landed: the wiki editor (the app's only contenteditable),
 * some other text field, or the canvas.
 *
 * Classify by the event's target, never by `document.activeElement`: Chromium
 * routes a key press to whatever holds the selection, and after a programmatic
 * caret placement `activeElement` can still report `<body>` while the keys
 * genuinely reach the editor.
 */
export function keyTargetKind(e) {
  const el = e.composedPath?.()[0] ?? e.target;
  if (el?.isContentEditable) return 'wiki';
  const tag = el?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return 'input';
  return 'canvas';
}

/** The letter a press stands for: the typed one, or the physical key when the layout types no ASCII letter (Cyrillic, Greek …). */
function pressedLetter(e) {
  const key = e.key.toLowerCase();
  if (/^[a-z]$/.test(key)) return key;
  return /^Key[A-Z]$/.test(e.code ?? '') ? e.code.slice(3).toLowerCase() : key;
}

/** 'undo' for Mod+Z, 'redo' for Mod+Shift+Z and Mod+Y, otherwise null. Mod is Cmd on a Mac and Ctrl elsewhere. */
export function historyShortcutDirection(e, isMac = IS_MAC) {
  if (!(isMac ? e.metaKey : e.ctrlKey) || e.altKey) return null;
  const key = pressedLetter(e);
  if (key === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && !e.shiftKey) return 'redo';
  return null;
}

// Presses inside these belong to them, not to the graph behind: modal dialogs and popovers (a Radix popover is
// `role="dialog"` too), and the wiki's formatting toolbar, which is portaled to the body and holds a `<select>`
// that `keyTargetKind` takes for the canvas.
const OWN_KEY_SURFACES = '[role="dialog"], [role="alertdialog"], .wiki-floating-toolbar';

/**
 * Whether a key press landed inside a dialog, a popover or the wiki formatting toolbar. Such a press never acts
 * on the graph behind it: no Mod+Z, no Backspace that deletes a concept.
 *
 * @param {KeyboardEvent | Element | null | undefined} source - the key event, or the element that has focus
 */
export function isOwnKeySurface(source) {
  const el = typeof source?.closest === 'function' ? source : (source?.composedPath?.()[0] ?? source?.target);
  return Boolean(el?.closest?.(OWN_KEY_SURFACES));
}
