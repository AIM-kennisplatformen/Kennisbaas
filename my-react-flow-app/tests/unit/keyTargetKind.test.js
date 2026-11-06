import { describe, expect, it } from 'vitest';

import { CLIPBOARD_SINK_ATTRIBUTE, keyTargetKind } from '../../src/utils/keyTargetKind';

/** Minimal element double: tag, editability, attributes and ancestors' roles. */
function element({ tagName = 'DIV', isContentEditable = false, attributes = {}, ancestorRoles = [] } = {}) {
  return {
    tagName,
    isContentEditable,
    hasAttribute: (name) => Object.hasOwn(attributes, name),
    closest: (selector) => {
      const roles = [attributes.role, ...ancestorRoles].filter(Boolean);
      return roles.some((role) => selector.includes(`[role="${role}"]`)) ? {} : null;
    },
  };
}

function eventOn(target, { composed = true } = {}) {
  return composed ? { target: element(), composedPath: () => [target] } : { target };
}

describe('keyTargetKind', () => {
  it.each([
    ['the wiki editor', element({ isContentEditable: true }), 'wiki'],
    ['a text input', element({ tagName: 'INPUT' }), 'input'],
    ['a textarea', element({ tagName: 'TEXTAREA' }), 'input'],
    ['a select', element({ tagName: 'SELECT' }), 'input'],
    ['an input inside a dialog', element({ tagName: 'INPUT', ancestorRoles: ['dialog'] }), 'input'],
    ['a button inside a dialog', element({ tagName: 'BUTTON', ancestorRoles: ['dialog'] }), 'dialog'],
    ['a button inside an alert dialog', element({ tagName: 'BUTTON', ancestorRoles: ['alertdialog'] }), 'dialog'],
    ['the dialog element itself', element({ attributes: { role: 'dialog' } }), 'dialog'],
    ['a React Flow node', element(), 'canvas'],
    ['the page body', element({ tagName: 'BODY' }), 'canvas'],
    ['a toolbar button outside dialogs', element({ tagName: 'BUTTON' }), 'canvas'],
    ['the clipboard sink', element({ isContentEditable: true, attributes: { [CLIPBOARD_SINK_ATTRIBUTE]: '' } }), 'canvas'],
  ])('classifies a key pressed on %s', (_name, target, expected) => {
    expect(keyTargetKind(eventOn(target))).toBe(expected);
  });

  it('falls back to the event target without a composed path', () => {
    expect(keyTargetKind(eventOn(element({ tagName: 'INPUT' }), { composed: false }))).toBe('input');
  });

  it('treats a missing target as the canvas', () => {
    expect(keyTargetKind({ target: null })).toBe('canvas');
  });
});
