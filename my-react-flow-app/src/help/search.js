import { MANUAL_TABS, manualRows } from './manual';
import { plainText } from './markup';

/**
 * Rows whose section title, term or text contain every word of the query,
 * case-insensitive, in manual order. Releases are not searched.
 */
export function searchManual(query, tabs = MANUAL_TABS) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return manualRows(tabs).filter(({ section, row }) => {
    const haystack = `${section.title} ${plainText(row.term)} ${plainText(row.body)}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}
