import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, ArrowRight } from 'lucide-react';

import { Button } from './ui/button';
import { Input } from './ui/input';
import { normalizeTeamSlug } from '../utils/teamSlug';

export function TeamSelector() {
  const navigate = useNavigate();
  const [teamName, setTeamName] = useState('');

  const normalizedTeam = useMemo(() => normalizeTeamSlug(teamName), [teamName]);

  const handleSubmit = (event) => {
    event.preventDefault();

    if (!normalizedTeam) {
      return;
    }

    navigate(`/team/${encodeURIComponent(normalizedTeam)}`);
  };

  return (
    <div
      className="min-h-screen bg-[#f3efe8] flex items-center justify-center p-6"
      data-testid="team-selector"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#ddd5c8] bg-[#f7f3ed] p-8 shadow-xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex size-12 items-center justify-center rounded-xl bg-stone-700 text-white">
            <Users className="size-6" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-stone-800">Join a team</h1>
            <p className="text-sm text-stone-500">Open a knowledge base by team slug.</p>
          </div>
        </div>

        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <label className="text-sm font-medium text-stone-600" htmlFor="team-name-input">
              Team name
            </label>
            <Input
              id="team-name-input"
              data-testid="team-name-input"
              className="border-[#d4cdc2] bg-[rgba(247,243,237,0.88)] focus-visible:border-[#b8ad9e] focus-visible:ring-[rgba(107,94,84,0.18)]"
              placeholder="alpha"
              value={teamName}
              onChange={(event) => setTeamName(event.target.value)}
              autoFocus
            />
            <p className="text-xs text-stone-400">
              The team slug becomes the collaboration room path and backend namespace.
            </p>
          </div>

          <Button
            type="submit"
            data-testid="team-join-button"
            className="w-full"
            disabled={!normalizedTeam}
          >
            <span>Join team</span>
            <ArrowRight className="size-4" />
          </Button>
        </form>
      </div>
    </div>
  );
}
