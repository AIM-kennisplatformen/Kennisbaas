import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAtomValue } from 'jotai';
import { X } from 'lucide-react';

import { Button } from '../components/ui/button';
import { Hint } from '../components/Hint';
import { Input } from '../components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { FieldError } from '../components/management/FieldError';
import { KnowledgebaseFileCreate, KnowledgebaseSchemaSource } from '../components/KnowledgebaseFileCreate';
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
import { downloadKnowledgebase, formatTransferIssues, exportWarningText } from '../utils/kbTransferApi';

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
export function KnowledgebasesPage({
  session, onClose, initialSelectedKnowledgebaseId, onSelectKnowledgebase, requestExportReceipt, importPollIntervalMs,
}) {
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
  const [createSource, setCreateSource] = useState('builtin');
  const [importReady, setImportReady] = useState(null);
  const [exportState, setExportState] = useState(null);
  const exportRequest = useRef(null);
  const accountId = session?.userId;
  const exportOwner = useRef(accountId);
  exportOwner.current = accountId;
  useLayoutEffect(() => () => {
    exportRequest.current?.abort();
    exportRequest.current = null;
  }, [accountId, isAdmin]);

  const [renamingId, setRenamingId] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  // Per-form reasons a submit did nothing (create, rename, subset). Buttons
  // stay reachable; using one early explains itself under the field.
  const [fieldErrors, setFieldErrors] = useState({});
  const setFieldError = useCallback((form, message) => {
    setFieldErrors((current) => ({ ...current, [form]: message }));
  }, []);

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
    if (busy) return;
    const name = createName.trim();
    if (!name) {
      setFieldError('create', 'Enter a knowledgebase name.');
      return;
    }
    if (!createSchema) {
      setFieldError('createSchema', 'Choose a schema.');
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
  }, [busy, createName, createSchema, loadKnowledgebases, setFieldError]);

  const finishFileCreation = (knowledgebase) => {
    setImportReady({ accountId, name: knowledgebase.name });
    setCreateOpen(false);
    setCreateName('');
    void loadKnowledgebases();
  };

  async function handleExport(kb) {
    if (exportRequest.current || !isAdmin) return;
    const request = new AbortController();
    exportRequest.current = request;
    const owned = () => exportRequest.current === request && exportOwner.current === accountId && !request.signal.aborted;
    setExportState({ accountId, kb, phase: 'saving' });
    let waitingForSave = true;
    try {
      const receipt = await requestExportReceipt?.(kb.kb_id);
      if (!owned()) return;
      if (receipt && receipt.kb_id !== kb.kb_id) throw new Error('The active knowledgebase changed. Try again.');
      waitingForSave = false;
      setExportState({ accountId, kb, phase: 'exporting' });
      const warnings = await downloadKnowledgebase(kb.kb_id, { scope: 'full', receipt, signal: request.signal });
      if (owned()) setExportState({ accountId, kb, phase: 'finished', warnings });
    } catch (error) {
      if (owned()) {
        const issues = waitingForSave && error instanceof Error ? [error.message] : formatTransferIssues(error);
        setExportState({ accountId, kb, phase: 'failed', issues });
      }
    } finally {
      if (exportRequest.current === request) exportRequest.current = null;
    }
  }

  const handleRename = useCallback(
    async (kbId) => {
      if (busy) return;
      const name = renameValue.trim();
      if (!name) {
        setFieldError('rename', 'Enter a knowledgebase name.');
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
    [busy, renameValue, loadKnowledgebases, setFieldError],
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
    if (!manageTeamsFor || busy) return;
    const value = subsetDraft.trim();
    if (!value) {
      setFieldError('subset', 'Enter a subset value.');
      return;
    }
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
  }, [busy, manageTeamsFor, subsetDraft, subsetValues, setFieldError]);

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
      <div data-testid="knowledgebases-screen" className="space-y-4 bg-[#f3efe8] p-6 text-sm text-stone-700">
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

  const activeExport = exportState?.accountId === accountId ? exportState : null;
  const exportPending = activeExport?.phase === 'saving' || activeExport?.phase === 'exporting';

  return (
    <div data-testid="knowledgebases-screen" className="space-y-6 bg-[#f3efe8] p-6">
      <div className="flex items-center justify-between gap-4">
        {/* The drawer already titles this panel "Knowledge bases". */}
        <p className="text-sm text-stone-600">Create knowledge bases, subsets, and team access.</p>
        <div className="flex gap-2">
          <Button data-testid="kb-create-button" onClick={() => {
            setCreateSource('builtin');
            setCreateOpen(true);
          }}>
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
      {importReady && importReady.accountId === accountId && (
        <p data-testid="kb-import-ready" role="status">“{importReady.name}” is ready.</p>
      )}
      {activeExport && (activeExport.phase === 'failed' ? (
        <div data-testid="kb-export-error" role="alert" className="text-sm text-rose-700">
          <p>Could not export “{activeExport.kb.name}”.</p>
          <ul>{activeExport.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>
        </div>
      ) : (
        <div data-testid="kb-export-status" role="status" className="text-sm">
          {activeExport.phase === 'saving' ? 'Checking that edits are saved…'
            : activeExport.phase === 'exporting' ? 'Preparing YAML…' : `Exported “${activeExport.kb.name}”.`}
          {activeExport.warnings?.length > 0 && (
            <ul data-testid="kb-export-warnings">
              {activeExport.warnings.map(({ code, count }) => <li key={code}>{exportWarningText(code, count)}</li>)}
            </ul>
          )}
        </div>
      ))}

      {loading ? (
        <p className="text-sm text-stone-600">Loading…</p>
      ) : (
        <ul data-testid="kb-list" className="overflow-hidden rounded-xl border border-[#ddd5c8] bg-[#f7f3ed]">
          {knowledgebases.map((kb) => (
            <li
              key={kb.kb_id}
              data-testid={`kb-row-${kb.slug}`}
              className="flex flex-wrap items-center gap-3 border-b border-[#e6dfd3] px-4 py-3 last:border-0 hover:bg-[#efe9df]"
            >
              {renamingId === kb.kb_id ? (
                <form
                  noValidate
                  className="flex flex-1 items-start gap-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    handleRename(kb.kb_id);
                  }}
                >
                  <div className="flex-1 space-y-1">
                    <Input
                      data-testid="kb-rename-input"
                      aria-label={`New name for ${kb.name}`}
                      value={renameValue}
                      aria-invalid={fieldErrors.rename ? 'true' : undefined}
                      aria-describedby={fieldErrors.rename ? 'kb-rename-error' : undefined}
                      onChange={(e) => {
                        setRenameValue(e.target.value);
                        setFieldError('rename', '');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.stopPropagation();
                          setRenamingId(null);
                        }
                      }}
                      autoFocus
                    />
                    <FieldError id="kb-rename-error" message={fieldErrors.rename} />
                  </div>
                  <Button
                    type="submit"
                    data-testid="kb-rename-submit"
                    aria-disabled={busy || undefined}
                  >
                    Save
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setRenamingId(null)}>
                    Cancel
                  </Button>
                </form>
              ) : (
                <>
                  <div className="flex-1">
                    <div className="font-semibold text-stone-800">{kb.name}</div>
                    <div className="text-xs text-stone-600">
                      {kb.slug} · {kb.schema_name}
                    </div>
                  </div>
                  <Button variant="outline" aria-label={`Export: ${kb.name}`}
                    aria-disabled={exportPending || undefined} onClick={() => void handleExport(kb)}>
                    Export YAML
                  </Button>
                  <Hint label="Choose which teams can work in this knowledge base" describes>
                    <Button
                      variant="outline"
                      data-testid={`kb-manage-teams-${kb.slug}`}
                      aria-label={`Teams: ${kb.name}`}
                      onClick={() => openManageTeams(kb)}
                    >
                      Teams
                    </Button>
                  </Hint>
                  <Hint label="The web address stays the same" describes>
                    <Button
                      variant="outline"
                      aria-label={`Rename: ${kb.name}`}
                      onClick={() => {
                        setRenamingId(kb.kb_id);
                        setRenameValue(kb.name);
                      }}
                    >
                      Rename
                    </Button>
                  </Hint>
                  <Button
                    variant="destructive"
                    data-testid={`kb-delete-button-${kb.slug}`}
                    aria-label={`Delete: ${kb.name}`}
                    onClick={() => setDeleteTarget(kb)}
                  >
                    Delete
                  </Button>
                </>
              )}
            </li>
          ))}
          {knowledgebases.length === 0 && <li className="p-4 text-sm text-stone-600">No knowledge bases yet.</li>}
        </ul>
      )}

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="kb-paper max-h-[calc(100dvh-2rem)] overflow-y-auto" data-testid="kb-create-dialog" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>New knowledgebase</DialogTitle>
          </DialogHeader>
          <KnowledgebaseSchemaSource value={createSource} onChange={setCreateSource} disabled={busy} />
          {createSource === 'file' ? (
            <KnowledgebaseFileCreate key={accountId} initialName={createName} pollIntervalMs={importPollIntervalMs}
              onReady={finishFileCreation} onClose={() => setCreateOpen(false)} />
          ) : (
          <form
            noValidate
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              handleCreate();
            }}
          >
            <div className="space-y-2">
              <label className="text-sm font-medium text-stone-600" htmlFor="kb-create-name-input">
                Name
              </label>
              <Input
                id="kb-create-name-input"
                data-testid="kb-create-name-input"
                placeholder="Knowledgebase name"
                value={createName}
                aria-invalid={fieldErrors.create ? 'true' : undefined}
                aria-describedby={fieldErrors.create ? 'kb-create-name-error' : undefined}
                onChange={(e) => {
                  setCreateName(e.target.value);
                  setFieldError('create', '');
                }}
                autoFocus
              />
              <FieldError id="kb-create-name-error" message={fieldErrors.create} />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-stone-600" htmlFor="kb-create-schema-select">
                Schema
              </label>
              <select
                id="kb-create-schema-select"
                data-testid="kb-create-schema-select"
                value={createSchema}
                aria-invalid={fieldErrors.createSchema ? 'true' : undefined}
                aria-describedby={fieldErrors.createSchema ? 'kb-create-schema-error' : undefined}
                onChange={(e) => {
                  setCreateSchema(e.target.value);
                  setFieldError('createSchema', '');
                }}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive"
              >
                {schemas.map((schema) => (
                  <option key={schema.schema_name} value={schema.schema_name}>
                    {schema.label || schema.schema_name}
                  </option>
                ))}
              </select>
              <FieldError id="kb-create-schema-error" message={fieldErrors.createSchema} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                data-testid="kb-create-submit"
                aria-disabled={busy || undefined}
              >
                Create
              </Button>
            </DialogFooter>
          </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="kb-paper" data-testid="kb-delete-dialog">
          <DialogHeader>
            <DialogTitle>Delete knowledgebase</DialogTitle>
          </DialogHeader>
          <DialogDescription className="text-sm text-stone-600">
            Delete <span className="font-medium text-stone-800">{deleteTarget?.name}</span>? This drops
            its backing graph database and cannot be undone.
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
        <DialogContent data-testid="kb-teams-dialog" className="kb-paper max-w-2xl">
          <DialogHeader>
            <DialogTitle>Teams for {manageTeamsFor?.name}</DialogTitle>
            <DialogDescription>Choose which teams can access this knowledgebase.</DialogDescription>
          </DialogHeader>
          {subsetFieldName && (
            <section data-testid="kb-subset-manager" className="space-y-3 border-y border-[#e6dfd3] py-4">
              <div>
                <h3 className="text-sm font-semibold text-stone-800">{subsetFieldName.replace(/_/g, ' ')}</h3>
                <p className="text-xs text-stone-600">Manage the available graph subsets, then assign them per team.</p>
              </div>
              <form
                noValidate
                className="flex items-start gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleAddSubset();
                }}
              >
                <div className="flex-1 space-y-1">
                  <Input
                    data-testid="kb-subset-input"
                    aria-label="New subset value"
                    value={subsetDraft}
                    aria-invalid={fieldErrors.subset ? 'true' : undefined}
                    aria-describedby={fieldErrors.subset ? 'kb-subset-error' : undefined}
                    onChange={(event) => {
                      setSubsetDraft(event.target.value);
                      setFieldError('subset', '');
                    }}
                    placeholder="Add a subset value"
                  />
                  <FieldError id="kb-subset-error" message={fieldErrors.subset} />
                </div>
                <Button type="submit" aria-disabled={busy || undefined}>Add</Button>
              </form>
              <div className="flex flex-wrap gap-2">
                {subsetValues.map((item) => (
                  <span key={item.value_id} className="inline-flex items-center gap-2 rounded-full border border-[#ddd5c8] bg-[#f7f3ed] px-3 py-1 text-xs text-stone-700">
                    {item.value}
                    <Hint label={`Removes ${item.value} here and from every team`} detail="Concepts tagged only with it disappear for everyone" describes>
                      <button
                        type="button"
                        aria-label={`Remove ${item.value}`}
                        className="rounded-full text-stone-600 outline-none hover:text-rose-700 focus-visible:ring-[3px] focus-visible:ring-ring/50"
                        disabled={busy}
                        onClick={() => handleRemoveSubset(item.value)}
                      >
                        <X size={12} aria-hidden="true" />
                      </button>
                    </Hint>
                  </span>
                ))}
                {subsetValues.length === 0 && <span className="text-xs text-stone-600">No subset values yet.</span>}
              </div>
            </section>
          )}
          <ul data-testid="kb-teams-list" className="max-h-80 overflow-y-auto">
            {allTeams.map((team) => {
              const isAssigned = assignedTeams.some((t) => t.team_id === team.team_id);
              return (
                <li
                  key={team.team_id}
                  data-testid={`kb-team-row-${team.team_id}`}
                  className="flex items-center gap-3 border-b border-[#e6dfd3] px-1 py-2 text-sm text-stone-800 last:border-0"
                >
                  <span className="flex-1">{team.name}</span>
                  {isAssigned && subsetFieldName && (
                    <div className="flex max-w-[280px] flex-wrap justify-end gap-1">
                      {subsetValues.map((item) => {
                        const selected = (teamSubsetValues[team.team_id] || []).includes(item.value);
                        return (
                          <button
                            key={item.value_id}
                            type="button"
                            aria-pressed={selected}
                            aria-label={`${item.value} for ${team.name}`}
                            disabled={busy}
                            onClick={() => handleToggleTeamSubset(team.team_id, item.value)}
                            className={`rounded-full border px-2 py-1 text-[11px] outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 ${selected ? 'border-stone-700 bg-stone-700 text-white' : 'border-[#d4cdc2] bg-transparent text-stone-700 hover:border-stone-500'}`}
                          >
                            {item.value}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <Hint label={isAssigned ? `${team.name} loses access at once` : `${team.name} can work here at once`} detail={isAssigned ? null : 'With every domain, if this knowledge base has domains'} describes>
                    <Button
                      variant={isAssigned ? 'destructive' : 'default'}
                      data-testid={`kb-team-toggle-${team.team_id}`}
                      data-assigned={isAssigned ? 'true' : 'false'}
                      aria-label={`${isAssigned ? 'Unassign' : 'Assign'}: ${team.name}`}
                      disabled={busy}
                      onClick={() => handleToggleAssign(team, isAssigned)}
                    >
                      {isAssigned ? 'Unassign' : 'Assign'}
                    </Button>
                  </Hint>
                </li>
              );
            })}
            {allTeams.length === 0 && <li className="py-2 text-sm text-stone-600">No teams yet.</li>}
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
