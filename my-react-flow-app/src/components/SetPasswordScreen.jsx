import { useState } from 'react';

import { Button } from './ui/button';
import { Input } from './ui/input';

/**
 * Shared "set a new password from a token" screen (issue #82). Backs both the
 * password-reset (/reset-password) and account-invite (/accept-invite) flows —
 * they differ only in copy and which API they call, passed in via props.
 *
 * The token comes from the link in the email (`?token=…`). When it is missing
 * the form is disabled with an explanatory message.
 */
export function SetPasswordScreen({
  variant = 'reset', // 'reset' | 'invite'
  hasToken = true,
  submitting = false,
  done = false,
  error = '',
  onSubmit,
  onGoToLogin,
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [localError, setLocalError] = useState('');

  const isInvite = variant === 'invite';
  const testId = isInvite ? 'accept-invite-screen' : 'reset-password-screen';
  const title = isInvite ? 'Activate your account' : 'Choose a new password';
  const description = isInvite
    ? 'Set a password to activate your account.'
    : 'Enter a new password for your account.';
  const submitLabel = isInvite ? 'Activate account' : 'Set new password';

  const handleSubmit = async (event) => {
    event.preventDefault();
    setLocalError('');
    if (password.length < 8) {
      setLocalError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setLocalError('Passwords do not match.');
      return;
    }
    if (onSubmit) {
      await onSubmit({ password });
    }
  };

  const shownError = localError || error;

  return (
    <div
      className="min-h-screen bg-[#f3efe8] flex items-center justify-center p-6"
      data-testid={testId}
    >
      <div className="w-full max-w-md rounded-2xl border border-[#ddd5c8] bg-[#f7f3ed] p-8 shadow-xl">
        <div className="mb-6 space-y-2">
          <h1 className="text-2xl font-semibold text-stone-800">{title}</h1>
          <p className="text-sm text-stone-500">{description}</p>
        </div>

        {done ? (
          <div className="space-y-4">
            <div
              data-testid="set-password-success"
              role="status"
              className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700"
            >
              {isInvite
                ? 'Your account is active. You can now sign in.'
                : 'Your password has been updated. You can now sign in.'}
            </div>
            <Button
              type="button"
              data-testid="set-password-go-to-login"
              className="w-full"
              onClick={onGoToLogin}
            >
              Go to sign in
            </Button>
          </div>
        ) : !hasToken ? (
          <div className="space-y-4">
            <div
              data-testid="set-password-missing-token"
              role="alert"
              className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
            >
              This link is missing its token or is no longer valid. Please request a
              new one.
            </div>
            <Button
              type="button"
              variant="outline"
              data-testid="set-password-go-to-login"
              className="w-full"
              onClick={onGoToLogin}
            >
              Back to sign in
            </Button>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={handleSubmit}>
            <div className="space-y-2">
              <label className="text-sm font-medium text-stone-600" htmlFor="set-password-input">
                New password
              </label>
              <Input
                id="set-password-input"
                data-testid="set-password-input"
                type="password"
                autoComplete="new-password"
                className="border-[#d4cdc2] bg-[rgba(247,243,237,0.88)] focus-visible:border-[#b8ad9e] focus-visible:ring-[rgba(107,94,84,0.18)]"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoFocus
              />
            </div>

            <div className="space-y-2">
              <label
                className="text-sm font-medium text-stone-600"
                htmlFor="set-password-confirm-input"
              >
                Confirm password
              </label>
              <Input
                id="set-password-confirm-input"
                data-testid="set-password-confirm-input"
                type="password"
                autoComplete="new-password"
                className="border-[#d4cdc2] bg-[rgba(247,243,237,0.88)] focus-visible:border-[#b8ad9e] focus-visible:ring-[rgba(107,94,84,0.18)]"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
              />
            </div>

            {shownError ? (
              <div
                data-testid="set-password-error-message"
                role="alert"
                className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
              >
                {shownError}
              </div>
            ) : null}

            <Button
              type="submit"
              data-testid="set-password-submit-button"
              className="w-full"
              disabled={submitting}
            >
              {submitting ? 'Saving…' : submitLabel}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
