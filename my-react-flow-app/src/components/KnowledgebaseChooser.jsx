import { useCallback, useEffect, useState } from 'react';

import { Button } from './ui/button';
import { listKnowledgebases } from '../utils/apiClient';

/**
 * Knowledgebase chooser (issue #44 / story 036, AC-5).
 *
 * Lists exactly the knowledgebases the current user can access — for a regular
 * user these are the KBs that have an assigned team the user belongs to; admins
 * see all (admin override). Backend enforcement of entry lands in Phase 3; this
 * component just surfaces the accessible list and reports the chosen KB via
 * `onSelect`.
 *
 * Testids: kb-chooser, kb-chooser-loading, kb-chooser-empty,
 * kb-chooser-item-<slug>, kb-chooser-error.
 */
export function KnowledgebaseChooser({ onSelect }) {
  const [knowledgebases, setKnowledgebases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listKnowledgebases();
      setKnowledgebases(Array.isArray(data) ? data : []);
      setError('');
    } catch (err) {
      setError(err.message || 'Could not load your knowledgebases.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div data-testid="kb-chooser" style={{ padding: 24, maxWidth: 560 }}>
      <h1 style={{ marginTop: 0 }}>Choose a knowledgebase</h1>

      {error && (
        <p data-testid="kb-chooser-error" style={{ color: '#dc2626' }}>
          {error}
        </p>
      )}

      {loading ? (
        <p data-testid="kb-chooser-loading">Loading…</p>
      ) : knowledgebases.length === 0 ? (
        <p data-testid="kb-chooser-empty">
          You don’t have access to any knowledgebases yet. Ask an admin to assign one of
          your teams to a knowledgebase.
        </p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {knowledgebases.map((kb) => (
            <li key={kb.kb_id} style={{ marginBottom: 8 }}>
              <Button
                data-testid={`kb-chooser-item-${kb.slug}`}
                style={{ width: '100%', justifyContent: 'flex-start' }}
                onClick={() => onSelect?.(kb)}
              >
                <span style={{ fontWeight: 600 }}>{kb.name}</span>
                <span style={{ marginLeft: 8, fontSize: 12, color: '#6b7280' }}>
                  {kb.schema_name}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
