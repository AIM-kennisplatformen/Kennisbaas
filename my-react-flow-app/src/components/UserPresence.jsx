import { useEffect, useMemo, useRef, useState } from 'react';
import { useYjs } from '../contexts/YjsContext';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';
import { COLLABORATOR_COLORS } from '../utils/collaboratorColors';

const MAX_VISIBLE_AVATARS = 8;
const EXIT_ANIMATION_MS = 250;

function getUserKey(user) {
  return String(user?.clientId ?? user?.name ?? 'unknown-user');
}

function getAvatarInitials(name) {
  const compactName = name.trim().replace(/\s+/g, '');
  return compactName.slice(0, 2) || '?';
}

function normalizeUser(user, index) {
  const name = typeof user?.name === 'string' ? user.name.trim() : '';

  if (!name) {
    return null;
  }

  return {
    id: getUserKey(user),
    name,
    color: user.color || COLLABORATOR_COLORS[index % COLLABORATOR_COLORS.length],
    isExiting: false,
  };
}

export function UserPresence() {
  const { users = [] } = useYjs();
  const removalTimeoutsRef = useRef(new Map());
  const [displayUsers, setDisplayUsers] = useState([]);

  const activeUsers = useMemo(
    () => users
      .map((user, index) => normalizeUser(user, index))
      .filter(Boolean)
      .sort((firstUser, secondUser) => firstUser.name.localeCompare(secondUser.name)),
    [users],
  );

  useEffect(() => {
    setDisplayUsers((currentUsers) => {
      const nextUsers = new Map(currentUsers.map((user) => [user.id, user]));
      const activeUserIds = new Set();

      activeUsers.forEach((user) => {
        activeUserIds.add(user.id);

        const existingTimeout = removalTimeoutsRef.current.get(user.id);
        if (existingTimeout) {
          window.clearTimeout(existingTimeout);
          removalTimeoutsRef.current.delete(user.id);
        }

        const existingUser = nextUsers.get(user.id);
        nextUsers.set(
          user.id,
          existingUser ? { ...existingUser, ...user, isExiting: false } : user,
        );
      });

      nextUsers.forEach((user, id) => {
        if (activeUserIds.has(id) || user.isExiting) {
          return;
        }

        nextUsers.set(id, { ...user, isExiting: true });

        const timeoutId = window.setTimeout(() => {
          setDisplayUsers((renderedUsers) => renderedUsers.filter((renderedUser) => renderedUser.id !== id));
          removalTimeoutsRef.current.delete(id);
        }, EXIT_ANIMATION_MS);

        removalTimeoutsRef.current.set(id, timeoutId);
      });

      return Array.from(nextUsers.values()).sort((firstUser, secondUser) => {
        if (firstUser.isExiting !== secondUser.isExiting) {
          return firstUser.isExiting ? 1 : -1;
        }

        return firstUser.name.localeCompare(secondUser.name);
      });
    });
  }, [activeUsers]);

  useEffect(() => {
    const removalTimeouts = removalTimeoutsRef.current;

    return () => {
      removalTimeouts.forEach((timeoutId) => window.clearTimeout(timeoutId));
      removalTimeouts.clear();
    };
  }, []);

  if (displayUsers.length === 0) {
    return null;
  }

  const visibleUsers = displayUsers.slice(0, MAX_VISIBLE_AVATARS);
  const overflowCount = Math.max(activeUsers.length - MAX_VISIBLE_AVATARS, 0);

  return (
    <div
      data-testid="presence-bar"
      className="flex shrink-0 items-center rounded-full border border-slate-200 bg-white/90 px-3 py-2 shadow-lg backdrop-blur-sm"
      style={{ pointerEvents: 'auto' }}
    >
      <div className="flex items-center -space-x-2">
        {visibleUsers.map((user) => (
          <Tooltip key={user.id}>
            <TooltipTrigger asChild>
              <div
                data-testid="presence-avatar"
                data-username={user.name}
                data-color={user.color}
                aria-label={user.name}
                className={[
                  'presence-avatar relative flex size-8 items-center justify-center rounded-full border-2 border-white text-xs font-semibold text-white shadow-sm transition-transform duration-200 hover:z-10 hover:scale-105',
                  user.isExiting ? 'presence-avatar-exiting' : '',
                ].join(' ').trim()}
                style={{ backgroundColor: user.color }}
              >
                {getAvatarInitials(user.name)}
              </div>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={8}>
              {user.name}
            </TooltipContent>
          </Tooltip>
        ))}

        {overflowCount > 0 && (
          <div
            data-testid="presence-overflow"
            className="relative flex size-8 items-center justify-center rounded-full border-2 border-white bg-slate-700 text-xs font-semibold text-white shadow-sm"
          >
            +{overflowCount}
          </div>
        )}
      </div>
    </div>
  );
}
