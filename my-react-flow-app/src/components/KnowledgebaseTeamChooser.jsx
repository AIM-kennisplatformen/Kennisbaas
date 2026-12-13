import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAtomValue, useStore } from 'jotai';

import { Button } from './ui/button';
import { Input } from './ui/input';
import { schemaCatalogLoadableAtom } from '../store/schemaAtom';
import { createKnowledgebase, listMyKnowledgebaseAccess } from '../utils/apiClient';
import { enterKnowledgebase } from '../utils/kbEntry';
import { getLastKnowledgebaseSlug } from '../utils/authSession';

/**
 * Combined knowledgebase + team entry screen.
 *
 * Loads the caller's access map (teams → the knowledgebases each team can
 * reach) and applies these rules:
 *
 * - Exactly one (team, KB) pair → enter it automatically, no screen.
 * - Otherwise → a single screen listing the knowledgebases grouped by team.
 *   A KB reachable via several teams appears once under each team heading; each
 *   row is a distinct (team, KB) choice. When the user belongs to a single
 *   team the team heading is omitted (there is nothing to disambiguate); when a
 *   single KB is reachable it simply shows as the only row.
 *
 * Selecting a row enters that KB *as* that team and bridges into the graph
 * room (`onEntered(kbSlug)`).
 *
 * `requestedKbSlug` (a shared link whose team choice was ambiguous) opens that
 * knowledgebase's team choice first, without auto-entering; "Show all
 * knowledgebases" falls back to the full list. Without access to it, the full
 * list shows as usual.
 *
 * Testids: kb-team-chooser, kb-team-chooser-loading, kb-team-chooser-empty,
 * kb-team-chooser-error, kb-team-group-<teamId>, kb-team-option-<teamId>-<slug>,
 * kb-team-chooser-create-button, kb-create-form, kb-create-name-input,
 * kb-create-schema-select, kb-create-submit, kb-create-cancel.
 */
export function KnowledgebaseTeamChooser({ canCreate = false, onEntered, autoEnter = true, requestedKbSlug = '' }) {
  const store = useStore();
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [entering, setEntering] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const [creating, setCreating] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createSchema, setCreateSchema] = useState('');
  const [busy, setBusy] = useState(false);

  // Guards the auto-enter effect so a single (team, KB) pair enters exactly once.
  const autoEnteredRef = useRef(false);

  const catalogLoadable = useAtomValue(schemaCatalogLoadableAtom);
  const schemas = useMemo(
    () => (catalogLoadable.state === 'hasData' ? catalogLoadable.data : []),
    [catalogLoadable],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listMyKnowledgebaseAccess();
      setGroups(Array.isArray(data) ? data : []);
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

  // Default the create-form schema to the first available option.
  useEffect(() => {
    if (creating && !createSchema && schemas.length > 0) {
      setCreateSchema(schemas[0].schema_name);
    }
  }, [creating, createSchema, schemas]);

  // Flatten the access map into distinct (team, KB) pairs. A KB reachable via
  // multiple teams yields one pair per team.
  const pairs = useMemo(() => {
    const out = [];
    for (const group of groups) {
      for (const kb of group.knowledgebases || []) {
        out.push({
          teamId: group.team_id,
          teamName: group.team_name,
          adminContext: group.admin_context === true,
          kb,
        });
      }
    }
    return out;
  }, [groups]);

  const singleTeam = groups.length === 1;

  const enter = useCallback(
    async ({ teamId, teamName, adminContext, kb }) => {
      setEntering(true);
      setError('');
      try {
        await enterKnowledgebase({
          store,
          kbSlug: kb.slug,
          kbName: kb.name,
          teamId: adminContext ? undefined : teamId,
          teamName,
          adminContext,
        });
        await onEntered?.(kb.slug);
      } catch (err) {
        setError(err.message || 'Could not open the knowledgebase.');
        setEntering(false);
      }
    },
    [onEntered, store],
  );

  // Auto-enter when there is exactly one (team, KB) pair: no selection to make.
  useEffect(() => {
    if (!autoEnter || loading || creating || autoEnteredRef.current) {
      return;
    }
    const lastSlug = getLastKnowledgebaseSlug();
    if (lastSlug) {
      const lastPair = pairs.find((pair) => pair.kb.slug === lastSlug);
      if (lastPair) {
        autoEnteredRef.current = true;
        enter(lastPair);
        return;
      }
    }
    if (pairs.length === 1) {
      autoEnteredRef.current = true;
      enter(pairs[0]);
    }
  }, [autoEnter, loading, creating, pairs, enter]);

  const handleCreate = useCallback(async () => {
    const name = createName.trim();
    if (!name || !createSchema) {
      return;
    }
    setBusy(true);
    try {
      await createKnowledgebase(name, createSchema);
      // Creation returns to the chooser so the new option is visible and the
      // administrator remains in control of when to enter it. Automatic entry
      // is only for the initial landing decision, not an explicit create flow.
      autoEnteredRef.current = true;
      setCreating(false);
      setCreateName('');
      setCreateSchema('');
      setError('');
      await load();
    } catch (err) {
      setError(err.message || 'Could not create the knowledgebase.');
    } finally {
      setBusy(false);
    }
  }, [createName, createSchema, load]);

  const renderKbButton = (teamId, teamName, kb, adminContext = false) => (
    <li key={`${teamId}:${kb.kb_id}`} style={{ marginBottom: 8 }}>
      <Button
        data-testid={`kb-team-option-${teamId}-${kb.slug}`}
        style={{ width: '100%', justifyContent: 'flex-start' }}
        disabled={entering}
        onClick={() => enter({ teamId, teamName, adminContext, kb })}
      >
        <span style={{ fontWeight: 600 }}>{kb.name}</span>
        <span style={{ marginLeft: 8, fontSize: 12, color: '#6b7280' }}>{kb.schema_name}</span>
      </Button>
    </li>
  );

  const requestedPairs = useMemo(
    () => (requestedKbSlug ? pairs.filter((pair) => pair.kb.slug === requestedKbSlug) : []),
    [pairs, requestedKbSlug],
  );
  const focusRequested = requestedPairs.length > 0 && !showAll;

  return (
    <div data-testid="kb-team-chooser" style={{ padding: 24, maxWidth: 560 }}>
      <h1 style={{ marginTop: 0 }}>Choose a knowledgebase</h1>

      {error && (
        <p data-testid="kb-team-chooser-error" style={{ color: '#dc2626' }}>
          {error}
        </p>
      )}

      {loading || entering ? (
        <p data-testid="kb-team-chooser-loading">
          {entering ? 'Opening…' : 'Loading…'}
        </p>
      ) : (
        <>
          {focusRequested ? (
            <section data-testid="kb-team-requested" style={{ marginBottom: 20 }}>
              <h2 style={{ fontSize: 16, fontWeight: 600, margin: '0 0 8px' }}>
                Open {requestedPairs[0].kb.name} as…
              </h2>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {requestedPairs.map((pair) => (
                  <li key={`${pair.teamId}:${pair.kb.kb_id}`} style={{ marginBottom: 8 }}>
                    <Button
                      data-testid={`kb-team-option-${pair.teamId}-${pair.kb.slug}`}
                      style={{ width: '100%', justifyContent: 'flex-start' }}
                      disabled={entering}
                      onClick={() => enter(pair)}
                    >
                      {pair.teamName}
                    </Button>
                  </li>
                ))}
              </ul>
              <Button
                variant="outline"
                data-testid="kb-team-show-all"
                onClick={() => setShowAll(true)}
              >
                Show all knowledgebases
              </Button>
            </section>
          ) : pairs.length === 0 ? (
            <p data-testid="kb-team-chooser-empty">
              You don’t have access to any knowledgebases yet.
              {canCreate
                ? ' Create one below to get started.'
                : ' Ask an admin to assign one of your teams to a knowledgebase.'}
            </p>
          ) : singleTeam ? (
            // A single team: no heading needed, just list its knowledgebases.
            <ul
              data-testid={`kb-team-group-${groups[0].team_id}`}
              style={{ listStyle: 'none', padding: 0, margin: 0 }}
            >
              {groups[0].knowledgebases.map((kb) =>
                renderKbButton(groups[0].team_id, groups[0].team_name, kb, groups[0].admin_context),
              )}
            </ul>
          ) : (
            // Multiple teams: group knowledgebases under each team heading.
            groups.map((group) => (
              <section
                key={group.team_id}
                data-testid={`kb-team-group-${group.team_id}`}
                style={{ marginBottom: 20 }}
              >
                <h2
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    letterSpacing: 0.4,
                    color: '#6b7280',
                    margin: '0 0 8px',
                  }}
                >
                  {group.team_name}
                </h2>
                <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                  {group.knowledgebases.map((kb) =>
                    renderKbButton(group.team_id, group.team_name, kb, group.admin_context),
                  )}
                </ul>
              </section>
            ))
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
                  data-testid="kb-team-chooser-create-button"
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
