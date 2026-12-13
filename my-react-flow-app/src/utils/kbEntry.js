import {
  getStoredUserSession,
  setCurrentEntry,
  setLastKnowledgebaseSlug,
  setStoredAuthToken,
} from './authSession';
import { knowledgebaseLogin } from './apiClient';
import { knowledgebaseTransitionAtom } from '../store/knowledgebaseTransitionAtom';

let latestRequestId = 0;

function obsoleteEntryError() {
  return new DOMException('This knowledgebase entry is no longer current.', 'AbortError');
}

/**
 * Enter a knowledgebase as a given team and store the membership-aware token
 * used directly by the canonical `kb-<slug>` collaboration room.
 *
 * @param {object} args
 * @param {string} args.kbSlug   - Knowledgebase slug (also the room/DB key).
 * @param {string} [args.kbName] - KB display name (for the identity panel).
 * @param {import('jotai').Store} [args.store] - The mounted application's store.
 * @param {AbortSignal} [args.signal] - Cancel entry when its route is replaced.
 * @param {Function} [args.beforeEnter] - Preserve outgoing edits before entry.
 * @param {string} [args.teamId] - Enter as this team (regular members).
 * @param {string} [args.teamName] - Team display name (for the identity panel).
 * @param {boolean} [args.adminContext] - Admin-override entry (no membership).
 * Entry results are applied only while their request still owns the transition.
 * @returns {Promise<{ kbSlug: string }>}
 */
export async function enterKnowledgebase({
  kbSlug,
  kbName,
  teamId,
  teamName,
  adminContext = false,
  store,
  signal,
  beforeEnter,
}) {
  const requestId = ++latestRequestId;
  const accountId = getStoredUserSession()?.userId;
  const isCurrent = () => requestId === latestRequestId && !signal?.aborted
    && Boolean(accountId) && getStoredUserSession()?.userId === accountId;
  const transition = { requestId, kbSlug, teamId: teamId || '', phase: 'requesting' };
  if (!isCurrent()) throw obsoleteEntryError();
  store?.set(knowledgebaseTransitionAtom, transition);
  let entry;
  try {
    // Allow the wait modal to paint and outgoing editors to flush on cleanup.
    if (store && typeof requestAnimationFrame === 'function') {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
    if (!isCurrent()) throw obsoleteEntryError();
    if (beforeEnter && !await beforeEnter()) {
      throw new Error('Your latest edits are not durably accepted yet. Keep this tab open and try again.');
    }
    if (!isCurrent()) throw obsoleteEntryError();
    entry = await knowledgebaseLogin(kbSlug, { teamId, adminContext });
    if (!isCurrent()) throw obsoleteEntryError();
    if (entry.user_id !== accountId) throw obsoleteEntryError();
    if (!entry.kb_id || entry.kb_slug !== kbSlug) {
      throw new Error('The knowledgebase entry did not identify the requested knowledgebase.');
    }
  } catch (error) {
    if (requestId === latestRequestId && getStoredUserSession()?.userId === accountId
      && store?.get(knowledgebaseTransitionAtom)?.requestId === requestId) {
      store.set(knowledgebaseTransitionAtom, signal?.aborted ? null : {
        ...transition, phase: 'error', error: error.message || 'Could not open the knowledgebase.',
      });
    }
    throw error;
  }

  setLastKnowledgebaseSlug(kbSlug);
  setStoredAuthToken(entry.token);

  // Persist the human-readable KB + team labels for the graph editor's
  //    identity panel (the room slug alone can't recover these).
  setCurrentEntry({
    kbSlug,
    kbId: entry.kb_id,
    accountId: entry.user_id,
    kbName: kbName || kbSlug,
    teamId: teamId || '',
    teamName: teamName || (adminContext ? 'Admin' : ''),
  });
  store?.set(knowledgebaseTransitionAtom, { ...transition, phase: 'applying' });

  return { kbSlug };
}

/**
 * How to enter a knowledgebase this tab has no entry for (a shared link, Open
 * in editor), from the caller's access map (`listMyKnowledgebaseAccess`):
 *
 * - exactly one team can open it → `{ kind: 'enter', teamId, teamName, kbName }`;
 * - no team can, but the administrator group lists it → the same with
 *   `adminContext: true` and no team;
 * - several teams can → `{ kind: 'choose' }`: the person decides;
 * - nobody lists it → `{ kind: 'none' }`.
 */
export function chooseEntryFor(groups, kbSlug) {
  const teamPairs = [];
  let adminKb = null;
  for (const group of groups || []) {
    const kb = (group.knowledgebases || []).find((candidate) => candidate.slug === kbSlug);
    if (!kb) continue;
    if (group.admin_context === true) adminKb = kb;
    else teamPairs.push({ group, kb });
  }
  if (teamPairs.length > 1) return { kind: 'choose' };
  if (teamPairs.length === 1) {
    const { group, kb } = teamPairs[0];
    return { kind: 'enter', teamId: group.team_id, teamName: group.team_name || '', adminContext: false, kbName: kb.name };
  }
  if (adminKb) return { kind: 'enter', teamId: undefined, teamName: '', adminContext: true, kbName: adminKb.name };
  return { kind: 'none' };
}
