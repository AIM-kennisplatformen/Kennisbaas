export const IS_MAC = (() => {
  if (typeof navigator === 'undefined') {
    return false;
  }

  const platform = navigator.platform ?? '';
  const userAgent = navigator.userAgent ?? '';

  return /Mac|iPhone|iPad|iPod/i.test(platform) || /Mac OS X/i.test(userAgent);
})();

export const MOD_KEY = IS_MAC ? '⌘' : 'Ctrl';

/** `formatShortcut` for a given platform: `⌘Z` on a Mac, `Ctrl+Z` elsewhere. */
export function formatShortcutFor(isMac, ...keys) {
  return [isMac ? '⌘' : 'Ctrl', ...keys].join(isMac ? '' : '+');
}

export function isMod(event) {
  return IS_MAC ? event.metaKey : event.ctrlKey;
}

export function formatShortcut(...keys) {
  return formatShortcutFor(IS_MAC, ...keys);
}