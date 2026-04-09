import { useEffect, useState } from 'react';

import { Button } from './ui/button';
import { Input } from './ui/input';

export function AuthScreen({
  initialDisplayName = '',
  initialTeamName = '',
  submitting = false,
  error = '',
  onSubmit,
}) {
  const [displayName, setDisplayName] = useState(initialDisplayName);
  const [teamName, setTeamName] = useState(initialTeamName);

  useEffect(() => {
    setDisplayName(initialDisplayName);
  }, [initialDisplayName]);

  useEffect(() => {
    setTeamName(initialTeamName);
  }, [initialTeamName]);

  const handleSubmit = async (event) => {
    event.preventDefault();

    if (onSubmit) {
      await onSubmit({ displayName, teamName });
    }
  };

  return (
    <div
      className="min-h-screen bg-slate-100 flex items-center justify-center p-6"
      data-testid="auth-screen"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-xl">
        <div className="mb-6 space-y-2">
          <h1 className="text-2xl font-semibold text-slate-900">Enter the shared graph</h1>
          <p className="text-sm text-slate-600">
            Use a lightweight display name and a team room to start collaborating.
          </p>
        </div>

        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <label className="text-sm font-medium text-slate-700" htmlFor="auth-name-input">
              Display name
            </label>
            <Input
              id="auth-name-input"
              data-testid="auth-name-input"
              placeholder="Alice"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium text-slate-700" htmlFor="auth-team-input">
              Team
            </label>
            <Input
              id="auth-team-input"
              data-testid="auth-team-input"
              placeholder="alpha"
              value={teamName}
              onChange={(event) => setTeamName(event.target.value)}
            />
          </div>

          {error ? (
            <div
              data-testid="auth-error-message"
              role="alert"
              className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
            >
              {error}
            </div>
          ) : null}

          <Button
            type="submit"
            data-testid="auth-submit-button"
            className="w-full"
            disabled={submitting}
          >
            {submitting ? 'Entering graph…' : 'Enter graph'}
          </Button>
        </form>
      </div>
    </div>
  );
}
