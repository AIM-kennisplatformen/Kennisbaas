import {
  setCurrentEntry,
  setLastKnowledgebaseSlug,
  setStoredAuthToken,
} from './authSession';
import { knowledgebaseLogin } from './apiClient';

/**
 * Enter a knowledgebase as a given team and store the membership-aware token
 * used directly by the canonical `kb-<slug>` collaboration room.
 *
 * @param {object} args
 * @param {string} args.kbSlug   - Knowledgebase slug (also the room/DB key).
 * @param {string} [args.kbName] - KB display name (for the identity panel).
 * @param {string} args.schemaName - The KB's schema (for the team session).
 * @param {string} [args.teamId] - Enter as this team (regular members).
 * @param {string} [args.teamName] - Team display name (for the identity panel).
 * @param {boolean} [args.adminContext] - Admin-override entry (no membership).
 * @param {string} [args.username] - Identity for the team session.
 * @returns {Promise<{ kbSlug: string }>}
 */
export async function enterKnowledgebase({
  kbSlug,
  kbName,
  teamId,
  teamName,
  adminContext = false,
}) {
  const entry = await knowledgebaseLogin(kbSlug, { teamId, adminContext });

  setLastKnowledgebaseSlug(kbSlug);
  setStoredAuthToken(entry.token);

  // Persist the human-readable KB + team labels for the graph editor's
  //    identity panel (the room slug alone can't recover these).
  setCurrentEntry({
    kbSlug,
    kbName: kbName || kbSlug,
    teamId: teamId || '',
    teamName: teamName || (adminContext ? 'Admin' : ''),
  });

  return { kbSlug };
}
