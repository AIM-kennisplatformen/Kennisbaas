import { atom } from 'jotai';

/**
 * One-line graph message (an unreadable clipboard, a lossy paste) shown in
 * the CollaborationStatus message slot, next to capacity errors.
 * @type {import('jotai').PrimitiveAtom<string | null>}
 */
export const graphNoticeAtom = atom(null);
