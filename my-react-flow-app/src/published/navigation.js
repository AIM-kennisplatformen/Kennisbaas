import { createContext, useContext } from 'react';

/** The reader's own address prefix, `/<public-slug>`; components build their links from it. */
export const BasePathContext = createContext('');

export function useBasePath() {
  return useContext(BasePathContext);
}

export function conceptPath(basePath, uuid) {
  return `${basePath}/concepts/${encodeURIComponent(uuid)}`;
}

/** The concept a path under `basePath` addresses, or null for the homepage and anything else. */
export function conceptFromPath(basePath, pathname) {
  const prefix = `${basePath}/concepts/`;
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length).replace(/\/$/, '');
  if (!rest || rest.includes('/')) return null;
  try {
    return decodeURIComponent(rest);
  } catch {
    return null;
  }
}

/** The real browser history, behind the small interface the reader needs. */
export const browserNavigation = {
  currentPath: () => window.location.pathname,
  push(path) {
    if (window.location.pathname !== path) window.history.pushState({}, '', path);
  },
  subscribe(listener) {
    window.addEventListener('popstate', listener);
    return () => window.removeEventListener('popstate', listener);
  },
};
