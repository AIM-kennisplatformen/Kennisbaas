/** Marks the hidden element that receives the browser's copy/cut/paste for the canvas. */
export const CLIPBOARD_SINK_ATTRIBUTE = 'data-graph-clipboard-sink';

/** Open modal surfaces: Radix dialogs and popovers, and the wiki's own popovers. */
export const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';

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
export function keyTargetKind(event) {
  const el = event.composedPath?.()[0] ?? event.target;
  if (el?.hasAttribute?.(CLIPBOARD_SINK_ATTRIBUTE)) return 'canvas';
  if (el?.isContentEditable) return 'wiki';
  const tag = el?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return 'input';
  if (el?.closest?.(DIALOG_SELECTOR)) return 'dialog';
  return 'canvas';
}
