import { useState } from 'react';

import { Button } from './ui/button';
import { Input } from './ui/input';

/**
 * Team-invitation acceptance screen (issue #43), reached from the link in the
 * invitation email (`/accept-invitation?token=…`). Accepting joins the team.
 *
 * The invitee may not have an account yet (AC-5): in that case they set a
 * password here and the backend creates the account on acceptance. When they
 * already have an account, the password fields are optional and ignored. To
 * keep the UI simple (the front-end can't introspect the token), the password
 * is always offered but only *required* if the backend rejects the password-
 * less attempt — so we submit without a password first and, if that fails with
 * a "password required" signal, prompt for one.
 *
 * Testids: accept-invitation-screen, accept-invitation-password-input,
 * accept-invitation-confirm-input, accept-invitation-submit,
 * accept-invitation-error, accept-invitation-success,
 * accept-invitation-go-to-login, accept-invitation-missing-token.
 */
export function AcceptInvitationScreen({
  hasToken = true,
  submitting = false,
  done = false,
  needsPassword = false,
  error = '',
  preview = null,
  onSubmit,
  onGoToLogin,
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [localError, setLocalError] = useState('');

  const handleSubmit = async (event) => {
    event.preventDefault();
    setLocalError('');
    if (needsPassword) {
      if (password.length < 8) {
        setLocalError('Password must be at least 8 characters.');
        return;
      }
      if (!preview?.account_exists && password !== confirm) {
        setLocalError('Passwords do not match.');
        return;
      }
    }
    if (onSubmit) {
      await onSubmit({ password: needsPassword ? password : undefined });
    }
  };

  const shownError = localError || error;

  return (
    <div
      className="min-h-screen bg-[#f3efe8] flex items-center justify-center p-6"
      data-testid="accept-invitation-screen"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#ddd5c8] bg-[#f7f3ed] p-8 shadow-xl">
        <div className="mb-6 space-y-2">
          <h1 className="text-2xl font-semibold text-stone-800">Join the team</h1>
          <p className="text-sm text-stone-500">
            {needsPassword
              ? preview?.account_exists
                ? 'Enter your account password to confirm this invitation.'
                : 'Set a password to create your account and join the team.'
              : 'Accept your invitation to start collaborating.'}
          </p>
          {preview ? (
            <div className="rounded-md border border-stone-300 bg-white/50 px-3 py-2 text-sm text-stone-700">
              <div className="font-medium">{preview.team_name}</div>
              <div className="text-stone-500">Invited as {preview.email}</div>
              {preview.inviter_name ? <div className="text-stone-500">Invited by {preview.inviter_name}</div> : null}
            </div>
          ) : null}
        </div>

        {!hasToken ? (
          <div
            data-testid="accept-invitation-missing-token"
            role="alert"
            className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700"
          >
            This invitation link is missing or invalid. Ask the team to send a new one.
          </div>
        ) : done ? (
          <div className="space-y-4">
            <div
              data-testid="accept-invitation-success"
              role="status"
              className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700"
            >
              You&rsquo;ve joined the team. You can now sign in.
            </div>
            <Button
              type="button"
              data-testid="accept-invitation-go-to-login"
              className="w-full"
              onClick={onGoToLogin}
            >
              Go to sign in
            </Button>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={handleSubmit}>
            {needsPassword ? (
              <>
                <div className="space-y-2">
                  <label
                    className="text-sm font-medium text-stone-600"
                    htmlFor="accept-invitation-password-input"
                  >
                    {preview?.account_exists ? 'Account password' : 'Password'}
                  </label>
                  <Input
                    id="accept-invitation-password-input"
                    data-testid="accept-invitation-password-input"
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </div>
                {!preview?.account_exists ? <div className="space-y-2">
                  <label
                    className="text-sm font-medium text-stone-600"
                    htmlFor="accept-invitation-confirm-input"
                  >
                    Confirm password
                  </label>
                  <Input
                    id="accept-invitation-confirm-input"
                    data-testid="accept-invitation-confirm-input"
                    type="password"
                    value={confirm}
                    onChange={(event) => setConfirm(event.target.value)}
                  />
                </div> : null}
              </>
            ) : null}

            {shownError ? (
              <div
                data-testid="accept-invitation-error"
                role="alert"
                className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
              >
                {shownError}
              </div>
            ) : null}

            <Button
              type="submit"
              data-testid="accept-invitation-submit"
              className="w-full"
              disabled={submitting}
            >
              {submitting ? 'Joining…' : 'Accept invitation'}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
