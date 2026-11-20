import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';
import * as Y from 'yjs';
import { Provider as JotaiProvider, createStore } from 'jotai';
import { createEncoder, toUint8Array, writeVarString, writeVarUint, writeVarUint8Array } from 'lib0/encoding';
import { $createParagraphNode, $createTextNode, $getRoot, createEditor } from 'lexical';
import {
  createBindingV2__EXPERIMENTAL,
  syncLexicalUpdateToYjsV2__EXPERIMENTAL,
  syncYjsChangesToLexicalV2__EXPERIMENTAL,
} from '@lexical/yjs';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { useWikiYjsBinding } from '@/hooks/useWikiYjsBinding';
import { mswWorker } from '../msw-worker';
import { IS_MAC } from '@/utils/platform';
import musicSchema from '../../fixtures/musicSchema.json';

const feature = await loadFeature('./wiki-undo.feature');
const ROOT_NAME = 'wiki-root-entity-a';
const STARTING_TEXT = 'Saved starting text.';
const MOD = IS_MAC ? 'Meta' : 'Control';
const PAUSE_PAST_CAPTURE_WINDOW_MS = 600;

let screen;
let ydoc;
let collaborator;
let provider;
let transactionOrigins;
let wikiRegistry;
let seenKeydowns;
let canvasKeydowns;
function editorElement() {
  const element = document.querySelector('[data-testid="component-detail-panel"] [contenteditable="true"]');
  if (!(element instanceof HTMLElement)) throw new Error('Wiki editor is unavailable');
  return element;
}

// Visible text of the Yjs wiki root: the shared state, independent of Lexical.
function sharedText(node) {
  if (node instanceof Y.XmlText) return node.toDelta().map((op) => op.insert).join('');
  return node.toArray().map(sharedText).join('');
}

function sharedWikiText() {
  return sharedText(ydoc.getXmlElement(ROOT_NAME));
}

function captureDocument(value) {
  ydoc = value;
  transactionOrigins = [];
  value.on('afterTransaction', (transaction) => transactionOrigins.push(transaction.origin));
}

function captureProvider(value) {
  provider = value;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function RegistryProbe({ doc }) {
  wikiRegistry = useWikiYjsBinding(doc, 'component-team');
  return null;
}

async function renderWorkspace(props = {}) {
  seenKeydowns = [];
  canvasKeydowns = [];
  // Capture phase sees every press before the wiki; the bubble phase is where a
  // window-level graph shortcut would listen.
  const record = (event) => seenKeydowns.push(event);
  const reachCanvas = (event) => canvasKeydowns.push(event.key.toLowerCase());
  window.addEventListener('keydown', record, true);
  window.addEventListener('keydown', reachCanvas);
  cleanupListeners.push(() => {
    window.removeEventListener('keydown', record, true);
    window.removeEventListener('keydown', reachCanvas);
  });
  mswWorker.use(
    http.get('*/schema/knowledgebases/*/concept-types', () => HttpResponse.json({
      ...musicSchema,
      graph_subset_field: null,
      graph_subset: { field_name: null, values: [], assigned_values: [] },
    })),
  );
  screen = await render(
    <GraphWorkspace
      initialWiki={STARTING_TEXT}
      realSharedDrawer
      schemaContext={{ kbSlug: 'component-wiki', teamId: 'component-team' }}
      onDocumentReady={captureDocument}
      realProvider
      onProviderReady={captureProvider}
      {...props}
    />,
  );
  await expect.element(screen.getByText(STARTING_TEXT, { exact: true })).toBeVisible();
}

const cleanupListeners = [];

function placeCaretAtEnd() {
  const element = editorElement();
  element.focus();
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

async function typeAtEnd(text) {
  placeCaretAtEnd();
  await userEvent.keyboard(text);
  await expect.poll(() => editorElement().textContent).toContain(text);
}

function shortcut(key, { shift = false } = {}) {
  return shift ? `{${MOD}>}{Shift>}${key}{/Shift}{/${MOD}}` : `{${MOD}>}${key}{/${MOD}}`;
}

async function pressInEditor(keys) {
  if (!editorElement().contains(document.activeElement)) placeCaretAtEnd();
  await userEvent.keyboard(keys);
  // Undo and redo apply synchronously; give a wrongly ignored shortcut time to
  // show up so a "nothing changes" assertion cannot pass before it would act.
  await wait(100);
}

const undo = () => pressInEditor(shortcut('z'));
const redoShifted = () => pressInEditor(shortcut('z', { shift: true }));
const redoDedicated = () => pressInEditor(shortcut('y'));

// A headless second editor on its own Y.Doc: a genuine remote collaborator.
function createCollaborator() {
  const doc = new Y.Doc();
  const editor = createEditor({ namespace: 'collaborator', onError: (error) => { throw error; } });
  const standInProvider = {
    awareness: {
      getLocalState: () => null, getStates: () => new Map(), on() {}, off() {}, setLocalState() {},
    },
  };
  const binding = createBindingV2__EXPERIMENTAL(editor, ROOT_NAME, doc, new Map([[ROOT_NAME, doc]]), { rootName: ROOT_NAME });
  const removeUpdate = editor.registerUpdateListener(({
    prevEditorState, editorState, dirtyElements, dirtyLeaves, normalizedNodes, tags,
  }) => {
    syncLexicalUpdateToYjsV2__EXPERIMENTAL(
      binding, standInProvider, prevEditorState, editorState, dirtyElements, dirtyLeaves, normalizedNodes, tags,
    );
  });
  const receive = (events, transaction) => {
    if (transaction.origin !== binding) {
      syncYjsChangesToLexicalV2__EXPERIMENTAL(binding, standInProvider, events, transaction, false);
    }
  };
  binding.root.observeDeep(receive);
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(ydoc), 'collaborator:join');
  return {
    doc,
    editor,
    dispose() {
      removeUpdate();
      binding.root.unobserveDeep(receive);
      doc.destroy();
    },
  };
}

// The same bytes a Hocuspocus server relays: a sync "update" message for this
// room, handed to the rendered provider's own receiver.
function deliverThroughProvider(update) {
  const encoder = createEncoder();
  writeVarString(encoder, provider.effectiveName);
  writeVarUint(encoder, 0); // Hocuspocus MessageType.Sync
  writeVarUint(encoder, 2); // y-protocols messageYjsUpdate
  writeVarUint8Array(encoder, update);
  provider.onMessage({ data: toUint8Array(encoder) });
}

async function collaboratorJoins() {
  collaborator = createCollaborator();
  await expect.poll(() => collaborator.editor.getEditorState().read(() => $getRoot().getTextContent()))
    .toBe(STARTING_TEXT);
}

async function collaboratorAppendsParagraph(text) {
  collaborator.editor.update(() => {
    $getRoot().append($createParagraphNode().append($createTextNode(text)));
  }, { discrete: true });
  deliverThroughProvider(Y.encodeStateAsUpdate(collaborator.doc, Y.encodeStateVector(ydoc)));
  await expect.poll(() => editorElement().textContent).toContain(text);
}

async function expectArticle(expected) {
  await expect.poll(() => editorElement().textContent).toBe(expected);
  expect(sharedWikiText()).toBe(expected);
}

async function startLinkToNewConcept(query) {
  placeCaretAtEnd();
  await userEvent.keyboard('[BracketLeft][BracketLeft]');
  const input = screen.getByTestId('wiki-link-autocomplete-input');
  await expect.element(input).toBeEnabled();
  await input.fill(query);
  await expect.element(input).toHaveValue(query);
}

describeFeature(feature, ({ AfterEachScenario, Background, Scenario }) => {
  AfterEachScenario(async () => {
    await cleanup();
    collaborator?.dispose();
    collaborator = null;
    for (const remove of cleanupListeners.splice(0)) remove();
    ydoc = null;
    provider = null;
    wikiRegistry = null;
  });

  Background(({ Given }) => {
    Given('the wiki article "Saved starting text." is open for editing', () => renderWorkspace());
  });

  const typeEnd = (text) => () => typeAtEnd(text);
  const reads = (text) => () => expectArticle(text);

  Scenario('Mod+Z undoes my last typing', ({ When, And, Then }) => {
    When('I type " My own words." at the end of the article', typeEnd(' My own words.'));
    And('I undo with the keyboard shortcut', undo);
    Then('the article reads exactly "Saved starting text."', reads(STARTING_TEXT));
  });

  Scenario('Mod+Shift+Z redoes what I undid', ({ When, And, Then }) => {
    When('I type " My own words." at the end of the article', typeEnd(' My own words.'));
    And('I undo with the keyboard shortcut', undo);
    Then('the article reads exactly "Saved starting text."', reads(STARTING_TEXT));
    When('I redo with the shifted undo shortcut', redoShifted);
    Then('the article reads exactly "Saved starting text. My own words."', reads(`${STARTING_TEXT} My own words.`));
  });

  Scenario('Mod+Y redoes what I undid', ({ When, And, Then }) => {
    When('I type " My own words." at the end of the article', typeEnd(' My own words.'));
    And('I undo with the keyboard shortcut', undo);
    Then('the article reads exactly "Saved starting text."', reads(STARTING_TEXT));
    When('I redo with the dedicated redo shortcut', redoDedicated);
    Then('the article reads exactly "Saved starting text. My own words."', reads(`${STARTING_TEXT} My own words.`));
  });

  Scenario('Undo and redo walk back and forth through separate edits', ({ When, And, Then }) => {
    When('I type " Alpha." at the end of the article', typeEnd(' Alpha.'));
    And('I pause for over half a second', () => wait(PAUSE_PAST_CAPTURE_WINDOW_MS));
    And('I type " Beta." at the end of the article', typeEnd(' Beta.'));
    And('I undo with the keyboard shortcut', undo);
    Then('the article reads exactly "Saved starting text. Alpha."', reads(`${STARTING_TEXT} Alpha.`));
    When('I undo once more', undo);
    Then('the article reads exactly "Saved starting text."', reads(STARTING_TEXT));
    When('I redo with the dedicated redo shortcut', redoDedicated);
    Then('the article is back to "Saved starting text. Alpha."', reads(`${STARTING_TEXT} Alpha.`));
    When('I redo once more', redoDedicated);
    Then('the article is back to "Saved starting text. Alpha. Beta."', reads(`${STARTING_TEXT} Alpha. Beta.`));
  });

  Scenario("A collaborator's concurrent edit survives my undo", ({ Given, When, And, Then }) => {
    Given('a collaborator has the same article open', collaboratorJoins);
    When('I type " My own words." at the end of the article', typeEnd(' My own words.'));
    And('the collaborator, who has not seen my typing, appends the paragraph "Collaborator note."',
      () => collaboratorAppendsParagraph('Collaborator note.'));
    Then("the collaborator's change reached me from the real sync provider", () => {
      expect(provider.constructor.name).toBe('HocuspocusProvider');
      expect(transactionOrigins).toContain(provider);
    });
    When('I undo with the keyboard shortcut', undo);
    Then('the article reads exactly "Saved starting text.Collaborator note."', reads(`${STARTING_TEXT}Collaborator note.`));
  });

  Scenario('Undo does nothing when only a collaborator has edited', ({ Given, When, And, Then }) => {
    Given('a collaborator has the same article open', collaboratorJoins);
    When('the collaborator appends the paragraph "Collaborator note."', () => collaboratorAppendsParagraph('Collaborator note.'));
    And('I undo with the keyboard shortcut', undo);
    Then('the article reads exactly "Saved starting text.Collaborator note."', reads(`${STARTING_TEXT}Collaborator note.`));
  });

  Scenario('Loading the article is not an undoable step', ({ When, Then }) => {
    When('I undo with the keyboard shortcut', undo);
    Then('the article reads exactly "Saved starting text."', reads(STARTING_TEXT));
  });

  Scenario('Seeding the wiki registry is not an undoable step', ({ Given, When, And, Then }) => {
    Given('the wiki registry has no entries yet', async () => {
      ydoc.transact(() => ydoc.getMap('wikis').clear(), 'test:reset-registry');
      await screen.getByTestId('component-detail-panel').getByRole('textbox').click();
      await render(
        <JotaiProvider store={createStore()}>
          <RegistryProbe doc={ydoc} />
        </JotaiProvider>,
      );
      expect(wikiRegistry).toBeTruthy();
    });
    When('I type " My own words." at the end of the article', typeEnd(' My own words.'));
    And('all concepts get their wiki registered in bulk and one more concept registers its wiki', async () => {
      expect(await wikiRegistry.seedWikisIfEmpty(['entity-a', 'entity-b'], ydoc.getMap('entities'))).toBe(true);
      wikiRegistry.getWikiXmlFragment('entity-c');
    });
    And('I undo with the keyboard shortcut', undo);
    Then('the article reads exactly "Saved starting text."', reads(STARTING_TEXT));
    And('the wiki registry still holds exactly the registered wikis', () => {
      expect(transactionOrigins).toContain('wiki:bulk-seed');
      expect(transactionOrigins).toContain('wiki:register');
      expect(Object.fromEntries(ydoc.getMap('wikis').entries())).toEqual({
        'entity-a': 'registered',
        'entity-b': 'registered',
        'entity-c': 'registered',
      });
    });
  });

  Scenario('Closing the article ends its undo history', ({ When, And, Then }) => {
    When('I type " My own words." at the end of the article', typeEnd(' My own words.'));
    And('I undo with the keyboard shortcut', undo);
    Then('the article reads exactly "Saved starting text."', reads(STARTING_TEXT));
    When('I redo with the dedicated redo shortcut', redoDedicated);
    Then('the article is back to "Saved starting text. My own words."', reads(`${STARTING_TEXT} My own words.`));
    When('I close the article panel', () => userEvent.keyboard('{Escape}'));
    Then('the article editor is gone', async () => {
      await expect.element(screen.getByTestId('component-detail-panel')).not.toHaveAttribute('data-node-id');
      expect(document.querySelector('[data-testid="component-detail-panel"] [contenteditable="true"]')).toBeNull();
    });
    When('I reopen the article for the same concept', async () => {
      await screen.getByTestId('rf__node-entity-a').click();
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-a');
      await expect.poll(() => editorElement().textContent).toBe(`${STARTING_TEXT} My own words.`);
    });
    And('I undo right after reopening', undo);
    Then('the article still reads exactly "Saved starting text. My own words."', reads(`${STARTING_TEXT} My own words.`));
    When('I type " Fresh ending." at the end of the article', typeEnd(' Fresh ending.'));
    And('I undo once more', undo);
    Then('the article lost only the fresh ending and reads "Saved starting text. My own words."', reads(`${STARTING_TEXT} My own words.`));
  });

  Scenario('Undo and redo shortcuts stay inside the article editor', ({ When, And, Then }) => {
    When('I type " My own words." at the end of the article', typeEnd(' My own words.'));
    And('I press every undo and redo shortcut in the article', async () => {
      seenKeydowns.length = 0;
      canvasKeydowns.length = 0;
      await undo();
      await expectArticle(STARTING_TEXT);
      await redoShifted();
      await expectArticle(`${STARTING_TEXT} My own words.`);
      await undo();
      await expectArticle(STARTING_TEXT);
      await redoDedicated();
      await expectArticle(`${STARTING_TEXT} My own words.`);
    });
    Then('the editor handled each shortcut and none reached the graph canvas', () => {
      const shortcuts = seenKeydowns.filter((event) => event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y');
      expect(shortcuts).toHaveLength(4);
      for (const event of shortcuts) expect(event.defaultPrevented).toBe(true);
      expect(canvasKeydowns.filter((key) => key === 'z' || key === 'y')).toEqual([]);
    });
  });

  Scenario('Creating a concept from a link is one undo step', ({ When, And, Then }) => {
    When('I start a link to a brand new concept "Jazz Fusion"', () => startLinkToNewConcept('Jazz Fusion'));
    And('I pause for over half a second', () => wait(PAUSE_PAST_CAPTURE_WINDOW_MS));
    And('I create the concept from the link and keep it untyped', async () => {
      await screen.getByTestId('wiki-link-autocomplete-create').click();
      await expect.element(screen.getByTestId('type-selector-menu')).toBeVisible();
      await userEvent.keyboard('{Escape}');
      await expect.element(screen.getByRole('link', { name: 'Jazz Fusion', exact: true })).toBeVisible();
    });
    And('I undo with the keyboard shortcut', undo);
    Then('the article reads exactly "Saved starting text."', reads(STARTING_TEXT));
    And('the new concept and its arrow still exist in the graph', () => {
      expect(ydoc.getMap('entities').has('entity-created-1')).toBe(true);
      expect(ydoc.getMap('edges').has('edge-created-1')).toBe(true);
    });
    When('I redo with the dedicated redo shortcut', redoDedicated);
    Then('the article contains the link "Jazz Fusion"', async () => {
      await expect.element(screen.getByRole('link', { name: 'Jazz Fusion', exact: true })).toBeVisible();
    });
  });
});
