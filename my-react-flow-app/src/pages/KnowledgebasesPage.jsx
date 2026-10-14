import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAtomValue } from 'jotai';
import { X } from 'lucide-react';

import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { schemaCatalogLoadableAtom } from '../store/schemaAtom';
import {
  assignTeamToKnowledgebase,
  createKnowledgebase,
  deleteKnowledgebase,
  listAssignedTeams,
  listKnowledgebases,
  listTeams,
  listSubsetValues,
  getTeamSubsetContext,
  replaceSubsetValues,
  replaceTeamSubsets,
  renameKnowledgebase,
  unassignTeamFromKnowledgebase,
} from '../utils/apiClient';

/**
 * Knowledgebase administration screen (issue #44 / story 036), reachable at
 * `/knowledgebases`. Admins create knowledgebases (each provisions a backing
 * graph DB), rename them, and delete them (dropping the backing DB). Team↔KB
 * assignment lands in Phase 2.
 *
 * The backend independently enforces admin rights; the UI simply surfaces the
 * management actions. Non-admins are gated out at the route level.
 *
 * Testids: knowledgebases-screen, kb-create-button, kb-create-dialog,
 * kb-create-name-input, kb-create-schema-select, kb-create-submit, kb-list,
 * kb-row-<slug>, kb-rename-input, kb-rename-submit, kb-delete-button-<slug>,
 * kb-delete-dialog, kb-delete-confirm, kb-delete-cancel, kb-error-message.
 */
export function KnowledgebasesPage({ session, onClose, initialSelectedKnowledgebaseId, onSelectKnowledgebase }) {
  const isAdmin = session?.isAdmin === true;
  const catalogLoadable = useAtomValue(schemaCatalogLoadableAtom);
  const schemas = useMemo(
    () => (catalogLoadable.state === 'hasData' ? catalogLoadable.data : []),
    [catalogLoadable],
  );

  const [knowledgebases, setKnowledgebases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createSchema, setCreateSchema] = useState('');

  const [renamingId, setRenamingId] = useState(null);
  const [renameValue, setRenameValue] = useState('');

  const [deleteTarget, setDeleteTarget] = useState(null);

  // Team assignment state (AC-2): the KB whose teams are being managed, the
  // list of all teams, and that KB's currently-assigned teams.
  const [manageTeamsFor, setManageTeamsFor] = useState(null);
  const [allTeams, setAllTeams] = useState([]);
  const [assignedTeams, setAssignedTeams] = useState([]);
  const [subsetFieldName, setSubsetFieldName] = useState(null);
  const [subsetValues, setSubsetValues] = useState([]);
  const [subsetDraft, setSubsetDraft] = useState('');
  const [teamSubsetValues, setTeamSubsetValues] = useState({});

  const closeManageTeams = useCallback(() => {
    setManageTeamsFor(null);
    if (initialSelectedKnowledgebaseId) {
      onSelectKnowledgebase?.(null);
    }
  }, [initialSelectedKnowledgebaseId, onSelectKnowledgebase]);

  const loadKnowledgebases = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listKnowledgebases();
      setKnowledgebases(Array.isArray(data) ? data : []);
      setError('');
    } catch (err) {
      setError(err.message || 'Failed to load knowledgebases.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadKnowledgebases();
  }, [loadKnowledgebases]);

  // Default the create-form schema to the first available option.
  useEffect(() => {
    if (!createSchema && schemas.length > 0) {
      setCreateSchema(schemas[0].schema_name);
    }
  }, [schemas, createSchema]);

  const handleCreate = useCallback(async () => {
    const name = createName.trim();
    if (!name || !createSchema) {
      return;
    }
    setBusy(true);
    try {
      await createKnowledgebase(name, createSchema);
      setCreateOpen(false);
      setCreateName('');
      await loadKnowledgebases();
    } catch (err) {
      setError(err.message || 'Could not create the knowledgebase.');
    } finally {
      setBusy(false);
    }
  }, [createName, createSchema, loadKnowledgebases]);

  const handleRename = useCallback(
    async (kbId) => {
      const name = renameValue.trim();
      if (!name) {
        return;
      }
      setBusy(true);
      try {
        await renameKnowledgebase(kbId, name);
        setRenamingId(null);
        setRenameValue('');
        await loadKnowledgebases();
      } catch (err) {
        setError(err.message || 'Could not rename the knowledgebase.');
      } finally {
        setBusy(false);
      }
    },
    [renameValue, loadKnowledgebases],
  );

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) {
      return;
    }
    setBusy(true);
    try {
      await deleteKnowledgebase(deleteTarget.kb_id);
      setDeleteTarget(null);
      await loadKnowledgebases();
    } catch (err) {
      setError(err.message || 'Could not delete the knowledgebase.');
    } finally {
      setBusy(false);
    }
  }, [deleteTarget, loadKnowledgebases]);

  const openManageTeams = useCallback(async (kb) => {
    setManageTeamsFor(kb);
    try {
      const [teams, assigned, subsets] = await Promise.all([
        listTeams(),
        listAssignedTeams(kb.kb_id),
        listSubsetValues(kb.kb_id),
      ]);
      setAllTeams(Array.isArray(teams) ? teams : []);
      setAssignedTeams(Array.isArray(assigned) ? assigned : []);
      setSubsetFieldName(subsets?.field_name || null);
      setSubsetValues(Array.isArray(subsets?.values) ? subsets.values : []);
      const contexts = await Promise.all(
        (Array.isArray(assigned) ? assigned : []).map(async (team) => [
          team.team_id,
          await getTeamSubsetContext(kb.kb_id, team.team_id),
        ]),
      );
      setTeamSubsetValues(Object.fromEntries(
        contexts.map(([teamId, context]) => [teamId, context.assigned_values || []]),
      ));
    } catch (err) {
      setError(err.message || 'Could not load teams for this knowledgebase.');
    }
  }, []);

  useEffect(() => {
    if (!initialSelectedKnowledgebaseId || knowledgebases.length === 0) return;
    const selected = knowledgebases.find((kb) => kb.kb_id === initialSelectedKnowledgebaseId);
    if (selected) {
      void openManageTeams(selected);
    }
  }, [initialSelectedKnowledgebaseId, knowledgebases, openManageTeams]);

  const refreshAssigned = useCallback(async (kbId) => {
    try {
      const assigned = await listAssignedTeams(kbId);
      setAssignedTeams(Array.isArray(assigned) ? assigned : []);
    } catch (err) {
      setError(err.message || 'Could not refresh assigned teams.');
    }
  }, []);

  const handleToggleAssign = useCallback(
    async (team, isAssigned) => {
      if (!manageTeamsFor) {
        return;
      }
      setBusy(true);
      try {
        if (isAssigned) {
          await unassignTeamFromKnowledgebase(manageTeamsFor.kb_id, team.team_id);
        } else {
          await assignTeamToKnowledgebase(manageTeamsFor.kb_id, team.team_id);
        }
        await refreshAssigned(manageTeamsFor.kb_id);
      } catch (err) {
        setError(err.message || 'Could not update the assignment.');
      } finally {
        setBusy(false);
      }
    },
    [manageTeamsFor, refreshAssigned],
  );

  const handleAddSubset = useCallback(async () => {
    const value = subsetDraft.trim();
    if (!manageTeamsFor || !value) return;
    setBusy(true);
    try {
      const context = await replaceSubsetValues(
        manageTeamsFor.kb_id,
        [...subsetValues.map((item) => item.value), value],
      );
      setSubsetValues(context.values || []);
      setSubsetDraft('');
    } catch (err) {
      setError(err.message || 'Could not add the subset value.');
    } finally {
      setBusy(false);
    }
  }, [manageTeamsFor, subsetDraft, subsetValues]);

  const handleRemoveSubset = useCallback(async (value) => {
    if (!manageTeamsFor) return;
    setBusy(true);
    try {
      const context = await replaceSubsetValues(
        manageTeamsFor.kb_id,
        subsetValues.filter((item) => item.value !== value).map((item) => item.value),
      );
      setSubsetValues(context.values || []);
      setTeamSubsetValues((current) => Object.fromEntries(
        Object.entries(current).map(([teamId, values]) => [
          teamId,
          values.filter((item) => item !== value),
        ]),
      ));
    } catch (err) {
      setError(err.message || 'Could not remove the subset value.');
    } finally {
      setBusy(false);
    }
  }, [manageTeamsFor, subsetValues]);

  const handleToggleTeamSubset = useCallback(async (teamId, value) => {
    if (!manageTeamsFor) return;
    const current = teamSubsetValues[teamId] || [];
    const next = current.includes(value)
      ? current.filter((item) => item !== value)
      : [...current, value];
    setBusy(true);
    try {
      const context = await replaceTeamSubsets(manageTeamsFor.kb_id, teamId, next);
      setTeamSubsetValues((values) => ({
        ...values,
        [teamId]: context.assigned_values || [],
      }));
    } catch (err) {
      setError(err.message || 'Could not update team subsets.');
    } finally {
      setBusy(false);
    }
  }, [manageTeamsFor, teamSubsetValues]);

  if (!isAdmin) {
    return (
      <div data-testid="knowledgebases-screen" style={{ padding: 24 }}>
        <p data-testid="kb-error-message">
          Administrator access is required to manage knowledgebases.
        </p>
        {onClose && (
          <Button variant="outline" onClick={onClose}>
            Back
          </Button>
        )}
      </div>
    );
  }

  return (
    <div data-testid="knowledgebases-screen" className="space-y-6 bg-[#f3efe8] p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-stone-800">Knowledge bases</h1>
          <p className="text-sm text-stone-500">Create knowledge bases, subsets, and team access.</p>
        </div>
        <div className="flex gap-2">
          <Button data-testid="kb-create-button" onClick={() => setCreateOpen(true)}>
            New knowledgebase
          </Button>
          {onClose && (
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
          )}
        </div>
      </div>

      {error && (
        <p data-testid="kb-error-message" role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </p>
      )}

      {loading ? (
        <p className="text-sm text-stone-500">Loading…</p>
      ) : (
        <ul data-testid="kb-list" className="overflow-hidden rounded-xl border border-[#ddd5c8] bg-[#f7f3ed]">
          {knowledgebases.map((kb) => (
            <li
              key={kb.kb_id}
              data-testid={`kb-row-${kb.slug}`}
              className="flex items-center gap-3 border-b border-[#e6dfd3] px-4 py-3 last:border-0 hover:bg-[#efe9df]"
              onClick={() => onSelectKnowledgebase?.(kb.kb_id)}
            >
              {renamingId === kb.kb_id ? (
                <>
                  <Input
                    data-testid="kb-rename-input"
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    autoFocus
                  />
                  <Button
                    data-testid="kb-rename-submit"
                    disabled={busy}
                    onClick={() => handleRename(kb.kb_id)}
                  >
                    Save
                  </Button>
                  <Button variant="outline" onClick={() => setRenamingId(null)}>
                    Cancel
                  </Button>
                </>
              ) : (
                <>
                  <div className="flex-1">
                    <div className="font-semibold text-stone-800">{kb.name}</div>
                    <div className="text-xs text-stone-500">
                      {kb.slug} · {kb.schema_name}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    data-testid={`kb-manage-teams-${kb.slug}`}
                    onClick={() => openManageTeams(kb)}
                  >
                    Teams
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setRenamingId(kb.kb_id);
                      setRenameValue(kb.name);
                    }}
                  >
                    Rename
                  </Button>
                  <Button
                    variant="destructive"
                    data-testid={`kb-delete-button-${kb.slug}`}
                    onClick={() => setDeleteTarget(kb)}
                  >
                    Delete
                  </Button>
                </>
              )}
            </li>
          ))}
          {knowledgebases.length === 0 && <li className="p-4 text-sm text-stone-500">No knowledge bases yet.</li>}
        </ul>
      )}

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent data-testid="kb-create-dialog" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>New knowledgebase</DialogTitle>
          </DialogHeader>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Input
              data-testid="kb-create-name-input"
              placeholder="Knowledgebase name"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              autoFocus
            />
            <select
              data-testid="kb-create-schema-select"
              value={createSchema}
              onChange={(e) => setCreateSchema(e.target.value)}
              style={{ padding: 8, borderRadius: 6, border: '1px solid #d1d5db' }}
            >
              {schemas.map((schema) => (
                <option key={schema.schema_name} value={schema.schema_name}>
                  {schema.label || schema.schema_name}
                </option>
              ))}
            </select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              data-testid="kb-create-submit"
              disabled={busy || !createName.trim() || !createSchema}
              onClick={handleCreate}
            >
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent data-testid="kb-delete-dialog">
          <DialogHeader>
            <DialogTitle>Delete knowledgebase</DialogTitle>
          </DialogHeader>
          <DialogDescription>
            Delete <strong>{deleteTarget?.name}</strong>? This drops its backing graph
            database and cannot be undone.
          </DialogDescription>
          <DialogFooter>
            <Button
              variant="outline"
              data-testid="kb-delete-cancel"
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              data-testid="kb-delete-confirm"
              disabled={busy}
              onClick={handleDelete}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Manage-teams (assignment) dialog */}
      <Dialog
        open={Boolean(manageTeamsFor)}
        onOpenChange={(open) => !open && closeManageTeams()}
      >
        <DialogContent data-testid="kb-teams-dialog" className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Teams for {manageTeamsFor?.name}</DialogTitle>
            <DialogDescription>Choose which teams can access this knowledgebase.</DialogDescription>
          </DialogHeader>
          {subsetFieldName && (
            <section data-testid="kb-subset-manager" className="space-y-3 border-y border-stone-200 py-4">
              <div>
                <h3 className="text-sm font-semibold text-stone-800">{subsetFieldName.replace(/_/g, ' ')}</h3>
                <p className="text-xs text-stone-500">Manage the available graph subsets, then assign them per team.</p>
              </div>
              <div className="flex gap-2">
                <Input
                  data-testid="kb-subset-input"
                  value={subsetDraft}
                  onChange={(event) => setSubsetDraft(event.target.value)}
                  placeholder="Add a subset value"
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void handleAddSubset();
                    }
                  }}
                />
                <Button disabled={busy || !subsetDraft.trim()} onClick={handleAddSubset}>Add</Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {subsetValues.map((item) => (
                  <span key={item.value_id} className="inline-flex items-center gap-2 rounded-full border border-stone-300 bg-stone-50 px-3 py-1 text-xs text-stone-700">
                    {item.value}
                    <button
                      type="button"
                      aria-label={`Remove ${item.value}`}
                      className="text-stone-400 hover:text-rose-700"
                      disabled={busy}
                      onClick={() => handleRemoveSubset(item.value)}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </span>
                ))}
                {subsetValues.length === 0 && <span className="text-xs text-stone-500">No subset values yet.</span>}
              </div>
            </section>
          )}
          <ul
            data-testid="kb-teams-list"
            style={{ listStyle: 'none', padding: 0, margin: 0, maxHeight: 320, overflowY: 'auto' }}
          >
            {allTeams.map((team) => {
              const isAssigned = assignedTeams.some((t) => t.team_id === team.team_id);
              return (
                <li
                  key={team.team_id}
                  data-testid={`kb-team-row-${team.team_id}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    padding: '8px 4px',
                    borderBottom: '1px solid #f1f5f9',
                  }}
                >
                  <span style={{ flex: 1 }}>{team.name}</span>
                  {isAssigned && subsetFieldName && (
                    <div className="flex max-w-[280px] flex-wrap justify-end gap-1">
                      {subsetValues.map((item) => {
                        const selected = (teamSubsetValues[team.team_id] || []).includes(item.value);
                        return (
                          <button
                            key={item.value_id}
                            type="button"
                            aria-pressed={selected}
                            disabled={busy}
                            onClick={() => handleToggleTeamSubset(team.team_id, item.value)}
                            className={`rounded-full border px-2 py-1 text-[11px] transition-colors ${selected ? 'border-stone-700 bg-stone-700 text-white' : 'border-stone-300 bg-transparent text-stone-600 hover:border-stone-500'}`}
                          >
                            {item.value}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <Button
                    variant={isAssigned ? 'destructive' : 'default'}
                    data-testid={`kb-team-toggle-${team.team_id}`}
                    data-assigned={isAssigned ? 'true' : 'false'}
                    disabled={busy}
                    onClick={() => handleToggleAssign(team, isAssigned)}
                  >
                    {isAssigned ? 'Unassign' : 'Assign'}
                  </Button>
                </li>
              );
            })}
            {allTeams.length === 0 && <li style={{ color: '#6b7280' }}>No teams yet.</li>}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={closeManageTeams}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
