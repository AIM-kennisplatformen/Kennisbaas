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

/** Compact shortcut text for menus: formatShortcut('C') → '⌘C' on a Mac, 'Ctrl+C' elsewhere. */
export function formatShortcut(...keys) {
  return formatShortcutFor(IS_MAC, ...keys);
}

// Key names used in shortcut data (src/help/shortcuts.js) and manual markup.
// `Mod` is the platform's command key: ⌘ on a Mac, Ctrl elsewhere.
const MAC_LABELS = { Mod: '⌘', Shift: '⇧', Alt: '⌥', Ctrl: '⌃' };
const OTHER_LABELS = { Mod: 'Ctrl', Shift: 'Shift', Alt: 'Alt', Ctrl: 'Ctrl' };
const ARROW_LABELS = { Up: '↑', Down: '↓', Left: '←', Right: '→' };

const MAC_SPOKEN = { Mod: 'Command', Alt: 'Option', Ctrl: 'Control' };
const OTHER_SPOKEN = { Mod: 'Control', Alt: 'Alt', Ctrl: 'Control' };
const SPOKEN = {
  Esc: 'Escape', Up: 'Up arrow', Down: 'Down arrow', Left: 'Left arrow', Right: 'Right arrow', '?': 'Question mark',
};

export const KEY_NAMES = new Set([
  'Mod', 'Shift', 'Alt', 'Ctrl', 'Enter', 'Esc', 'Backspace', 'Delete', 'Space', 'Tab', 'Home', 'End',
  'Up', 'Down', 'Left', 'Right',
]);

/** Labels to print on key chips, e.g. ['Mod', 'B'] → ['⌘', 'B'] on a Mac, ['Ctrl', 'B'] elsewhere. */
export function displayKeys(keys, isMac = IS_MAC) {
  const labels = isMac ? MAC_LABELS : OTHER_LABELS;
  return keys.map((key) => labels[key] ?? ARROW_LABELS[key] ?? key);
}

/** The same combination spelled out for an accessible name, e.g. "Command Shift K". */
export function spokenKeys(keys, isMac = IS_MAC) {
  const spoken = isMac ? MAC_SPOKEN : OTHER_SPOKEN;
  return keys.map((key) => spoken[key] ?? SPOKEN[key] ?? key).join(' ');
}
