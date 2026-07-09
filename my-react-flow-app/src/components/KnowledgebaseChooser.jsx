import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAtomValue } from 'jotai';

import { Button } from './ui/button';
import { Input } from './ui/input';
import { schemaCatalogLoadableAtom } from '../store/schemaAtom';
import { createKnowledgebase, listKnowledgebases } from '../utils/apiClient';

/**
 * Knowledgebase chooser (issue #44 / story 036, AC-5).
 *
 * Lists exactly the knowledgebases the current user can access — for a regular
 * user these are the KBs that have an assigned team the user belongs to; admins
 * see all (admin override). The user picks one to enter (reported via
 * `onSelect`).
 *
 * Creating a new knowledgebase is one option in the list. Choosing it reveals
 * an inline form asking for a name and — only then — a schema. Creation is
 * admin-only on the backend, so the create option is surfaced only when
 * `canCreate` is true.
 *
 * Testids: kb-chooser, kb-chooser-loading, kb-chooser-empty,
 * kb-chooser-item-<slug>, kb-chooser-error, kb-chooser-create-button,
 * kb-create-form, kb-create-name-input, kb-create-schema-select,
 * kb-create-submit, kb-create-cancel.
 */
export function KnowledgebaseChooser({ onSelect, canCreate = false }) {
  const [knowledgebases, setKnowledgebases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [creating, setCreating] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createSchema, setCreateSchema] = useState('');
  const [busy, setBusy] = useState(false);

  const catalogLoadable = useAtomValue(schemaCatalogLoadableAtom);
  const schemas = useMemo(
    () => (catalogLoadable.state === 'hasData' ? catalogLoadable.data : []),
    [catalogLoadable],
  );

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

  // Default the create-form schema to the first available option once the
  // catalog resolves and the create form is open.
  useEffect(() => {
    if (creating && !createSchema && schemas.length > 0) {
      setCreateSchema(schemas[0].schema_name);
    }
  }, [creating, createSchema, schemas]);

  const handleCreate = useCallback(async () => {
    const name = createName.trim();
    if (!name || !createSchema) {
      return;
    }
    setBusy(true);
    try {
      await createKnowledgebase(name, createSchema);
      setCreating(false);
      setCreateName('');
      setCreateSchema('');
      setError('');
      // Leave the user on the chooser so the new KB appears in the list and
      // they can pick it (or an existing one).
      await load();
    } catch (err) {
      setError(err.message || 'Could not create the knowledgebase.');
    } finally {
      setBusy(false);
    }
  }, [createName, createSchema, load]);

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
      ) : (
        <>
          {knowledgebases.length === 0 ? (
            <p data-testid="kb-chooser-empty">
              You don’t have access to any knowledgebases yet.
              {canCreate
                ? ' Create one below to get started.'
                : ' Ask an admin to assign one of your teams to a knowledgebase.'}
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

          {canCreate && (
            <div style={{ marginTop: 16 }}>
              {creating ? (
                <div
                  data-testid="kb-create-form"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    border: '1px solid #ddd5c8',
                    borderRadius: 12,
                    padding: 16,
                  }}
                >
                  <label
                    style={{ fontSize: 14, fontWeight: 500, color: '#57534e' }}
                    htmlFor="kb-create-name-input"
                  >
                    Name
                  </label>
                  <Input
                    id="kb-create-name-input"
                    data-testid="kb-create-name-input"
                    placeholder="My knowledgebase"
                    value={createName}
                    onChange={(event) => setCreateName(event.target.value)}
                    autoFocus
                  />

                  <label
                    style={{ fontSize: 14, fontWeight: 500, color: '#57534e' }}
                    htmlFor="kb-create-schema-select"
                  >
                    Schema
                  </label>
                  <select
                    id="kb-create-schema-select"
                    data-testid="kb-create-schema-select"
                    value={createSchema}
                    onChange={(event) => setCreateSchema(event.target.value)}
                    style={{
                      height: 40,
                      borderRadius: 6,
                      border: '1px solid #d4cdc2',
                      padding: '0 12px',
                      fontSize: 14,
                    }}
                  >
                    {schemas.map((option) => (
                      <option key={option.schema_name} value={option.schema_name}>
                        {option.label || option.schema_name}
                      </option>
                    ))}
                  </select>

                  <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                    <Button
                      data-testid="kb-create-submit"
                      disabled={busy || !createName.trim() || !createSchema}
                      onClick={handleCreate}
                    >
                      {busy ? 'Creating…' : 'Create knowledgebase'}
                    </Button>
                    <Button
                      variant="outline"
                      data-testid="kb-create-cancel"
                      disabled={busy}
                      onClick={() => {
                        setCreating(false);
                        setCreateName('');
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  variant="outline"
                  data-testid="kb-chooser-create-button"
                  style={{ width: '100%', justifyContent: 'flex-start' }}
                  onClick={() => setCreating(true)}
                >
                  + Create a new knowledgebase
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
