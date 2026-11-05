import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useStore } from 'jotai';
import { YjsContext } from '../contexts/YjsContext';
import { BookOpen, LogOut, RotateCcw, Settings, Shield, Users } from 'lucide-react';

import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Hint } from './Hint';
import { listMyKnowledgebaseAccess } from '../utils/apiClient';
import { enterKnowledgebase } from '../utils/kbEntry';
import { getStoredUserSession } from '../utils/authSession';
import {
  getCachedKnowledgebaseAccess,
  setCachedKnowledgebaseAccess,
} from '../utils/knowledgebaseAccessCache';

// The presence region shows at most 8 avatars total. The current user always
// takes one slot, so up to 7 "others" are shown before the +N overflow badge.
const MAX_VISIBLE_OTHERS = 7;

// Issue #102: the current user's own avatar is emphasized well beyond the
// 21px remote-avatar size (unchanged below) so it reads as "you" at a glance.
// 42px sits in the middle of the requested 40-44px range and is exactly
// double the remote size, which keeps the two roles visually unambiguous
// without the self avatar dwarfing the rest of the identity panel.
const SELF_AVATAR_SIZE = 42;
const REMOTE_AVATAR_SIZE = 21;
// The self avatar must project above/below the presence bar without making
// the bar itself taller (the bar's height is driven by its flex children's
// normal flow contribution). A symmetric negative vertical margin shrinks
// the avatar's *layout* contribution back down to REMOTE_AVATAR_SIZE (its
// painted box still renders at the full SELF_AVATAR_SIZE and stays a normal
// DOM child of the clickable button, so clicks/focus on the overhanging
// edges still work via event bubbling) while the visible circle pokes out
// symmetrically top and bottom.
const SELF_AVATAR_OVERHANG_PX = (SELF_AVATAR_SIZE - REMOTE_AVATAR_SIZE) / 2;
// Stronger, two-layer drop shadow — a materially larger blur/spread and
// higher opacity than the shared `shadow-sm` remote avatars keep, so the
// self avatar visibly "lifts" off the panel. Set via inline style (not a
// Tailwind class) so it deterministically overrides `shadow-sm` regardless
// of Tailwind's generated class order.
const SELF_AVATAR_SHADOW = '0 8px 20px rgba(15, 23, 42, 0.35), 0 3px 6px rgba(15, 23, 42, 0.25)';

function getAvatarInitials(name) {
  // Match the historical presence-avatar initials: first two non-space chars,
  // original case (tests assert e.g. "Al" for "Alice").
  const compact = (name || '').trim().replace(/\s+/g, '');
  return compact.slice(0, 2) || '?';
}

function Avatar({
  name,
  color,
  size = 32,
  ring = true,
  testId = 'presence-avatar',
  className = '',
  style,
}) {
  return (
    <div
      data-testid={testId}
      data-username={name}
      data-color={color}
      aria-label={name}
      className={[
        'flex items-center justify-center rounded-full text-xs font-semibold text-white shadow-sm',
        ring ? 'border-2 border-white' : '',
        className,
      ].join(' ').trim()}
      style={{ width: size, height: size, backgroundColor: color || '#64748b', ...style }}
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
 *
 * Caching (issue #98): `Popover` only mounts this while open, so without a
 * cache every open re-shows "Loading…" even right after a successful load.
 * The last successful `/my-access` response is cached (scoped to the signed-in
 * user, see `knowledgebaseAccessCache.js`) and used as the *initial* render —
 * a background refresh always starts alongside it. A successful refresh
 * replaces the displayed content in place (no popover flicker/close); a
 * failed refresh keeps the cached content visible and surfaces a small
 * non-blocking `identity-switch-refresh-error` notice instead of replacing the
 * list with a hard error (that hard-error state is reserved for the
 * no-cache-yet case).
 */
function SwitchList({ currentKbSlug, currentTeamId, onEnter }) {
  const store = useStore();
  const collaboration = useContext(YjsContext);
  const userId = useMemo(() => getStoredUserSession()?.userId || '', []);
  const [groups, setGroups] = useState(() => getCachedKnowledgebaseAccess(userId) || []);
  const hasCachedData = useMemo(
    () => getCachedKnowledgebaseAccess(userId) != null,
    [userId],
  );
  // Only the no-cache-yet path shows the blocking "Loading…" state (AC: a
  // stable loading state on first use that doesn't shift the trigger).
  const [loading, setLoading] = useState(!hasCachedData);
  const [error, setError] = useState('');
  // Non-blocking: set when a background refresh fails while cached content is
  // already on screen (AC: a failed refresh keeps cached choices usable).
  const [refreshError, setRefreshError] = useState('');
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
    // Always refresh in the background on open, even when cached data was
    // already rendered, so assignment and knowledgebase changes are picked up.
    (async () => {
      try {
        const data = await listMyKnowledgebaseAccess();
        if (cancelled) {
          return;
        }
        const nextGroups = Array.isArray(data) ? data : [];
        setCachedKnowledgebaseAccess(userId, nextGroups);
        setGroups(nextGroups);
        setError('');
        setRefreshError('');
      } catch (err) {
        if (cancelled) {
          return;
        }
        const message = err.message || 'Could not load your knowledgebases.';
        // Cached content already on screen → non-blocking refresh error.
        // Otherwise this is the only load attempt → hard error state.
        if (getCachedKnowledgebaseAccess(userId) != null) {
          setRefreshError(message);
        } else {
          setError(message);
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
  }, [userId]);

  const choose = useCallback(
    async (group, kb) => {
      setBusy(true);
      setError('');
      try {
        await enterKnowledgebase({
          store,
          beforeEnter: kb.slug !== currentKbSlug && collaboration
            ? collaboration.confirmPendingChanges
            : undefined,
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
    [collaboration, currentKbSlug, onEnter, store],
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
    <div data-testid="identity-switch-list" className="max-h-80 overflow-y-auto">
      {refreshError ? (
        <p data-testid="identity-switch-refresh-error" className="px-2 pb-2 text-xs text-amber-600">
          Could not refresh your knowledgebases. Showing the last known list.
        </p>
      ) : null}
      <table aria-label="Knowledge base and team choices" className="w-full table-fixed border-separate border-spacing-0">
        <thead>
          <tr className="border-b border-slate-200">
            <th scope="col" className="w-1/2 px-2 pb-1.5 text-left text-[8px] font-medium uppercase tracking-wide text-slate-400">
              Knowledge base
            </th>
            <th scope="col" className="w-1/2 px-2 pb-1.5 text-left text-[8px] font-medium uppercase tracking-wide text-slate-400">
              Team
            </th>
          </tr>
        </thead>
        {knowledgebaseGroups.map(({ kb, teams }) => (
          <tbody key={kb.kb_id || kb.slug} data-testid={`identity-switch-kb-group-${kb.slug}`}>
            {teams.map((team) => {
              const isCurrent = kb.slug === currentKbSlug
                && (team.admin_context ? !currentTeamId : team.team_id === currentTeamId);
              const rowLabel = isCurrent
                ? `Current selection: ${kb.name}, ${team.team_name}`
                : `${kb.name}, ${team.team_name}`;
              return (
                <tr key={`${team.team_id}:${kb.kb_id}`} aria-label={rowLabel}>
                  <td colSpan={2} className="p-0">
                    <button
                      type="button"
                      data-testid={`identity-switch-option-${team.team_id}-${kb.slug}`}
                      disabled={busy}
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={() => choose(team, kb)}
                      className={[
                        'grid w-full grid-cols-2 items-center rounded-md px-2 py-1.5 text-left',
                        'hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 disabled:opacity-60',
                        isCurrent ? 'bg-slate-100' : '',
                      ].join(' ').trim()}
                    >
                      <span data-testid="identity-switch-option-kb" className="truncate pr-2 text-[11px] font-semibold text-slate-800">
                        {kb.name}
                      </span>
                      <span data-testid="identity-switch-option-team" className="truncate px-2 text-[11px] font-semibold text-slate-800">
                        {team.team_name}
                      </span>
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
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
      {/* Sections 1 & 2 share a single switcher popover AND a single combined
          hover/focus highlight (issue #98): the knowledge-base half and the
          team half read as one control, so hovering or keyboard-focusing
          either half highlights the whole trigger, not just that half. This
          uses Tailwind's `group`/`group-focus-within` on the shared wrapper
          rather than per-button `hover:`/`focus:`, and the highlight itself
          (`slate-200`, plus a ring on focus for visible-focus compliance) is
          intentionally stronger than the old individual `hover:bg-slate-50`.
          Each button keeps its own `aria-label` so assistive tech still
          announces two distinct, individually-named controls that happen to
          open the same popover. */}
      <Popover open={switchOpen} onOpenChange={setSwitchOpen}>
        <div
          data-testid="identity-kb-switch-trigger"
          className="flex items-stretch rounded-l-lg transition-colors duration-150 hover:bg-slate-200 focus-within:bg-slate-200 focus-within:ring-2 focus-within:ring-inset focus-within:ring-slate-400"
        >
          <Hint label={kbName || 'No knowledge base'} detail="Switch knowledge base or team" side="bottom" sideOffset={8}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="identity-kb-name"
              data-legacy-testid="team-badge"
              aria-label={`Knowledge base: ${kbName || 'none selected'}. Open knowledge base and team switcher.`}
              className="flex flex-col items-start gap-px rounded-l-lg px-2.5 py-1.5 text-left outline-none"
            >
              <span className="text-[8px] font-medium uppercase tracking-wide text-slate-400">
                Knowledge base
              </span>
              <span data-testid="team-badge" className="max-w-[10.5rem] truncate text-[11px] font-semibold text-slate-800">
                {kbName || '—'}
              </span>
            </button>
          </PopoverTrigger>
          </Hint>
          <Hint label={teamName || 'No team'} detail="Switch knowledge base or team" side="bottom" sideOffset={8}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="identity-team-name"
              aria-label={`Team: ${teamName || 'none selected'}. Open knowledge base and team switcher.`}
              className="flex flex-col items-start gap-px px-2.5 py-1.5 text-left outline-none"
            >
              <span className="text-[8px] font-medium uppercase tracking-wide text-slate-400">
                Team
              </span>
              <span className="max-w-[9rem] truncate text-[11px] font-semibold text-slate-800">
                {teamName || '—'}
              </span>
            </button>
          </PopoverTrigger>
          </Hint>
        </div>
        <PopoverContent
          align="end"
          sideOffset={10}
          className="w-96 max-w-[calc(100vw-2rem)] p-2"
          data-testid="identity-switch-popover"
        >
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
        {/* Section 3: your avatar → logout popover (with a hover tooltip).
            Issue #102: the self avatar is emphasized (42px vs. 21px for
            remote avatars) so "you" is unmistakable at a glance. Its own
            negative vertical margin (see SELF_AVATAR_OVERHANG_PX) cancels
            the extra height back down to the same layout contribution as a
            21px avatar, so it visually pokes out above/below the bar without
            growing the bar's own height or clipping (the bar/panel/button
            chain has no `overflow-hidden` in this tree). The button itself
            keeps its full click/hit area and focusability — only the inner
            avatar circle is enlarged and offset. */}
        <Popover open={logoutOpen} onOpenChange={setLogoutOpen}>
          <Hint label={currentUser?.name || username} detail="Account menu" side="bottom" sideOffset={8}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  data-testid="identity-self"
                  aria-label={`Account menu for ${currentUser?.name || username}`}
                  className={[
                    'flex items-center justify-center px-2.5 py-1.5 hover:bg-slate-50',
                    hasOthers ? '' : 'rounded-r-lg',
                  ].join(' ').trim()}
                >
                  <Avatar
                    name={currentUser?.name || username}
                    color={currentUser?.color}
                    size={SELF_AVATAR_SIZE}
                    testId="presence-avatar"
                    style={{
                      marginTop: -SELF_AVATAR_OVERHANG_PX,
                      marginBottom: -SELF_AVATAR_OVERHANG_PX,
                      boxShadow: SELF_AVATAR_SHADOW,
                    }}
                  />
                </button>
              </PopoverTrigger>
          </Hint>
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
            role="group"
            aria-label={`Also here: ${otherUsers.map((user) => user.name).join(', ')}`}
            className="flex items-center rounded-r-lg px-2.5 py-1.5"
          >
            <div className="flex items-center -space-x-1.5">
              {visibleOthers.map((user) => (
                <Hint key={user.id} label={user.name} side="bottom" sideOffset={8} pointerOnly>
                  <div>
                    <Avatar
                      name={user.name}
                      color={user.color}
                      size={REMOTE_AVATAR_SIZE}
                      testId="presence-avatar"
                    />
                  </div>
                </Hint>
              ))}
              {overflow > 0 && (
                <Hint
                  label={`Also here: ${otherUsers.slice(MAX_VISIBLE_OTHERS).map((user) => user.name).join(', ')}`}
                  side="bottom"
                  sideOffset={8}
                  pointerOnly
                >
                <div
                  data-testid="presence-overflow"
                  role="img"
                  aria-label={`${overflow} more: ${otherUsers.slice(MAX_VISIBLE_OTHERS).map((user) => user.name).join(', ')}`}
                  className="flex size-[21px] items-center justify-center rounded-full border-2 border-white bg-slate-700 text-[9px] font-semibold text-white shadow-sm"
                >
                  +{overflow}
                </div>
                </Hint>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
