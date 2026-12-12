import { atom } from 'jotai';

/**
 * Duplicate titles under a filter (design section 8). The commit points of a title (the card, the detail panel)
 * ask `hiddenTitleLookupAtom` through the store when the title is committed, so no card subscribes to the set of
 * hidden concepts (see "Card subscriptions" in CLAUDE.md).
 */

/** `(title, exceptId) => { id, title } | null`, published by `usePublishDuplicateTitle`; null before it runs. */
export const hiddenTitleLookupAtom = atom(null);

/** The concept the filter row says is hidden although a title was just given to another one, or null. */
export const duplicateTitleAtom = atom(null);

/**
 * Called when a title is committed. Puts the message in the filter row when the filter hides a concept with that
 * title. A message that is showing stays until it is dismissed or the filter changes.
 *
 * @param {import('jotai').createStore extends (...args: never) => infer S ? S : never} store
 * @param {string} title  The title as it was typed, before any "(2)" is added.
 * @param {string | number} conceptId  The concept that was named.
 */
export function reportDuplicateTitle(store, title, conceptId) {
  const found = store.get(hiddenTitleLookupAtom)?.(title, conceptId);
  if (found) store.set(duplicateTitleAtom, found);
}
