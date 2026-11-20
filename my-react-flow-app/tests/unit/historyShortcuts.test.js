import { describe, expect, it } from 'vitest';

import { historyShortcutDirection, keyTargetKind } from '@/utils/keyTarget';

const MAC = true;
const OTHER = false;
// Mod is Cmd on a Mac and Ctrl elsewhere: a press carries only the modifier of its platform.
const mod = (isMac) => (isMac ? { metaKey: true } : { ctrlKey: true });
const wrongMod = (isMac) => (isMac ? { ctrlKey: true } : { metaKey: true });
const press = (key, flags = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...flags });

describe.each([['a Mac', MAC], ['another platform', OTHER]])('historyShortcutDirection on %s', (_name, isMac) => {
  it('maps Mod+Z to undo, and Mod+Shift+Z and Mod+Y to redo', () => {
    expect(historyShortcutDirection(press('z', mod(isMac)), isMac)).toBe('undo');
    expect(historyShortcutDirection(press('Z', { ...mod(isMac), shiftKey: true }), isMac)).toBe('redo');
    expect(historyShortcutDirection(press('z', { ...mod(isMac), shiftKey: true }), isMac)).toBe('redo');
    expect(historyShortcutDirection(press('y', mod(isMac)), isMac)).toBe('redo');
    expect(historyShortcutDirection(press('Y', mod(isMac)), isMac)).toBe('redo');
  });

  it('ignores a press without Mod, with the other platform\'s modifier, with Alt, or of another key', () => {
    expect(historyShortcutDirection(press('z'), isMac)).toBeNull();
    expect(historyShortcutDirection(press('z', wrongMod(isMac)), isMac)).toBeNull();
    expect(historyShortcutDirection(press('y', wrongMod(isMac)), isMac)).toBeNull();
    expect(historyShortcutDirection(press('z', { ...mod(isMac), altKey: true }), isMac)).toBeNull();
    expect(historyShortcutDirection(press('x', mod(isMac)), isMac)).toBeNull();
    expect(historyShortcutDirection(press('y', { ...mod(isMac), shiftKey: true }), isMac)).toBeNull();
  });
});

describe.each([['a Mac', MAC], ['another platform', OTHER]])('historyShortcutDirection with a non-Latin layout on %s', (_name, isMac) => {
  // On a Russian layout the Z key types "я" and the Y key "н": the key is no letter of the shortcut, the physical code is.
  const typed = (key, code, flags = {}) => press(key, { code, ...mod(isMac), ...flags });

  it('falls back to the physical key when the typed character is not ASCII', () => {
    expect(historyShortcutDirection(typed('я', 'KeyZ'), isMac)).toBe('undo');
    expect(historyShortcutDirection(typed('Я', 'KeyZ', { shiftKey: true }), isMac)).toBe('redo');
    expect(historyShortcutDirection(typed('н', 'KeyY'), isMac)).toBe('redo');
  });

  it('ignores other physical keys and still needs Mod', () => {
    expect(historyShortcutDirection(typed('ч', 'KeyX'), isMac)).toBeNull();
    expect(historyShortcutDirection(press('я', { code: 'KeyZ' }), isMac)).toBeNull();
    expect(historyShortcutDirection(typed('я', 'KeyZ', { altKey: true }), isMac)).toBeNull();
  });

  it('trusts an ASCII key over the physical code, as on a QWERTZ or Dvorak layout', () => {
    expect(historyShortcutDirection(typed('z', 'KeyY'), isMac)).toBe('undo');
    expect(historyShortcutDirection(typed('y', 'KeyZ'), isMac)).toBe('redo');
    expect(historyShortcutDirection(typed('x', 'KeyZ'), isMac)).toBeNull();
  });
});

describe('keyTargetKind', () => {
  const at = (target, extra = {}) => ({ target, ...extra });

  it('tells the wiki editor, text fields and the canvas apart by where the press landed', () => {
    expect(keyTargetKind(at({ isContentEditable: true, tagName: 'DIV' }))).toBe('wiki');
    expect(keyTargetKind(at({ tagName: 'INPUT' }))).toBe('input');
    expect(keyTargetKind(at({ tagName: 'TEXTAREA' }))).toBe('input');
    expect(keyTargetKind(at({ tagName: 'DIV' }))).toBe('canvas');
    expect(keyTargetKind(at({ tagName: 'BUTTON' }))).toBe('canvas');
  });

  it('classifies by the first element of the composed path, which is the real target inside a shadow tree', () => {
    expect(keyTargetKind(at({ tagName: 'DIV' }, { composedPath: () => [{ tagName: 'INPUT' }] }))).toBe('input');
  });
});
