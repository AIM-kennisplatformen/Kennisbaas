import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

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
import {
  addTeamMember,
  authedJson,
  createTeam,
  deleteTeam,
  inviteToTeam,
  listTeamInvitations,
  listTeamMembers,
  listTeams,
  removeTeamMember,
  renameTeam,
  revokeTeamInvitation,
  setTeamOwner,
} from '../utils/apiClient';
import { FieldError } from '../components/management/FieldError';

/**
 * Teams / membership / invitations management screen (issue #43), reachable at
 * `/teams`. Any signed-in user can create a team (becoming its owner), view the
 * teams they belong to, invite people, and — when they own a team — manage
 * members, transfer ownership, and delete the team. Admins see every team.
 *
 * The backend independently enforces all permissions; the UI only hides actions
 * the user cannot perform to keep the surface tidy.
 *
 * Testids: teams-screen, teams-create-button, teams-create-dialog,
 * teams-create-name-input, teams-create-submit, teams-list, teams-team-<name>,
 * teams-select-<name>, teams-error-message, team-detail, team-detail-name,
 * team-members-list, team-member-<userId>, team-member-owner-<userId>,
 * team-make-owner-<userId>, team-remove-member-<userId>,
 * team-invite-email-input, team-invite-submit, team-invitations-list,
 * team-invitation-<email>, team-revoke-invitation-<email>, team-rename-input,
 * team-rename-submit, team-delete-button, team-delete-dialog,
 * team-delete-confirm, team-delete-cancel, team-remove-member-dialog,
 * team-remove-member-confirm, team-remove-member-cancel.
 */
export function TeamsPage({ session, onClose, initialSelectedTeamId = null, onSelectTeam }) {
  const currentUserId = session?.userId || '';
  const isAdmin = session?.isAdmin === true;

  const [teams, setTeams] = useState([]);
  const [selectedTeamId, setSelectedTeamId] = useState(initialSelectedTeamId);
  // Members and invitations are stored with the team they were fetched for.
  // Arrowing through the list switches teams faster than the detail loads, and
  // a list shown under the wrong heading would aim Remove at the wrong team.
  const [detail, setDetail] = useState({ teamId: null, members: [], invitations: [] });
  const latestDetailRequest = useRef(null);
  const teamButtons = useRef(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [renameValue, setRenameValue] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [allUsers, setAllUsers] = useState([]);
  const [addUserId, setAddUserId] = useState('');
  // Field-level reasons a submit did nothing, keyed by form. A form's button
  // stays enabled and focusable; using it early explains itself here.
  const [fieldErrors, setFieldErrors] = useState({});
  // The member awaiting removal confirmation, or null. Removing someone revokes
  // their access to this team's knowledgebases, so it is a decision the user
  // confirms rather than a click that acts.
  const [removalTarget, setRemovalTarget] = useState(null);

  const selectedTeam = useMemo(
    () => teams.find((team) => team.team_id === selectedTeamId) || null,
    [teams, selectedTeamId],
  );
  const detailIsCurrent = detail.teamId === selectedTeamId;
  const members = useMemo(() => (detailIsCurrent ? detail.members : []), [detail, detailIsCurrent]);
  const invitations = detailIsCurrent ? detail.invitations : [];

  const isOwnerOfSelected = useMemo(() => {
    if (isAdmin) {
      return true;
    }
    return members.some((member) => member.user_id === currentUserId && member.is_owner);
  }, [isAdmin, members, currentUserId]);

  // A team with no owner cannot be repaired from this UI: the service sets the
  // owner flag without any zero-owner guard (see team_membership.set_owner,
  // "recovery relies on admin repair"). So the last owner is never offered a
  // control that would demote themselves; handing over means promoting the
  // successor first.
  const isLastOwner = useCallback(
    (member) => member.is_owner
      && member.user_id === currentUserId
      && members.filter((candidate) => candidate.is_owner).length === 1,
    [members, currentUserId],
  );

  const loadTeams = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listTeams();
      const list = Array.isArray(data) ? data : [];
      setTeams(list);
      setError('');
      // Keep the current selection if still present; otherwise select the first.
      setSelectedTeamId((prev) => {
        if (prev && list.some((team) => team.team_id === prev)) {
          return prev;
        }
        return list.length > 0 ? list[0].team_id : null;
      });
    } catch (err) {
      setError(err.message || 'Failed to load teams.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (teamId) => {
    latestDetailRequest.current = teamId;
    if (!teamId) {
      setDetail({ teamId: null, members: [], invitations: [] });
      return;
    }
    try {
      const [memberData, inviteData] = await Promise.all([
        listTeamMembers(teamId),
        listTeamInvitations(teamId),
      ]);
      // The user has moved on to another team; this answer is for a team no
      // longer on screen.
      if (latestDetailRequest.current !== teamId) return;
      setDetail({
        teamId,
        members: Array.isArray(memberData) ? memberData : [],
        invitations: Array.isArray(inviteData) ? inviteData : [],
      });
      setError('');
    } catch (err) {
      if (latestDetailRequest.current !== teamId) return;
      setError(err.message || 'Failed to load the team.');
    }
  }, []);

  useEffect(() => {
    loadTeams();
  }, [loadTeams]);

  useEffect(() => {
    if (!isAdmin) return;
    authedJson('/admin/users')
      .then((data) => setAllUsers(Array.isArray(data) ? data : []))
      .catch(() => setAllUsers([]));
  }, [isAdmin]);

  useEffect(() => {
    if (initialSelectedTeamId) setSelectedTeamId(initialSelectedTeamId);
  }, [initialSelectedTeamId]);

  // The rename field is a view of the selected team, never a parallel copy of
  // it: mirroring server state in local state let a URL-driven selection
  // (deep link, tab round-trip) leave a stale or empty name in the field while
  // the heading showed a different team, so Rename could target the wrong one.
  useEffect(() => {
    setRenameValue(selectedTeam?.name ?? '');
  }, [selectedTeam?.team_id, selectedTeam?.name]);

  useEffect(() => {
    loadDetail(selectedTeamId);
    setFieldErrors({});
  }, [selectedTeamId, loadDetail]);

  const selectTeam = useCallback((teamId) => {
    setSelectedTeamId(teamId);
    onSelectTeam?.(teamId);
  }, [onSelectTeam]);

  // One tab stop for the whole list, on the open team; arrows move and select,
  // the same model as the drawer's own tab strip.
  const handleTeamKeyDown = (event, teamId) => {
    const currentIndex = teams.findIndex((team) => team.team_id === teamId);
    let nextIndex;
    if (event.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % teams.length;
    } else if (event.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + teams.length) % teams.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = teams.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const nextTeam = teams[nextIndex];
    if (nextTeam.team_id !== selectedTeamId) selectTeam(nextTeam.team_id);
    teamButtons.current.get(nextTeam.team_id)?.focus();
  };

  const rovingTeamId = teams.some((team) => team.team_id === selectedTeamId)
    ? selectedTeamId
    : teams[0]?.team_id;

  const setFieldError = useCallback((form, message) => {
    setFieldErrors((current) => ({ ...current, [form]: message }));
  }, []);
  const clearFieldError = useCallback((form) => {
    setFieldErrors((current) => (current[form] ? { ...current, [form]: '' } : current));
  }, []);

  const runAction = useCallback(
    async (action, fallback) => {
      setBusy(true);
      try {
        await action();
        setError('');
        return true;
      } catch (err) {
        setError(err.message || fallback);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const handleCreate = useCallback(async () => {
    if (busy) return false;
    if (!createName.trim()) {
      setFieldError('create', 'Enter a team name.');
      return false;
    }
    const ok = await runAction(async () => {
      const team = await createTeam(createName);
      setCreateOpen(false);
      setCreateName('');
      await loadTeams();
      setSelectedTeamId(team.team_id);
    }, 'Could not create the team.');
    return ok;
  }, [busy, createName, runAction, loadTeams, setFieldError]);

  const handleInvite = useCallback(async () => {
    if (!selectedTeamId || busy) {
      return;
    }
    if (!inviteEmail.trim()) {
      setFieldError('invite', 'Enter an email address to invite.');
      return;
    }
    await runAction(async () => {
      await inviteToTeam(selectedTeamId, inviteEmail);
      setInviteEmail('');
      await loadDetail(selectedTeamId);
    }, 'Could not send the invitation.');
  }, [busy, selectedTeamId, inviteEmail, runAction, loadDetail, setFieldError]);

  const handleMakeOwner = useCallback(
    async (userId) => {
      if (!selectedTeamId) {
        return;
      }
      await runAction(async () => {
        await setTeamOwner(selectedTeamId, userId, true);
        await loadDetail(selectedTeamId);
      }, 'Could not change ownership.');
    },
    [selectedTeamId, runAction, loadDetail],
  );

  const handleSetOwner = useCallback(
    async (userId, isOwner) => {
      const ok = await runAction(
        () => setTeamOwner(selectedTeamId, userId, isOwner),
        'Could not update ownership.',
      );
      if (ok) await loadDetail(selectedTeamId);
    },
    [selectedTeamId, runAction, loadDetail],
  );

  const handleAddMember = useCallback(async () => {
    if (busy) return;
    if (!addUserId) {
      setFieldError('addMember', 'Choose a user to add.');
      return;
    }
    const ok = await runAction(
      () => addTeamMember(selectedTeamId, addUserId),
      'Could not add the member.',
    );
    if (ok) {
      setAddUserId('');
      await loadDetail(selectedTeamId);
    }
  }, [busy, addUserId, selectedTeamId, runAction, loadDetail, setFieldError]);

  const handleRemoveMember = useCallback(
    async () => {
      if (!selectedTeamId || !removalTarget) {
        return;
      }
      const userId = removalTarget.user_id;
      const ok = await runAction(async () => {
        await removeTeamMember(selectedTeamId, userId);
        await loadDetail(selectedTeamId);
      }, 'Could not remove the member.');
      if (ok) {
        setRemovalTarget(null);
      }
    },
    [selectedTeamId, removalTarget, runAction, loadDetail],
  );

  const handleRevoke = useCallback(
    async (invitationId) => {
      await runAction(async () => {
        await revokeTeamInvitation(invitationId);
        await loadDetail(selectedTeamId);
      }, 'Could not revoke the invitation.');
    },
    [selectedTeamId, runAction, loadDetail],
  );

  const handleRename = useCallback(async () => {
    if (!selectedTeamId || busy) {
      return;
    }
    if (!renameValue.trim()) {
      setFieldError('rename', 'Enter a team name.');
      return;
    }
    await runAction(async () => {
      await renameTeam(selectedTeamId, renameValue);
      await loadTeams();
    }, 'Could not rename the team.');
  }, [busy, selectedTeamId, renameValue, runAction, loadTeams, setFieldError]);

  const handleDelete = useCallback(async () => {
    if (!selectedTeamId) {
      return;
    }
    const ok = await runAction(async () => {
      await deleteTeam(selectedTeamId);
      setDeleteOpen(false);
      setSelectedTeamId(null);
      await loadTeams();
    }, 'Could not delete the team.');
    if (!ok) {
      setDeleteOpen(false);
    }
  }, [selectedTeamId, runAction, loadTeams]);

  // Prefer a human-readable identity (name, then email) over the raw UUID, and
  // always show "You" for the signed-in user. Falls back to the UUID only when
  // the backend could not resolve the account (e.g. it was deleted).
  const memberLabel = useCallback(
    (member) => {
      if (member.user_id === currentUserId) {
        return 'You';
      }
      return member.name || member.email || member.user_id;
    },
    [currentUserId],
  );

  const pendingInvitations = invitations.filter((invite) => invite.status === 'pending');
  const canRevokeInvitation = useCallback(
    (invite) => isOwnerOfSelected || invite.invited_by_user_id === currentUserId,
    [currentUserId, isOwnerOfSelected],
  );

  return (
    <div className="bg-[#f3efe8] p-6" data-testid="teams-screen">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <div className="flex items-center justify-between gap-4">
          {/* The drawer already titles this panel "Teams"; a second heading
              here would repeat it in the heading outline. */}
          <p className="text-sm text-stone-600">
            Create teams, invite collaborators, and manage membership.
          </p>
          <div className="flex gap-2">
            <Button data-testid="teams-create-button" onClick={() => { clearFieldError('create'); setCreateOpen(true); }}>
              New team
            </Button>
            {onClose ? (
              <Button variant="outline" data-testid="teams-close-button" onClick={onClose}>
                Close
              </Button>
            ) : null}
          </div>
        </div>

        {error ? (
          <div
            data-testid="teams-error-message"
            role="alert"
            className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
          >
            {error}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-6 md:grid-cols-[16rem_1fr]">
          {/* Team list */}
          <div
            className="overflow-hidden rounded-xl border border-[#ddd5c8] bg-[#f7f3ed]"
            data-testid="teams-list"
          >
            <h3
              id="teams-list-heading"
              className="border-b border-[#ddd5c8] px-4 py-3 text-xs font-medium uppercase tracking-wide text-stone-600"
            >
              Your teams
            </h3>
            {loading ? (
              <div className="px-4 py-3 text-sm text-stone-600">Loading…</div>
            ) : teams.length === 0 ? (
              <div className="px-4 py-3 text-sm text-stone-600" data-testid="teams-empty">
                No teams yet. Create one to get started.
              </div>
            ) : (
              <ul aria-labelledby="teams-list-heading" aria-describedby="teams-list-hint">
                {teams.map((team) => {
                  const selected = team.team_id === selectedTeamId;
                  return (
                    <li key={team.team_id} data-testid={`teams-team-${team.name}`}>
                      {/* Selection takes a deeper paper step than hover plus
                          semibold ink, so it never reads as a lingering hover.
                          The focus ring is inset because the list clips its
                          rows to the card radius. */}
                      <button
                        type="button"
                        ref={(element) => {
                          if (element) {
                            teamButtons.current.set(team.team_id, element);
                          } else {
                            teamButtons.current.delete(team.team_id);
                          }
                        }}
                        data-testid={`teams-select-${team.name}`}
                        aria-current={selected ? 'true' : undefined}
                        tabIndex={team.team_id === rovingTeamId ? 0 : -1}
                        onClick={() => selectTeam(team.team_id)}
                        onKeyDown={(event) => handleTeamKeyDown(event, team.team_id)}
                        className={`block w-full border-b border-[#e6dfd3] px-4 py-3 text-left text-sm outline-none last:border-0 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 ${
                          selected
                            ? 'bg-[#e6dfd3] font-semibold text-stone-800'
                            : 'text-stone-700 hover:bg-[#efe9df]'
                        }`}
                      >
                        {team.name}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {teams.length > 1 ? (
              <p id="teams-list-hint" className="sr-only">Use the arrow keys to switch teams.</p>
            ) : null}
          </div>

          {/* Team detail */}
          {selectedTeam ? (
            <div className="min-w-0 space-y-6" data-testid="team-detail">
              <div className="rounded-xl border border-[#ddd5c8] bg-[#f7f3ed] p-5">
                <div className="flex items-center justify-between gap-3">
                  <h3
                    className="text-lg font-semibold text-stone-800"
                    data-testid="team-detail-name"
                  >
                    {selectedTeam.name}
                  </h3>
                  {isOwnerOfSelected ? (
                    <Button
                      size="sm"
                      variant="destructive"
                      data-testid="team-delete-button"
                      onClick={() => setDeleteOpen(true)}
                    >
                      Delete team
                    </Button>
                  ) : null}
                </div>

                {isOwnerOfSelected ? (
                  <form
                    noValidate
                    className="mt-4 flex items-start gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      handleRename();
                    }}
                  >
                    <div className="flex-1 space-y-1">
                      <label
                        className="text-xs font-medium text-stone-600"
                        htmlFor="team-rename-input"
                      >
                        Team name
                      </label>
                      <Input
                        id="team-rename-input"
                        data-testid="team-rename-input"
                        value={renameValue}
                        aria-invalid={fieldErrors.rename ? 'true' : undefined}
                        aria-describedby={fieldErrors.rename ? 'team-rename-error' : undefined}
                        onChange={(event) => {
                          setRenameValue(event.target.value);
                          clearFieldError('rename');
                        }}
                      />
                      <FieldError id="team-rename-error" message={fieldErrors.rename} />
                    </div>
                    <Button
                      type="submit"
                      variant="outline"
                      className="mt-5"
                      data-testid="team-rename-submit"
                      aria-disabled={busy || undefined}
                    >
                      Rename
                    </Button>
                  </form>
                ) : null}
              </div>

              {/* Members */}
              <div className="rounded-xl border border-[#ddd5c8] bg-[#f7f3ed] p-5">
                <h4 id="team-members-heading" className="mb-3 text-sm font-medium text-stone-700">Members</h4>
                {isAdmin ? (
                  <form
                    noValidate
                    className="mb-4 flex items-start gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      handleAddMember();
                    }}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <select
                        aria-label="Add existing user"
                        value={addUserId}
                        aria-invalid={fieldErrors.addMember ? 'true' : undefined}
                        aria-describedby={fieldErrors.addMember ? 'team-add-member-error' : undefined}
                        onChange={(event) => {
                          setAddUserId(event.target.value);
                          clearFieldError('addMember');
                        }}
                        className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive"
                      >
                        <option value="">Select an existing user…</option>
                        {allUsers
                          .filter((user) => !members.some((member) => member.user_id === user.user_id))
                          .map((user) => <option key={user.user_id} value={user.user_id}>{user.name} ({user.email})</option>)}
                      </select>
                      <FieldError id="team-add-member-error" message={fieldErrors.addMember} />
                    </div>
                    <Hint label="Adds them as a member at once, without an email" describes>
                      <Button type="submit" variant="outline" aria-disabled={busy || undefined}>Add</Button>
                    </Hint>
                  </form>
                ) : null}
                <ul className="space-y-2" data-testid="team-members-list" aria-labelledby="team-members-heading">
                  {members.map((member) => (
                    <li
                      key={member.user_id}
                      data-testid={`team-member-${member.user_id}`}
                      className="flex items-center justify-between gap-3 rounded-md border border-[#e6dfd3] bg-[#fbf8f3] px-3 py-2 text-sm"
                    >
                      <span
                        className="flex min-w-0 flex-col"
                        title={member.email || member.user_id}
                      >
                        <span className="truncate text-stone-700">
                          {memberLabel(member)}
                        </span>
                        {member.name && member.email && member.user_id !== currentUserId ? (
                          <span className="truncate text-xs text-stone-600">
                            {member.email}
                          </span>
                        ) : null}
                      </span>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {member.is_owner ? (
                          <span
                            data-testid={`team-member-owner-${member.user_id}`}
                            className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700"
                          >
                            Owner
                          </span>
                        ) : (
                          <span className="rounded-full bg-stone-200 px-2 py-0.5 text-xs text-stone-600">
                            Member
                          </span>
                        )}
                        {isOwnerOfSelected && !member.is_owner ? (
                          <Hint label="Owners can rename and delete the team and manage its members" describes>
                            <Button
                              size="sm"
                              variant="outline"
                              data-testid={`team-make-owner-${member.user_id}`}
                              aria-label={`Make owner: ${memberLabel(member)}`}
                              onClick={() => handleMakeOwner(member.user_id)}
                              disabled={busy}
                            >
                              Make owner
                            </Button>
                          </Hint>
                        ) : null}
                        {isOwnerOfSelected && member.is_owner && !isLastOwner(member) ? (
                          <Hint label="Takes away owner rights at once" describes>
                            <Button
                              size="sm"
                              variant="outline"
                              aria-label={`Make member: ${memberLabel(member)}`}
                              onClick={() => handleSetOwner(member.user_id, false)}
                              disabled={busy}
                            >
                              Make member
                            </Button>
                          </Hint>
                        ) : null}
                        {isOwnerOfSelected && member.user_id !== currentUserId ? (
                          <Button
                            size="sm"
                            variant="destructive"
                            data-testid={`team-remove-member-${member.user_id}`}
                            aria-label={`Remove: ${memberLabel(member)}`}
                            onClick={() => setRemovalTarget(member)}
                            disabled={busy}
                          >
                            Remove
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Invitations */}
              <div className="rounded-xl border border-[#ddd5c8] bg-[#f7f3ed] p-5">
                <h4 id="team-invitations-heading" className="mb-3 text-sm font-medium text-stone-700">Invitations</h4>
                <form
                  noValidate
                  className="mb-4 flex items-start gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    handleInvite();
                  }}
                >
                  <div className="flex-1 space-y-1">
                    <label
                      className="text-xs font-medium text-stone-600"
                      htmlFor="team-invite-email-input"
                    >
                      Invite by email
                    </label>
                    <Input
                      id="team-invite-email-input"
                      data-testid="team-invite-email-input"
                      type="email"
                      placeholder="person@example.com"
                      value={inviteEmail}
                      aria-invalid={fieldErrors.invite ? 'true' : undefined}
                      aria-describedby={fieldErrors.invite ? 'team-invite-error' : undefined}
                      onChange={(event) => {
                        setInviteEmail(event.target.value);
                        clearFieldError('invite');
                      }}
                    />
                    <FieldError id="team-invite-error" message={fieldErrors.invite} />
                  </div>
                  <Hint label="Sends an email invitation; accepting makes them a member" describes>
                    <Button
                      type="submit"
                      className="mt-5"
                      data-testid="team-invite-submit"
                      aria-disabled={busy || undefined}
                    >
                      Invite
                    </Button>
                  </Hint>
                </form>
                <ul className="space-y-2" data-testid="team-invitations-list" aria-labelledby="team-invitations-heading">
                  {pendingInvitations.length === 0 ? (
                    <li className="text-sm text-stone-600" data-testid="team-invitations-empty">
                      No pending invitations.
                    </li>
                  ) : (
                    pendingInvitations.map((invite) => (
                      <li
                        key={invite.invitation_id}
                        data-testid={`team-invitation-${invite.email}`}
                        className="flex items-center justify-between gap-3 rounded-md border border-[#e6dfd3] bg-[#fbf8f3] px-3 py-2 text-sm"
                      >
                        <span className="truncate text-stone-700">{invite.email}</span>
                        <div className="flex items-center gap-2">
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">
                            Pending
                          </span>
                          {canRevokeInvitation(invite) ? (
                            <Hint label="Cancels the invitation link at once" describes>
                              <Button
                                size="sm"
                                variant="outline"
                                data-testid={`team-revoke-invitation-${invite.email}`}
                                aria-label={`Revoke: ${invite.email}`}
                                onClick={() => handleRevoke(invite.invitation_id)}
                                disabled={busy}
                              >
                                Revoke
                              </Button>
                            </Hint>
                          ) : null}
                        </div>
                      </li>
                    ))
                  )}
                </ul>
              </div>
            </div>
          ) : (
            <div
              className="flex items-center justify-center rounded-xl border border-dashed border-[#ddd5c8] bg-[#f7f3ed] p-10 text-sm text-stone-600"
              data-testid="team-detail-empty"
            >
              Select a team to manage it.
            </div>
          )}
        </div>
      </div>

      {/* Create-team dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="kb-paper" data-testid="teams-create-dialog" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Create a team</DialogTitle>
          </DialogHeader>
          <form
            noValidate
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              handleCreate();
            }}
          >
            <div className="space-y-2">
              <label className="text-sm font-medium text-stone-600" htmlFor="teams-create-name-input">
                Team name
              </label>
              <Input
                id="teams-create-name-input"
                data-testid="teams-create-name-input"
                value={createName}
                aria-invalid={fieldErrors.create ? 'true' : undefined}
                aria-describedby={fieldErrors.create ? 'teams-create-error' : undefined}
                onChange={(event) => {
                  setCreateName(event.target.value);
                  clearFieldError('create');
                }}
              />
              <FieldError id="teams-create-error" message={fieldErrors.create} />
            </div>
            <DialogFooter>
              <Button
                type="submit"
                data-testid="teams-create-submit"
                aria-disabled={busy || undefined}
              >
                {busy ? 'Creating…' : 'Create team'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete-team confirmation */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="kb-paper" data-testid="team-delete-dialog">
          <DialogHeader>
            <DialogTitle>Delete team</DialogTitle>
          </DialogHeader>
          <DialogDescription className="text-sm text-stone-600">
            Delete <span className="font-medium text-stone-800">{selectedTeam?.name}</span>? This
            removes the team and all of its memberships and invitations. This cannot be undone.
          </DialogDescription>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              data-testid="team-delete-cancel"
              disabled={busy}
              onClick={() => setDeleteOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              data-testid="team-delete-confirm"
              disabled={busy}
              onClick={handleDelete}
            >
              {busy ? 'Deleting…' : 'Delete team'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Remove-member confirmation. Named after the person, because "Remove"
          sits one button away from "Make owner" in every row. */}
      <Dialog
        open={removalTarget !== null}
        onOpenChange={(open) => !open && setRemovalTarget(null)}
      >
        <DialogContent className="kb-paper" data-testid="team-remove-member-dialog">
          <DialogHeader>
            <DialogTitle>Remove member</DialogTitle>
          </DialogHeader>
          <DialogDescription className="text-sm text-stone-600">
            Remove{' '}
            <span className="font-medium text-stone-800">
              {removalTarget ? memberLabel(removalTarget) : ''}
            </span>{' '}
            from <span className="font-medium text-stone-800">{selectedTeam?.name}</span>? They lose
            access to this team&apos;s knowledgebases. You can add them again later.
          </DialogDescription>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              data-testid="team-remove-member-cancel"
              disabled={busy}
              onClick={() => setRemovalTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              data-testid="team-remove-member-confirm"
              disabled={busy}
              onClick={handleRemoveMember}
            >
              {busy ? 'Removing…' : 'Remove member'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
