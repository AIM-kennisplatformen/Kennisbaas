import { useState } from 'react';

import { Button } from './ui/button';
import { Input } from './ui/input';

/**
 * Email + password login screen (issue #82). This is the real authentication
 * gate that sits in front of the team-entry screen. On success the parent
 * stores the user identity token and proceeds to team selection.
 */
export function LoginScreen({
  submitting = false,
  error = '',
  onSubmit,
  onForgotPassword,
  devUsers = [],
  devUsersLoading = false,
  onDevLogin,
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Render immediately while availability is checked so backend latency does
  // not make the login form jump several seconds after first paint.
  const showDevLogin = import.meta.env.DEV
    && (devUsersLoading || devUsers.length > 0)
    && Boolean(onDevLogin);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (onSubmit) {
      await onSubmit({ email, password });
    }
  };

  const handleDevSelect = async (event) => {
    const userId = event.target.value;
    if (userId && onDevLogin) {
      await onDevLogin(userId);
    }
  };

  return (
    <div
      className="min-h-screen bg-[#f3efe8] flex items-center justify-center p-6"
      data-testid="login-screen"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#ddd5c8] bg-[#f7f3ed] p-8 shadow-xl">
        <div className="mb-6 space-y-2">
          <h1 className="text-2xl font-semibold text-stone-800">Sign in</h1>
          <p className="text-sm text-stone-500">
            Enter your email and password to access the knowledge base.
          </p>
        </div>

        {showDevLogin ? (
          <div
            className="mb-6 space-y-2 rounded-lg border border-dashed border-amber-300 bg-amber-50/60 p-3"
            data-testid="dev-login-panel"
          >
            <label
              className="text-xs font-semibold uppercase tracking-wide text-amber-700"
              htmlFor="dev-login-select"
            >
              Dev login — log in as
            </label>
            <select
              id="dev-login-select"
              data-testid="dev-login-select"
              className="w-full rounded-md border border-amber-300 bg-white px-3 py-2 text-sm text-stone-700 focus:outline-none focus:ring-2 focus:ring-amber-300 disabled:opacity-60"
              defaultValue=""
              disabled={submitting || devUsersLoading}
              onChange={handleDevSelect}
            >
              <option value="" disabled>
                {devUsersLoading ? 'Loading users…' : 'Select a user…'}
              </option>
              {devUsers.map((user) => (
                <option key={user.user_id} value={user.user_id}>
                  {user.name} ({user.email}){user.is_admin ? ' — admin' : ''}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-amber-700/80">
              Development only. Logs in without a password.
            </p>
          </div>
        ) : null}

        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <label className="text-sm font-medium text-stone-600" htmlFor="login-email-input">
              Email
            </label>
            <Input
              id="login-email-input"
              data-testid="login-email-input"
              type="email"
              autoComplete="username"
              className="border-[#d4cdc2] bg-[rgba(247,243,237,0.88)] focus-visible:border-[#b8ad9e] focus-visible:ring-[rgba(107,94,84,0.18)]"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium text-stone-600" htmlFor="login-password-input">
              Password
            </label>
            <Input
              id="login-password-input"
              data-testid="login-password-input"
              type="password"
              autoComplete="current-password"
              className="border-[#d4cdc2] bg-[rgba(247,243,237,0.88)] focus-visible:border-[#b8ad9e] focus-visible:ring-[rgba(107,94,84,0.18)]"
              placeholder="••••••••"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>

          {error ? (
            <div
              data-testid="login-error-message"
              role="alert"
              className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
            >
              {error}
            </div>
          ) : null}

          <Button
            type="submit"
            data-testid="login-submit-button"
            className="w-full"
            disabled={submitting}
          >
            {submitting ? 'Signing in…' : 'Sign in'}
          </Button>

          {onForgotPassword ? (
            <div className="text-center">
              <button
                type="button"
                data-testid="login-forgot-password-link"
                className="text-sm text-stone-500 underline-offset-2 hover:text-stone-700 hover:underline"
                onClick={onForgotPassword}
              >
                Forgot your password?
              </button>
            </div>
          ) : null}
        </form>
      </div>
    </div>
  );
}
