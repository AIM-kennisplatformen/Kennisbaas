import { describe, expect, it } from 'vitest';

import { clipboardShortcut } from '../../src/clipboard/clipboardShortcuts';

function keydown({ key, code = `Key${key.toUpperCase()}`, mod = true, shift = false, alt = false, repeat = false }) {
  return { key, code, metaKey: mod, ctrlKey: mod, shiftKey: shift, altKey: alt, repeat };
}
const isMod = (event) => event.metaKey;

describe('clipboardShortcut', () => {
  it.each([
    ['a', 'select-all'],
    ['c', 'copy'],
    ['x', 'cut'],
    ['v', 'paste'],
    ['d', 'duplicate'],
    ['A', 'select-all'],
  ])('maps mod+%s to %s', (key, action) => {
    expect(clipboardShortcut(keydown({ key }), isMod)).toBe(action);
  });

  it.each([
    ['without the modifier', keydown({ key: 'c', mod: false })],
    ['with Shift (paste as plain text and the like)', keydown({ key: 'v', shift: true })],
    ['with Alt', keydown({ key: 'd', alt: true })],
    ['for other keys', keydown({ key: 'z' })],
  ])('ignores a shortcut %s', (_name, event) => {
    expect(clipboardShortcut(event, isMod)).toBeNull();
  });

  it.each([
    ['ф', 'KeyA', 'select-all'],
    ['с', 'KeyC', 'copy'],
    ['ч', 'KeyX', 'cut'],
    ['м', 'KeyV', 'paste'],
    ['δ', 'KeyD', 'duplicate'],
  ])('falls back to the physical key on a non-Latin layout (%s on %s)', (key, code, action) => {
    expect(clipboardShortcut(keydown({ key, code }), isMod)).toBe(action);
  });

  it('prefers the typed Latin letter over the physical key (AZERTY a on KeyQ)', () => {
    expect(clipboardShortcut(keydown({ key: 'a', code: 'KeyQ' }), isMod)).toBe('select-all');
  });

  it.each(['v', 'x', 'd'])('suppresses held-down repeats of mod+%s', (key) => {
    expect(clipboardShortcut(keydown({ key, repeat: true }), isMod)).toBe('suppress');
  });

  it('lets a repeated select-all or copy through (they change nothing)', () => {
    expect(clipboardShortcut(keydown({ key: 'a', repeat: true }), isMod)).toBe('select-all');
    expect(clipboardShortcut(keydown({ key: 'c', repeat: true }), isMod)).toBe('copy');
  });
});
