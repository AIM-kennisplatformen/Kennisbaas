import { atom } from 'jotai';

// Owned by the current entry request; completion requires destination schema
// and authenticated collaboration readiness, not just a changed URL.
export const knowledgebaseTransitionAtom = atom(null);
