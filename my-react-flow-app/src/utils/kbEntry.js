import {
  rememberAuthIdentity,
  setCurrentEntry,
  setLastKnowledgebaseSlug,
  setStoredAuthToken,
} from './authSession';
import { knowledgebaseLogin, teamLogin } from './apiClient';

/**
 * Enter a knowledgebase as a given team and bridge into the team-room session
 * the graph view (`TeamRoom`) reads.
 *
 * Two token systems are in play: `/auth/kb-login` issues a KB entry token
 * (enforcing membership → assignment), while the graph opens the `team-<slug>`
 * room verified by a `/auth/team-login` token. The KB slug doubles as the team
 * slug and its backing DB, so we mint a team session for that slug + schema
 * (idempotent for an existing KB) and store it. `TeamRoom` then opens the graph
 * directly — no second "Open knowledge base" prompt.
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
  schemaName,
  teamId,
  teamName,
  adminContext = false,
  username,
}) {
  // 1) KB-login: enforces access and confirms the schema for this KB.
  const entry = await knowledgebaseLogin(kbSlug, { teamId, adminContext });

  // 2) Bridge into the team-room session the graph view reads.
  setLastKnowledgebaseSlug(kbSlug);
  const teamSession = await teamLogin(
    (username || 'User').trim(),
    kbSlug,
    entry?.schema_name || schemaName,
  );
  setStoredAuthToken(teamSession.token);
  rememberAuthIdentity({
    username: teamSession.username,
    teamSlug: teamSession.teamSlug,
    schemaName: teamSession.schemaName,
  });

  // 3) Persist the human-readable KB + team labels for the graph editor's
  //    identity panel (the room slug alone can't recover these).
  setCurrentEntry({
    kbSlug,
    kbName: kbName || kbSlug,
    teamId: teamId || '',
    teamName: teamName || (adminContext ? 'Admin' : ''),
  });

  return { kbSlug };
}
