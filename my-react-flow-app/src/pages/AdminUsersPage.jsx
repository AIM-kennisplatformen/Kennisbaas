import { useCallback, useEffect, useState } from 'react';

import { Button } from '../components/ui/button';
import { Hint } from '../components/Hint';
import { Input } from '../components/ui/input';
import { Checkbox } from '../components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { FieldError } from '../components/management/FieldError';
import { authedFetch, authedJson } from '../utils/apiClient';

/**
 * Admin users-registry management screen (issue #82). Gated on the admin claim
 * by the route in App.jsx; the backend independently enforces admin on every
 * /admin/users call (AC-16).
 */
export function AdminUsersPage({ onClose, initialSelectedUserId = null, onSelectUser }) {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [createEmail, setCreateEmail] = useState('');
  const [createName, setCreateName] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createWithPassword, setCreateWithPassword] = useState(false);
  const [createIsAdmin, setCreateIsAdmin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState(initialSelectedUserId);
  // The user pending deletion confirmation (null = no confirm dialog open).
  const [deleteTarget, setDeleteTarget] = useState(null);
  // Per-field reasons the Add a user form did nothing. The submit button stays
  // reachable; using it early explains itself under each missing field.
  const [createErrors, setCreateErrors] = useState({});
  const clearCreateError = useCallback((field) => {
    setCreateErrors((current) => (current[field] ? { ...current, [field]: '' } : current));
  }, []);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const data = await authedJson('/admin/users');
      setUsers(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err.message || 'Failed to load users.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    if (initialSelectedUserId) setSelectedUserId(initialSelectedUserId);
  }, [initialSelectedUserId]);

  const filteredUsers = users.filter((user) => {
    const query = search.trim().toLowerCase();
    return !query || user.email.toLowerCase().includes(query) || user.name.toLowerCase().includes(query);
  });
  const selectedUser = users.find((user) => user.user_id === selectedUserId) || null;

  const handleCreate = useCallback(async () => {
    if (busy) return;
    const missing = {
      email: createEmail.trim() ? '' : 'Enter an email address.',
      name: createName.trim() ? '' : 'Enter a name.',
      password: createWithPassword && !createPassword ? 'Enter an initial password.' : '',
    };
    if (missing.email || missing.name || missing.password) {
      setCreateErrors(missing);
      return;
    }
    setBusy(true);
    try {
      const response = await authedFetch('/admin/users', {
        method: 'POST',
        json: {
          email: createEmail,
          name: createName,
          password: createPassword,
          is_admin: createIsAdmin,
          invite: !createWithPassword,
        },
      });
      if (!response.ok) {
        let detail = `Failed to create user (${response.status}).`;
        try {
          const data = await response.json();
          if (data && typeof data.detail === 'string') {
            detail = data.detail;
          }
        } catch {
          /* keep default */
        }
        setError(detail);
        setCreateOpen(false);
        return;
      }
      setCreateOpen(false);
      setCreateEmail('');
      setCreateName('');
      setCreatePassword('');
      setCreateWithPassword(false);
      setCreateIsAdmin(false);
      setError('');
      await loadUsers();
    } finally {
      setBusy(false);
    }
  }, [busy, createEmail, createName, createPassword, createIsAdmin, createWithPassword, loadUsers]);

  const handleResendInvite = useCallback(async (user) => {
    const response = await authedFetch(`/admin/users/${encodeURIComponent(user.user_id)}/invite`, {
      method: 'POST',
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setError(data?.detail || 'Could not resend the invitation.');
      return;
    }
    setError('');
  }, []);

  const handleToggleAdmin = useCallback(
    async (user) => {
      const response = await authedFetch(`/admin/users/${encodeURIComponent(user.user_id)}`, {
        method: 'PATCH',
        json: { is_admin: !user.is_admin },
      });
      if (!response.ok) {
        let detail = `Failed to update user (${response.status}).`;
        try {
          const data = await response.json();
          if (data && typeof data.detail === 'string') {
            detail = data.detail;
          }
        } catch {
          /* keep default */
        }
        setError(detail);
        return;
      }
      setError('');
      await loadUsers();
    },
    [loadUsers],
  );

  // Delete is a destructive action, so the row button only opens a confirmation
  // dialog; the request is issued from `performDelete` after the admin confirms.
  const requestDelete = useCallback((user) => {
    setDeleteTarget(user);
  }, []);

  const performDelete = useCallback(async () => {
    const user = deleteTarget;
    if (!user) {
      return;
    }
    setBusy(true);
    try {
      const response = await authedFetch(`/admin/users/${encodeURIComponent(user.user_id)}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        let detail = `Failed to delete user (${response.status}).`;
        try {
          const data = await response.json();
          if (data && typeof data.detail === 'string') {
            detail = data.detail;
          }
        } catch {
          /* keep default */
        }
        setError(detail);
        return;
      }
      setError('');
      await loadUsers();
    } finally {
      setBusy(false);
      setDeleteTarget(null);
    }
  }, [deleteTarget, loadUsers]);

  return (
    <div className="bg-[#f3efe8] p-6" data-testid="admin-screen">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center justify-between gap-4">
          {/* The drawer already titles this panel "Users". */}
          <p className="text-sm text-stone-600">Manage accounts across the application.</p>
          <div className="flex gap-2">
            <Button data-testid="admin-create-user-button" onClick={() => { setCreateErrors({}); setCreateOpen(true); }}>
              Add user
            </Button>
            {onClose ? (
              <Button variant="outline" data-testid="admin-close-button" onClick={onClose}>
                Close
              </Button>
            ) : null}
          </div>
        </div>

        {error ? (
          <div
            data-testid="admin-error-message"
            role="alert"
            className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
          >
            {error}
          </div>
        ) : null}

        <Input
          type="search"
          aria-label="Search users"
          placeholder="Search by name or email"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />

        {selectedUser ? (
          <div className="rounded-xl border border-[#ddd5c8] bg-[#f7f3ed] p-4" data-testid="admin-user-detail">
            <div className="font-medium text-stone-800">{selectedUser.name}</div>
            <div className="text-sm text-stone-600">{selectedUser.email}</div>
            <div className="mt-2 text-xs uppercase tracking-wide text-stone-600">
              {selectedUser.is_admin ? 'Administrator' : 'Member'}
            </div>
          </div>
        ) : null}

        <div className="overflow-hidden rounded-xl border border-[#ddd5c8] bg-[#f7f3ed]">
          <table className="w-full text-left text-sm" data-testid="admin-users-table">
            <thead className="border-b border-[#ddd5c8] text-stone-600">
              <tr>
                <th className="px-4 py-3 font-medium">Email</th>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Admin</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td className="px-4 py-3 text-stone-600" colSpan={4}>
                    Loading…
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user) => {
                  const selected = user.user_id === selectedUserId;
                  return (
                  <tr
                    key={user.user_id}
                    data-testid={`admin-user-row-${user.email}`}
                    className={`border-b border-[#e6dfd3] last:border-0 ${selected ? 'bg-[#e6dfd3]' : 'hover:bg-[#efe9df]'}`}
                  >
                    {/* The email is the row's select control: a real button,
                        so selecting a user works from the keyboard and the row
                        actions beside it never double as a selection click. */}
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        aria-label={`Select user: ${user.email}`}
                        aria-current={selected ? 'true' : undefined}
                        onClick={() => {
                          setSelectedUserId(user.user_id);
                          onSelectUser?.(user.user_id);
                        }}
                        className={`-mx-1 rounded-sm px-1 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 hover:underline ${selected ? 'font-semibold text-stone-800' : 'text-stone-800'}`}
                      >
                        {user.email}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-stone-600">{user.name}</td>
                    <td className="px-4 py-3">
                      <span
                        data-testid={`admin-user-admin-flag-${user.email}`}
                        data-admin={user.is_admin ? 'true' : 'false'}
                        className={
                          user.is_admin
                            ? 'rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700'
                            : 'rounded-full bg-stone-200 px-2 py-0.5 text-xs text-stone-600'
                        }
                      >
                        {user.is_admin ? 'Admin' : 'Member'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-2">
                        <Hint label={user.is_admin ? 'Removes administrator rights at once' : 'Full access to all users, teams and knowledge bases'} describes>
                          <Button
                            size="sm"
                            variant="outline"
                            data-testid={`admin-toggle-admin-${user.email}`}
                            aria-label={`${user.is_admin ? 'Revoke admin' : 'Make admin'}: ${user.email}`}
                            onClick={() => handleToggleAdmin(user)}
                          >
                            {user.is_admin ? 'Revoke admin' : 'Make admin'}
                          </Button>
                        </Hint>
                        <Hint label="Emails a new activation link; following it sets a new password" describes>
                          <Button
                            size="sm"
                            variant="outline"
                            data-testid={`admin-resend-invite-${user.email}`}
                            aria-label={`Resend invite: ${user.email}`}
                            onClick={() => handleResendInvite(user)}
                          >
                            Resend invite
                          </Button>
                        </Hint>
                        <Button
                          size="sm"
                          variant="destructive"
                          data-testid={`admin-delete-user-${user.email}`}
                          aria-label={`Delete: ${user.email}`}
                          onClick={() => requestDelete(user)}
                        >
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="kb-paper" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Add a user</DialogTitle>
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
              <label className="text-sm font-medium text-stone-600" htmlFor="admin-create-email-input">
                Email
              </label>
              <Input
                id="admin-create-email-input"
                data-testid="admin-create-email-input"
                type="email"
                value={createEmail}
                aria-invalid={createErrors.email ? 'true' : undefined}
                aria-describedby={createErrors.email ? 'admin-create-email-error' : undefined}
                onChange={(event) => {
                  setCreateEmail(event.target.value);
                  clearCreateError('email');
                }}
              />
              <FieldError id="admin-create-email-error" message={createErrors.email} />
            </div>
            <label className="flex items-center gap-2 text-sm text-stone-600">
              <Checkbox
                checked={createWithPassword}
                onCheckedChange={(checked) => {
                  setCreateWithPassword(checked === true);
                  clearCreateError('password');
                }}
              />
              Set a temporary password instead of sending an invite
            </label>
            <div className="space-y-2">
              <label className="text-sm font-medium text-stone-600" htmlFor="admin-create-name-input">
                Name
              </label>
              <Input
                id="admin-create-name-input"
                data-testid="admin-create-name-input"
                value={createName}
                aria-invalid={createErrors.name ? 'true' : undefined}
                aria-describedby={createErrors.name ? 'admin-create-name-error' : undefined}
                onChange={(event) => {
                  setCreateName(event.target.value);
                  clearCreateError('name');
                }}
              />
              <FieldError id="admin-create-name-error" message={createErrors.name} />
            </div>
            {createWithPassword ? <div className="space-y-2">
              <label
                className="text-sm font-medium text-stone-600"
                htmlFor="admin-create-password-input"
              >
                Initial password
              </label>
              <Input
                id="admin-create-password-input"
                data-testid="admin-create-password-input"
                type="password"
                value={createPassword}
                aria-invalid={createErrors.password ? 'true' : undefined}
                aria-describedby={createErrors.password ? 'admin-create-password-error' : undefined}
                onChange={(event) => {
                  setCreatePassword(event.target.value);
                  clearCreateError('password');
                }}
              />
              <FieldError id="admin-create-password-error" message={createErrors.password} />
            </div> : null}
            <label className="flex items-center gap-2 text-sm text-stone-600">
              <Checkbox
                data-testid="admin-create-admin-checkbox"
                checked={createIsAdmin}
                onCheckedChange={(checked) => setCreateIsAdmin(checked === true)}
              />
              Grant admin rights
            </label>
            <DialogFooter>
              <Button
                type="submit"
                data-testid="admin-create-submit"
                aria-disabled={busy || undefined}
              >
                {busy ? 'Creating…' : createWithPassword ? 'Create user' : 'Send invitation'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
          }
        }}
      >
        <DialogContent className="kb-paper" data-testid="admin-delete-dialog">
          <DialogHeader>
            <DialogTitle>Delete user</DialogTitle>
          </DialogHeader>
          <DialogDescription className="text-sm text-stone-600">
            Delete <span className="font-medium text-stone-800">{deleteTarget?.email}</span>?
            This permanently removes the account and they can no longer sign in.
          </DialogDescription>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              data-testid="admin-delete-cancel"
              disabled={busy}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              data-testid="admin-delete-confirm"
              disabled={busy}
              onClick={performDelete}
            >
              {busy ? 'Deleting…' : 'Delete user'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
