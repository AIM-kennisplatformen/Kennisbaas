import { useCallback, useEffect, useState } from 'react';

import { Button } from './ui/button';
import {
  listEligibleTeams,
  listKnowledgebases,
  knowledgebaseLogin,
} from '../utils/apiClient';

/**
 * Knowledgebase entry (issue #44 / story 036, AC-3/AC-10).
 *
 * Given a KB slug, the user picks one of their eligible teams (the teams they
 * belong to that are assigned to this KB) and enters as that team. Admins may
 * additionally enter via an admin context without a membership (AC-10). The
 * backend enforces eligibility on `/auth/kb-login` (AC-4); this screen only
 * surfaces the choice and reports the issued entry token via `onEntered`.
 *
 * Testids: kb-entry, kb-entry-loading, kb-entry-error, kb-entry-team-<teamId>,
 * kb-entry-admin, kb-entry-no-teams.
 */
export function KnowledgebaseEntry({ kbSlug, isAdmin, onEntered, onError }) {
  const [kb, setKb] = useState(null);
  const [teams, setTeams] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // Resolve the KB record (for its id) from the accessible list.
      const accessible = await listKnowledgebases();
      const match = (Array.isArray(accessible) ? accessible : []).find(
        (item) => item.slug === kbSlug,
      );
      setKb(match || null);
      if (match) {
        const eligible = await listEligibleTeams(match.kb_id);
        setTeams(Array.isArray(eligible) ? eligible : []);
        setError('');
      } else {
        setTeams([]);
        setError('This knowledgebase was not found or you do not have access to it.');
      }
    } catch (err) {
      setError(err.message || 'Could not load this knowledgebase.');
    } finally {
      setLoading(false);
    }
  }, [kbSlug]);

  useEffect(() => {
    load();
  }, [load]);

  const enter = useCallback(
    async ({ teamId, adminContext }) => {
      setBusy(true);
      try {
        const entry = await knowledgebaseLogin(kbSlug, { teamId, adminContext });
        onEntered?.(entry);
      } catch (err) {
        setError(err.message || 'Could not enter the knowledgebase.');
        onError?.(err);
      } finally {
        setBusy(false);
      }
    },
    [kbSlug, onEntered, onError],
  );

  return (
    <div data-testid="kb-entry" style={{ padding: 24, maxWidth: 480 }}>
      <h1 style={{ marginTop: 0 }}>Enter {kb?.name || kbSlug}</h1>

      {error && (
        <p data-testid="kb-entry-error" style={{ color: '#dc2626' }}>
          {error}
        </p>
      )}

      {loading ? (
        <p data-testid="kb-entry-loading">Loading…</p>
      ) : (
        <>
          <p style={{ color: '#6b7280' }}>Choose the team you want to enter as:</p>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {teams.map((team) => (
              <li key={team.team_id} style={{ marginBottom: 8 }}>
                <Button
                  data-testid={`kb-entry-team-${team.team_id}`}
                  style={{ width: '100%', justifyContent: 'flex-start' }}
                  disabled={busy}
                  onClick={() => enter({ teamId: team.team_id })}
                >
                  {team.name}
                </Button>
              </li>
            ))}
          </ul>

          {teams.length === 0 && !isAdmin && (
            <p data-testid="kb-entry-no-teams">
              You have no team assigned to this knowledgebase.
            </p>
          )}

          {isAdmin && (
            <Button
              variant="outline"
              data-testid="kb-entry-admin"
              disabled={busy}
              style={{ marginTop: 12 }}
              onClick={() => enter({ adminContext: true })}
            >
              Enter as admin
            </Button>
          )}
        </>
      )}
    </div>
  );
}
