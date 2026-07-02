import { useCallback, useEffect, useState } from 'react';
import { useAtomValue } from 'jotai';

import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import {
  Dialog,
  DialogContent,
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
export function KnowledgebasesPage({ session, onClose }) {
  const isAdmin = session?.isAdmin === true;
  const catalogLoadable = useAtomValue(schemaCatalogLoadableAtom);
  const schemas = catalogLoadable.state === 'hasData' ? catalogLoadable.data : [];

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
      const [teams, assigned] = await Promise.all([listTeams(), listAssignedTeams(kb.kb_id)]);
      setAllTeams(Array.isArray(teams) ? teams : []);
      setAssignedTeams(Array.isArray(assigned) ? assigned : []);
    } catch (err) {
      setError(err.message || 'Could not load teams for this knowledgebase.');
    }
  }, []);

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
    <div data-testid="knowledgebases-screen" style={{ padding: 24, maxWidth: 720 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 16,
        }}
      >
        <h1 style={{ margin: 0 }}>Knowledgebases</h1>
        <div style={{ display: 'flex', gap: 8 }}>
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
        <p data-testid="kb-error-message" style={{ color: '#dc2626' }}>
          {error}
        </p>
      )}

      {loading ? (
        <p>Loading…</p>
      ) : (
        <ul data-testid="kb-list" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {knowledgebases.map((kb) => (
            <li
              key={kb.kb_id}
              data-testid={`kb-row-${kb.slug}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '10px 12px',
                borderBottom: '1px solid #e5e7eb',
              }}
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
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>{kb.name}</div>
                    <div style={{ fontSize: 12, color: '#6b7280' }}>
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
          {knowledgebases.length === 0 && <li style={{ color: '#6b7280' }}>No knowledgebases yet.</li>}
        </ul>
      )}

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent data-testid="kb-create-dialog">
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
          <p>
            Delete <strong>{deleteTarget?.name}</strong>? This drops its backing graph
            database and cannot be undone.
          </p>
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
        onOpenChange={(open) => !open && setManageTeamsFor(null)}
      >
        <DialogContent data-testid="kb-teams-dialog">
          <DialogHeader>
            <DialogTitle>Teams for {manageTeamsFor?.name}</DialogTitle>
          </DialogHeader>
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
            <Button variant="outline" onClick={() => setManageTeamsFor(null)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
