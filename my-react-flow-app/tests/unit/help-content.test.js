import { describe, expect, it } from 'vitest';

import { commandRegistry, registerBuiltinCommands } from '../../src/commands';
import { Figure } from '../../src/help/figures';
import { MANUAL_TABS, keysMarkup, manualRows } from '../../src/help/manual';
import { parseInline, plainText } from '../../src/help/markup';
import {
  CURRENT_VERSION,
  RELEASES,
  compareVersions,
  formatReleaseDate,
} from '../../src/help/releases';
import { searchManual } from '../../src/help/search';
import { isReleaseUnseen } from '../../src/help/seenRelease';
import { shouldFocusSearchOnOpen, shouldOpenHelp } from '../../src/help/helpShortcut';
import { SHORTCUTS } from '../../src/help/shortcuts';
import { displayKeys, spokenKeys } from '../../src/utils/platform';

// Words that describe the machinery rather than what a person sees or feels.
// Matched as whole words, so "latest" never trips "test".
const JARGON = [
  'TypeDB', 'Y.js', 'Yjs', 'Hocuspocus', 'CRDT', 'journal', 'refactor', 'refactored',
  'test', 'tests', 'E2E', 'Docker', 'API', 'commit', 'merge', 'merged',
  // The collaboration server's word for a live document; people never see it.
  'room', 'rooms',
];

function containsWord(text, word) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9])${escaped}($|[^A-Za-z0-9])`, 'i').test(text);
}

function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

describe('release notes', () => {
  it('derives the current version from the newest release', () => {
    expect(RELEASES.length).toBeGreaterThan(0);
    expect(CURRENT_VERSION).toBe(RELEASES[0].version);
  });

  it('lists versions as major.minor, strictly newest first', () => {
    for (const release of RELEASES) expect(release.version).toMatch(/^\d+\.\d+$/);
    for (let index = 1; index < RELEASES.length; index += 1) {
      expect(compareVersions(RELEASES[index - 1].version, RELEASES[index].version)).toBeGreaterThan(0);
    }
  });

  it('compares versions numerically per part', () => {
    expect(compareVersions('0.10', '0.9')).toBeGreaterThan(0);
    expect(compareVersions('0.9', '0.10')).toBeLessThan(0);
    expect(compareVersions('1.0', '0.17')).toBeGreaterThan(0);
    expect(compareVersions('0.17', '0.17')).toBe(0);
  });

  it('dates every release with a real calendar date, never later than the release above it', () => {
    for (const release of RELEASES) expect(isCalendarDate(release.date), release.version).toBe(true);
    for (let index = 1; index < RELEASES.length; index += 1) {
      expect(RELEASES[index - 1].date >= RELEASES[index].date, RELEASES[index].version).toBe(true);
    }
  });

  it('gives every release a title and full-sentence changes', () => {
    for (const release of RELEASES) {
      expect(release.title.trim(), release.version).not.toBe('');
      expect(release.changes.length, release.version).toBeGreaterThan(0);
      for (const change of release.changes) expect(plainText(change), release.version).toMatch(/\.$/);
    }
  });

  it('keeps release notes free of internals', () => {
    for (const release of RELEASES) {
      for (const text of [release.title, ...release.changes]) {
        const plain = plainText(text);
        for (const word of JARGON) expect(containsWord(plain, word), `${release.version}: ${word}`).toBe(false);
      }
    }
  });

  it('formats a release date for people', () => {
    expect(formatReleaseDate('2026-11-05')).toBe('5 November 2026');
    expect(formatReleaseDate('2025-10-24')).toBe('24 October 2025');
  });
});

describe('inline markup', () => {
  it('splits interface names and key combinations from plain text', () => {
    expect(parseInline('Press `Mod+K` or click **Fit Map**.')).toEqual([
      { type: 'text', value: 'Press ' },
      { type: 'keys', keys: ['Mod', 'K'] },
      { type: 'text', value: ' or click ' },
      { type: 'ui', value: 'Fit Map' },
      { type: 'text', value: '.' },
    ]);
  });

  it('treats typed characters that are not keys as literal text', () => {
    expect(parseInline('Type `[[` or `- ` or `????`')).toEqual([
      { type: 'text', value: 'Type ' },
      { type: 'code', value: '[[' },
      { type: 'text', value: ' or ' },
      { type: 'code', value: '- ' },
      { type: 'text', value: ' or ' },
      { type: 'code', value: '????' },
    ]);
    expect(parseInline('`?`')).toEqual([{ type: 'keys', keys: ['?'] }]);
    expect(parseInline('`Esc`')).toEqual([{ type: 'keys', keys: ['Esc'] }]);
  });

  it('strips the markers for search and checks', () => {
    expect(plainText('Press `Mod+K` or click **Fit Map**.')).toBe('Press Mod+K or click Fit Map.');
  });

  it('writes a shortcut as markup', () => {
    expect(keysMarkup(SHORTCUTS.bold)).toBe('`Mod+B`');
  });
});

describe('platform-aware keys', () => {
  it('shows Mac symbols on a Mac and words elsewhere', () => {
    expect(displayKeys(['Mod', 'Shift', 'K'], true)).toEqual(['⌘', '⇧', 'K']);
    expect(displayKeys(['Mod', 'Shift', 'K'], false)).toEqual(['Ctrl', 'Shift', 'K']);
    expect(displayKeys(['Alt', 'Up'], true)).toEqual(['⌥', '↑']);
    expect(displayKeys(['Esc'], false)).toEqual(['Esc']);
  });

  it('spells keys out for screen readers', () => {
    expect(spokenKeys(['Mod', 'Shift', 'K'], true)).toBe('Command Shift K');
    expect(spokenKeys(['Mod', 'B'], false)).toBe('Control B');
    expect(spokenKeys(['Esc'], false)).toBe('Escape');
  });
});

describe('manual', () => {
  it('has the agreed tabs in order', () => {
    expect(MANUAL_TABS.map((tab) => tab.id)).toEqual(['basics', 'advanced', 'teams', 'keyboard']);
  });

  it('uses unique row ids and only known roles', () => {
    const ids = manualRows().map(({ row }) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const { row } of manualRows()) {
      for (const role of row.roles ?? []) expect(['admin', 'owner']).toContain(role);
    }
  });

  it('draws every figure a row asks for, and no figure nobody uses', () => {
    const used = manualRows().map(({ row }) => row.figure).filter(Boolean);
    for (const id of used) expect(Figure.ids, id).toContain(id);
    for (const id of Figure.ids) expect(used, id).toContain(id);
  });

  it('names only commands that exist', () => {
    registerBuiltinCommands();
    for (const { row } of manualRows()) {
      for (const id of row.commands ?? []) expect(commandRegistry.has(id), `${row.id}: ${id}`).toBe(true);
    }
  });

  it('documents every command a person can trigger', () => {
    registerBuiltinCommands();
    const documented = new Set(manualRows().flatMap(({ row }) => row.commands ?? []));
    const userCommands = [...commandRegistry].filter((command) => command.category !== 'navigation');
    expect(userCommands.length).toBeGreaterThan(0);
    for (const command of userCommands) expect(documented, command.id).toContain(command.id);
  });
});

describe('manual search', () => {
  it('finds a row by a word in its text', () => {
    const results = searchManual('flip');
    expect(results.map(({ row }) => row.id)).toContain('relation-direction');
  });

  it('requires every word and ignores case', () => {
    const both = searchManual('FIT whole');
    expect(both.map(({ row }) => row.id)).toContain('fit-map');
    expect(searchManual('fit zzzunmatched')).toEqual([]);
  });

  it('returns nothing for an empty query', () => {
    expect(searchManual('   ')).toEqual([]);
  });

  it.each(['ctrl', 'control', 'cmd', 'command', '⌘'])('finds a ⌘/Ctrl shortcut by "%s"', (word) => {
    expect(searchManual(word).map(({ row }) => row.id)).toContain('key-bold');
  });

  it.each(['esc', 'escape'])('finds Escape by "%s"', (word) => {
    expect(searchManual(word).map(({ row }) => row.id)).toContain('key-close');
  });

  it('finds Shift by its name and its Mac symbol', () => {
    expect(searchManual('shift').map(({ row }) => row.id)).toContain('key-shift-click');
    expect(searchManual('⇧').map(({ row }) => row.id)).toContain('key-bullet-list');
  });

  it('never matches the internal key name "mod"', () => {
    expect(searchManual('mod').map(({ row }) => row.id)).not.toContain('key-bold');
  });

  it('tells where each result lives', () => {
    const [first] = searchManual('flip');
    expect(first.tab.id).toBeTruthy();
    expect(first.section.title).toBeTruthy();
  });
});

describe('the ? key', () => {
  const page = { querySelector: () => null };
  const canvas = { tagName: 'DIV', isContentEditable: false };
  const press = (overrides = {}) => ({
    key: '?', shiftKey: true, ctrlKey: false, metaKey: false, altKey: false,
    repeat: false, isComposing: false, defaultPrevented: false, target: canvas, ...overrides,
  });

  it('opens the manual from the map', () => {
    expect(shouldOpenHelp(press(), { document: page })).toBe(true);
  });

  it.each([
    ['another key', press({ key: '/' })],
    ['IME composition', press({ isComposing: true })],
    ['a held key', press({ repeat: true })],
    ['a handled event', press({ defaultPrevented: true })],
    ['the command key', press({ metaKey: true })],
    ['Ctrl without Alt', press({ ctrlKey: true })],
  ])('ignores %s', (_label, event) => {
    expect(shouldOpenHelp(event, { document: page })).toBe(false);
  });

  it('accepts ? typed with AltGr (Ctrl+Alt) on layouts that need it', () => {
    expect(shouldOpenHelp(press({ ctrlKey: true, altKey: true }), { document: page })).toBe(true);
  });

  it('stays quiet while the manual is already open', () => {
    expect(shouldOpenHelp(press(), { document: page, manualOpen: true })).toBe(false);
  });
  // Text fields, the wiki and other dialogs, menus and popovers are checked
  // against real elements in tests/component/help-shortcut.browser.test.jsx.
});

describe('new release cue', () => {
  it('shows until this browser has seen the current release', () => {
    expect(isReleaseUnseen('', '0.17')).toBe(true);
    expect(isReleaseUnseen('0.16', '0.17')).toBe(true);
    expect(isReleaseUnseen('0.17', '0.17')).toBe(false);
  });

  it('never shows when the browser cannot remember a dismissal', () => {
    expect(isReleaseUnseen(null, '0.17')).toBe(false);
  });
});

describe('first focus in the manual', () => {
  const media = (coarse) => (query) => ({ matches: coarse && query === '(pointer: coarse)' });

  it('puts the cursor in the search field with a mouse or trackpad', () => {
    expect(shouldFocusSearchOnOpen(media(false))).toBe(true);
  });

  it('keeps the soft keyboard closed on touch screens', () => {
    expect(shouldFocusSearchOnOpen(media(true))).toBe(false);
  });

  it('defaults to the search field where media queries are unavailable', () => {
    expect(shouldFocusSearchOnOpen(undefined)).toBe(true);
  });
});
