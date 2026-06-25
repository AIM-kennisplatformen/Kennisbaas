import { useState } from 'react';

import { Button } from './ui/button';
import { Input } from './ui/input';

/**
 * "Forgot password" request screen (issue #82, AC-14). Collects an email and
 * asks the backend to send a reset link. To avoid account enumeration the
 * confirmation is shown regardless of whether the email is registered.
 *
 * In development the backend may return the reset link directly (ALLOW_TEST_RESET);
 * `devResetUrl`, when provided, is surfaced so the flow is clickable without a
 * real mailbox. It is never present in production.
 */
export function ForgotPasswordScreen({
  submitting = false,
  submitted = false,
  error = '',
  devResetUrl = '',
  onSubmit,
  onBackToLogin,
}) {
  const [email, setEmail] = useState('');

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (onSubmit) {
      await onSubmit({ email });
    }
  };

  return (
    <div
      className="min-h-screen bg-[#f3efe8] flex items-center justify-center p-6"
      data-testid="forgot-password-screen"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#ddd5c8] bg-[#f7f3ed] p-8 shadow-xl">
        <div className="mb-6 space-y-2">
          <h1 className="text-2xl font-semibold text-stone-800">Reset your password</h1>
          <p className="text-sm text-stone-500">
            Enter your email and we&apos;ll send you a link to choose a new password.
          </p>
        </div>

        {submitted ? (
          <div className="space-y-4">
            <div
              data-testid="forgot-password-confirmation"
              role="status"
              className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700"
            >
              If an account exists for that email, a reset link is on its way. Check
              your inbox and follow the link to set a new password.
            </div>

            {devResetUrl ? (
              <a
                data-testid="forgot-password-dev-link"
                href={devResetUrl}
                className="block break-all rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700"
              >
                Dev only — open reset link: {devResetUrl}
              </a>
            ) : null}

            <Button
              type="button"
              variant="outline"
              data-testid="forgot-password-back-button"
              className="w-full"
              onClick={onBackToLogin}
            >
              Back to sign in
            </Button>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={handleSubmit}>
            <div className="space-y-2">
              <label className="text-sm font-medium text-stone-600" htmlFor="forgot-email-input">
                Email
              </label>
              <Input
                id="forgot-email-input"
                data-testid="forgot-email-input"
                type="email"
                autoComplete="username"
                className="border-[#d4cdc2] bg-[rgba(247,243,237,0.88)] focus-visible:border-[#b8ad9e] focus-visible:ring-[rgba(107,94,84,0.18)]"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoFocus
              />
            </div>

            {error ? (
              <div
                data-testid="forgot-password-error-message"
                role="alert"
                className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
              >
                {error}
              </div>
            ) : null}

            <Button
              type="submit"
              data-testid="forgot-password-submit-button"
              className="w-full"
              disabled={submitting}
            >
              {submitting ? 'Sending…' : 'Send reset link'}
            </Button>

            <div className="text-center">
              <button
                type="button"
                data-testid="forgot-password-back-link"
                className="text-sm text-stone-500 underline-offset-2 hover:text-stone-700 hover:underline"
                onClick={onBackToLogin}
              >
                Back to sign in
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
