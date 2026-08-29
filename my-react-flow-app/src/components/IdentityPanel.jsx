import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, LogOut, RotateCcw, Settings, Shield, Users } from 'lucide-react';

import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';
import { listMyKnowledgebaseAccess } from '../utils/apiClient';
import { enterKnowledgebase } from '../utils/kbEntry';

// The presence region shows at most 8 avatars total. The current user always
// takes one slot, so up to 7 "others" are shown before the +N overflow badge.
const MAX_VISIBLE_OTHERS = 7;

function getAvatarInitials(name) {
  // Match the historical presence-avatar initials: first two non-space chars,
  // original case (tests assert e.g. "Al" for "Alice").
  const compact = (name || '').trim().replace(/\s+/g, '');
  return compact.slice(0, 2) || '?';
}

function Avatar({ name, color, size = 32, ring = true, testId = 'presence-avatar' }) {
  return (
    <div
      data-testid={testId}
      data-username={name}
      data-color={color}
      aria-label={name}
      title={name}
      className={[
        'flex items-center justify-center rounded-full text-xs font-semibold text-white shadow-sm',
        ring ? 'border-2 border-white' : '',
      ].join(' ').trim()}
      style={{ width: size, height: size, backgroundColor: color || '#64748b' }}
    >
      {getAvatarInitials(name)}
    </div>
  );
}

/**
 * The grouped knowledgebase/team switcher shown inside the KB/team popover.
 * Knowledgebases are the primary groups, with each available team shown as an
 * entry choice below. Selecting a row re-enters that (team, KB) pair and calls
 * `onEnter`.
 */
function SwitchList({ currentKbSlug, currentTeamId, onEnter }) {
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const knowledgebaseGroups = useMemo(() => {
    const byKnowledgebase = new Map();
    for (const team of groups) {
      for (const kb of team.knowledgebases || []) {
        const key = kb.kb_id || kb.slug;
        if (!byKnowledgebase.has(key)) {
          byKnowledgebase.set(key, { kb, teams: [] });
        }
        byKnowledgebase.get(key).teams.push(team);
      }
    }
    return Array.from(byKnowledgebase.values());
  }, [groups]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await listMyKnowledgebaseAccess();
        if (!cancelled) {
          setGroups(Array.isArray(data) ? data : []);
          setError('');
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Could not load your knowledgebases.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const choose = useCallback(
    async (group, kb) => {
      setBusy(true);
      setError('');
      try {
        await enterKnowledgebase({
          kbSlug: kb.slug,
          kbName: kb.name,
          schemaName: kb.schema_name,
          teamId: group.admin_context ? undefined : group.team_id,
          teamName: group.team_name,
          adminContext: group.admin_context === true,
        });
        await onEnter?.(kb.slug);
      } catch (err) {
        setError(err.message || 'Could not open the knowledgebase.');
        setBusy(false);
      }
    },
    [onEnter],
  );

  if (loading) {
    return <p data-testid="identity-switch-loading" className="text-sm text-slate-500">Loading…</p>;
  }

  if (error) {
    return <p data-testid="identity-switch-error" className="text-sm text-rose-600">{error}</p>;
  }

  if (knowledgebaseGroups.length === 0) {
    return (
      <p data-testid="identity-switch-empty" className="text-sm text-slate-500">
        You don’t have access to any other knowledgebases.
      </p>
    );
  }

  return (
    <div data-testid="identity-switch-list" className="flex max-h-80 flex-col gap-3 overflow-y-auto">
      {knowledgebaseGroups.map(({ kb, teams }) => (
        <section key={kb.kb_id || kb.slug} data-testid={`identity-switch-kb-group-${kb.slug}`}>
          <div className="mb-1 flex items-baseline justify-between gap-2 px-2">
            <h3 className="truncate text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              {kb.name}
            </h3>
            <span className="shrink-0 text-[10px] text-slate-400">{kb.schema_name}</span>
          </div>
          <ul className="m-0 list-none p-0">
            {teams.map((team) => {
              const isCurrent = kb.slug === currentKbSlug && team.team_id === currentTeamId;
              return (
                <li key={`${team.team_id}:${kb.kb_id}`}>
                  <button
                    type="button"
                    data-testid={`identity-switch-option-${team.team_id}-${kb.slug}`}
                    disabled={busy}
                    onClick={() => choose(team, kb)}
                    className={[
                      'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm',
                      'hover:bg-slate-100 disabled:opacity-60',
                      isCurrent ? 'bg-slate-100 font-semibold' : '',
                    ].join(' ').trim()}
                  >
                    <span className="truncate">{team.team_name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * Integrated identity panel for the graph editor's top-right corner. Four
 * sections, each with a small muted label:
 *   1. Knowledge base name  ┐ both open the KB/team switcher popover
 *   2. Team name            ┘
 *   3. Your avatar          → opens the logout popover
 *   4. Other users' avatars → live presence
 *
 * Testids: identity-panel, identity-kb-name, identity-team-name,
 * identity-self-avatar, identity-others, identity-switch-* , identity-logout-button.
 */
export function IdentityPanel({
  kbName,
  teamName,
  currentKbSlug,
  currentTeamId,
  username,
  currentUser,
  otherUsers = [],
  onEnter,
  onManage,
  isAdmin = false,
  onLogout,
  deleteConfirmSkipped = false,
  onReenableDeleteConfirm,
}) {
  const [switchOpen, setSwitchOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);

  const visibleOthers = otherUsers.slice(0, MAX_VISIBLE_OTHERS);
  const overflow = Math.max(otherUsers.length - MAX_VISIBLE_OTHERS, 0);

  const handleEnter = useCallback(
    async (kbSlug) => {
      setSwitchOpen(false);
      await onEnter?.(kbSlug);
    },
    [onEnter],
  );

  const hasOthers = visibleOthers.length > 0;

  return (
    <div
      data-testid="identity-panel"
      className="flex items-stretch gap-0 rounded-lg border border-slate-300 bg-white/95 shadow-lg backdrop-blur-sm"
      style={{ pointerEvents: 'auto' }}
    >
      {/* Sections 1 & 2 share a single switcher popover. */}
      <Popover open={switchOpen} onOpenChange={setSwitchOpen}>
        <div className="flex items-stretch">
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="identity-kb-name"
              data-legacy-testid="team-badge"
              className="flex flex-col items-start gap-px rounded-l-lg px-2.5 py-1.5 text-left hover:bg-slate-50"
            >
              <span className="text-[8px] font-medium uppercase tracking-wide text-slate-400">
                Knowledge base
              </span>
              <span data-testid="team-badge" className="max-w-[10.5rem] truncate text-[11px] font-semibold text-slate-800">
                {kbName || '—'}
              </span>
            </button>
          </PopoverTrigger>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="identity-team-name"
              className="flex flex-col items-start gap-px px-2.5 py-1.5 text-left hover:bg-slate-50"
            >
              <span className="text-[8px] font-medium uppercase tracking-wide text-slate-400">
                Team
              </span>
              <span className="max-w-[9rem] truncate text-[11px] font-semibold text-slate-800">
                {teamName || '—'}
              </span>
            </button>
          </PopoverTrigger>
        </div>
        <PopoverContent align="end" sideOffset={10} className="w-80" data-testid="identity-switch-popover">
          <div className="mb-2 text-sm font-semibold text-slate-800">Switch knowledge base</div>
          <SwitchList
            currentKbSlug={currentKbSlug}
            currentTeamId={currentTeamId}
            onEnter={handleEnter}
          />
        </PopoverContent>
      </Popover>

      {/* Sections 3 & 4 form the live presence region (you + others). No labels
          here — the avatars are centered vertically. The `presence-bar` testid
          is preserved so existing presence coverage keeps working; each avatar
          carries `presence-avatar` + data-username/color. The "others" section
          is hidden entirely when the user is alone. */}
      <div data-testid="presence-bar" className="flex items-stretch">
        {/* Section 3: your avatar → logout popover (with a hover tooltip). */}
        <Popover open={logoutOpen} onOpenChange={setLogoutOpen}>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  data-testid="identity-self"
                  className={[
                    'flex items-center justify-center px-2.5 py-1.5 hover:bg-slate-50',
                    hasOthers ? '' : 'rounded-r-lg',
                  ].join(' ').trim()}
                >
                  <Avatar
                    name={currentUser?.name || username}
                    color={currentUser?.color}
                    size={21}
                    testId="presence-avatar"
                  />
                </button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={8}>
              {currentUser?.name || username}
            </TooltipContent>
          </Tooltip>
          <PopoverContent align="end" sideOffset={10} className="w-56 p-1" data-testid="identity-logout-popover">
            <button
              type="button"
              data-testid="identity-manage-teams"
              onClick={() => {
                setLogoutOpen(false);
                onManage?.('teams');
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-100"
            >
              <Users className="size-4" />
              <span>Teams</span>
            </button>
            {isAdmin ? (
              <>
                <button
                  type="button"
                  data-testid="identity-manage-knowledgebases"
                  onClick={() => {
                    setLogoutOpen(false);
                    onManage?.('knowledgebases');
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-100"
                >
                  <BookOpen className="size-4" />
                  <span>Knowledge bases</span>
                </button>
                <button
                  type="button"
                  data-testid="identity-manage-users"
                  onClick={() => {
                    setLogoutOpen(false);
                    onManage?.('users');
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-100"
                >
                  <Shield className="size-4" />
                  <span>Users</span>
                </button>
              </>
            ) : null}
            <button
              type="button"
              data-testid="identity-manage-account"
              onClick={() => {
                setLogoutOpen(false);
                onManage?.('account');
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-100"
            >
              <Settings className="size-4" />
              <span>Account settings</span>
            </button>
            {deleteConfirmSkipped && (
              <button
                type="button"
                data-testid="reenable-delete-confirm-button"
                onClick={() => {
                  setLogoutOpen(false);
                  onReenableDeleteConfirm?.();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-100"
              >
                <RotateCcw className="size-4" />
                <span>Re-enable delete confirmation</span>
              </button>
            )}
            <button
              type="button"
              data-testid="identity-logout-button"
              onClick={() => {
                setLogoutOpen(false);
                onLogout?.();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-rose-600 hover:bg-rose-50"
            >
              <LogOut className="size-4" />
              <span>Log out</span>
            </button>
          </PopoverContent>
        </Popover>

        {/* Section 4: other connected users — only rendered when present. */}
        {hasOthers && (
          <div
            data-testid="identity-others"
            className="flex items-center rounded-r-lg px-2.5 py-1.5"
          >
            <div className="flex items-center -space-x-1.5">
              {visibleOthers.map((user) => (
                <Tooltip key={user.id}>
                  <TooltipTrigger asChild>
                    <div>
                      <Avatar
                        name={user.name}
                        color={user.color}
                        size={21}
                        testId="presence-avatar"
                      />
                    </div>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={8}>
                    {user.name}
                  </TooltipContent>
                </Tooltip>
              ))}
              {overflow > 0 && (
                <div
                  data-testid="presence-overflow"
                  className="flex size-[21px] items-center justify-center rounded-full border-2 border-white bg-slate-700 text-[9px] font-semibold text-white shadow-sm"
                >
                  +{overflow}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
