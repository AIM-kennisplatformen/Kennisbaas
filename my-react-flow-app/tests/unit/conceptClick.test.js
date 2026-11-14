import { describe, expect, it } from 'vitest';

import { isConceptOpeningClick, isPlainNodeClick } from '@/utils/conceptClick';

const click = (flags = {}) => ({ detail: 1, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, target: null, ...flags });
// The click lands on an element of the card that has this kind of ancestor or is itself one.
const onControl = { closest: (selector) => (selector.includes('.react-flow__handle') ? {} : null) };
const onPlainContent = { closest: () => null };
const open = { nodeId: 'luna', openId: null, pendingId: null, selectedIds: ['luna'] };

describe('isPlainNodeClick', () => {
  it.each([
    ['a single click', click(), true],
    ['a single click on plain card content', click({ target: onPlainContent }), true],
    ['the second click of a double-click', click({ detail: 2 }), false],
    ['a Shift click', click({ shiftKey: true }), false],
    ['a Cmd click', click({ metaKey: true }), false],
    ['a Ctrl click', click({ ctrlKey: true }), false],
    ['an Alt click', click({ altKey: true }), false],
    ['a click on a handle, input, button or editable text of the card', click({ target: onControl }), false],
  ])('%s → %s', (_name, event, expected) => {
    expect(isPlainNodeClick(event)).toBe(expected);
  });
});

describe('isConceptOpeningClick', () => {
  it.each([
    ['a plain click on the only selected concept that is not open', click(), open, true],
    ['the same, while another concept is open', click(), { ...open, openId: 'miles' }, true],
    ['the same, with ids of different types', click(), { ...open, nodeId: 7, selectedIds: ['7'], openId: 9 }, true],
    ['a modifier click', click({ shiftKey: true }), open, false],
    ['a Cmd click', click({ metaKey: true }), open, false],
    ['a click inside a multi-selection', click(), { ...open, selectedIds: ['luna', 'miles'] }, false],
    ['a click on a concept that is not selected', click(), { ...open, selectedIds: [] }, false],
    ['a click on a concept while another one is the only selected', click(), { ...open, selectedIds: ['miles'] }, false],
    ['the second click of a double-click', click({ detail: 2 }), open, false],
    ['a click on a handle or a control of the card', click({ target: onControl }), open, false],
    ['a click on the concept that is already open', click(), { ...open, openId: 'luna' }, false],
    ['the same, with ids of different types', click(), { ...open, nodeId: 7, selectedIds: [7], openId: '7' }, false],
    ['a click on the concept that is already about to open', click(), { ...open, pendingId: 'luna' }, false],
  ])('%s → %s', (_name, event, state, expected) => {
    expect(isConceptOpeningClick(event, state)).toBe(expected);
  });
});
