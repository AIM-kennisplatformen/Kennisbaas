/**
 * Kennisbaas release notes, newest first. The Releases tab of the manual and
 * the version on its pill are read from this list; nothing else holds a version.
 *
 * RELEASES RULE (also in AGENTS.md, "Help, releases and tooltips"):
 * - Summarise the changes people are most likely to notice. Group related
 *   changes and leave instructions to the manual. Skip internals, tests and deployment.
 * - One user-visible merge into `development` = one release: add it on top,
 *   next minor version (0.17 → 0.18), dated the day of the merge. Take the
 *   version at merge time, after syncing with development, never when the
 *   branch starts: parallel branches would otherwise claim the same number.
 *   Merges on the same day may share one entry.
 * - Write for people who use the editor: present tense, plain words, interface
 *   names in **bold**, keys in `backticks` (see markup.js).
 * - tests/unit/help-content.test.js checks the order, the dates, full stops and
 *   a list of words that give away internals.
 *
 * History before 0.17 was reconstructed from git in plans/help-manual-design.md
 * (§8): each release is dated by the day its last change landed on development.
 */
export const RELEASES = [
  {
    version: '0.22',
    date: '2026-12-17',
    title: 'A welcome video and short tutorials in Help',
    changes: [
      'You can watch a short introduction when you first open the editor or find it later in **Help**.',
      'Watch individual tutorials in Dutch or English with captions and transcripts. Choose **Play all** to watch the whole series or jump to a topic.',
    ],
  },
  {
    version: '0.21',
    date: '2026-12-12',
    title: 'Multiple values in Data and clearer grid feedback',
    changes: [
      'Fields in **Data** can hold multiple values where the field allows it. You can clear any field.',
      'Turning on **Show Grid** briefly darkens the dots. **Snap to grid** briefly reveals a hidden grid as the selected cards snap.',
    ],
  },
  {
    version: '0.20',
    date: '2026-12-12',
    title: 'Find and filter the map, follow links in wiki text',
    changes: [
      '**Search** highlights concepts by title, type or field value. You can also find unfinished concepts or fields left empty.',
      '**Select** acts on matches without hiding the rest of the map. **Filter** narrows the map and saves the filter in its web address.',
      'The spotlight previews hidden concepts and relations. You can reveal related concepts without clearing the filter.',
      '**To-do**, **Changes** and **Search** have distinct tab and panel colours.',
      'Follow wiki links with `Mod`-click. Drag a concept from **Relations not (yet) mentioned** into the text to link it.',
      'Empty dropdowns in **Data** keep their normal height.',
    ],
  },
  {
    version: '0.19',
    date: '2026-12-10',
    title: 'Optional smart guides',
    changes: [
      '**Smart Guides** can be turned off without turning off grid snapping.',
      'Typing in **Data** no longer sends letters into the wiki text.',
      '**Cut** and **Copy** put a picture of the selected cards and their relations on the clipboard.',
    ],
  },
  {
    version: '0.18',
    date: '2026-11-20',
    title: 'Undo, Changes, and easier layout',
    changes: [
      '**Undo** and **Redo** step through your map edits separately from wiki edits. You can delete cards without confirmation and undo the deletion.',
      '**Changes** shows recent saved edits and flags unseen activity. Filter by contributor or change type.',
      '**Layout** arranges selected cards or snaps them to the grid, even when the dots are hidden. **Undo** restores their original positions.',
      'Administrators can see who is editing and which knowledge bases they have open.',
    ],
  },
  {
    version: '0.17',
    date: '2026-11-05',
    title: 'A manual, tooltips, and copy & paste',
    changes: [
      'Open the manual with `?`. Buttons without labels explain themselves on hover or keyboard focus.',
      'Copy, cut, paste or duplicate selected concepts with their wiki text and relations.',
      'The first paste after cutting moves the original concepts if you stay in the same tab and knowledge base without reloading. Otherwise it makes copies.',
      'Use `Mod+A` to select the whole map. Keys pressed in a dialog no longer affect the map behind it.',
      '**Snap grid** and alignment guides help line up cards and keep a dragged selection together.',
      '**Layout** arranges selected cards into rows, columns, circles or networks. **Undo** cancels an arrangement in progress.',
    ],
  },
  {
    version: '0.16',
    date: '2026-10-29',
    title: 'Saved means saved',
    changes: [
      'The status line shows when your edits were saved. Switching knowledge bases waits for those edits to finish saving.',
      'Large knowledge bases open more reliably. The editor warns you when you reach the limit of 10,000 concepts and relations combined.',
      'Signing back in after a session expires returns you to where you were. Screen readers announce sign-in and management dialogs.',
      'Group moves are smoother. If the editor cannot save a move, the cards snap back.',
    ],
  },
  {
    version: '0.15',
    date: '2026-09-25',
    title: 'Warm paper, and every panel by keyboard',
    changes: [
      'Accepting a team invitation signs you in and takes you to your knowledge bases.',
      'Sign-in and management screens have a warm paper look. Management panels work by keyboard, and forms explain what is missing.',
      'Removing a team member asks for confirmation, and the last owner cannot accidentally give up ownership.',
    ],
  },
  {
    version: '0.14',
    date: '2026-09-06',
    title: 'Safe through a dropped connection',
    changes: [
      'If the connection drops, a countdown shows how long you can keep editing. The editor then pauses until you reconnect.',
    ],
  },
  {
    version: '0.13',
    date: '2026-09-03',
    title: 'A public view, steadier editing',
    changes: [
      'Published knowledge bases can be read without an account.',
      'Creating a concept from a wiki link adds it to the to-do list without closing the page you are writing.',
    ],
  },
  {
    version: '0.12',
    date: '2026-08-30',
    title: 'Domains, and a drawer for management',
    changes: [
      'Account, team and knowledge base settings open in a drawer with tabs.',
      'Administrators assign domains to teams. Teams see concepts in their domains and concepts without tags.',
      'Tag a concept beneath its title. Links outside your domains have a dotted underline and cannot be followed.',
      'Cards can show details below their titles. Zooming and panning keep the map in view.',
    ],
  },
  {
    version: '0.11',
    date: '2026-08-25',
    title: 'Escape does what you expect',
    changes: [
      '`Esc` closes the wiki panel, cancels title edits or clears the map selection, depending on where you are.',
    ],
  },
  {
    version: '0.10',
    date: '2026-07-09',
    title: 'Accounts, teams and knowledge bases',
    changes: [
      'Sign in with email and a password, or reset a forgotten password by email.',
      'Invite people by email, create teams and choose team owners. Invitees set their own passwords.',
      'Choose a knowledge base and team after signing in, or switch from the top right.',
      'Knowledge bases can use the DEMAND schema for problems and solutions.',
    ],
  },
  {
    version: '0.9',
    date: '2026-06-25',
    title: 'Deleting asks first',
    changes: [
      'Deleting the open concept asks for confirmation. The deletion survives a reload.',
    ],
  },
  {
    version: '0.8',
    date: '2026-06-18',
    title: 'Back goes back',
    changes: [
      'Concepts have shareable addresses, and browser Back and Forward move through the concepts you opened.',
    ],
  },
  {
    version: '0.7',
    date: '2026-06-11',
    title: 'A real writing tool',
    changes: [
      'Format wiki text with headings, emphasis, lists, quotes and code.',
      'Type `[[` to link or create a concept without leaving the wiki. Links survive renames.',
      'Add web links, repair broken wiki links and insert relations not yet mentioned in the text.',
    ],
  },
  {
    version: '0.6',
    date: '2026-04-16',
    title: 'Build the map by hand',
    changes: [
      'Double-click empty space to add a concept or a card to rename it.',
      'Drag from a card edge to create a relation. Edit its label on the arrow or reverse it with **Flip direction**.',
      'Select multiple concepts with `Shift`-click or a selection box. A red outline marks unfinished concepts.',
    ],
  },
  {
    version: '0.5',
    date: '2026-04-13',
    title: 'A new panel, and others in view',
    changes: [
      'Avatars show who else is here, and several people can write in the same wiki page at once.',
      'The concept panel is resizable, with fields grouped under **Data**. It shows what an unfinished concept still needs.',
      'Cards are coloured by type, and knowledge bases can use different schemas.',
    ],
  },
  {
    version: '0.4',
    date: '2026-02-12',
    title: 'Editing together',
    changes: [
      'People see each other’s edits as they happen, and the map catches up after reconnecting.',
    ],
  },
  {
    version: '0.3',
    date: '2025-11-29',
    title: 'What still needs work',
    changes: [
      '**Fit map** shows the whole map, and the layout menu offers automatic arrangements.',
      '**To-do** lists unfinished concepts and highlights the missing field when you open one.',
    ],
  },
  {
    version: '0.2',
    date: '2025-10-31',
    title: 'A page for every concept',
    changes: [
      'Open a concept to read its wiki page beside the map. Wiki links open other concepts.',
      'The open card stands out while distant cards fade.',
    ],
  },
  {
    version: '0.1',
    date: '2025-10-24',
    title: 'The graph on screen',
    changes: [
      'The knowledge graph appears as a map of cards and arrows, with related concepts placed near each other.',
    ],
  },
];

export const CURRENT_VERSION = RELEASES[0].version;

/** How many of the newest releases are shown open; the rest fold under "Earlier releases". */
export const OPEN_RELEASES = 2;

export function compareVersions(a, b) {
  const left = String(a).split('.').map(Number);
  const right = String(b).split('.').map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** '2026-11-05' → '5 November 2026', independent of the browser's locale. */
export function formatReleaseDate(isoDate) {
  const [year, month, day] = String(isoDate).split('-').map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}
