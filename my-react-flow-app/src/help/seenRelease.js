import { CURRENT_VERSION } from './releases';

// Which release this browser has looked at in the Releases tab. Per browser
// only; nothing is sent to the server.
export const SEEN_RELEASE_STORAGE_KEY = 'kb:help-seen-release';

/** The stored version, '' when nothing is stored yet, or null when storage is unavailable. */
export function readSeenRelease() {
  try {
    return window.localStorage.getItem(SEEN_RELEASE_STORAGE_KEY) ?? '';
  } catch {
    return null;
  }
}

export function writeSeenRelease(version = CURRENT_VERSION) {
  try {
    window.localStorage.setItem(SEEN_RELEASE_STORAGE_KEY, version);
    return version;
  } catch {
    return null;
  }
}

/**
 * Show the new-release cue until this browser has seen the current release.
 * Without storage a dismissal could never stick, so the cue stays off.
 */
export function isReleaseUnseen(seen, current = CURRENT_VERSION) {
  return seen !== null && seen !== current;
}
