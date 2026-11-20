/**
 * Small pure rules behind the canvas clipboard wiring (`useCanvasClipboard`).
 */

/** How long pasted concepts may take to render before their selection settles. */
export const PENDING_SELECTION_TIMEOUT_MS = 2_000;

/**
 * Pasted concepts become the selection once rendered. Some may never render
 * (outside the team's subset), so after the time limit whatever rendered is
 * selected, or the selection is dropped; it is never applied later.
 *
 * @param {{ids: Set<string>, at: number} | null} pending
 * @param {Set<string>} renderedIds
 * @param {number} now
 * @returns {{status: 'none'} | {status: 'wait'} | {status: 'drop'} | {status: 'apply', ids: Set<string>}}
 */
export function resolvePendingSelection(pending, renderedIds, now) {
  if (!pending) return { status: 'none' };
  const rendered = new Set([...pending.ids].filter((id) => renderedIds.has(id)));
  if (rendered.size === pending.ids.size) return { status: 'apply', ids: rendered };
  if (now - pending.at < PENDING_SELECTION_TIMEOUT_MS) return { status: 'wait' };
  return rendered.size > 0 ? { status: 'apply', ids: rendered } : { status: 'drop' };
}

const INVISIBLE_MARK = '\u200b';

/**
 * The live region's next text. A repeated announcement alternates an
 * invisible mark, because screen readers ignore an unchanged live region.
 */
export function nextAnnouncement(previous, text) {
  if (previous.replace(/\u200b/g, '') !== text) return text;
  return previous.endsWith(INVISIBLE_MARK) ? text : `${text}${INVISIBLE_MARK}`;
}

/**
 * The one message the CollaborationStatus slot shows: a capacity refusal
 * first, then a clipboard notice, then the server's capacity error.
 */
export function selectGraphMessage({ capacityError = null, graphNotice = null, serverCapacityError = null }) {
  return capacityError ?? graphNotice ?? serverCapacityError ?? null;
}

/**
 * The unobstructed graph area in client coordinates: the canvas, right of an
 * open wiki panel.
 *
 * @param {{left:number, top:number, right:number, bottom:number} | null} container
 * @param {number | null} panelRight client x of the open panel's right edge
 */
export function visibleGraphArea(container, panelRight) {
  if (!container) return null;
  return {
    left: panelRight == null ? container.left : Math.max(container.left, panelRight),
    top: container.top,
    right: container.right,
    bottom: container.bottom,
  };
}
