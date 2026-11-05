/**
 * The Kennisbaas manual, as data. HelpManual.jsx renders it; search.js searches it.
 *
 * MAINTENANCE RULE (also in AGENTS.md, "Help, releases and tooltips"):
 * whenever behaviour, controls or shortcuts change, update the row that
 * explains them here, in the same commit. Shortcut keys come from shortcuts.js.
 * Every row must be true of the editor as it ships; check it against the code,
 * not against a plan.
 *
 * Shape: tabs → sections → rows. A row is { id, term, body, roles?, commands? }.
 * - term and body use the inline markup in markup.js: **Interface name**,
 *   `Mod+K` for keys, `[[` for typed text.
 * - roles: ['admin'] or ['owner'] marks rows only some people can use.
 * - commands: the command ids (src/commands) the row documents. Every command
 *   outside the navigation category must be documented by some row; the
 *   content test fails otherwise.
 * Section numbers are computed from the order here; never type them.
 */
import { SHORTCUTS } from './shortcuts';

export function keysMarkup(combo) {
  return `\`${combo.join('+')}\``;
}

export const MANUAL_TABS = [
  {
    id: 'basics',
    label: 'Basics',
    numbered: true,
    sections: [
      {
        id: 'move',
        title: 'Move around',
        rows: [
          {
            id: 'pan',
            term: 'Pan',
            body: 'Scroll, or use two fingers on a trackpad. You can also hold `Space` and drag, or drag with the middle mouse button.',
          },
          {
            id: 'zoom',
            term: 'Zoom',
            body: 'Pinch, or hold `Mod` and scroll. Zooming out stops once the whole map fits comfortably, and panning always keeps part of the map in view.',
          },
          {
            id: 'fit-map',
            term: 'Fit Map',
            body: '**Fit Map** at the bottom right brings the whole map into view. It also closes the open concept and clears the selection.',
            commands: ['view.fitMap'],
          },
          {
            id: 'zoom-100',
            term: 'Zoom to 100%',
            body: 'Right-click empty canvas and choose **Zoom to 100%**.',
            commands: ['view.zoomTo100'],
          },
        ],
      },
      {
        id: 'concepts',
        title: 'Concepts',
        rows: [
          {
            id: 'concept-open',
            term: 'Open',
            body: 'Click a card to open its page in the panel on the left. The card grows a little, its neighbours stay clear and cards further away fade.',
          },
          {
            id: 'concept-add',
            term: 'Add',
            body: 'Double-click empty canvas, or right-click it and choose **Add Concept**. Pick a type, then type the name. `Esc` in the type list keeps it untyped for now: a UFC, an Unidentified Flying Concept.',
          },
          {
            id: 'concept-rename',
            term: 'Rename',
            body: 'Double-click the card, or click the title in the panel. `Enter`, `Tab` or clicking elsewhere keeps the new title; `Esc` puts the old one back. Everyone sees the change as you type.',
            commands: ['node.startRename'],
          },
          {
            id: 'concept-delete',
            term: 'Delete',
            body: '`Backspace` or `Delete` removes the open concept, or right-click the card and choose **Delete Concept**. Its relations go with it. You are asked first, because it cannot be undone.',
            commands: ['node.delete'],
          },
        ],
      },
      {
        id: 'relations',
        title: 'Relations',
        rows: [
          {
            id: 'relation-connect',
            term: 'Connect',
            body: 'Point at a card and dots appear on its edges. Drag from a dot onto another card. Two concepts have at most one relation.',
          },
          {
            id: 'relation-label',
            term: 'Name a relation',
            body: 'The name opens for typing right after you connect. Later, double-click the arrow, or right-click it and choose **Edit Label**. `Enter` keeps the name; `Esc` puts the old one back.',
            commands: ['edge.startEditLabel'],
          },
          {
            id: 'relation-direction',
            term: 'Direction',
            body: 'The arrow shows how the name reads, for example “plays”. Right-click it and choose **Flip Direction** to turn the arrow around; it then shows the name for the other way, such as “played by”.',
            commands: ['edge.flipDirection'],
          },
          {
            id: 'relation-delete',
            term: 'Delete a relation',
            body: 'Right-click the arrow and choose **Delete Relation**.',
            commands: ['edge.delete'],
          },
        ],
      },
    ],
  },
  {
    id: 'advanced',
    label: 'Advanced',
    numbered: true,
    sections: [
      {
        id: 'together',
        title: 'Working together',
        rows: [
          {
            id: 'who-is-here',
            term: 'Who is here',
            body: 'The avatars at the top right show who else is in this knowledge base. Yours is the larger one.',
          },
          {
            id: 'saved',
            term: 'Saved',
            body: 'There is no save button. The line at the bottom left says **Saving...**, **Saved at** a time, or that a change is not saved yet.',
          },
        ],
      },
    ],
  },
  {
    id: 'teams',
    label: 'Teams & access',
    numbered: true,
    sections: [
      {
        id: 'account',
        title: 'Your account',
        rows: [
          {
            id: 'account-settings',
            term: 'Account settings',
            body: 'Click your avatar and choose **Account settings** to see your teams and change your password.',
          },
          {
            id: 'log-out',
            term: 'Log out',
            body: 'Click your avatar and choose **Log out**.',
          },
        ],
      },
    ],
  },
  {
    id: 'keyboard',
    label: 'Keyboard',
    numbered: false,
    sections: [
      {
        id: 'keys-map',
        title: 'Map',
        rows: [
          { id: 'key-pan', term: '`Space` + drag', body: 'Pan the map.' },
          { id: 'key-clear', term: '`Esc`', body: 'Clear the selection.' },
          { id: 'key-delete', term: '`Backspace` or `Delete`', body: 'Delete the open concept or the selection, after asking.' },
        ],
      },
      {
        id: 'keys-writing',
        title: 'Writing',
        rows: [
          { id: 'key-bold', term: keysMarkup(SHORTCUTS.bold), body: 'Bold.' },
          { id: 'key-italic', term: keysMarkup(SHORTCUTS.italic), body: 'Italic.' },
          { id: 'key-link-concept', term: `\`[[\` or ${keysMarkup(SHORTCUTS.linkConcept)}`, body: 'Link to a concept.' },
        ],
      },
      {
        id: 'keys-panels',
        title: 'Panels and dialogs',
        rows: [
          { id: 'key-close', term: keysMarkup(SHORTCUTS.close), body: 'Close the dialog or panel you are in.' },
          { id: 'key-help', term: keysMarkup(SHORTCUTS.help), body: 'Open this manual.' },
        ],
      },
    ],
  },
];

/** Tab ids the manual can open on, including the Releases tab; also the values of `?help=`. */
export const HELP_TAB_IDS = [...MANUAL_TABS.map((tab) => tab.id), 'releases'];

/** Every row with the tab and section it belongs to, in manual order. */
export function manualRows(tabs = MANUAL_TABS) {
  return tabs.flatMap((tab) => tab.sections.flatMap((section) => (
    section.rows.map((row) => ({ tab, section, row }))
  )));
}

/** Section numbers run across the numbered tabs, in order: { sectionId: 1, ... }. */
export function sectionNumbers(tabs = MANUAL_TABS) {
  const numbers = {};
  let next = 1;
  for (const tab of tabs) {
    if (!tab.numbered) continue;
    for (const section of tab.sections) {
      numbers[section.id] = next;
      next += 1;
    }
  }
  return numbers;
}
