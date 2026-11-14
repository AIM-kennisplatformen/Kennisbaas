/**
 * The small inline markup used in the manual and the release notes.
 *
 *   **Fit Map**   an interface name, printed in bold
 *   `Mod+K`       a key combination, printed as key chips (platform-aware)
 *   `[[`          anything between backticks that is not a key combination is
 *                 literal typed text, printed as code ("- ", "[[", "????")
 *
 * Everything else is plain text. Keeping copy as strings lets search and the
 * content tests read exactly what people read.
 */
import { KEY_NAMES } from '../utils/platform';

const TOKEN = /(\*\*[^*]+\*\*|`[^`]+`)/g;

function keysFrom(content) {
  if (/\s/.test(content)) return null;
  const parts = content === '+' ? ['+'] : content.split('+');
  if (parts.some((part) => part === '')) return null;
  return parts.every((part) => KEY_NAMES.has(part) || part.length === 1) ? parts : null;
}

export function parseInline(text) {
  const segments = [];
  for (const piece of String(text).split(TOKEN)) {
    if (piece === '') continue;
    if (piece.startsWith('**') && piece.endsWith('**') && piece.length > 4) {
      segments.push({ type: 'ui', value: piece.slice(2, -2) });
    } else if (piece.startsWith('`') && piece.endsWith('`') && piece.length > 2) {
      const content = piece.slice(1, -1);
      const keys = keysFrom(content);
      segments.push(keys ? { type: 'keys', keys } : { type: 'code', value: content });
    } else {
      segments.push({ type: 'text', value: piece });
    }
  }
  return segments;
}

export function plainText(text) {
  return parseInline(text).map((segment) => (
    segment.type === 'keys' ? segment.keys.join('+') : segment.value
  )).join('');
}
