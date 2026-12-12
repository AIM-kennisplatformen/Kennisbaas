/**
 * Kennisbaas release notes, newest first. The Releases tab of the manual and
 * the version on its pill are read from this list; nothing else holds a version.
 *
 * RELEASES RULE (also in AGENTS.md, "Help, releases and tooltips"):
 * - Anything a person can see or feel gets a line: a new control, a changed
 *   behaviour, a fixed annoyance. Internals, refactors, performance work nobody
 *   notices, tests and deployment stay out.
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
    version: '0.20',
    date: '2026-12-11',
    title: 'Follow links and drag relations into wiki text',
    changes: [
      'Hold `Mod` and click a link in the wiki text to follow it. Click without `Mod` to place the cursor for editing.',
      'Drag a concept from **Relations not (yet) mentioned** into the wiki text. If you drop inside a word, the link lands at the nearer edge of the word.',
      'Empty dropdowns in **Data** keep their normal height without showing a value.',
    ],
  },
  {
    version: '0.19',
    date: '2026-12-11',
    title: 'Find and filter the map, optional smart guides',
    changes: [
      'Open **Search** beside **To-do** and **Changes**, or press `/`. Type a title or a term such as `is a:song`. The map highlights matches while Search is open.',
      'All matching concepts appear in type colors. Suggestions open directly below the search box. Field suggestions and chips use labels like **Birth Year**. Use `finished:yes` or `finished:no` to check completion, and `has empty:birth_year` to find a missing field value.',
      'In Search, `Backspace` after a chip clears its value first, then its field. Move to the left of a chip and press `Delete` to remove it in one step.',
      'Use **Select** or **Filter** beside the match count. `Enter` selects shown matches; `Shift+Enter` filters the map when the search has matches. Selecting several matches closes the open wiki.',
      'The spotlight shows faint previews of hidden concepts and relations. Hover over a concept to brighten it, or click it to open its wiki and keep it on the filtered map.',
      'To-do, Changes and Search have muted red, green and blue tabs with darker panels to match.',
      'Concepts you create, paste, open or bring back stay on a filtered map with a dashed outline until you choose **Refresh**. Use **reveal 2** and **hide 2** on a card to show and hide its related concepts.',
      'The type list for a new concept opens on the type the filter asks for, and the new concept gets the domain the filter names.',
      'Naming a concept after one the filter hides tells you so, with **Show it**.',
      'The filter is part of the web address, so reloading, sharing the link and the browser’s Back button keep it.',
      'Open the dotted **Snap grid** menu and uncheck **Smart Guides** to turn off alignment lines and snapping to nearby cards. **Show Grid** still controls the dotted grid and its snapping.',
      'The bottom toolbar uses matching menu arrows and square hover highlights.',
      'Typing in a **Data** field keeps the cursor in that field instead of sending letters into the wiki text.',
      '**Cut** and **Copy** put a picture of the selected cards and their relations on the clipboard. Large selections are ready sooner, and card titles stay readable in the dark theme.',
    ],
  },
  {
    version: '0.18',
    date: '2026-11-20',
    title: 'Undo, Changes, and easier layout',
    changes: [
      'Use **Undo** and **Redo** in the bottom toolbar to step through your own map edits. Wiki edits have their own history, so undoing while you write leaves the map alone.',
      '`Delete` and `Backspace` remove concepts without a confirmation. **Undo** brings back the deleted concepts and their wiki text.',
      'Open **Changes** to see recent saved edits, including moves, renames, and wiki activity. A dot on the tab tells you when someone else has made changes you have not seen.',
      'Filter **Changes** by **Contributor** or **Change type**. The list keeps your place when you switch to **To-do**. Choose **New changes** to jump to the latest activity.',
      'Open **Layout** to arrange only the selected cards. **Snap to grid** moves them to the nearest grid points even when the grid is hidden, and **Undo** puts them back.',
      'Use the bottom toolbar to cut, copy, paste, or fit the map. Open **Help** beside it or press `?` for the manual and shortcuts.',
      'Administrators can see who is editing and which knowledge bases they have open.',
    ],
  },
  {
    version: '0.17',
    date: '2026-11-05',
    title: 'A manual, tooltips, and copy & paste',
    changes: [
      'A **?** button at the bottom right, or the `?` key, opens this manual. **Releases** shows what changed, and a small dot on **?** means there is something new.',
      'Point at a button without words and it says what it does, with its shortcut where it has one; buttons you reach with `Tab` say it too.',
      'Buttons in the management panels that act at once, such as **Revoke** and **Unassign**, say what they will do before you click.',
      'Menus, form labels, and other controls now use sentence case. Names and titles you enter keep their original casing.',
      'When a panel or dialog closes, the button you return to no longer pops up a tooltip that takes your next `Esc`.',
      'Copy, cut and paste concepts with `Mod+C`, `Mod+X` and `Mod+V`, or from the right-click menu, which now acts on the whole selection. The relations between them and their wiki text come along, and pasted cards land under the pointer.',
      'A cut takes effect at once. The first paste in the same knowledge base, in the same tab and before you reload or close it, brings the concepts back with their relations and links; anywhere else a paste makes copies.',
      '`Mod+D` duplicates the selection and `Mod+A` selects every card on the map. A pasted concept gets “(copy)” only when its title is already taken, and pasting into another knowledge base says what it had to leave out.',
      '`Delete` now also removes the selected concepts, after the same question as `Backspace`.',
      'Keys you press in a dialog, such as this manual, no longer act on the map behind it.',
      'The bottom toolbar has a **Snap grid** toggle with a dotted icon. Darker grid dots hide when zooming out brings them closer than 3 screen pixels, without turning snapping off. Dragging a selection onto the grid keeps its relative spacing.',
      '**Layout** smoothly arranges selected cards into a row or a chosen number of columns, with 36-unit gaps. **Make columns** includes **1 column** instead of a separate column command. **Make circle** and **Make network** follow it directly. Unselected cards stay put, and each finished arrangement is one undo step; **Undo** during a transition cancels it without undoing earlier work.',
      'More prominent dashed snap lines align card borders and centers, with longer 6-pixel dashes and 3-pixel gaps. They appear and snap at the same 6-pixel distance, in the grid-dot color. Visible cards can supply guides up to 67% of the canvas size away along the guide. Guides also work on a whole selection, override the grid and release when you move the pointer farther.',
      'Shrinking the selection box now deselects cards as soon as they are outside it.',
    ],
  },
  {
    version: '0.16',
    date: '2026-10-29',
    title: 'Saved means saved',
    changes: [
      'The status line confirms when your changes are safely stored, and at what time.',
      'Switching to another knowledge base first waits until your latest edits are saved. “Please wait a moment” covers the switch; if it fails, you can return to where you were.',
      'Moving several cards at once is smoother, and a move the server refuses snaps back.',
      'Large knowledge bases open reliably. A knowledge base holds up to 10,000 concepts and relations together; when it is full, the editor says so instead of dropping your change.',
      'After your sign-in expires and you sign in again, you return to exactly where you were.',
      'Screen readers announce the management and sign-in dialogs properly.',
      'The save status is shorter: “Saved at 14:02.” Connection problems appear in a yellow card at the bottom left.',
      'The **Clean-up layout** button is hidden for now.',
    ],
  },
  {
    version: '0.15',
    date: '2026-09-25',
    title: 'Warm paper, and every panel by keyboard',
    changes: [
      'Accepting a team invitation signs you in and takes you to your knowledge bases.',
      'Sign-in and management screens have a warm paper look with clear focus outlines.',
      'The Teams, Users, Knowledge bases and Account panels work fully from the keyboard. Forms say what is missing instead of greying out their button.',
      'Removing a team member asks first, and the last owner of a team can no longer make themselves a member by accident.',
    ],
  },
  {
    version: '0.14',
    date: '2026-09-06',
    title: 'Safe through a dropped connection',
    changes: [
      'When the connection drops, a countdown shows how long you can keep editing. After that, editing pauses until you are back online, so nothing is lost silently.',
      'A line at the bottom left tells you whether your changes are saved.',
    ],
  },
  {
    version: '0.13',
    date: '2026-09-03',
    title: 'A public view, steadier editing',
    changes: [
      'Switching to another team in the same knowledge base takes effect straight away.',
      'Creating a concept from a wiki link works end to end: it gets its type, joins the to-do list, and the page you are writing stays open.',
      'If a knowledge base has to be reloaded, the editor tells you instead of failing quietly.',
      'A knowledge base an administrator has published can be read by anyone at its public address, without an account. Publishing itself is not in the app yet.',
    ],
  },
  {
    version: '0.12',
    date: '2026-08-30',
    title: 'Domains, and a drawer for management',
    changes: [
      'Teams, Knowledge bases, Users and your Account open in a drawer over the editor, with tabs. The browser’s Back returns to the previous tab.',
      'When your sign-in expires, a dialog asks you to sign in again and brings you back.',
      'In knowledge bases with domains, such as DEMAND, administrators choose the domains each team works in. A team sees concepts in its domains, plus untagged ones.',
      'Tag a concept with its domains under its title. If your team has one domain, new concepts get it automatically.',
      'Links to concepts outside your domains have a dotted underline and cannot be followed.',
      'The knowledge base and team are one button, and the switcher lists your choices as a table.',
      'Your own avatar is larger than the others.',
      'Zooming out stops once the whole map fits, and panning always keeps part of it in view.',
      'Cards can show details under the title, such as a song’s year and album.',
    ],
  },
  {
    version: '0.11',
    date: '2026-08-25',
    title: 'Escape does what you expect',
    changes: [
      '`Esc` depends on where you are: in the wiki it closes the panel, in a title it undoes your typing, on the map it clears the selection.',
      '`Backspace` or `Delete` also removes the open concept when nothing is selected.',
      'The selection box no longer lingers after you have selected.',
    ],
  },
  {
    version: '0.10',
    date: '2026-07-09',
    title: 'Accounts, teams and knowledge bases',
    changes: [
      'Sign in with your email address and password, and reset a forgotten password by email.',
      'Administrators add people by invitation; invitees choose their own password.',
      'Create teams, invite people by email and decide who is an owner.',
      'After signing in you choose a knowledge base, and the team to enter it with.',
      'The top right shows where you are and who you are; click the knowledge base or team to switch.',
      '**Don’t ask again** on the delete question, and **Re-enable delete confirmation** in your avatar menu.',
      'Double-clicking a card that is part of a selection renames just that card.',
      'Knowledge bases on the DEMAND schema, with problems and solutions.',
    ],
  },
  {
    version: '0.9',
    date: '2026-06-25',
    title: 'Deleting asks first',
    changes: [
      '`Backspace` or `Delete` removes the open concept after you confirm, and the removal now survives a reload.',
    ],
  },
  {
    version: '0.8',
    date: '2026-06-18',
    title: 'Back goes back',
    changes: [
      'Every concept you open has its own web address, to bookmark or share.',
      'The browser’s Back and Forward move between the concepts you opened. Back never undoes an edit.',
    ],
  },
  {
    version: '0.7',
    date: '2026-06-11',
    title: 'A real writing tool',
    changes: [
      'Select text to format it: bold, italic, code, headings, lists, quotes and code blocks. `Mod+B`, `Mod+I` and the list shortcuts work too, and typing `- ` or `1. ` starts a list.',
      'Type `[[` to link a concept, with suggestions as you type. Choosing one also relates the two concepts if they were not related yet.',
      'Create a new concept straight from the suggestions.',
      'Links keep working when the concept they point to is renamed.',
      'Link to web pages; put the cursor in a link to open, change or remove it.',
      'Links to a deleted concept or a removed relation are struck through with a red mark; click one to repair it.',
      'Relations not yet mentioned in the text are listed at the end of the page, ready to insert.',
    ],
  },
  {
    version: '0.6',
    date: '2026-04-16',
    title: 'Build the map by hand',
    changes: [
      'Double-click empty space to add a concept and pick its type; `Esc` keeps it untyped for now.',
      'Double-click a card to rename it where it is.',
      'Right-click the canvas, a concept or a relation for what you can do there, including **Change type** and **Flip direction**.',
      'Drag from the dots on a card’s edge to another card to relate them, or onto empty space to create a related concept in one go.',
      'Name a relation right on its line. **Flip direction** turns the arrow around and shows the label for the other way.',
      '`Shift`-click or drag a box to select several concepts.',
      'A slowly moving red line circles concepts that are not finished.',
    ],
  },
  {
    version: '0.5',
    date: '2026-04-13',
    title: 'A new panel, and others in view',
    changes: [
      'Avatars at the top right show who else is in the knowledge base.',
      'Wiki pages are saved in the knowledge base itself, and several people can write in the same page at once.',
      'The concept panel is redesigned: the type as a coloured tab, a large title, the page, and the data fields in a compact **Data** section. Drag its edge to make it wider.',
      'Cards are softer, coloured by type, and clearly show whether they are open or selected.',
      'A concept without wiki text counts as unfinished, and the panel says what is still missing.',
      'Knowledge bases can follow different schemas, such as music or recipes.',
    ],
  },
  {
    version: '0.4',
    date: '2026-02-12',
    title: 'Editing together',
    changes: [
      'Several people can work in the same knowledge base at once. New concepts, edits and moved cards appear for everyone straight away.',
      'After a dropped connection the editor reconnects and catches up.',
    ],
  },
  {
    version: '0.3',
    date: '2025-11-29',
    title: 'What still needs work',
    changes: [
      '**Fit map** brings the whole graph into view, and a layout menu offers several automatic arrangements.',
      'A to-do tab on the left lists concepts that are not finished; click one to open it with the missing field highlighted.',
      'Unfinished concepts show their title in a handwritten-style font.',
    ],
  },
  {
    version: '0.2',
    date: '2025-10-31',
    title: 'A page for every concept',
    changes: [
      'Click a concept to open its wiki page beside the map.',
      'Wiki links in a page take you to the concept they name.',
      'The concept you open grows a little; concepts further away fade and their arrows lose their labels, so the neighbourhood stands out.',
    ],
  },
  {
    version: '0.1',
    date: '2025-10-24',
    title: 'The graph on screen',
    changes: [
      'The knowledge graph is drawn as a map of cards and arrows.',
      'The map lays itself out, so related concepts end up near each other.',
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
