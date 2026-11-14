import { afterEach, describe, expect, it } from 'vitest';

import { shouldOpenHelp } from '@/help/helpShortcut';

// The ? key's layer and text-field rules, checked against real elements so
// that dropping a selector from the rule makes a case fail.
let root = null;

function mount(html) {
  root = document.createElement('div');
  root.innerHTML = html;
  document.body.append(root);
  const target = root.querySelector('#target');
  if (!target) throw new Error('Fixture needs an element with id="target"');
  return target;
}

function press(target) {
  return {
    key: '?', shiftKey: true, ctrlKey: false, metaKey: false, altKey: false,
    repeat: false, isComposing: false, defaultPrevented: false, target,
  };
}

afterEach(() => {
  root?.remove();
  root = null;
});

describe('the ? key on real elements', () => {
  it('opens the manual from a button on the page', () => {
    expect(shouldOpenHelp(press(mount('<div><button id="target">Fit Map</button></div>')))).toBe(true);
  });

  it.each([
    ['a text field', '<input id="target">'],
    ['a search field', '<input type="search" id="target">'],
    ['a text area', '<textarea id="target"></textarea>'],
    ['a select', '<select id="target"><option>One</option></select>'],
    ['the wiki', '<div contenteditable="true"><p id="target">Text</p></div>'],
    ['another dialog', '<div role="dialog"><button id="target">Inside</button></div>'],
    ['an alert dialog', '<div role="alertdialog"><button id="target">Inside</button></div>'],
    ['a menu', '<div role="menu"><div role="menuitem" id="target" tabindex="0">Item</div></div>'],
    ['a list of suggestions', '<div role="listbox"><div role="option" id="target" tabindex="0">Option</div></div>'],
    ['a popover', '<div data-radix-popper-content-wrapper><button id="target">Inside</button></div>'],
  ])('ignores ? typed in %s', (_label, html) => {
    expect(shouldOpenHelp(press(mount(html)))).toBe(false);
  });

  it.each([
    ['a modal dialog', '<div role="dialog" data-state="open"></div><button id="target">Behind</button>'],
    ['an alert dialog', '<div role="alertdialog" data-state="open"></div><button id="target">Behind</button>'],
  ])('stays quiet while %s is open elsewhere on the page', (_label, html) => {
    expect(shouldOpenHelp(press(mount(html)))).toBe(false);
  });

  it('opens again once that dialog has closed', () => {
    expect(shouldOpenHelp(press(mount('<div role="dialog" data-state="closed" hidden></div><button id="target">Behind</button>')))).toBe(true);
  });
});
