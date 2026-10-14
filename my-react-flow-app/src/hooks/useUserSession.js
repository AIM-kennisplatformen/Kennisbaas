import { useEffect, useSyncExternalStore } from 'react';

import { clearStoredUserToken, getStoredUserSession, getStoredUserToken } from '../utils/authSession';

export const SESSION_EVENT = 'kg:user-session-change';
export const SESSION_EXPIRED_EVENT = 'kg:user-session-expired';
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8000';
let liveSession = null;
let liveSessionToken = '';
let refreshPromise = null;

function subscribe(callback) {
  window.addEventListener(SESSION_EVENT, callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener(SESSION_EVENT, callback);
    window.removeEventListener('storage', callback);
  };
}

function getSnapshot() {
  return getStoredUserToken() || '';
}

export function notifyUserSessionChanged() {
  liveSession = null;
  liveSessionToken = '';
  window.dispatchEvent(new Event(SESSION_EVENT));
}

export function notifyUserSessionExpired() {
  const destination = window.location.pathname + window.location.search;
  notifyUserSessionChanged();
  window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT, {
    detail: { destination },
  }));
}

export async function refreshUserSession() {
  const token = getStoredUserToken() || '';
  if (!token) {
    notifyUserSessionChanged();
    return null;
  }
  if (refreshPromise) {
    return refreshPromise;
  }
  refreshPromise = fetch(`${BACKEND_URL}/auth/me`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  })
    .then(async (response) => {
      if (getStoredUserToken() !== token) return null;
      if (!response.ok) {
        clearStoredUserToken();
        notifyUserSessionExpired();
        return null;
      }
      const profile = await response.json();
      liveSessionToken = token;
      liveSession = {
        token,
        userId: profile.user_id || '',
        email: profile.email || '',
        name: profile.name || '',
        isAdmin: profile.is_admin === true,
      };
      window.dispatchEvent(new Event(SESSION_EVENT));
      return liveSession;
    })
    .finally(() => {
      refreshPromise = null;
    });
  return refreshPromise;
}

export function useUserSession() {
  const token = useSyncExternalStore(subscribe, getSnapshot, () => '');
  useEffect(() => {
    if (token && liveSessionToken !== token) {
      void refreshUserSession();
    }
  }, [token]);
  return liveSessionToken === token && liveSession ? liveSession : getStoredUserSession();
}
