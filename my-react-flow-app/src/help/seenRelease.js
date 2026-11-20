import { CURRENT_VERSION } from './releases';

// Which release this browser has looked at in the Releases tab. Per browser
// only; nothing is sent to the server.
export const SEEN_RELEASE_STORAGE_KEY = 'kb:help-seen-release';

const PROBE_KEY = 'kb:help-storage-probe';

/**
 * The stored version, '' when nothing is stored yet, or null when this browser
 * cannot store it: reading alone is not enough, a dismissal has to stick.
 */
export function readSeenRelease() {
  try {
    const storage = window.localStorage;
    storage.setItem(PROBE_KEY, '1');
    storage.removeItem(PROBE_KEY);
    return storage.getItem(SEEN_RELEASE_STORAGE_KEY) ?? '';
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
