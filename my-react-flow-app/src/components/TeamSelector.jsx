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
      className="min-h-screen bg-slate-100 flex items-center justify-center p-6"
      data-testid="team-selector"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex size-12 items-center justify-center rounded-xl bg-slate-900 text-white">
            <Users className="size-6" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Join a team</h1>
            <p className="text-sm text-slate-600">Open a collaborative knowledge graph room by team slug.</p>
          </div>
        </div>

        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <label className="text-sm font-medium text-slate-700" htmlFor="team-name-input">
              Team name
            </label>
            <Input
              id="team-name-input"
              data-testid="team-name-input"
              placeholder="alpha"
              value={teamName}
              onChange={(event) => setTeamName(event.target.value)}
              autoFocus
            />
            <p className="text-xs text-slate-500">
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
