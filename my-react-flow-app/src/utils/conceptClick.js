// Inside a card these keep a click for themselves: a connection handle, and the label input, buttons and
// editable text of the card.
const CARD_CONTROLS = '.react-flow__handle, input, textarea, button, [contenteditable="true"]';

/**
 * Whether a click on a concept card is a plain one: not the second click of a double-click (a rename), no
 * modifier key (Shift, Ctrl and Cmd add to the selection) and not on a control of the card. A drag produces no
 * click event.
 *
 * @param {{ detail: number, shiftKey?: boolean, metaKey?: boolean, ctrlKey?: boolean, altKey?: boolean, target?: EventTarget | null }} event
 */
export function isPlainNodeClick(event) {
  if (event.detail > 1 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return false;
  return !event.target?.closest?.(CARD_CONTROLS);
}

/**
 * Whether a click on a concept opens it (makes it the current central node) although React Flow reports no
 * selection change for it: a plain click on the only selected concept that is neither the open one nor
 * already about to open. Undo and redo select the restored concept this way. A click inside a multi-selection
 * keeps the open concept; a click on an unselected concept opens it through its selection change instead.
 *
 * @param {Parameters<typeof isPlainNodeClick>[0]} event
 * @param {{ nodeId: string | number, openId: string | number | null | undefined, pendingId: string | number | null | undefined, selectedIds: Array<string | number> }} state
 */
export function isConceptOpeningClick(event, { nodeId, openId, pendingId, selectedIds }) {
  if (!isPlainNodeClick(event)) return false;
  const id = String(nodeId);
  if (openId != null && String(openId) === id) return false;
  if (pendingId != null && String(pendingId) === id) return false;
  return selectedIds.length === 1 && String(selectedIds[0]) === id;
}
