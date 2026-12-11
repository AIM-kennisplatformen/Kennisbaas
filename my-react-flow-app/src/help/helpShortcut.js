const TEXT_FIELDS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const OTHER_LAYERS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]';
const OPEN_MODALS = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]';

/**
 * What `?` and `/` share: a press on the map or the page that is not about
 * something else. Never while typing (text fields, the wiki, IME composition),
 * never with ⌘ or a bare Ctrl (Ctrl+Alt is AltGr on some layouts and still types
 * the character), never from inside another dialog, menu or popover, and not
 * while a modal is open.
 */
function isMapKeyPress(event, page) {
  if (event.defaultPrevented || event.repeat || event.isComposing) return false;
  if (event.metaKey || (event.ctrlKey && !event.altKey)) return false;
  const target = event.target;
  if (target?.isContentEditable || TEXT_FIELDS.has(target?.tagName)) return false;
  if (target?.closest?.(OTHER_LAYERS)) return false;
  if (page?.querySelector?.(OPEN_MODALS)) return false;
  return true;
}

/** Whether a keydown should open the manual: `?`, typed on the map or the page. */
export function shouldOpenHelp(event, { manualOpen = false, document: page = globalThis.document } = {}) {
  if (manualOpen || event.key !== '?') return false;
  return isMapKeyPress(event, page);
}

/**
 * Whether a keydown should put the cursor in the search box: `/`, by the
 * character typed (so it works where `/` needs Shift, as on a German layout),
 * under the same rules as `?`.
 */
export function shouldFocusSearch(event, { document: page = globalThis.document } = {}) {
  if (event.key !== '/') return false;
  return isMapKeyPress(event, page);
}

/**
 * The manual opens with the cursor in its search field, except on touch
 * screens, where that would pull up the soft keyboard over the manual.
 */
export function shouldFocusSearchOnOpen(matchMedia = globalThis.matchMedia) {
  if (typeof matchMedia !== 'function') return true;
  return !matchMedia('(pointer: coarse)').matches;
}
