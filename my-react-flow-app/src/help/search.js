import { displayKeys, spokenKeys } from '../utils/platform';
import { MANUAL_TABS, manualRows } from './manual';
import { parseInline } from './markup';

// Names people use for keys that neither platform prints or speaks.
const EXTRA_KEY_WORDS = { Mod: ['Cmd'], Delete: ['Del'], Enter: ['Return'] };

// A key combination is found by every name a person might type for it: the
// chips on a Mac and elsewhere (⌘, Ctrl, ⇧, Shift) and the spoken names
// (Command, Control, Escape). The internal name `Mod` is never indexed.
function keyWords(keys) {
  return [
    ...displayKeys(keys, true),
    ...displayKeys(keys, false),
    spokenKeys(keys, true),
    spokenKeys(keys, false),
    ...keys.flatMap((key) => EXTRA_KEY_WORDS[key] ?? []),
  ].join(' ');
}

function searchableText(text) {
  return parseInline(text)
    .map((segment) => (segment.type === 'keys' ? ` ${keyWords(segment.keys)} ` : segment.value))
    .join('');
}

/**
 * Rows whose section title, term or text contain every word of the query,
 * case-insensitive, in manual order. Releases are not searched.
 */
export function searchManual(query, tabs = MANUAL_TABS) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return manualRows(tabs).filter(({ section, row }) => {
    const haystack = `${section.title} ${searchableText(row.term)} ${searchableText(row.body)}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

export function searchSummary(query, results) {
  return results.length === 0
    ? `Nothing matches “${query.trim()}”. Try a shorter word.`
    : `${results.length} ${results.length === 1 ? 'match' : 'matches'}`;
}
