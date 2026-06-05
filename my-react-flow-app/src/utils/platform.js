export const IS_MAC = (() => {
  if (typeof navigator === 'undefined') {
    return false;
  }

  const platform = navigator.platform ?? '';
  const userAgent = navigator.userAgent ?? '';

  return /Mac|iPhone|iPad|iPod/i.test(platform) || /Mac OS X/i.test(userAgent);
})();

export const MOD_KEY = IS_MAC ? '⌘' : 'Ctrl';

export function isMod(event) {
  return IS_MAC ? event.metaKey : event.ctrlKey;
}

export function formatShortcut(...keys) {
  return [MOD_KEY, ...keys].join(IS_MAC ? '' : '+');
}