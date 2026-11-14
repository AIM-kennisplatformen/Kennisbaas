/**
 * Which canvas clipboard shortcut a keydown is, if any.
 *
 * Matches the typed letter, falling back to the physical key (`event.code`)
 * when the layout types a non-Latin character, so Ctrl+A on a Cyrillic or
 * Greek layout still selects concepts instead of the whole page.
 */

const ACTIONS = { a: 'select-all', c: 'copy', x: 'cut', v: 'paste', d: 'duplicate' };
/** Held-down repeats of these would write to the graph at key-repeat speed. */
const NO_REPEAT = new Set(['paste', 'cut', 'duplicate']);

function letterOf(event) {
  const key = typeof event.key === 'string' ? event.key.toLowerCase() : '';
  if (/^[a-z]$/.test(key)) return key;
  const match = /^Key([A-Z])$/.exec(event.code ?? '');
  return match ? match[1].toLowerCase() : null;
}

/**
 * @param {KeyboardEvent} event
 * @param {(event: KeyboardEvent) => boolean} isMod the platform's command modifier
 * @returns {'select-all'|'copy'|'cut'|'paste'|'duplicate'|'suppress'|null}
 *   `suppress`: a repeat to swallow without acting
 */
export function clipboardShortcut(event, isMod) {
  if (!isMod(event) || event.altKey || event.shiftKey) return null;
  const action = ACTIONS[letterOf(event)] ?? null;
  if (!action) return null;
  return event.repeat && NO_REPEAT.has(action) ? 'suppress' : action;
}
