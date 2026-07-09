import { useEffect, useState } from 'react';

import { Button } from './ui/button';
import { Input } from './ui/input';

export function AuthScreen({
  initialDisplayName = '',
  initialTeamName = '',
  initialSchemaName = '',
  schemaOptions = [],
  submitting = false,
  error = '',
  onSubmit,
}) {
  const [displayName, setDisplayName] = useState(initialDisplayName);
  const [teamName, setTeamName] = useState(initialTeamName);
  const [schemaName, setSchemaName] = useState(initialSchemaName);

  useEffect(() => {
    setDisplayName(initialDisplayName);
  }, [initialDisplayName]);

  useEffect(() => {
    setTeamName(initialTeamName);
  }, [initialTeamName]);

  useEffect(() => {
    setSchemaName(initialSchemaName);
  }, [initialSchemaName]);

  const handleSubmit = async (event) => {
    event.preventDefault();

    if (onSubmit) {
      await onSubmit({ displayName, teamName, schemaName });
    }
  };

  return (
    <div
      className="min-h-screen bg-[#f3efe8] flex items-center justify-center p-6"
      data-testid="auth-screen"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#ddd5c8] bg-[#f7f3ed] p-8 shadow-xl">
        <div className="mb-6 space-y-2">
          <h1 className="text-2xl font-semibold text-stone-800">Open knowledge base</h1>
          <p className="text-sm text-stone-500">
            Choose a display name and knowledge base to start collaborating.
          </p>
        </div>

        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <label className="text-sm font-medium text-stone-600" htmlFor="auth-name-input">
              Display name
            </label>
            <Input
              id="auth-name-input"
              data-testid="auth-name-input"
              className="border-[#d4cdc2] bg-[rgba(247,243,237,0.88)] focus-visible:border-[#b8ad9e] focus-visible:ring-[rgba(107,94,84,0.18)]"
              placeholder="Alice"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium text-stone-600" htmlFor="auth-team-input">
              Knowledge base
            </label>
            <Input
              id="auth-team-input"
              data-testid="auth-team-input"
              className="border-[#d4cdc2] bg-[rgba(247,243,237,0.88)] focus-visible:border-[#b8ad9e] focus-visible:ring-[rgba(107,94,84,0.18)]"
              placeholder="alpha"
              value={teamName}
              onChange={(event) => setTeamName(event.target.value)}
            />
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium text-stone-600" htmlFor="auth-schema-input">
              Schema
            </label>
            <select
              id="auth-schema-input"
              data-testid="auth-schema-input"
              value={schemaName}
              onChange={(event) => setSchemaName(event.target.value)}
              className="flex h-10 w-full rounded-md border border-[#d4cdc2] bg-[rgba(247,243,237,0.88)] px-3 py-2 text-sm text-stone-800 shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-[#b8ad9e] focus-visible:ring-[3px] focus-visible:ring-[rgba(107,94,84,0.18)]"
            >
              <option value="">Use existing knowledge base schema</option>
              {schemaOptions.map((option) => (
                <option key={option.schema_name} value={option.schema_name}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-stone-400">
              Required when creating a new knowledge base. Existing knowledge bases keep their original schema.
            </p>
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
            {submitting ? 'Opening…' : 'Open'}
          </Button>
        </form>
      </div>
    </div>
  );
}
