import { useEffect, useState } from 'react';

import { changePassword, listTeams } from '../../utils/apiClient';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

export function AccountPanel({ session }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [status, setStatus] = useState({ busy: false, error: '', success: '' });
  const [teams, setTeams] = useState([]);

  useEffect(() => {
    listTeams()
      .then((data) => setTeams(Array.isArray(data) ? data : []))
      .catch(() => setTeams([]));
  }, []);

  const submit = async (event) => {
    event.preventDefault();
    if (status.busy) return;
    if (!currentPassword) {
      setStatus({ busy: false, error: 'Enter your current password.', success: '' });
      return;
    }
    if (newPassword.length < 8) {
      setStatus({ busy: false, error: 'New password must be at least 8 characters.', success: '' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setStatus({ busy: false, error: 'New passwords do not match.', success: '' });
      return;
    }
    setStatus({ busy: true, error: '', success: '' });
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setStatus({ busy: false, error: '', success: 'Password changed.' });
    } catch (error) {
      setStatus({ busy: false, error: error.message || 'Could not change password.', success: '' });
    }
  };

  return (
    <div className="space-y-6 p-6" data-testid="account-settings">
      <section>
        <h3 className="text-base font-semibold text-stone-800">Profile</h3>
        <p className="mt-2 text-sm font-medium text-stone-700">{session?.name || 'User'}</p>
        <p className="text-sm text-stone-600">{session?.email}</p>
        <span className="mt-3 inline-flex rounded-full bg-stone-200 px-2 py-1 text-xs text-stone-700">
          {session?.isAdmin ? 'Administrator' : 'Member'}
        </span>
      </section>
      <section className="border-t border-stone-300 pt-5">
        <h3 className="text-base font-semibold text-stone-800">Teams</h3>
        {teams.length > 0 ? (
          <ul className="mt-2 space-y-1 text-sm text-stone-600">
            {teams.map((team) => <li key={team.team_id}>{team.name}</li>)}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-stone-600">No team memberships.</p>
        )}
      </section>
      <form noValidate className="space-y-4 border-t border-stone-300 pt-5" onSubmit={submit}>
        <h3 className="text-base font-semibold text-stone-800">Change password</h3>
        <Input
          type="password"
          aria-label="Current password"
          placeholder="Current password"
          value={currentPassword}
          onChange={(event) => setCurrentPassword(event.target.value)}
          required
        />
        <Input
          type="password"
          aria-label="New password"
          placeholder="New password"
          value={newPassword}
          onChange={(event) => setNewPassword(event.target.value)}
          required
        />
        <Input
          type="password"
          aria-label="Confirm new password"
          placeholder="Confirm new password"
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          required
        />
        {status.error ? <p role="alert" className="text-sm text-rose-700">{status.error}</p> : null}
        {status.success ? <p role="status" className="text-sm text-emerald-700">{status.success}</p> : null}
        <Button type="submit" aria-disabled={status.busy || undefined}>
          {status.busy ? 'Changing…' : 'Change password'}
        </Button>
      </form>
    </div>
  );
}