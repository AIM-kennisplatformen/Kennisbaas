import { atom } from 'jotai';
import { atomFamily } from 'jotai-family';

/**
 * State of the search box (design section 4). The draft is what is being typed: finished `key:value` terms
 * (`draftChipsAtom`, each as the text it was written in) and the text still being edited. Nothing in it hides a
 * concept; only the applied filter does, and that lives in the URL.
 */
export const draftChipsAtom = atom([]);
export const draftTextAtom = atom('');

/** The concepts on the map that the draft matches. Replaced as a whole; cards read it through `isHitAtomFamily`. */
export const hitIdsAtom = atom(new Set());

/**
 * Whether one card is a match of the draft. A card subscribes to its own answer, so when the draft changes only
 * the cards whose answer flips render again (see "Card subscriptions" in CLAUDE.md).
 */
export const isHitAtomFamily = atomFamily((id) => atom((get) => get(hitIdsAtom).has(id)));

/** The concepts the filter holds on the map although they do not match it (design section 6). Replaced as a whole. */
export const heldIdsAtom = atom(new Set());

/** Whether one card is held; like `isHitAtomFamily`, only a card whose answer flips renders again. */
export const isHeldAtomFamily = atomFamily((id) => atom((get) => get(heldIdsAtom).has(id)));

const NO_NEIGHBOURS = Object.freeze([]);

/**
 * For each shown concept, the concepts the filter hides that are related to it (design section 7), as the
 * projection counts them. Replaced as a whole; cards read their own through `hiddenNeighboursAtomFamily`.
 */
export const hiddenNeighboursAtom = atom(new Map());

/**
 * The hidden related concepts of one card. The projection keeps the array of a concept whose neighbours did not
 * change, so a card renders again only when its own list does.
 */
export const hiddenNeighboursAtomFamily = atomFamily((id) => atom((get) => get(hiddenNeighboursAtom).get(id) ?? NO_NEIGHBOURS));

/** Badge-owned reveals, separate from concepts held by opening or editing them. */
export const revealedNeighboursAtom = atom(new Map());
export const revealedNeighboursAtomFamily = atomFamily((id) => atom((get) => get(revealedNeighboursAtom).get(id) ?? NO_NEIGHBOURS));

export const neighbourRevealActionAtom = atom({ setNeighbourReveal: () => {} });
