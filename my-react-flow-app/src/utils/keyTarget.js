import { IS_MAC } from './platform';

/** Marks the hidden element that receives the browser's copy/cut/paste for the canvas. */
export const CLIPBOARD_SINK_ATTRIBUTE = 'data-graph-clipboard-sink';

/** Open modal surfaces: Radix dialogs and popovers, and the wiki's own popovers. */
const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';

/** True while a dialog is open anywhere on the page. */
export function isDialogOpen() {
  return document.querySelector(DIALOG_SELECTOR) !== null;
}

/**
 * Where a key press landed: the wiki editor (the app's only contenteditable),
 * some other text field, a dialog, or the canvas.
 *
 * A focused button inside a dialog is not the canvas: canvas shortcuts
 * (Delete, Escape, clipboard) must not act behind an open dialog.
 *
 * Classify by the event's target, never by `document.activeElement`: Chromium
 * routes a key press to whatever holds the selection, and after a programmatic
 * caret placement `activeElement` can still report `<body>` while the keys
 * genuinely reach the editor.
 *
 * @returns {'wiki' | 'input' | 'dialog' | 'canvas'}
 */
export function keyTargetKind(e) {
  const el = e.composedPath?.()[0] ?? e.target;
  if (el?.hasAttribute?.(CLIPBOARD_SINK_ATTRIBUTE)) return 'canvas';
  if (el?.isContentEditable) return 'wiki';
  const tag = el?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return 'input';
  if (el?.closest?.(DIALOG_SELECTOR)) return 'dialog';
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
// `role="dialog"` too), and the wiki's formatting toolbar, which is portaled to the body and whose buttons
// `keyTargetKind` takes for the canvas.
const OWN_KEY_SURFACES = `${DIALOG_SELECTOR}, .wiki-floating-toolbar`;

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
