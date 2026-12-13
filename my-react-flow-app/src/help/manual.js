/**
 * The Kennisbaas manual, shared by the dialog, standalone help pages and PDF.
 *
 * MAINTENANCE RULE (also in AGENTS.md, "Help, releases and tooltips"):
 * whenever behaviour, controls or shortcuts change, update the row that
 * explains them here, in the same commit. Shortcut keys come from shortcuts.js.
 * Every row must be true of the editor as it ships; check it against the code,
 * not against a plan. Where the editor behaves oddly, say only what is true.
 *
 * Shape: tabs → sections → rows. A row is
 *   { id, term, body, figure?, roles?, commands? }
 * - term and body use the inline markup in markup.js: **Interface name**,
 *   `Mod+K` for keys, `[[` for typed text.
 * - figure: an id in figures.jsx; the drawing follows what the editor draws.
 * - roles: ['admin'] or ['owner'] marks rows (or whole sections) only some
 *   people can use. Everyone sees every row, so members know whom to ask.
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
        id: 'screen',
        title: 'The screen',
        rows: [
          {
            id: 'screen-map',
            term: 'The map',
            body: 'Every concept is a card; relations are the arrows between them. The map fills the screen behind everything else.',
            figure: 'screen',
          },
          {
            id: 'screen-panel',
            term: 'The panel',
            body: 'Click a card and its page opens on the left: the type as a coloured tab, the title, its domains if your knowledge base has them, the wiki text, and **Data** at the bottom. Drag the panel’s right edge to make it wider; double-click the edge to go back to the standard width.',
          },
          {
            id: 'screen-top-right',
            term: 'Top right',
            body: 'The knowledge base and the team you are working in, your avatar, and the avatars of the others who are here.',
          },
          {
            id: 'screen-bottom',
            term: 'Bottom corners',
            body: 'Bottom left, a line says whether your changes are saved. Bottom right, one bar groups **Cut**, **Copy**, **Paste**, **Undo** and **Redo**, and **Fit map**. The round open-book **Help** button overlaps the bar and opens this manual. You can also press **?**.',
          },
          {
            id: 'screen-help',
            term: 'Read and share help',
            body: 'In the manual, **Open in new tab** opens the topic you are reading in a separate browser tab, or keeps your search if you are searching. The help pages work without signing in. Their contents and topic headings link to individual sections and topics, so you can bookmark or share them. **Download complete manual (PDF)**, in both views, downloads all topics, drawings, keyboard shortcuts and release notes.',
          },
          {
            id: 'screen-todo',
            term: 'Left edge',
            body: 'The **To-do** and **Changes** tabs share a panel on the left edge. To-do lists unfinished concepts. Changes shows who changed what in this knowledge base. Click a tab to open it or switch panels; click the active tab again, click outside the panel, or press `Esc` inside it to close.',
          },
        ],
      },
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
            term: 'Fit map',
            body: '**Fit map** at the bottom right brings the whole map into view. It also closes the open concept and clears the selection.',
            commands: ['view.fitMap'],
          },
          {
            id: 'zoom-100',
            term: 'Zoom to 100%',
            body: 'Right-click empty canvas and choose **Zoom to 100%**.',
            commands: ['view.zoomTo100'],
          },
          {
            id: 'back-forward',
            term: 'Back and Forward',
            body: 'Every concept you open has its own web address, so you can bookmark or share it. The browser’s Back and Forward move between the concepts you opened; they never undo an edit.',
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
            body: 'Click a card to open its page. The card grows a little, the cards it is related to stay clear, and cards further away fade; the names on their arrows disappear.',
            figure: 'focus',
          },
          {
            id: 'concept-add',
            term: 'Add',
            body: 'Double-click empty canvas, or right-click it and choose **Add concept**. Pick a type, then type the name. `Esc` in the type list keeps it untyped for now: a UFC, an unidentified flying concept.',
          },
          {
            id: 'concept-types',
            term: 'Types',
            body: 'The coloured tab on a card names its type; the types come from your knowledge base’s schema. Some types show details under the title, such as a song’s year and album.',
            figure: 'card',
          },
          {
            id: 'concept-rename',
            term: 'Rename',
            body: 'Double-click the card, click the title in the panel (or press `Enter` on it), or right-click the card and choose **Edit title**. `Enter`, `Tab` or clicking elsewhere keeps the new title; `Esc` puts the old one back, and in the panel it also closes the panel. Everyone sees the change as you type.',
            commands: ['node.startRename'],
          },
          {
            id: 'concept-change-type',
            term: 'Change type',
            body: 'Right-click the card and choose **Change type**.',
          },
          {
            id: 'concept-move',
            term: 'Move',
            body: 'Drag the card. The others see it in its new place when you let go.',
          },
          {
            id: 'concept-delete',
            term: 'Delete',
            body: '`Backspace` or `Delete` removes the open concept, or right-click the card and choose **Delete concept**. Its relations go with it, and links to it in other pages show it is gone. You are not asked first: `Mod+Z` brings the concept back with its relations and its wiki text.',
            commands: ['node.delete'],
          },
          {
            id: 'undo',
            term: 'Undo and redo',
            body: '`Mod+Z` undoes your last change on the map; `Mod+Shift+Z` or `Mod+Y` redoes it. The two arrows at the bottom right do the same and say which change is next. A paste, a cut, a duplicate and a delete of several concepts are each one step. Each tab remembers your own last 100 changes until you reload or close it; what other people changed is never undone, and a field someone changed after you keeps their value. While you type in the wiki, the same keys undo and redo your typing there.',
            commands: ['edit.undo', 'edit.redo'],
          },
          {
            id: 'concept-copy-paste',
            term: 'Copy, cut, paste and duplicate',
            body: '`Mod+C` copies the selected concepts, `Mod+X` cuts them and `Mod+V` pastes them; `Mod+D` makes a copy right next to them. With nothing selected, they act on the open concept. A copy takes the concepts, the relations between them and their wiki text. A relation to a concept you did not copy stays behind. More under “Copy and paste”.',
            commands: ['node.copy'],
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
            body: 'Point at a card and small dots appear on its edges. Drag from a dot onto another card. Two concepts have at most one relation, and a concept cannot be related to itself.',
            figure: 'handles',
          },
          {
            id: 'relation-new-concept',
            term: 'New concept and relation',
            body: 'Drag from a dot and let go on empty space. Pick a type for the new concept, name the relation, then press `Tab` to name the new concept.',
          },
          {
            id: 'relation-label',
            term: 'Name a relation',
            body: 'The name opens for typing right after you connect. Later, double-click the arrow, or right-click it and choose **Edit label**. `Enter` keeps the name; `Esc` puts the old one back. A relation without a name shows `????`.',
            commands: ['edge.startEditLabel'],
          },
          {
            id: 'relation-direction',
            term: 'Direction',
            body: 'The arrow shows how the name reads, for example “plays”. Right-click it and choose **Flip direction** to turn the arrow around; it then shows the name for the other way, such as “played by”, and asks for one if it has none yet.',
            figure: 'direction',
            commands: ['edge.flipDirection'],
          },
          {
            id: 'relation-delete',
            term: 'Delete a relation',
            body: 'Right-click the arrow and choose **Delete relation**. Links in the wiki that relied on it then show the relation is missing.',
            commands: ['edge.delete'],
          },
        ],
      },
      {
        id: 'wiki',
        title: 'Write the page',
        rows: [
          {
            id: 'wiki-text',
            term: 'The text',
            body: 'The text in the panel is the concept’s wiki page. It is saved as you type; there is no save button. Others can write in the same page at the same time, and you see where they are typing.',
          },
          {
            id: 'wiki-format',
            term: 'Format',
            body: 'Select text and a toolbar appears: bold, italic, inline code, paragraph or heading (H1 to H3), bullet and numbered lists, quote, code block, and links. Point at a button to see its name, and its shortcut where it has one.',
            figure: 'toolbar',
          },
          {
            id: 'wiki-lists',
            term: 'Lists',
            body: `Typing \`- \` or \`1. \` at the start of a line starts a list; ${keysMarkup(SHORTCUTS.bulletList)} and ${keysMarkup(SHORTCUTS.numberedList)} turn lines into one. \`Enter\` on an empty item ends the list.`,
          },
          {
            id: 'wiki-link-concept',
            term: 'Link a concept',
            body: `Type \`[[\`, or press ${keysMarkup(SHORTCUTS.linkConcept)} or ${keysMarkup(SHORTCUTS.linkConceptShort)}, and choose from the suggestions; selected text becomes the search. If the two concepts were not related yet, choosing one also adds a relation without a name (\`????\`) that you can name on the map.`,
          },
          {
            id: 'wiki-new-concept',
            term: 'New concept from the page',
            body: 'In the suggestions, choose **Create new** and pick a type. The new concept appears on a pale yellow card next to the one you are writing in, joins the to-do list, and your page stays open.',
          },
          {
            id: 'wiki-web-link',
            term: 'Link a web page',
            body: 'Select text and click the globe in the toolbar, or open the link suggestions and choose **Link to URL…**.',
          },
          {
            id: 'wiki-change-link',
            term: 'Change a link',
            body: 'Put the cursor in a link. For a concept: **Go to** or **Unlink**. For a web page: **Open**, **Unlink**, or edit the address. Pointing at a concept link also offers **Go to**.',
          },
          {
            id: 'wiki-data',
            term: 'Data',
            body: '**Data** at the bottom of the panel holds the fields of the concept’s type. Type directly in a single-value field to edit it. If a field allows several values, choose an unused option, or type one value and click **Add** or press `Enter`. Click the cross beside a value to remove it. You can leave any field empty, even one marked *: the mark means the field is needed to finish the concept, not to save it.',
          },
        ],
      },
      {
        id: 'finish',
        title: 'Finish what you started',
        rows: [
          {
            id: 'unfinished',
            term: 'Unfinished',
            body: 'A concept is unfinished while it has no type (a UFC), no title (or `????`), no wiki text, or an empty field its type needs to be considered finished. In some knowledge bases that includes a domain. Its title then shows in a typewriter font, a red line circles the card, and the panel says what is missing.',
            figure: 'unfinished',
          },
          {
            id: 'todo',
            term: 'To-do tab',
            body: 'The tab on the left edge lists every unfinished concept and what it still needs. Click one to open it; a missing data field or domain is highlighted.',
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
        id: 'selection',
        title: 'Several concepts at once',
        rows: [
          {
            id: 'select',
            term: 'Select',
            body: 'Drag on empty canvas to draw a box; every card it touches is selected. As you shrink the box, cards outside it are deselected. `Shift`-click adds a card or takes it out again. The open concept stays open.',
            figure: 'selection',
          },
          {
            id: 'move-together',
            term: 'Move together',
            body: 'Drag any selected card and the whole selection moves with it.',
          },
          {
            id: 'delete-together',
            term: 'Delete together',
            body: '`Backspace` or `Delete` removes every selected concept at once, without asking; one `Mod+Z` brings them all back.',
          },
          {
            id: 'select-all',
            term: 'Select all',
            body: '`Mod+A` on the map selects every card on it, including those off screen. The open concept stays open.',
            commands: ['navigation.selectAll'],
          },
          {
            id: 'clear-selection',
            term: 'Clear',
            body: '`Esc`, a click on empty canvas (which also closes the open concept), or right-click empty canvas and choose **Deselect** (it says how many). Double-clicking a card in a selection renames just that card.',
          },
        ],
      },
      {
        id: 'layout-tools',
        title: 'Arrange the map',
        rows: [
          {
            id: 'snap-grid',
            term: 'Show the grid',
            body: '**Snap grid** in the bottom toolbar shows or hides dots at the intersections of a 12-unit grid. While it is on, moving cards snaps them to it. Zooming out hides dots once they are less than 3 screen pixels apart, without turning snapping off. Turning the grid on does not move existing cards. A dragged selection keeps its relative spacing: its top-left corner snaps, rather than each card separately. Normal card widths and heights are multiples of 12; the temporary enlargement of selected or open cards stays.',
          },
          {
            id: 'selection-layout',
            term: 'Arrange a selection',
            body: 'Open **Layout** in the bottom toolbar. **Snap to grid** rounds every selected card to its nearest grid point, even when the grid is hidden; it needs at least one selected card. **Make row**, **Make columns**, **Make circle** and **Make network** need at least two. Only the selected cards move, they remain selected, and one **Undo** brings their positions back.',
          },
          {
            id: 'layout-rows-columns',
            term: 'Rows and columns',
            body: '**Make row** follows the cards’ current left-to-right order. **Make columns** follows their reading order and offers 1, 2, 3, 4, 5, 10, 15 or 20 columns; **1 column** stacks them top-to-bottom. Arrangements start at the selection’s top-left and leave 36 units between normal card borders. With the grid on, their final positions also snap to it.',
          },
          {
            id: 'selected-layout-algorithms',
            term: 'Automatic arrangements',
            body: '**Make circle** arranges the selected concepts in a ring using AVSDF. **Make network** uses fCoSE to arrange them around their relations. Both commands use only the selected concepts and the relations between them. Unselected concepts stay where they are.',
          },
          {
            id: 'layout-transitions',
            term: 'Animation and undo',
            body: 'Row, column, circle and network arrangements animate into place. Others see the final arrangement, not the intermediate frames. **Undo** during a transition cancels it without touching earlier history. Devices set to reduced motion skip the transition.',
          },
          {
            id: 'border-snap-lines',
            term: 'Align while dragging',
            body: 'Dashed guides align matching card borders or centers, appearing and snapping at the same distance: within 6 screen pixels. They use the grid-dot color with a stronger stroke, 6-pixel dashes and 3-pixel gaps. Move the pointer farther to release a snap. A dragged selection aligns by its outer bounds and center without changing its internal spacing. Guides override the grid. Only visible cards within 67% of the canvas size along the guide can supply one: height for vertical guides, width for horizontal guides. Nearly coincident guides keep the nearer source.',
          },
        ],
      },
      {
        id: 'copy-paste',
        title: 'Copy and paste',
        rows: [
          {
            id: 'paste-where',
            term: 'Where a paste lands',
            body: 'With the pointer on the map, pasted cards land centred under it; otherwise in the middle of the map you can see. Paste again without moving and each new copy steps a little down and to the right. The pasted cards are selected afterwards, and the open concept stays open. If they do not fit on screen, the map moves to show them.',
            commands: ['node.paste'],
          },
          {
            id: 'paste-titles',
            term: 'Titles ending in “(copy)”',
            body: 'A pasted concept keeps its title unless the knowledge base already has a concept with that title. Then it is called “(copy)”, “(copy 2)” and so on: wiki links find a concept by its title, so two concepts with one title would make links point at the wrong one. Links between the concepts you copied point at the new copies.',
          },
          {
            id: 'cut-restore',
            term: 'Cut and bring back',
            body: '`Mod+X` removes the concepts at once, without asking. The first paste in the same knowledge base, in the same tab and before you reload or close it, brings them back with their wiki text and their relations, also those to concepts you did not cut that are still there, so links to them from other pages work again. A paste anywhere else, or a second paste, makes copies. Copying or cutting other concepts first, or signing out, loses the cut; pasting other concepts in between does not.',
            commands: ['node.cut'],
          },
          {
            id: 'paste-elsewhere',
            term: 'Into another knowledge base',
            body: 'Copy in one knowledge base and paste in another. Whatever that knowledge base does not have stays out: a concept of an unknown type arrives untyped, data fields it does not have are left out, and a message lists what was left out. A pasted concept keeps only the domains your team works in. Links to concepts that knowledge base does not have show they are broken.',
          },
          {
            id: 'duplicate',
            term: 'Duplicate',
            body: '`Mod+D` puts a copy of the selection just below and to the right of it, and selects the copy. What you copied earlier stays ready to paste.',
            commands: ['node.duplicate'],
          },
          {
            id: 'copy-menu',
            term: 'From the menu',
            body: 'Right-click a selected card and **Copy**, **Cut**, **Duplicate** and **Delete** act on the whole selection; the menu says how many. On a card that is not selected they act on that card alone. Right-click empty canvas and choose **Paste here** to paste at that spot; it stays greyed out until you have copied concepts.',
          },
          {
            id: 'yaml-fragment',
            term: 'Export and import YAML',
            body: 'Right-click a selected card and choose **Export YAML** to download a `.kb.yaml` file with those concepts, their wiki text, the arrows between them and the full schema. On an unselected card this exports just that concept, still with the full schema. Your latest edits must be saved first; if they are not, the export asks you to try again in a moment. Only the domains your team works in are kept, and wiki links to concepts outside the file become plain text; a message says what was left out. To add a file to an existing knowledge base, right-click empty canvas and choose **Import YAML here**. The file picker takes `.kb.yaml` files and older `.yaml` files. Review the counts, the title changes and any warnings, then choose **Import fragment**. Import adds copies at the chosen spot without replacing anything or changing the schema, and the copies are one step to undo. The message under the map says **Saving…** until the copies are saved; if saving is not confirmed, it says so, and you should not import again unless you want another copy. The knowledge base must have every type and field in the file, and a domain on a concept must be one your team works in. A file with only a schema has nothing to add, and a file exported from a whole knowledge base is added the same way.',
          },
          {
            id: 'yaml-schema',
            term: 'Export the schema as YAML',
            body: 'Right-click empty canvas and choose **Export schema as YAML** to download a `.kb.yaml` file with every concept type, arrow type and field of this knowledge base, including those no concept uses, and its complete list of domains. It does not contain your graph or wiki articles, and you cannot add it to a map. An administrator can start another knowledge base from it. You can export the schema while editing is paused.',
          },
          {
            id: 'copy-toolbar',
            term: 'From the toolbar',
            body: '**Cut** and **Copy** at the bottom right act on the selected concepts, or on the open concept if none are selected. **Paste** uses the graph clipboard already available in the app and places the concepts in the middle of the visible map. Use `Mod+V` to read the system clipboard, for example after copying in another browser. Point at a button to see its name and shortcut. While editing is paused, you can still copy, but not cut or paste.',
          },
          {
            id: 'copy-image',
            term: 'Paste into another application',
            body: '**Copy** and **Cut**, from the keyboard, toolbar or menu, also put a PNG picture on the clipboard alongside the editable concepts and a plain-text list of their titles. The picture includes the copied cards and the relations between them, even off screen, on a white background without selection highlights or fading. It does not show wiki articles; those remain included in the editable graph. Large pictures are scaled down. The receiving application chooses which format to paste. If the image cannot be copied, a message says so; the concepts remain available to paste.',
          },
          {
            id: 'copy-text',
            term: 'Text stays text',
            body: 'In the wiki and in a title or any other field, `Mod+C`, `Mod+X`, `Mod+V` and `Mod+A` work on text as usual, never on concepts. `Mod+C` also copies text you have selected elsewhere on the page.',
          },
        ],
      },
      {
        id: 'links',
        title: 'Wiki links in depth',
        rows: [
          {
            id: 'link-colours',
            term: 'Colours',
            body: 'A link takes the colour of its concept’s type, and keeps working when that concept is renamed.',
          },
          {
            id: 'link-states',
            term: 'States',
            body: 'Struck through with a red “!”: the relation behind the link was removed (“Relation missing”) or the concept was deleted (“Concept not found”). A dotted underline: the concept is outside your team’s domains, so the link cannot be followed.',
            figure: 'link-states',
          },
          {
            id: 'link-repair',
            term: 'Repair',
            body: 'Click a struck-through link: **Re-link to** adds the relation again, without a name (`????`); or choose **Link to other concept**, **Create new concept** or **Remove link**.',
          },
          {
            id: 'link-unmentioned',
            term: 'Not yet mentioned',
            body: 'Relations on the map that the text does not link to yet are listed at the end of the page, under “Relations not (yet) mentioned”. Point at one for **Insert in text** or **Go to**.',
          },
        ],
      },
      {
        id: 'domains',
        title: 'Domains',
        rows: [
          {
            id: 'domains-what',
            term: 'What they are',
            body: 'Some knowledge bases, such as DEMAND, divide their concepts into domains. An administrator decides which domains each team works in. Other knowledge bases have no domains and none of this applies.',
          },
          {
            id: 'domains-tag',
            term: 'Tag a concept',
            body: 'Under the title in the panel: **Add** and choose, or × to remove one. If your team works in one domain, new concepts get it as soon as they have a type, and it cannot be changed here.',
            figure: 'domains',
          },
          {
            id: 'domains-view',
            term: 'What you see',
            body: 'Your team sees the concepts in its domains, plus those without a domain; a team without domains sees an empty map. A concept moved out of your domains disappears from your map, and links to it get a dotted underline.',
          },
        ],
      },
      {
        id: 'together',
        title: 'Working together',
        rows: [
          {
            id: 'who-is-here',
            term: 'Who is here',
            body: 'The avatars at the top right show who else is in this knowledge base; yours is the larger one. Up to seven others are shown, then a count. Point at an avatar for the name.',
            figure: 'presence',
          },
          {
            id: 'changes',
            term: 'Changes tab',
            body: 'Open **Changes** on the left edge to read saved activity from the last 90 days, newest first. It includes concept and relation creation and deletion, labels, properties, type changes, arrow direction, movements, layouts and wiki editing activity. Entries show the contributors and when they changed something. Edits affecting more than two concepts and relations combined show counts in the title; expand them for all affected names. Rename titles show both the old and new label.',
          },
          {
            id: 'changes-details',
            term: 'Inspect a change',
            body: 'Expand a graph entry to see its recorded details, such as old and new values or movement coordinates. Wiki entries report editing activity, not a comparison of the text. Follow a linked title to close the drawer and reveal that exact concept or relation on the map. A deleted object is unavailable. Changes is a record of activity, not a way to restore old versions; use **Undo** for your own recent edits.',
          },
          {
            id: 'changes-movements',
            term: 'Grouped movements',
            body: 'Movement titles describe the net direction: left, right, up, down, or a combination. A drift of up to 20 degrees from an axis still counts as straight; groups without a shared direction say they moved in different directions. When more than two concepts move together, including a layout, expand the count to see all their names without coordinates. Movements of one or two concepts keep their names in the description and their before, after and net coordinates in the details.',
          },
          {
            id: 'changes-filter',
            term: 'Filter changes',
            body: 'Choose a **Contributor**, a **Change type**, or both. **Clear filters** returns to **Everyone** and **All types**. **Load older changes** adds the next page within the retained 90 days.',
          },
          {
            id: 'changes-reading',
            term: 'Keep your place',
            body: 'While you read older entries, incoming activity does not pull you back to the top. **New changes** takes you to the newest activity. Closing Changes or switching to To-do keeps your reading position and expanded entries for when you return.',
          },
          {
            id: 'changes-unseen',
            term: 'Unseen activity',
            body: 'A dot on the **Changes** tab means someone else has contributed activity you have not yet seen in this browser. It clears when the newest unfiltered activity is shown. Reading only filtered or older entries does not clear it. This is a private marker for your account and knowledge base in this browser, not a read receipt for other people.',
          },
          {
            id: 'saved',
            term: 'Saved',
            body: 'There is no save button. The line at the bottom left says **Saving...**, then **Saved at** and the time; **Not saved yet** means: keep this page open. Before you change anything it says the current version is safely stored. A yellow **Not saved** card means a change could not be stored: reconnect or try again before you close the page.',
          },
          {
            id: 'connection-lost',
            term: 'Connection lost',
            body: 'A countdown at the bottom left shows how long you can keep editing. After that, editing pauses until the connection is back; you can still look around, select and copy. Keep the tab open.',
          },
          {
            id: 'changes-lost',
            term: 'Changes lost',
            body: 'If the connection broke and some of your changes could not be kept, a yellow card says so and the editor carries on with the latest version from the server.',
          },
          {
            id: 'signed-out',
            term: 'Signed out',
            body: 'When your sign-in expires, a “Session expired” dialog asks you to sign in again; afterwards you are back where you were.',
          },
          {
            id: 'full',
            term: 'Full',
            body: 'A knowledge base holds up to 10,000 concepts and relations together. When it is full, the editor says so; delete something to make room.',
          },
        ],
      },
      {
        id: 'switching',
        title: 'Knowledge bases and teams',
        rows: [
          {
            id: 'choose-kb',
            term: 'Choosing',
            body: 'After signing in you choose a knowledge base, listed under the team you would enter it with. The last one you used in this browser opens directly.',
          },
          {
            id: 'switch-kb',
            term: 'Switching',
            body: 'Click the knowledge base or team name at the top right and choose a row. Another knowledge base opens once your latest edits are saved; until then you are asked to keep the tab open and try again. “Please wait a moment” covers the switch, and if it fails you can return to where you were.',
          },
          {
            id: 'one-per-tab',
            term: 'One per tab',
            body: 'Each browser tab enters a knowledge base on its own, so two tabs can show two knowledge bases.',
          },
          {
            id: 'admin-access',
            term: 'Administrator access',
            body: 'Administrators can enter any knowledge base without being in a team for it. They see every domain.',
            roles: ['admin'],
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
        id: 'roles',
        title: 'Who can do what',
        rows: [
          {
            id: 'role-member',
            term: 'Members',
            body: 'Work in the knowledge bases assigned to their teams. They see their teams, the members and the pending invitations, invite people by email, and can revoke the invitations they sent.',
          },
          {
            id: 'role-owner',
            term: 'Team owners',
            body: 'Everything a member can do, plus: make others owner or member, remove members, revoke any of the team’s invitations, and rename or delete the team.',
          },
          {
            id: 'role-admin',
            term: 'Administrators',
            body: 'Everything, in every team, plus: enter any knowledge base, add existing users to teams, create, rename and delete knowledge bases, assign teams and their domains, and manage users and administrator rights.',
          },
          {
            id: 'role-none',
            term: 'Without an account',
            body: 'People an administrator adds have an account straight away. Someone invited to a team by email gets one when they accept. People reading a published knowledge base need no account and never see the editor.',
          },
        ],
      },
      {
        id: 'account',
        title: 'Your account',
        rows: [
          {
            id: 'account-settings',
            term: 'Account settings',
            body: 'Click your avatar and choose **Account settings**: your name, email address and teams, and **Change password** (at least 8 characters).',
          },
          {
            id: 'forgot-password',
            term: 'Forgotten password',
            body: '**Forgot your password?** on the sign-in screen emails you a link. It works once and expires after 30 minutes by default.',
          },
          {
            id: 'invitations',
            term: 'Invitations',
            body: 'The link in an invitation email lets you choose a password (or enter the one you have) and join the team as a member; accepting signs you in. The link expires after 7 days by default. **Decline invitation** needs no account.',
          },
          {
            id: 'log-out',
            term: 'Log out',
            body: 'Click your avatar and choose **Log out**.',
          },
        ],
      },
      {
        id: 'teams-panel',
        title: 'Teams panel',
        rows: [
          {
            id: 'team-new',
            term: 'New team',
            body: 'Click your avatar, choose **Teams**, then **New team**. You become its owner.',
          },
          {
            id: 'team-invite',
            term: 'Invite',
            body: 'Type an email address under **Invite by email**. Pending invitations are listed with **Revoke**; inviting the same address again sends the email again. The link expires after 7 days by default.',
          },
          {
            id: 'team-owners',
            term: 'Owners and members',
            body: '**Make owner** and **Make member** apply at once. **Remove** asks first. The last owner of a team cannot make themselves a member.',
            roles: ['owner'],
          },
          {
            id: 'team-rename-delete',
            term: 'Rename and delete',
            body: '**Rename** changes the team’s name. **Delete team** asks first and removes the team with its memberships and invitations.',
            roles: ['owner'],
          },
          {
            id: 'team-leave',
            term: 'Leaving a team',
            body: 'You cannot leave a team yourself; ask a team owner or an administrator to remove you.',
          },
          {
            id: 'team-add-user',
            term: 'Add an existing user',
            body: 'Choose a user and click **Add**: they join as a member at once, without an email.',
            roles: ['admin'],
          },
          {
            id: 'team-keyboard',
            term: 'With the keyboard',
            body: 'The list of teams is one stop for `Tab`; the arrow keys, `Home` and `End` move through it. Forms are sent with `Enter`, and say what is missing.',
          },
        ],
      },
      {
        id: 'kb-panel',
        title: 'Knowledge bases panel',
        roles: ['admin'],
        rows: [
          {
            id: 'kb-create',
            term: 'Create',
            body: '**New knowledgebase** asks for a name and either a built-in schema or **From .kb.yaml**. The schema cannot be changed later. The knowledge base chooser offers the same form to administrators.',
          },
          {
            id: 'kb-from-file',
            term: 'From a .kb.yaml file',
            body: 'Choose **From .kb.yaml**, pick the file, give the knowledge base a name, choose **Schema only** (the default) or **Schema and data**, then **Preview file**. The preview shows the schema and its types. With **Schema and data** it counts the concepts, arrows and wiki articles that will be created; with **Schema only** it says how many records in the file will be skipped. Problems are listed with their place in the file. Choose **Create knowledgebase** to start. Closing the form does not cancel creation; the new knowledge base appears in the list when it is ready. The file must contain a schema: a file with only data cannot create a knowledge base. The new knowledge base has no example data and no team, so assign teams under **Teams**; the domains in the file become its list of domains.',
          },
          {
            id: 'kb-export',
            term: 'Export',
            body: 'The **Export** button on a row downloads the whole knowledge base as a `.kb.yaml` file: the schema, every concept, wiki article and arrow with their domains, also those no team can see, and concepts not yet placed on the map. It does not contain teams, accounts, history or publishing settings, so it copies a knowledge base but is not a backup. A message says if something could not be exported exactly.',
          },
          {
            id: 'kb-rename',
            term: 'Rename',
            body: '**Rename** changes the name; the web address stays the same.',
          },
          {
            id: 'kb-delete',
            term: 'Delete',
            body: '**Delete** asks first and removes everything in the knowledge base for good.',
          },
          {
            id: 'kb-teams',
            term: 'Teams',
            body: '**Teams** lists every team with **Assign** or **Unassign**; both apply at once, and a newly assigned team gets every domain. In knowledge bases with domains you also keep the list of domains there and choose which domains each team works in. Removing a domain hides concepts tagged only with it from everyone, administrators included.',
          },
          {
            id: 'kb-publish',
            term: 'Publishing',
            body: 'Publishing a knowledge base for readers without an account is not in the app yet.',
          },
        ],
      },
      {
        id: 'users-panel',
        title: 'Users panel',
        roles: ['admin'],
        rows: [
          {
            id: 'user-add',
            term: 'Add a user',
            body: '**Add user** asks for an email address and a name; **Grant admin rights** makes them an administrator. **Send invitation** emails them a link to choose a password, or tick **Set a temporary password instead of sending an invite** and click **Create user**.',
          },
          {
            id: 'user-admin',
            term: 'Administrator rights',
            body: '**Make admin** and **Revoke admin** apply at once. The last administrator cannot lose those rights or be deleted.',
          },
          {
            id: 'user-resend',
            term: 'Resend invite',
            body: '**Resend invite** emails a new activation link; following it sets a new password.',
          },
          {
            id: 'user-delete',
            term: 'Delete',
            body: '**Delete** asks first; the person can then no longer sign in.',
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
          { id: 'key-zoom', term: '`Mod` + scroll', body: 'Zoom in and out.' },
          { id: 'key-shift-click', term: '`Shift` + click', body: 'Add a card to the selection, or take it out.' },
          { id: 'key-clear', term: '`Esc`', body: 'Clear the selection.' },
          { id: 'key-native-menu', term: '`Ctrl` + right-click', body: 'The browser’s own menu instead of the editor’s.' },
        ],
      },
      {
        id: 'keys-concepts',
        title: 'Concepts and relations',
        rows: [
          { id: 'key-delete', term: '`Backspace` or `Delete`', body: 'Delete the open concept or the selection.' },
          { id: 'key-undo', term: '`Mod+Z`', body: 'Undo your last change on the map, or your typing while you are in the wiki.' },
          { id: 'key-redo', term: '`Mod+Shift+Z` or `Mod+Y`', body: 'Redo what you just undid.' },
          { id: 'key-keep', term: '`Enter` or `Tab`', body: 'Keep a new title or relation name.' },
          { id: 'key-revert', term: '`Esc`', body: 'Put the old title or relation name back. In the panel’s title this also closes the panel.' },
          { id: 'key-tab-new', term: '`Tab`', body: 'After dropping a new relation on empty space: move from the relation’s name to the new concept’s name.' },
          { id: 'key-panel-title', term: '`Enter` on the panel title', body: 'Rename the open concept.' },
        ],
      },
      {
        id: 'keys-edit',
        title: 'Edit',
        rows: [
          { id: 'key-copy', term: keysMarkup(SHORTCUTS.copy), body: 'Copy the selected concepts, or the open one.' },
          { id: 'key-cut', term: keysMarkup(SHORTCUTS.cut), body: 'Cut them. They go at once; the first paste in this tab brings them back.' },
          { id: 'key-paste', term: keysMarkup(SHORTCUTS.paste), body: 'Paste under the pointer, or in the middle of the map.' },
          { id: 'key-duplicate', term: keysMarkup(SHORTCUTS.duplicate), body: 'Duplicate the selection next to it.' },
          { id: 'key-select-all', term: keysMarkup(SHORTCUTS.selectAll), body: 'Select every card on the map.' },
          { id: 'key-edit-text', term: 'In text', body: 'The same keys copy, cut, paste and select text, as anywhere else.' },
        ],
      },
      {
        id: 'keys-writing',
        title: 'Writing',
        rows: [
          { id: 'key-bold', term: keysMarkup(SHORTCUTS.bold), body: 'Bold.' },
          { id: 'key-italic', term: keysMarkup(SHORTCUTS.italic), body: 'Italic.' },
          { id: 'key-bullet-list', term: keysMarkup(SHORTCUTS.bulletList), body: 'Bullet list on or off.' },
          { id: 'key-numbered-list', term: keysMarkup(SHORTCUTS.numberedList), body: 'Numbered list on or off.' },
          { id: 'key-link-concept', term: `\`[[\`, ${keysMarkup(SHORTCUTS.linkConcept)} or ${keysMarkup(SHORTCUTS.linkConceptShort)}`, body: 'Open the link suggestions: a concept, or **Link to URL…** for a web page.' },
          { id: 'key-close-panel', term: '`Esc`', body: 'Close the panel.' },
        ],
      },
      {
        id: 'keys-menus',
        title: 'Suggestions and menus',
        rows: [
          { id: 'key-menu-move', term: '`Up` `Down`', body: 'Move through the suggestions or the type list.' },
          { id: 'key-menu-choose', term: '`Enter`', body: 'Choose. In the link suggestions `Tab` chooses too.' },
          { id: 'key-menu-close', term: '`Esc`', body: 'Close. In the type list for a new concept, this keeps it untyped.' },
        ],
      },
      {
        id: 'keys-panels',
        title: 'Panels and dialogs',
        rows: [
          { id: 'key-close', term: keysMarkup(SHORTCUTS.close), body: 'Close the dialog or panel you are in. When a button’s tooltip is showing, the first `Esc` may close just the tooltip.' },
          { id: 'key-tabs', term: '`Left` `Right` `Home` `End`', body: 'Move between tabs, here and in the management panels.' },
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
