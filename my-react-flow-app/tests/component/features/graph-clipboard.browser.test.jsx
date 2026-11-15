import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { MemoryRouter } from 'react-router-dom';
import { FloatingButtonBar } from '@/components/FloatingButtonBar';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { CollaborationEditing } from '@/collaboration/collaborationSession';
import { graphClipboardStore } from '@/clipboard/graphClipboardStore';
import { buildClipboardPayload, serializeClipboardPayload } from '@/clipboard/graphClipboardFormat';
import { readWikiSnapshot } from '@/clipboard/wikiSnapshot';
import { IS_MAC, formatShortcut } from '@/utils/platform';
import {
  COPY_FAILED_MESSAGE,
  COPY_IN_TAB_MESSAGE,
  CUT_CHANGED_MESSAGE,
  CUT_IN_TAB_MESSAGE,
  CUT_TOO_LARGE_MESSAGE,
  UNREADABLE_CLIPBOARD_MESSAGE,
} from '@/hooks/useGraphClipboard';
import { insertGraphFragmentTransaction } from '@/yjs/graphTransactions';
import { createEdgeRecord, readGraphRecord } from '@/yjs/graphRecords';
import { CLIPBOARD_SINK_ATTRIBUTE } from '@/utils/keyTarget';
import schema from '../../fixtures/musicSchema.json';

// Runs the real transactions; a scenario can make one refuse, which no user
// action can provoke once the paste plan has checked capacity and wikis.
vi.mock('@/yjs/graphTransactions', { spy: true });

const feature = await loadFeature('./graph-clipboard.feature');

/**
 * Empty canvas below the two seeded cards, relative to the React Flow wrapper.
 * Pointer helpers get a fresh copy: the browser provider rescales the
 * position object it is given in place.
 */
const EMPTY_POINT = Object.freeze({ x: 250, y: 560 });
const CENTRAL_POINT = Object.freeze({ x: 200, y: 200 });
const DELETE_HINT = IS_MAC ? '⌫' : 'Del';

async function setup(props = {}) {
  graphClipboardStore.forget();
  let ydoc = null;
  const capture = (document) => { ydoc = document; };
  const screen = await render(<GraphWorkspace clipboard onDocumentReady={capture} {...props} />);
  await expect.element(screen.getByTestId('rf__node-entity-a')).toBeVisible();
  await expect.element(screen.getByTestId('rf__node-entity-b')).toBeVisible();
  return { screen, ydoc };
}

function entities(ydoc) {
  return Array.from(ydoc.getMap('entities').values(), readGraphRecord);
}

function entityOf(ydoc, id) {
  return readGraphRecord(ydoc.getMap('entities').get(id));
}

function edgeOf(ydoc, id) {
  return readGraphRecord(ydoc.getMap('edges').get(id));
}

/** A relation between concepts that do not exist: it only takes up capacity. */
function fillerEdge(index) {
  return createEdgeRecord({
    arrow_uuid: `filler-${index}`, type_name: 'generic_arrow', source_concept_uuid: 'void', target_concept_uuid: 'void', label_forward: 'x',
  }, schema);
}

function entityTitled(ydoc, label) {
  return entities(ydoc).find((entity) => entity.label === label) ?? null;
}

function selectedIds() {
  return [...document.querySelectorAll('.react-flow__node.selected')]
    .map((node) => node.getAttribute('data-id'))
    .sort();
}

function nodeSize(id) {
  const node = document.querySelector(`.react-flow__node[data-id="${id}"]`);
  return { width: node.offsetWidth, height: node.offsetHeight };
}

/** The current viewport transform: flow = (wrapper point - translate) / zoom. */
function viewport() {
  const matrix = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform);
  return { x: matrix.e, y: matrix.f, zoom: matrix.a };
}

function toFlow(point, transform = viewport()) {
  return { x: (point.x - transform.x) / transform.zoom, y: (point.y - transform.y) / transform.zoom };
}

async function pressShortcut(key) {
  const modifier = IS_MAC ? 'Meta' : 'Control';
  await userEvent.keyboard(`{${modifier}>}${key}{/${modifier}}`);
}

async function hoverEmptyCanvas(screen) {
  await userEvent.hover(screen.getByTestId('rf__wrapper'), { position: { ...EMPTY_POINT } });
}

async function openCanvasMenu(screen) {
  await screen.getByTestId('rf__wrapper').click({ button: 'right', position: { ...EMPTY_POINT } });
  await expect.element(screen.getByTestId('graph-context-menu')).toBeVisible();
}

function menuItem(testId) {
  return document.querySelector(`[data-testid="${testId}"]`);
}

function menuLabel(testId) {
  return menuItem(testId)?.querySelector('[data-slot="label"]')?.textContent ?? null;
}

function menuHint(testId) {
  return menuItem(testId)?.querySelector('[data-slot="shortcut"]')?.textContent ?? null;
}

async function systemClipboardText() {
  const receiver = document.createElement('textarea');
  document.body.append(receiver);
  try {
    receiver.focus();
    await userEvent.paste();
    return receiver.value;
  } finally {
    receiver.remove();
  }
}

function wikiLinks(state) {
  const links = [];
  const walk = (node) => {
    if (node.type === 'wiki-link') links.push(node);
    (node.children ?? []).forEach(walk);
  };
  walk(state.root);
  return links;
}

const scenarioSpies = [];

/** A spy that ends with its scenario at the latest. */
function spyForScenario(object, method) {
  const spy = vi.spyOn(object, method);
  scenarioSpies.push(spy);
  return spy;
}

function restoreScenarioSpies() {
  for (const spy of scenarioSpies.splice(0)) spy.mockRestore();
}

const SEEDED_RELATION = Object.freeze({
  arrow_uuid: 'edge-a-b',
  type_name: 'generic_arrow',
  source_concept_uuid: 'entity-a',
  target_concept_uuid: 'entity-b',
  label_forward: 'member of',
  label_backward: 'has member',
  flipped_direction: false,
});

function openDialog() {
  return (
    <Dialog open>
      <DialogContent>
        <DialogTitle>Settings</DialogTitle>
        <DialogDescription>Any open dialog</DialogDescription>
        <button type="button">Inside the dialog</button>
      </DialogContent>
    </Dialog>
  );
}

async function pressDeleteKeysInDialog(screen) {
  const button = screen.getByRole('button', { name: 'Inside the dialog' });
  button.element().focus();
  await expect.element(button).toHaveFocus();
  await userEvent.keyboard('{Delete}');
  await new Promise((resolve) => setTimeout(resolve, 100));
  await userEvent.keyboard('{Backspace}');
  await new Promise((resolve) => setTimeout(resolve, 100));
}

function expectNothingDeleted(ydoc) {
  expect([...ydoc.getMap('entities').keys()].sort()).toEqual(['entity-a', 'entity-b']);
  expect([...ydoc.getMap('edges').keys()]).toEqual(['edge-a-b']);
}

/** Luna Rivers is on the system clipboard; from now on writes to it fail. */
async function copyLunaThenRefuseWrites() {
  const context = await setup({ initialSelectedIds: ['entity-a'] });
  await userEvent.copy();
  await expect.poll(() => graphClipboardStore.getEntry()?.payload.concepts.map(({ id }) => id)).toEqual(['entity-a']);
  spyForScenario(navigator.clipboard, 'write').mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
  return context;
}

/** The cut lives only in this tab's memory: the system clipboard still holds Luna Rivers. */
async function cutNeonFromMenuWithoutSystemClipboard(context) {
  await context.screen.getByTestId('rf__node-entity-b').click({ button: 'right' });
  await context.screen.getByTestId('context-menu-cut').click();
  await expect.poll(() => context.ydoc.getMap('entities').has('entity-b')).toBe(false);
  await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent(CUT_IN_TAB_MESSAGE);
  expect(navigator.clipboard.write).toHaveBeenCalledTimes(1);
  restoreScenarioSpies();
}

async function expectNeonRestored(ydoc) {
  await expect.poll(() => entityOf(ydoc, 'entity-b')?.label).toBe('The Neon Collective');
  expect(edgeOf(ydoc, 'edge-a-b')).toEqual(expect.objectContaining({
    source_concept_uuid: 'entity-a', target_concept_uuid: 'entity-b',
  }));
}

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  // Steps are separate tests: keep the workspace mounted until the scenario ends.
  AfterEachScenario(async () => {
    // Await the unmount: unfinished, it would remove the next scenario's canvas.
    await cleanup();
    restoreScenarioSpies();
    vi.mocked(insertGraphFragmentTransaction).mockReset();
  });

  Scenario('The toolbar copies and pastes the whole canvas selection', ({ Given, When, Then }) => {
    let context;
    Given('the clipboard toolbar with both concepts selected', async () => {
      context = await setup({ clipboardToolbar: true, initialSelectedIds: ['entity-a', 'entity-b'] });
    });
    Then('Paste is unavailable until a concept has been copied', async () => {
      await expect.element(context.screen.getByRole('button', { name: 'Paste', exact: true })).toHaveAttribute('aria-disabled', 'true');
    });
    When('I click Copy and then Paste on the toolbar', async () => {
      await context.screen.getByRole('button', { name: 'Copy', exact: true }).click();
      await expect.poll(() => graphClipboardStore.getEntry()?.payload.concepts.map(({ id }) => id)).toEqual(['entity-a', 'entity-b']);
      await expect.element(context.screen.getByRole('button', { name: 'Paste', exact: true })).toHaveAttribute('aria-disabled', 'false');
      await context.screen.getByRole('button', { name: 'Paste', exact: true }).click();
    });
    Then('selected copies of both concepts and their relation exist', async () => {
      await expect.poll(() => entities(context.ydoc).length).toBe(4);
      const luna = entityTitled(context.ydoc, 'Luna Rivers (copy)');
      const neon = entityTitled(context.ydoc, 'The Neon Collective (copy)');
      await expect.poll(selectedIds).toEqual([luna.concept_uuid, neon.concept_uuid].sort());
      expect(Array.from(context.ydoc.getMap('edges').values(), readGraphRecord)).toEqual(expect.arrayContaining([
        expect.objectContaining({ source_concept_uuid: luna.concept_uuid, target_concept_uuid: neon.concept_uuid }),
      ]));
    });
  });

  Scenario('The toolbar cuts the focused concept and restores it from memory', ({ Given, When, Then }) => {
    let context;
    Given('the clipboard toolbar with only "Luna Rivers" focused', async () => {
      context = await setup({ clipboardToolbar: true });
    });
    When('I click Cut on the toolbar', async () => {
      await context.screen.getByRole('button', { name: 'Cut', exact: true }).click();
    });
    Then('the focused concept is gone and Cut and Copy are unavailable', async () => {
      await expect.poll(() => context.ydoc.getMap('entities').has('entity-a')).toBe(false);
      await expect.element(context.screen.getByRole('button', { name: 'Cut', exact: true })).toHaveAttribute('aria-disabled', 'true');
      await expect.element(context.screen.getByRole('button', { name: 'Copy', exact: true })).toHaveAttribute('aria-disabled', 'true');
    });
    When('I click Paste on the toolbar', async () => {
      await context.screen.getByRole('button', { name: 'Paste', exact: true }).click();
    });
    Then('"Luna Rivers" is restored with its original identity and relation', async () => {
      await expect.poll(() => entityOf(context.ydoc, 'entity-a')?.label).toBe('Luna Rivers');
      expect(edgeOf(context.ydoc, 'edge-a-b')).toEqual(expect.objectContaining({
        source_concept_uuid: 'entity-a', target_concept_uuid: 'entity-b',
      }));
    });
  });

  Scenario('The clipboard toolbar respects paused editing without losing keyboard focus', ({ Given, When, Then }) => {
    let context;
    Given('the clipboard toolbar while editing is paused with "The Neon Collective" selected', async () => {
      context = await setup({ clipboardToolbar: true, initialSelectedIds: ['entity-b'], editingState: CollaborationEditing.BLOCKED });
    });
    When('I click Copy on the toolbar', async () => {
      await context.screen.getByRole('button', { name: 'Copy', exact: true }).click();
      await expect.poll(() => graphClipboardStore.getEntry()?.payload.concepts.map(({ id }) => id)).toEqual(['entity-b']);
    });
    Then('Copy is available but Cut and Paste are unavailable and remain focusable', async () => {
      await expect.element(context.screen.getByRole('button', { name: 'Copy', exact: true })).toHaveAttribute('aria-disabled', 'false');
      const cut = context.screen.getByRole('button', { name: 'Cut', exact: true });
      const paste = context.screen.getByRole('button', { name: 'Paste', exact: true });
      await expect.element(cut).toHaveAttribute('aria-disabled', 'true');
      await expect.element(paste).toHaveAttribute('aria-disabled', 'true');
      cut.element().focus();
      await expect.element(cut).toHaveFocus();
      await userEvent.tab();
      await userEvent.tab();
      await expect.element(paste).toHaveFocus();
    });
    When('I activate unavailable Cut and Paste', async () => {
      context.screen.getByRole('button', { name: 'Cut', exact: true }).element().click();
      context.screen.getByRole('button', { name: 'Paste', exact: true }).element().click();
      await userEvent.keyboard('{Enter}');
    });
    Then('the graph and its clipboard are unchanged', () => {
      expectNothingDeleted(context.ydoc);
      expect(entities(context.ydoc)).toHaveLength(2);
      expect(graphClipboardStore.getEntry()?.payload.concepts.map(({ id }) => id)).toEqual(['entity-b']);
    });
  });

  Scenario('Help-only chrome does not invent clipboard controls', ({ Given, Then }) => {
    let screen;
    Given('floating editor chrome without a clipboard', async () => {
      screen = await render(<MemoryRouter><FloatingButtonBar dispatch={() => {}} /></MemoryRouter>);
    });
    Then('the help button is visible but no clipboard toolbar is shown', async () => {
      await expect.element(screen.getByTestId('help-button')).toBeVisible();
      expect(document.querySelector('[data-testid="clipboard-toolbar"]')).toBeNull();
    });
  });

  Scenario('Copy and paste creates selected copies with new identities', ({ Given, When, Then, And }) => {
    let context;
    Given('a canvas where "Luna Rivers" and "The Neon Collective" are selected', async () => {
      context = await setup({ initialSelectedIds: ['entity-a', 'entity-b'] });
      expect(selectedIds()).toEqual(['entity-a', 'entity-b']);
    });
    When('I copy and paste with the keyboard over empty canvas', async () => {
      await userEvent.copy();
      await hoverEmptyCanvas(context.screen);
      await userEvent.paste();
      await expect.poll(() => entities(context.ydoc).length).toBe(4);
    });
    Then('copies titled "Luna Rivers (copy)" and "The Neon Collective (copy)" exist under new UUIDs, joined by a copy of their relation', () => {
      const luna = entityTitled(context.ydoc, 'Luna Rivers (copy)');
      const neon = entityTitled(context.ydoc, 'The Neon Collective (copy)');
      expect(luna.concept_uuid).not.toMatch(/^entity-/);
      expect(neon.concept_uuid).not.toMatch(/^entity-/);
      const copiedRelations = Array.from(context.ydoc.getMap('edges').values(), readGraphRecord).filter((edge) => edge.arrow_uuid !== 'edge-a-b');
      expect(copiedRelations).toEqual([expect.objectContaining({
        source_concept_uuid: luna.concept_uuid,
        target_concept_uuid: neon.concept_uuid,
        label_forward: 'member of',
        label_backward: 'has member',
      })]);
      context.copyIds = [luna.concept_uuid, neon.concept_uuid].sort();
    });
    And('only the copies are selected while the focused concept stays "entity-a"', async () => {
      await expect.poll(selectedIds).toEqual(context.copyIds);
      await expect.element(context.screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-a');
    });
  });

  Scenario('A pasted wiki links to the pasted copy, not the original', ({ Given, When, Then }) => {
    let context;
    Given('a canvas where the wiki of "Luna Rivers" links to "The Neon Collective" and both are selected', async () => {
      context = await setup({
        initialSelectedIds: ['entity-a', 'entity-b'],
        initialWiki: '# Luna Rivers\n\nMember of [[The Neon Collective]]',
      });
      await expect.poll(() => readWikiSnapshot(context.ydoc, 'entity-a') !== null).toBe(true);
    });
    When('I copy and paste with the keyboard over empty canvas', async () => {
      await userEvent.copy();
      await hoverEmptyCanvas(context.screen);
      await userEvent.paste();
      await expect.poll(() => entities(context.ydoc).length).toBe(4);
    });
    Then('the wiki of "Luna Rivers (copy)" links to "The Neon Collective (copy)" by its new UUID', () => {
      const luna = entityTitled(context.ydoc, 'Luna Rivers (copy)');
      const neon = entityTitled(context.ydoc, 'The Neon Collective (copy)');
      expect(wikiLinks(readWikiSnapshot(context.ydoc, luna.concept_uuid))).toEqual([expect.objectContaining({
        targetId: neon.concept_uuid,
        target: 'The Neon Collective (copy)',
      })]);
      expect(wikiLinks(readWikiSnapshot(context.ydoc, 'entity-a'))[0].target).toBe('The Neon Collective');
    });
  });

  Scenario('A paste lands on the pointer and a second paste cascades', ({ Given, When, Then }) => {
    let context;
    Given('a canvas where "The Neon Collective" is selected', async () => {
      context = await setup({ initialSelectedIds: ['entity-b'] });
    });
    When('I copy it and paste twice with the pointer over empty canvas', async () => {
      context.size = nodeSize('entity-b');
      await userEvent.copy();
      await hoverEmptyCanvas(context.screen);
      context.transform = viewport();
      await userEvent.paste();
      await expect.poll(() => entities(context.ydoc).length).toBe(3);
      context.first = entities(context.ydoc).at(-1);
      await userEvent.paste();
      await expect.poll(() => entities(context.ydoc).length).toBe(4);
      context.second = entities(context.ydoc).at(-1);
    });
    Then('the first copy is centred on the pointer and the second sits 24 screen pixels further down and right', () => {
      const anchor = toFlow(EMPTY_POINT, context.transform);
      expect(context.first.position_x).toBeCloseTo(anchor.x - context.size.width / 2, 0);
      expect(context.first.position_y).toBeCloseTo(anchor.y - context.size.height / 2, 0);
      const step = 24 / context.transform.zoom;
      expect(context.second.position_x - context.first.position_x).toBeCloseTo(step, 1);
      expect(context.second.position_y - context.first.position_y).toBeCloseTo(step, 1);
    });
  });

  Scenario('Cut removes concepts at once and the first paste restores them', ({ Given, When, Then }) => {
    let context;
    Given('a canvas where "The Neon Collective" is selected', async () => {
      context = await setup({ initialSelectedIds: ['entity-b'] });
    });
    When('I cut it with the keyboard', async () => {
      await userEvent.cut();
    });
    Then('"entity-b" and its relation "edge-a-b" are gone', async () => {
      await expect.poll(() => context.ydoc.getMap('entities').has('entity-b')).toBe(false);
      expect(context.ydoc.getMap('edges').has('edge-a-b')).toBe(false);
    });
    When('I paste with the keyboard over empty canvas', async () => {
      await hoverEmptyCanvas(context.screen);
      await userEvent.paste();
    });
    Then('"The Neon Collective" is back under UUID "entity-b" with its relation "edge-a-b"', async () => {
      await expect.poll(() => entityOf(context.ydoc, 'entity-b')?.label).toBe('The Neon Collective');
      expect(edgeOf(context.ydoc, 'edge-a-b')).toEqual(expect.objectContaining({
        source_concept_uuid: 'entity-a', target_concept_uuid: 'entity-b', label_forward: 'member of',
      }));
    });
    When('I paste once more with the keyboard', async () => {
      await userEvent.paste();
    });
    Then('a copy titled "The Neon Collective (copy)" is added', async () => {
      await expect.poll(() => entityTitled(context.ydoc, 'The Neon Collective (copy)')).not.toBeNull();
      expect(entities(context.ydoc)).toHaveLength(3);
    });
  });

  Scenario('Duplicate places a selected copy beside the original and keeps the clipboard', ({ Given, When, Then, And }) => {
    let context;
    Given('a canvas where "The Neon Collective" is selected', async () => {
      context = await setup({ initialSelectedIds: ['entity-b'] });
    });
    When('I press the duplicate shortcut on the canvas', async () => {
      context.transform = viewport();
      await pressShortcut('d');
      await expect.poll(() => entities(context.ydoc).length).toBe(3);
    });
    Then('a selected copy titled "The Neon Collective (copy)" sits 24 screen pixels down and right of the original', async () => {
      const copy = entityTitled(context.ydoc, 'The Neon Collective (copy)');
      const original = entityOf(context.ydoc, 'entity-b');
      const step = 24 / context.transform.zoom;
      expect(copy.position_x - original.position_x).toBeCloseTo(step, 1);
      expect(copy.position_y - original.position_y).toBeCloseTo(step, 1);
      await expect.poll(selectedIds).toEqual([copy.concept_uuid]);
    });
    And('the clipboard is still empty', () => {
      expect(graphClipboardStore.getEntry()).toBeNull();
    });
  });

  Scenario('Select all selects every concept on the canvas', ({ Given, When, Then }) => {
    Given('a canvas with nothing selected', async () => {
      await setup();
      expect(selectedIds()).toEqual([]);
    });
    When('I press the select-all shortcut on the canvas', async () => {
      await pressShortcut('a');
    });
    Then('every concept is selected', async () => {
      await expect.poll(selectedIds).toEqual(['entity-a', 'entity-b']);
    });
  });

  Scenario('Select all in a rename field selects its text only', ({ Given, When, Then }) => {
    let input;
    Given('a canvas where "Luna Rivers" is being renamed', async () => {
      const { screen } = await setup();
      await screen.getByTestId('rf__node-entity-a').dblClick();
      input = screen.getByLabelText('Rename Luna Rivers');
      await expect.element(input).toHaveFocus();
      input.element().setSelectionRange(0, 0);
    });
    When('I press the select-all shortcut in the rename field', async () => {
      await pressShortcut('a');
    });
    Then('no concept is selected and the rename field\'s text is selected', () => {
      expect(selectedIds()).toEqual([]);
      const element = input.element();
      expect([element.selectionStart, element.selectionEnd]).toEqual([0, element.value.length]);
    });
  });

  Scenario('Copying selected wiki text copies the text, not concepts', ({ Given, When, Then }) => {
    Given('a canvas where "The Neon Collective" was copied and the wiki text is then selected', async () => {
      await setup({ initialSelectedIds: ['entity-b'] });
      // Concepts on the clipboard first, so the text copy has something to replace.
      await userEvent.copy();
      await expect.poll(() => graphClipboardStore.getEntry()?.payload.concepts.map(({ id }) => id)).toEqual(['entity-b']);
      const wikiSelector = `[contenteditable="true"]:not([${CLIPBOARD_SINK_ATTRIBUTE}])`;
      await expect.poll(() => document.querySelector(wikiSelector)).toBeTruthy();
      const wiki = document.querySelector(wikiSelector);
      await expect.poll(() => wiki.textContent).toContain('Luna Rivers');
      wiki.focus();
      window.getSelection().selectAllChildren(wiki);
    });
    When('I copy with the keyboard', async () => {
      await userEvent.copy();
    });
    Then('the clipboard holds the text "Luna Rivers" and no concepts', async () => {
      window.getSelection().removeAllRanges();
      expect(graphClipboardStore.getEntry()).toBeNull();
      expect(await systemClipboardText()).toBe('Luna Rivers');
    });
  });

  Scenario('Copying in a rename field copies the text, not concepts', ({ Given, When, Then }) => {
    Given('a canvas where "The Neon Collective" is being renamed with its title selected', async () => {
      const { screen } = await setup({ initialSelectedIds: ['entity-b'] });
      await screen.getByTestId('rf__node-entity-b').dblClick();
      const input = screen.getByLabelText('Rename The Neon Collective');
      await expect.element(input).toHaveFocus();
      input.element().select();
    });
    When('I copy with the keyboard', async () => {
      await userEvent.copy();
    });
    Then('the clipboard holds the text "The Neon Collective" and no concepts', async () => {
      expect(graphClipboardStore.getEntry()).toBeNull();
      expect(await systemClipboardText()).toBe('The Neon Collective');
    });
  });

  Scenario('Nothing is pasted while editing is paused', ({ Given, When, Then, And }) => {
    let context;
    Given('a canvas where editing is paused and "The Neon Collective" is selected', async () => {
      context = await setup({ editingState: CollaborationEditing.BLOCKED, initialSelectedIds: ['entity-b'] });
    });
    When('I copy and paste with the keyboard over empty canvas', async () => {
      await userEvent.copy();
      await hoverEmptyCanvas(context.screen);
      await userEvent.paste();
    });
    Then('no concept is added', async () => {
      expect(graphClipboardStore.getEntry()?.payload.concepts.map(({ id }) => id)).toEqual(['entity-b']);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(entities(context.ydoc)).toHaveLength(2);
    });
    And('the node menu on "The Neon Collective" offers Copy but disables Cut and Duplicate', async () => {
      await context.screen.getByTestId('rf__node-entity-b').click({ button: 'right' });
      await expect.element(context.screen.getByTestId('context-menu-copy')).not.toHaveAttribute('aria-disabled');
      await expect.element(context.screen.getByTestId('context-menu-cut')).toHaveAttribute('aria-disabled', 'true');
      await expect.element(context.screen.getByTestId('context-menu-duplicate')).toHaveAttribute('aria-disabled', 'true');
    });
  });

  Scenario('A paste beyond the capacity creates nothing and explains why', ({ Given, When, Then }) => {
    let context;
    Given('a knowledgebase that is full, with "The Neon Collective" selected', async () => {
      context = await setup({ initialSelectedIds: ['entity-b'] });
      context.ydoc.transact(() => {
        const edges = context.ydoc.getMap('edges');
        for (let index = 0; index < 9_997; index += 1) {
          edges.set(`filler-${index}`, fillerEdge(index));
        }
      });
    });
    When('I copy and paste with the keyboard over empty canvas', async () => {
      await userEvent.copy();
      await hoverEmptyCanvas(context.screen);
      await userEvent.paste();
    });
    Then('no concept is added and the message reads "Pasting 1 concept would exceed this knowledgebase\'s limit of 10,000 nodes and edges combined. Nothing was pasted."', async () => {
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent(
        "Pasting 1 concept would exceed this knowledgebase's limit of 10,000 nodes and edges combined. Nothing was pasted.",
      );
      expect(entities(context.ydoc)).toHaveLength(2);
    });
  });

  Scenario('The node menu acts on the whole selection with platform shortcut hints', ({ Given, When, Then }) => {
    let context;
    Given('a canvas where "Luna Rivers" and "The Neon Collective" are selected', async () => {
      context = await setup({ initialSelectedIds: ['entity-a', 'entity-b'] });
    });
    When('I open the node menu on "Luna Rivers"', async () => {
      await context.screen.getByTestId('rf__node-entity-a').click({ button: 'right' });
      await expect.element(context.screen.getByTestId('graph-context-menu')).toBeVisible();
    });
    Then('it offers "Copy 2 Concepts", "Cut 2 Concepts", "Duplicate 2 Concepts" and "Delete 2 Concepts" with platform shortcut hints and no rename', () => {
      expect([
        ['context-menu-copy', 'Copy 2 Concepts', formatShortcut('C')],
        ['context-menu-cut', 'Cut 2 Concepts', formatShortcut('X')],
        ['context-menu-duplicate', 'Duplicate 2 Concepts', formatShortcut('D')],
        ['context-menu-delete-concept', 'Delete 2 Concepts', DELETE_HINT],
      ].map(([testId]) => [testId, menuLabel(testId), menuHint(testId)])).toEqual([
        ['context-menu-copy', 'Copy 2 Concepts', formatShortcut('C')],
        ['context-menu-cut', 'Cut 2 Concepts', formatShortcut('X')],
        ['context-menu-duplicate', 'Duplicate 2 Concepts', formatShortcut('D')],
        ['context-menu-delete-concept', 'Delete 2 Concepts', DELETE_HINT],
      ]);
      expect(menuItem('context-menu-edit-title')).toBeNull();
      expect(menuItem('context-menu-copy').getAttribute('aria-keyshortcuts')).toBe(IS_MAC ? 'Meta+C' : 'Control+C');
    });
    When('I choose "Delete 2 Concepts"', async () => {
      await context.screen.getByTestId('context-menu-delete-concept').click();
    });
    Then('both concepts and their relation "edge-a-b" are deleted', async () => {
      await expect.poll(() => context.ydoc.getMap('entities').size).toBe(0);
      expect(context.ydoc.getMap('edges').size).toBe(0);
    });
  });

  Scenario('The node menu acts on the clicked concept when it is not selected', ({ Given, When, Then }) => {
    let context;
    Given('a canvas with nothing selected', async () => {
      context = await setup();
    });
    When('I open the node menu on "Luna Rivers"', async () => {
      await context.screen.getByTestId('rf__node-entity-a').click({ button: 'right' });
      await expect.element(context.screen.getByTestId('graph-context-menu')).toBeVisible();
    });
    Then('it offers "Copy", "Cut", "Duplicate", "Edit Title" and "Delete Concept"', () => {
      expect(['context-menu-copy', 'context-menu-cut', 'context-menu-duplicate', 'context-menu-edit-title', 'context-menu-delete-concept']
        .map(menuLabel)).toEqual(['Copy', 'Cut', 'Duplicate', 'Edit Title', 'Delete Concept']);
    });
  });

  Scenario('Paste Here pastes at the clicked point and waits for something to paste', ({ Given, When, Then }) => {
    let context;
    Given('a canvas where "The Neon Collective" is selected', async () => {
      context = await setup({ initialSelectedIds: ['entity-b'] });
    });
    When('I open the canvas menu', async () => {
      await openCanvasMenu(context.screen);
    });
    Then('"Paste Here" is disabled', async () => {
      await expect.element(context.screen.getByTestId('context-menu-paste-here')).toHaveAttribute('aria-disabled', 'true');
      await userEvent.keyboard('{Escape}');
      await expect.element(context.screen.getByTestId('graph-context-menu')).not.toBeInTheDocument();
    });
    When('I copy with the keyboard and choose "Paste Here" at a point on the canvas', async () => {
      context.size = nodeSize('entity-b');
      await userEvent.copy();
      context.transform = viewport();
      await openCanvasMenu(context.screen);
      await context.screen.getByTestId('context-menu-paste-here').click();
      await expect.poll(() => entities(context.ydoc).length).toBe(3);
    });
    Then('the copy is centred on that point', () => {
      const anchor = toFlow(EMPTY_POINT, context.transform);
      const copy = entityTitled(context.ydoc, 'The Neon Collective (copy)');
      // A context-menu event reports whole pixels; the scaled test page makes
      // that up to about one flow unit.
      expect(Math.abs(copy.position_x - (anchor.x - context.size.width / 2))).toBeLessThanOrEqual(2);
      expect(Math.abs(copy.position_y - (anchor.y - context.size.height / 2))).toBeLessThanOrEqual(2);
    });
  });

  Scenario('A concept from another knowledgebase without a matching type becomes unidentified and I am told', ({ Given, When, Then, And }) => {
    let context;
    Given('the clipboard holds an "album" concept "Kind of Blue" copied in another knowledgebase', async () => {
      context = await setup();
      const payload = buildClipboardPayload({
        id: 'foreign-payload',
        source: { kbSlug: 'jazz-archive', schemaName: 'archive' },
        schema: { concept_types: [{ type_name: 'album', attributes: [] }], arrow_types: [] },
        concepts: [{
          record: { concept_uuid: 'kind-of-blue', type_name: 'album', label: 'Kind of Blue' },
          position: { x: 0, y: 0 },
          size: { width: 160, height: 60 },
          wiki: null,
        }],
        relations: [],
        resolveLinkTarget: () => null,
      });
      graphClipboardStore.setCopy({ payload, ...serializeClipboardPayload(payload) });
    });
    When('I choose "Paste Here" at a point on the canvas', async () => {
      await openCanvasMenu(context.screen);
      await context.screen.getByTestId('context-menu-paste-here').click();
    });
    Then('"Kind of Blue" is pasted as an unidentified concept', async () => {
      await expect.poll(() => entityTitled(context.ydoc, 'Kind of Blue')?.type_name).toBe('unidentified_flying_concept');
    });
    And('the message names the type "album" as left out', async () => {
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent(
        'Pasted 1 concept. Left out because this knowledgebase doesn\'t have them: type "album" (1 concept is now unidentified).',
      );
    });
  });

  Scenario('Clipboard content that is not from Kennisbaas is ignored', ({ Given, When, Then }) => {
    let context;
    Given('a canvas where the system clipboard holds plain text', async () => {
      context = await setup();
      const source = document.createElement('textarea');
      source.value = 'plain words';
      document.body.append(source);
      source.select();
      await userEvent.copy();
      source.remove();
    });
    When('I paste with the keyboard over empty canvas', async () => {
      await hoverEmptyCanvas(context.screen);
      await userEvent.paste();
    });
    Then('no concept is added and no message is shown', async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(entities(context.ydoc)).toHaveLength(2);
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent('');
    });
  });

  Scenario('Delete still works right after a copy', ({ Given, When, Then }) => {
    let context;
    Given('a canvas where "The Neon Collective" was shift-selected', async () => {
      context = await setup();
      await userEvent.keyboard('{Shift>}');
      await context.screen.getByTestId('rf__node-entity-b').click();
      await userEvent.keyboard('{/Shift}');
      expect(selectedIds()).toEqual(['entity-b']);
    });
    When('I copy with the keyboard and then press Backspace', async () => {
      await userEvent.copy();
      expect(graphClipboardStore.getEntry()?.payload.concepts.map(({ id }) => id)).toEqual(['entity-b']);
      expect(document.activeElement?.hasAttribute(CLIPBOARD_SINK_ATTRIBUTE)).toBe(false);
      await userEvent.keyboard('{Backspace}');
    });
    Then('"entity-b" is deleted', async () => {
      await expect.poll(() => context.ydoc.getMap('entities').has('entity-b')).toBe(false);
    });
  });

  Scenario('Delete and Backspace in an open dialog do not delete the selected concepts', ({ Given, When, Then }) => {
    let context;
    Given('a canvas with "Luna Rivers" and "The Neon Collective" selected behind an open dialog', async () => {
      context = await setup({ initialSelectedIds: ['entity-a', 'entity-b'], children: openDialog() });
      expect(selectedIds()).toEqual(['entity-a', 'entity-b']);
    });
    When('I press Delete and then Backspace on the dialog\'s button', async () => {
      await pressDeleteKeysInDialog(context.screen);
    });
    Then('both concepts and their relation "edge-a-b" still exist', () => {
      expectNothingDeleted(context.ydoc);
    });
  });

  Scenario('Delete and Backspace in an open dialog do not delete a selected relation', ({ Given, When, Then }) => {
    let context;
    Given('a canvas with only the relation "edge-a-b" selected behind an open dialog', async () => {
      context = await setup({ initialEdges: [{ ...SEEDED_RELATION, selected: true }], children: openDialog() });
      await expect.poll(() => document.querySelector('.react-flow__edge.selected')?.getAttribute('data-id')).toBe('edge-a-b');
    });
    When('I press Delete and then Backspace on the dialog\'s button', async () => {
      await pressDeleteKeysInDialog(context.screen);
    });
    Then('both concepts and their relation "edge-a-b" still exist', () => {
      expectNothingDeleted(context.ydoc);
    });
  });

  Scenario('A cut whose clipboard write fails can still be put back with Paste Here', ({ Given, When, Then }) => {
    let context;
    let writeSpy;
    Given('a canvas where the system clipboard refuses writes', async () => {
      context = await setup();
      writeSpy = vi.spyOn(navigator.clipboard, 'write').mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
    });
    When('I cut "The Neon Collective" from its node menu', async () => {
      await context.screen.getByTestId('rf__node-entity-b').click({ button: 'right' });
      await context.screen.getByTestId('context-menu-cut').click();
    });
    Then('"entity-b" is gone and the message says to use Paste Here in this tab', async () => {
      await expect.poll(() => context.ydoc.getMap('entities').has('entity-b')).toBe(false);
      expect(writeSpy).toHaveBeenCalled();
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent(CUT_IN_TAB_MESSAGE);
    });
    When('I paste plain text with the keyboard over empty canvas', async () => {
      writeSpy.mockRestore();
      const source = document.createElement('textarea');
      source.value = 'unrelated words';
      document.body.append(source);
      source.select();
      await userEvent.copy();
      source.remove();
      await hoverEmptyCanvas(context.screen);
      await userEvent.paste();
    });
    Then('no concept is added', async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(entities(context.ydoc)).toHaveLength(1);
    });
    When('I choose "Paste Here" at a point on the canvas', async () => {
      await openCanvasMenu(context.screen);
      await context.screen.getByTestId('context-menu-paste-here').click();
    });
    Then('"The Neon Collective" is back under UUID "entity-b" with its relation "edge-a-b"', async () => {
      await expect.poll(() => entityOf(context.ydoc, 'entity-b')?.label).toBe('The Neon Collective');
      expect(edgeOf(context.ydoc, 'edge-a-b')).toEqual(expect.objectContaining({
        source_concept_uuid: 'entity-a', target_concept_uuid: 'entity-b',
      }));
    });
  });

  Scenario('Pasting other concepts keeps a cut that never reached the system clipboard', ({ Given, When, Then, And }) => {
    let context;
    Given('a canvas where "Luna Rivers" was copied with the keyboard and the system clipboard then refuses writes', async () => {
      context = await copyLunaThenRefuseWrites();
    });
    When('I cut "The Neon Collective" from its node menu', async () => {
      await cutNeonFromMenuWithoutSystemClipboard(context);
    });
    And('I paste with the keyboard', async () => {
      // Not over EMPTY_POINT: the canvas menu opens there next.
      await userEvent.paste();
      await expect.poll(() => entityTitled(context.ydoc, 'Luna Rivers (copy)')).not.toBeNull();
    });
    Then('a copy titled "Luna Rivers (copy)" is added', () => {
      expect(entities(context.ydoc).map(({ label }) => label).sort()).toEqual(['Luna Rivers', 'Luna Rivers (copy)']);
    });
    When('I choose "Paste Here" at a point on the canvas', async () => {
      await openCanvasMenu(context.screen);
      await context.screen.getByTestId('context-menu-paste-here').click();
    });
    Then('"The Neon Collective" is back under UUID "entity-b" with its relation "edge-a-b"', async () => {
      await expectNeonRestored(context.ydoc);
    });
  });

  Scenario('A paste of other concepts that does not fit keeps a cut that never reached the system clipboard', ({ Given, When, Then, And }) => {
    let context;
    Given('a canvas where "Luna Rivers" was copied with the keyboard and the system clipboard then refuses writes', async () => {
      context = await copyLunaThenRefuseWrites();
    });
    When('I cut "The Neon Collective" from its node menu', async () => {
      await cutNeonFromMenuWithoutSystemClipboard(context);
    });
    And('I paste with the keyboard while the knowledgebase is full', async () => {
      // One concept is left; filler relations take the rest of the 10,000.
      context.ydoc.transact(() => {
        const edges = context.ydoc.getMap('edges');
        for (let index = 0; index < 9_999; index += 1) {
          edges.set(`filler-${index}`, fillerEdge(index));
        }
      });
      await userEvent.paste();
    });
    Then('nothing is pasted and the message explains the limit', async () => {
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent(
        "Pasting 1 concept would exceed this knowledgebase's limit of 10,000 nodes and edges combined. Nothing was pasted.",
      );
      expect(entities(context.ydoc).map(({ concept_uuid: id }) => id)).toEqual(['entity-a']);
    });
    When('there is room again and I choose "Paste Here" at a point on the canvas', async () => {
      context.ydoc.transact(() => {
        const edges = context.ydoc.getMap('edges');
        for (let index = 0; index < 9_999; index += 1) edges.delete(`filler-${index}`);
      });
      await openCanvasMenu(context.screen);
      await context.screen.getByTestId('context-menu-paste-here').click();
    });
    Then('"The Neon Collective" is back under UUID "entity-b" with its relation "edge-a-b"', async () => {
      await expectNeonRestored(context.ydoc);
    });
  });

  Scenario('A paste that could not be written keeps the cut for the next paste', ({ Given, When, Then }) => {
    let context;
    Given('a canvas where "The Neon Collective" was cut with the keyboard', async () => {
      context = await setup({ initialSelectedIds: ['entity-b'] });
      await userEvent.cut();
      await expect.poll(() => context.ydoc.getMap('entities').has('entity-b')).toBe(false);
    });
    When('I paste with the keyboard but the paste cannot be written', async () => {
      vi.mocked(insertGraphFragmentTransaction).mockImplementationOnce(() => false);
      await hoverEmptyCanvas(context.screen);
      await userEvent.paste();
      await expect.poll(() => vi.mocked(insertGraphFragmentTransaction).mock.calls.length).toBe(1);
    });
    Then('nothing is pasted and the message says the clipboard content could not be pasted', async () => {
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent(UNREADABLE_CLIPBOARD_MESSAGE);
      expect(entities(context.ydoc).map(({ concept_uuid: id }) => id)).toEqual(['entity-a']);
    });
    When('I paste with the keyboard again', async () => {
      await userEvent.paste();
    });
    Then('"The Neon Collective" is back under UUID "entity-b" with its relation "edge-a-b"', async () => {
      await expectNeonRestored(context.ydoc);
      expect(entities(context.ydoc)).toHaveLength(2);
    });
  });

  Scenario('A cut is called off when its concepts change while the clipboard is written', ({ Given, When, Then }) => {
    let context;
    let writeSpy;
    Given('a canvas where a collaborator adds a relation to "The Neon Collective" while the system clipboard is written', async () => {
      context = await setup();
      writeSpy = spyForScenario(navigator.clipboard, 'write').mockImplementation(async () => {
        context.ydoc.transact(() => {
          context.ydoc.getMap('edges').set('edge-b-a', createEdgeRecord({
            arrow_uuid: 'edge-b-a',
            source_concept_uuid: 'entity-b',
            target_concept_uuid: 'entity-a',
            label_forward: 'backs',
            label_backward: 'backed by',
            type_name: 'generic_arrow',
            flipped_direction: false,
          }, schema));
        }, 'collaborator');
      });
    });
    When('I cut "The Neon Collective" from its node menu', async () => {
      await context.screen.getByTestId('rf__node-entity-b').click({ button: 'right' });
      await context.screen.getByTestId('context-menu-cut').click();
    });
    Then('"entity-b" and the new relation are still there and the message says nothing was cut', async () => {
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent(CUT_CHANGED_MESSAGE);
      expect(writeSpy).toHaveBeenCalledTimes(1);
      writeSpy.mockRestore();
      expect(context.ydoc.getMap('entities').has('entity-b')).toBe(true);
      expect([...context.ydoc.getMap('edges').keys()].sort()).toEqual(['edge-a-b', 'edge-b-a']);
    });
    When('I choose "Paste Here" at a point on the canvas', async () => {
      await openCanvasMenu(context.screen);
      await context.screen.getByTestId('context-menu-paste-here').click();
    });
    Then('a copy titled "The Neon Collective (copy)" is added', async () => {
      await expect.poll(() => entityTitled(context.ydoc, 'The Neon Collective (copy)')).not.toBeNull();
      expect(entityOf(context.ydoc, 'entity-b').label).toBe('The Neon Collective');
    });
  });

  Scenario('A cut that could not be pasted back is refused', ({ Given, When, Then }) => {
    let context;
    Given('a canvas where a selected concept has a title too long for the clipboard', async () => {
      context = await setup({
        initialEntities: [
          { concept_uuid: 'entity-a', type_name: 'musician', label: 'Luna Rivers', has_wiki: true, position_x: 40, position_y: 60 },
          { concept_uuid: 'entity-b', type_name: 'band', label: 'N'.repeat(70_000), has_wiki: false, position_x: 320, position_y: 180 },
        ],
        initialSelectedIds: ['entity-b'],
      });
    });
    When('I cut it with the keyboard', async () => {
      await userEvent.cut();
    });
    Then('the concept is still there and the message says nothing was cut', async () => {
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent(CUT_TOO_LARGE_MESSAGE);
      expect(context.ydoc.getMap('entities').has('entity-b')).toBe(true);
      expect(graphClipboardStore.getEntry()).toBeNull();
    });
  });

  Scenario('A copy too large for other tabs still pastes in the tab that copied it after the browser rewrote it', ({ Given, When, Then }) => {
    let context;
    const longTitle = 'N'.repeat(70_000);
    Given('a canvas where a selected concept has a title too long for the clipboard and was copied with the keyboard', async () => {
      context = await setup({
        initialEntities: [
          { concept_uuid: 'entity-a', type_name: 'musician', label: 'Luna Rivers', has_wiki: true, position_x: 40, position_y: 60 },
          { concept_uuid: 'entity-b', type_name: 'band', label: longTitle, has_wiki: false, position_x: 320, position_y: 180 },
        ],
        initialSelectedIds: ['entity-b'],
      });
      await userEvent.copy();
      await expect.poll(() => graphClipboardStore.getEntry()?.payload.concepts.map(({ id }) => id)).toEqual(['entity-b']);
    });
    When('the canvas receives that copy as a paste whose HTML the browser rewrote', async () => {
      const { html, text } = graphClipboardStore.getEntry();
      // Chrome on macOS prepends a charset tag on read; Windows wraps the fragment.
      const rewritten = `<html><body><!--StartFragment--><meta charset='utf-8'>${html}<!--EndFragment--></body></html>`;
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/html', rewritten);
      clipboardData.setData('text/plain', text);
      context.screen.getByTestId('rf__wrapper').element().dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
      );
    });
    Then('a copy of the concept is added and no message is shown', async () => {
      await expect.poll(() => entities(context.ydoc).length).toBe(3);
      expect(entities(context.ydoc).at(-1).label).toBe(`${longTitle} (copy)`);
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent('');
    });
  });

  Scenario('Duplicating right after a click keeps the copy selected and the focus where it was', ({ Given, When, Then }) => {
    let context;
    Given('a canvas with nothing selected', async () => {
      context = await setup();
    });
    When('I click "The Neon Collective" and press the duplicate shortcut at once', async () => {
      // Within the deferred click activation (250 ms), which must not fire afterwards.
      await context.screen.getByTestId('rf__node-entity-b').click();
      await pressShortcut('d');
      await expect.poll(() => entities(context.ydoc).length).toBe(3);
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    Then('the copy stays selected and the focused concept stays "entity-a"', async () => {
      const copy = entities(context.ydoc).at(-1);
      expect(copy.label).toMatch(/\(copy\)$/);
      expect(selectedIds()).toEqual([copy.concept_uuid]);
      await expect.element(context.screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-a');
    });
  });

  Scenario('Restoring focus after a paste does not move the canvas', ({ Given, When, Then }) => {
    let context;
    Given('a canvas where "Luna Rivers" was clicked and copied, and then zoomed out of view', async () => {
      context = await setup();
      await context.screen.getByTestId('rf__node-entity-a').click();
      await userEvent.copy();
      // A plain key makes the node's later focus :focus-visible, which is what
      // makes React Flow pan to a focused node that is off-screen.
      await userEvent.keyboard('{Escape}');
      // Zoom in around The Neon Collective so Luna leaves the canvas entirely.
      await userEvent.wheel(context.screen.getByTestId('rf__node-entity-b'), { delta: { y: -2000 } });
      const wrapper = document.querySelector('.react-flow').getBoundingClientRect();
      await expect.poll(() => {
        const luna = document.querySelector('.react-flow__node[data-id="entity-a"]').getBoundingClientRect();
        return luna.right < wrapper.left || luna.left > wrapper.right || luna.bottom < wrapper.top || luna.top > wrapper.bottom;
      }).toBe(true);
    });
    When('I paste with the keyboard over the middle of the canvas', async () => {
      // Central enough that the copy fits on screen and the paste itself pans nothing.
      await userEvent.hover(context.screen.getByTestId('rf__wrapper'), { position: { ...CENTRAL_POINT } });
      context.transform = viewport();
      await userEvent.paste();
      await expect.poll(() => entities(context.ydoc).length).toBe(3);
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    Then('the canvas has not moved and the copy sits under the pointer', () => {
      const after = viewport();
      expect(after.x).toBeCloseTo(context.transform.x, 0);
      expect(after.y).toBeCloseTo(context.transform.y, 0);
      expect(after.zoom).toBeCloseTo(context.transform.zoom, 3);
      const copy = entityTitled(context.ydoc, 'Luna Rivers (copy)');
      const anchor = toFlow(CENTRAL_POINT, context.transform);
      expect(Math.abs(copy.position_x + nodeSize('entity-a').width / 2 - anchor.x)).toBeLessThan(2);
    });
  });

  Scenario('A copy whose clipboard write fails stays available for Paste Here', ({ Given, When, Then, And }) => {
    let context;
    let writeSpy;
    Given('a canvas where the system clipboard refuses writes', async () => {
      context = await setup();
      writeSpy = vi.spyOn(navigator.clipboard, 'write').mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
    });
    When('I copy "The Neon Collective" from its node menu', async () => {
      await context.screen.getByTestId('rf__node-entity-b').click({ button: 'right' });
      await context.screen.getByTestId('context-menu-copy').click();
    });
    Then('the message says the copy is only available in this tab', async () => {
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent(COPY_IN_TAB_MESSAGE);
      writeSpy.mockRestore();
    });
    When('I paste plain text with the keyboard over empty canvas', async () => {
      const source = document.createElement('textarea');
      source.value = 'unrelated words';
      document.body.append(source);
      source.select();
      await userEvent.copy();
      source.remove();
      await hoverEmptyCanvas(context.screen);
      await userEvent.paste();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(entities(context.ydoc)).toHaveLength(2);
    });
    And('I choose "Paste Here" at a point on the canvas', async () => {
      await openCanvasMenu(context.screen);
      await context.screen.getByTestId('context-menu-paste-here').click();
    });
    Then('a copy titled "The Neon Collective (copy)" is added', async () => {
      await expect.poll(() => entityTitled(context.ydoc, 'The Neon Collective (copy)')).not.toBeNull();
    });
  });

  Scenario('A copy that fails leaves the system clipboard as it was and says so', ({ Given, When, Then }) => {
    let context;
    Given('the system clipboard holds the text "before" and copying the selected concept fails', async () => {
      const source = document.createElement('textarea');
      source.value = 'before';
      document.body.append(source);
      source.select();
      await userEvent.copy();
      source.remove();
      context = await setup({ initialSelectedIds: ['entity-b'] });
      vi.spyOn(graphClipboardStore, 'setCopy').mockImplementationOnce(() => {
        throw new Error('Simulated failure while building the copy');
      });
    });
    When('I copy with the keyboard', async () => {
      await userEvent.copy();
    });
    Then('the message says the concepts could not be copied and the clipboard still holds "before"', async () => {
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent(COPY_FAILED_MESSAGE);
      expect(graphClipboardStore.getEntry()).toBeNull();
      expect(await systemClipboardText()).toBe('before');
    });
  });

  Scenario('Pressing Delete with concepts selected deletes them', ({ Given, When, Then }) => {
    let context;
    Given('a canvas where "Luna Rivers" and "The Neon Collective" are selected', async () => {
      context = await setup({ initialSelectedIds: ['entity-a', 'entity-b'] });
    });
    When('I press the Delete key', async () => {
      await userEvent.keyboard('{Delete}');
    });
    Then('both concepts and their relation "edge-a-b" are deleted', async () => {
      await expect.poll(() => context.ydoc.getMap('entities').size).toBe(0);
      expect(context.ydoc.getMap('edges').size).toBe(0);
    });
  });

  Scenario('Undo takes a paste back as one step', ({ Given, When, Then, And }) => {
    let context;
    Given('a canvas with the undo toolbar where "Luna Rivers" and "The Neon Collective" are selected', async () => {
      context = await setup({ undoToolbar: true, initialSelectedIds: ['entity-a', 'entity-b'] });
    });
    When('I copy and paste with the keyboard over empty canvas', async () => {
      await userEvent.copy();
      await hoverEmptyCanvas(context.screen);
      await userEvent.paste();
      await expect.poll(() => entities(context.ydoc).length).toBe(4);
    });
    And('I press the undo shortcut on the canvas', async () => {
      await pressShortcut('z');
    });
    Then('both copies and the copy of their relation are gone', async () => {
      await expect.poll(() => [...context.ydoc.getMap('entities').keys()].sort()).toEqual(['entity-a', 'entity-b']);
      expect([...context.ydoc.getMap('edges').keys()]).toEqual(['edge-a-b']);
    });
  });

  Scenario('Undo brings cut concepts back', ({ Given, When, Then, And }) => {
    let context;
    Given('a canvas with the undo toolbar where "The Neon Collective" is selected', async () => {
      context = await setup({ undoToolbar: true, initialSelectedIds: ['entity-b'] });
    });
    When('I cut it with the keyboard', async () => {
      await userEvent.cut();
      await expect.poll(() => context.ydoc.getMap('entities').has('entity-b')).toBe(false);
    });
    And('I press the undo shortcut on the canvas', async () => {
      await pressShortcut('z');
    });
    Then('"The Neon Collective" is back under UUID "entity-b" with its relation "edge-a-b"', async () => {
      await expectNeonRestored(context.ydoc);
    });
  });

  Scenario('Repeated copies are announced each time', ({ Given, When, Then }) => {
    let context;
    const announcements = [];
    Given('a canvas where "The Neon Collective" is selected', async () => {
      context = await setup({ initialSelectedIds: ['entity-b'] });
    });
    When('I copy with the keyboard twice', async () => {
      const announcer = context.screen.getByTestId('graph-announcer');
      await userEvent.copy();
      await expect.element(announcer).toHaveTextContent('1 concept copied');
      announcements.push(announcer.element().textContent);
      await userEvent.copy();
      await expect.poll(() => announcer.element().textContent).not.toBe(announcements[0]);
      announcements.push(announcer.element().textContent);
    });
    Then('the screen-reader announcement changed both times', () => {
      expect(announcements.map((text) => text.replace(/\u200b/g, ''))).toEqual(['1 concept copied', '1 concept copied']);
      expect(announcements[1]).not.toBe(announcements[0]);
    });
  });

  Scenario('Copying and pasting from a focused button does not reopen its tooltip', ({ Given, When, Then }) => {
    let context;
    let helpButton;
    const afterEach = [];
    Given('a canvas with "The Neon Collective" selected and the "?" button focused from the keyboard, its tooltip open', async () => {
      context = await setup({
        initialSelectedIds: ['entity-b'],
        children: (
          <MemoryRouter>
            <FloatingButtonBar dispatch={() => {}} onFcoseLayout={() => {}} />
          </MemoryRouter>
        ),
      });
      helpButton = context.screen.getByTestId('help-button');
      await expect.element(helpButton).toBeVisible();
      helpButton.element().focus();
      // Arrive by keyboard so the tooltip system treats the focus as navigation.
      await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
      await userEvent.keyboard('{Tab}');
      await expect.element(helpButton).toHaveFocus();
      await expect.poll(() => document.querySelector('[role="tooltip"]')).not.toBeNull();
    });
    When('I copy and then paste with the keyboard', async () => {
      const settle = async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        afterEach.push({
          focusOnHelp: document.activeElement === helpButton.element(),
          tooltip: document.querySelector('[role="tooltip"]') !== null,
        });
      };
      await userEvent.copy();
      await expect.poll(() => graphClipboardStore.getEntry()?.payload.concepts.map(({ id }) => id)).toEqual(['entity-b']);
      await settle();
      await userEvent.paste();
      await expect.poll(() => entities(context.ydoc).length).toBe(3);
      await settle();
    });
    Then('each time focus is back on the "?" button and no tooltip is open', () => {
      expect(afterEach).toEqual([
        { focusOnHelp: true, tooltip: false },
        { focusOnHelp: true, tooltip: false },
      ]);
    });
  });

  Scenario('Backspace on a focused dialog button does not delete the open concept', ({ Given, When, Then }) => {
    let context;
    Given('a canvas with "Luna Rivers" open behind an open dialog', async () => {
      context = await setup({
        children: (
          <Dialog open>
            <DialogContent>
              <DialogTitle>Settings</DialogTitle>
              <DialogDescription>Any open dialog</DialogDescription>
              <button type="button">Inside the dialog</button>
            </DialogContent>
          </Dialog>
        ),
      });
      await expect.element(context.screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-a');
    });
    When('I press Backspace on the dialog\'s button', async () => {
      const button = context.screen.getByRole('button', { name: 'Inside the dialog' });
      button.element().focus();
      await expect.element(button).toHaveFocus();
      await userEvent.keyboard('{Backspace}');
    });
    Then('"entity-a" still exists', async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(context.ydoc.getMap('entities').has('entity-a')).toBe(true);
    });
  });
});
