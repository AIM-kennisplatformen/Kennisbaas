const TEXT_FIELDS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const OTHER_LAYERS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]';
const OPEN_MODALS = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]';

/**
 * Whether a keydown should open the manual: `?` on the map or the page, never
 * while typing (text fields, the wiki, IME composition), never with ⌘ or a bare
 * Ctrl (Ctrl+Alt is AltGr on some layouts and still types ?), never from inside
 * another dialog, menu or popover, and not while a modal or the manual is open.
 */
export function shouldOpenHelp(event, { manualOpen = false, document: page = globalThis.document } = {}) {
  if (manualOpen || event.key !== '?') return false;
  if (event.defaultPrevented || event.repeat || event.isComposing) return false;
  if (event.metaKey || (event.ctrlKey && !event.altKey)) return false;
  const target = event.target;
  if (target?.isContentEditable || TEXT_FIELDS.has(target?.tagName)) return false;
  if (target?.closest?.(OTHER_LAYERS)) return false;
  if (page?.querySelector?.(OPEN_MODALS)) return false;
  return true;
}

/**
 * The manual opens with the cursor in its search field, except on touch
 * screens, where that would pull up the soft keyboard over the manual.
 */
export function shouldFocusSearchOnOpen(matchMedia = globalThis.matchMedia) {
  if (typeof matchMedia !== 'function') return true;
  return !matchMedia('(pointer: coarse)').matches;
}
