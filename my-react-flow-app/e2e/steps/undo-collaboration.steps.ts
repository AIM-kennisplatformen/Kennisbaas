/**
 * Step definitions for collaborative undo with two clients (issue #151, epic #141).
 *
 * Each user is a separate browser session of the same knowledgebase (`createUserSession`). The
 * scenarios cover what only two clients prove: what Alice's undo does to Bob's later edits, what Bob
 * sees of an undone deletion, and that an undo is attributed to the person who made it. Single-client
 * delete, undo and persistence live in node-deletion.feature.
 *
 * Rules kept here, as in the other multi-user step files:
 * - nodes and arrows are identified by UUID, titles only locate them;
 * - no fixed sleeps: every wait polls the state the next step needs;
 * - the Undo button and the shortcut are always driven through the real UI.
 */

import { Before, When, Then, type UserSession } from '../fixtures/test';
import { expect, type Locator, type Page } from '@playwright/test';
import { flushKnowledgebaseDocument, getChangesFeed, resolveHocuspocusServiceToken } from '../support/api-helpers';
import { getViewport } from '../support/react-flow-helpers';
import { getWikiEditor, normalizeText } from '../support/wiki-helpers';
import {
  filterExistingYjsArrowIds,
  getEntityPosition,
  getYjsArrowIdsOfConcept,
  getYjsEdgeIds,
  getYjsEntity,
  getYjsEntityByLabel,
  getYjsEntityIds,
  getYjsEntityPosition,
  waitForYjsEntityByLabel,
} from '../support/yjs-helpers';

const POLL = { timeout: 15_000 } as const;
const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const HOCUSPOCUS_CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235';
/** How long an undo message stays: `HISTORY_FEEDBACK_MS` in src/hooks/useGraphHistory.js. */
const FEEDBACK_VISIBLE_MS = 4_000;
/**
 * Wide enough for a node, the new node to its right and their handles to sit beside the detail panel.
 * Both clients get the same size, so a node at 100% zoom is at the same screen position for both.
 */
const WINDOW = { width: 1600, height: 900 } as const;
/** Where a press belongs to a dialog, a popover or the wiki toolbar, not to the canvas: same selector as `isOwnKeySurface` in src/utils/keyTarget.js. */
const OWN_KEY_SURFACES = '[role="dialog"], [role="alertdialog"], .wiki-floating-toolbar';
/** Nodes moved out of the way go this far left of the anchor node (px at 100% zoom), in a column ROW_GAP apart. */
const OFFSCREEN_X = -2000;
const ROW_GAP = 120;

// Two sessions, a deletion, flushes and reloads do not fit the 60 s default.
Before({ tags: '@undo-collaboration' }, async ({ $test }) => {
  $test.setTimeout(120_000);
});

type Point = { x: number; y: number };
type NotedNode = { title: string; conceptId: string; arrowIds: string[] };
type UndoState = {
  nodes: Map<string, NotedNode>;
  positions: Map<string, { conceptId: string; position: Point }>;
  wikiText?: string;
  createdConceptId?: string;
  connectedArrowId?: string;
};
const states = new WeakMap<object, UndoState>();

function stateFor(scenarioKey: object): UndoState {
  let state = states.get(scenarioKey);
  if (!state) {
    state = { nodes: new Map(), positions: new Map() };
    states.set(scenarioKey, state);
  }
  return state;
}

function sessionFor(userSessions: Map<string, UserSession>, userName: string): UserSession {
  const session = userSessions.get(userName);
  if (!session) throw new Error(`User ${userName} not found`);
  return session;
}

function notedNode(state: UndoState, title: string): NotedNode {
  const node = state.nodes.get(title);
  if (!node) throw new Error(`"${title}" was not noted by an earlier "deletes the node" step`);
  return node;
}

function notedPosition(state: UndoState, title: string) {
  const noted = state.positions.get(title);
  if (!noted) throw new Error(`The position of "${title}" was not noted before this step`);
  return noted;
}

function createdConceptId(state: UndoState): string {
  if (!state.createdConceptId) throw new Error('No node was created before this step');
  return state.createdConceptId;
}

function connectedArrowId(state: UndoState): string {
  if (!state.connectedArrowId) throw new Error('No arrow was connected before this step');
  return state.connectedArrowId;
}

async function conceptIdOf(page: Page, title: string): Promise<string> {
  await waitForYjsEntityByLabel(page, title, 15_000);
  const entity = await getYjsEntityByLabel(page, title);
  if (!entity?.concept_uuid) throw new Error(`No exact UUID found for "${title}"`);
  return entity.concept_uuid;
}

/**
 * Focus is not in a text field, the wiki editor or a dialog, which keep their own undo. This does not
 * prove where the key lands (the app classifies by event target, not by `activeElement`): a wrong guess
 * still fails the assertion that follows the key press.
 */
async function expectFocusOutsideTextSurfaces(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate((ownSurfaces) => {
    const active = document.activeElement as HTMLElement | null;
    if (!active) return null;
    const name = `${active.tagName.toLowerCase()}${active.getAttribute('data-testid') ? `[data-testid=${active.getAttribute('data-testid')}]` : ''}`;
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return `a text field (${name})`;
    if (active.isContentEditable) return `an editor (${name})`;
    return active.closest(ownSurfaces) ? `a dialog or toolbar (${name})` : null;
  }, OWN_KEY_SURFACES), { ...POLL, message: 'Keys must reach the canvas, but focus is in' }).toBeNull();
}

/** A handle a real pointer reaches: on screen, and on top at its own centre. */
async function expectHandleReachable(handle: Locator, description: string): Promise<void> {
  await handle.waitFor({ state: 'attached' });
  await expect.poll(() => handle.evaluate((element) => {
    const pane = document.querySelector('.react-flow__pane')?.getBoundingClientRect();
    if (!pane) return 'there is no pane';
    const rect = element.getBoundingClientRect();
    const x = Math.round(rect.x + rect.width / 2);
    const y = Math.round(rect.y + rect.height / 2);
    if (x < pane.left || x > pane.right || y < pane.top || y > pane.bottom) return `its centre (${x}, ${y}) is outside the pane`;
    const top = document.elementFromPoint(x, y);
    if (top === element || element.contains(top)) return 'reachable';
    return `its centre (${x}, ${y}) is covered by <${top?.tagName.toLowerCase()} class="${top?.getAttribute('class')}">`;
  }), { ...POLL, message: `The ${description} must be reachable by a pointer, but` }).toBe('reachable');
}

type ChangesEntry = {
  group_id: string;
  category: string;
  summary: string;
  targets: Array<{ object_id: string; object_kind: string; label: string }>;
  contributors: Array<{ user_id: string; name: string }>;
};

// ─────────────────────────────────────────────────
// Undo controls and feedback
// ─────────────────────────────────────────────────

When('{string} clicks the Undo button', async ({ userSessions }, userName: string) => {
  const undo = sessionFor(userSessions, userName).page.getByTestId('undo-button');
  // The button is enabled only once the step exists in the history, so this also waits for the edit to be recorded.
  await expect(undo).toHaveAttribute('aria-disabled', 'false', POLL);
  await undo.click();
});

When('{string} presses Mod+Z on the canvas', async ({ userSessions }, userName: string) => {
  const { page } = sessionFor(userSessions, userName);
  await expect(page.getByTestId('undo-button')).toHaveAttribute('aria-disabled', 'false', POLL);
  await expectFocusOutsideTextSurfaces(page);
  await page.keyboard.press('ControlOrMeta+z');
});

Then('{string} sees the undo message {string}', async ({ userSessions }, userName: string, message: string) => {
  const feedback = sessionFor(userSessions, userName).page.getByTestId('undo-feedback');
  await expect(feedback).toHaveAttribute('role', 'status');
  await expect(feedback).toHaveAttribute('aria-live', 'polite');
  // The message disappears after about four seconds, so it is read exactly once, as it appears.
  await expect(feedback).toHaveText(message, { timeout: FEEDBACK_VISIBLE_MS });
  for (const name of userSessions.keys()) expect(message, `The message names ${name}`).not.toContain(name);
});

Then('{string} has nothing left to undo', async ({ userSessions }, userName: string) => {
  const { page } = sessionFor(userSessions, userName);
  await expect(page.getByTestId('undo-button')).toHaveAttribute('aria-disabled', 'true', POLL);
});

Then('the Undo button of {string} still reads {string}', async ({ userSessions }, userName: string, label: string) => {
  const undo = sessionFor(userSessions, userName).page.getByTestId('undo-button');
  await expect(undo).toHaveAttribute('aria-disabled', 'false', POLL);
  await expect(undo).toHaveAttribute('aria-label', label);
});

// ─────────────────────────────────────────────────
// Deleting a node with wiki text and arrows
// ─────────────────────────────────────────────────

When(
  '{string} deletes the node {string} with Backspace on the canvas',
  async ({ userSessions, scenarioKey }, userName: string, title: string) => {
    const { page, graphPage } = sessionFor(userSessions, userName);
    const conceptId = await conceptIdOf(page, title);
    // The UUIDs of the node and its arrows are noted before they are gone: later steps look for exactly these.
    const arrowIds = await getYjsArrowIdsOfConcept(page, conceptId);
    if (arrowIds.length === 0) throw new Error(`"${title}" has no arrows, so a check of its arrows would prove nothing`);
    stateFor(scenarioKey).nodes.set(title, { title, conceptId, arrowIds });
    const node = graphPage.getNodeById(conceptId);
    await expect(node).toHaveCount(1);
    // A click leaves the wiki editor, where Backspace would delete text, for the canvas.
    await node.click();
    await expect(node).toHaveClass(/selected/, POLL);
    await graphPage.waitForViewportStable();
    await expectFocusOutsideTextSurfaces(page);
    await page.keyboard.press('Backspace');
    await expect.poll(() => getYjsEntity(page, conceptId), POLL).toBeNull();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  },
);

Then(
  '{string} sees the node {string} and its arrows gone',
  async ({ userSessions, scenarioKey }, userName: string, title: string) => {
    const { page, graphPage } = sessionFor(userSessions, userName);
    const { conceptId, arrowIds } = notedNode(stateFor(scenarioKey), title);
    await expect.poll(() => getYjsEntity(page, conceptId), POLL).toBeNull();
    await expect(graphPage.getNodeById(conceptId)).toHaveCount(0, POLL);
    await expect.poll(() => filterExistingYjsArrowIds(page, arrowIds), POLL).toEqual([]);
    for (const id of arrowIds) await expect(page.getByTestId(`rf__edge-${id}`)).toHaveCount(0, POLL);
  },
);

Then(
  '{string} sees the node {string} and its arrows back',
  async ({ userSessions, scenarioKey }, userName: string, title: string) => {
    const { page, graphPage } = sessionFor(userSessions, userName);
    const { conceptId, arrowIds } = notedNode(stateFor(scenarioKey), title);
    await expect.poll(async () => (await getYjsEntity(page, conceptId))?.label, POLL).toBe(title);
    const node = graphPage.getNodeById(conceptId);
    await expect(node).toHaveCount(1, POLL);
    await expect(node.getByTestId('node-title')).toHaveText(title);
    await expect.poll(async () => (await filterExistingYjsArrowIds(page, arrowIds)).sort(), POLL).toEqual([...arrowIds].sort());
    for (const id of arrowIds) await expect(page.getByTestId(`rf__edge-${id}`)).toHaveCount(1, POLL);
  },
);

// ─────────────────────────────────────────────────
// Creating a node that a collaborator then connects
// ─────────────────────────────────────────────────

/**
 * Makes the screen position of the new node and of the arrow drag the same for both clients: every
 * other node is moved far to the left of the anchor with plain document writes (not graph commands,
 * so they are no undo steps), which leaves the space to the right of it free.
 */
When('{string} moves every other node away from the node {string}', async ({ userSessions }, userName: string, title: string) => {
  const { page, graphPage } = sessionFor(userSessions, userName);
  await graphPage.waitForAutoLayoutSettled();
  const anchorId = await conceptIdOf(page, title);
  await page.evaluate(({ anchor, offsetX, rowGap }) => {
    // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
    const entities = window.ydoc?.getMap('entities');
    if (!entities) throw new Error('The entities map is unavailable');
    const origin = window.graphRecords.readGraphRecord(entities.get(anchor));
    const others = entities.size - 1;
    let row = 0;
    for (const [id, record] of entities) {
      if (id === anchor) continue;
      const moved = window.graphRecords.setGraphPosition(record, {
        x: origin.position_x + offsetX,
        y: origin.position_y + (row - (others - 1) / 2) * rowGap,
      });
      if (!moved) throw new Error(`Could not move node ${id}`);
      row += 1;
    }
  }, { anchor: anchorId, offsetX: OFFSCREEN_X, rowGap: ROW_GAP });
});

When('{string} focuses the node {string} at 100% zoom', async ({ userSessions }, userName: string, title: string) => {
  const { page, graphPage } = sessionFor(userSessions, userName);
  await page.setViewportSize(WINDOW);
  await graphPage.waitForViewportStable();
  const conceptId = await conceptIdOf(page, title);
  await graphPage.clickNodeByLabel(title);
  await graphPage.waitForDetailPanel();
  await expect(page.getByTestId('detail-panel')).toHaveAttribute('data-node-id', conceptId);
  await graphPage.zoomTo100();
  await expect.poll(async () => (await getViewport(page)).zoom, POLL).toBeCloseTo(1, 2);
});

When(
  '{string} creates an untyped node to the right of the node {string}',
  async ({ userSessions, scenarioKey }, userName: string, title: string) => {
    const { page, graphPage } = sessionFor(userSessions, userName);
    const anchor = graphPage.getNodeById(await conceptIdOf(page, title));
    const box = await anchor.boundingBox();
    if (!box) throw new Error(`"${title}" has no bounding box`);
    // A new node hangs from the double-click point (about 220 by 80 px at 100%): all of it must be empty pane.
    const point = { x: box.x + box.width + 130, y: box.y + box.height / 2 };
    await expect.poll(() => page.evaluate(({ x, y }) => {
      const pane = document.querySelector('.react-flow__pane');
      return [0, 100, 220].flatMap((dx) => [-30, 0, 60].map((dy) => ({ dx, dy, element: document.elementFromPoint(x + dx, y + dy) })))
        .filter(({ element }) => element !== pane)
        .map(({ dx, dy, element }) => `(+${dx}, ${dy}): <${element?.tagName.toLowerCase()} class="${element?.getAttribute('class')}">`);
    }, point), { ...POLL, message: `The space right of "${title}" must be empty pane, but it holds` }).toEqual([]);
    const known = await getYjsEntityIds(page);
    await page.mouse.dblclick(point.x, point.y);
    // Staying untyped keeps the creation the only step: a chosen type would be a second one.
    await page.getByTestId('tsm-type-unidentified_flying_concept').click();
    let conceptId = '';
    await expect.poll(async () => {
      const created = (await getYjsEntityIds(page)).filter((id) => !known.includes(id));
      conceptId = created[0] ?? '';
      return created.length;
    }, { ...POLL, message: 'Exactly one new node must appear in the document after the double-click, but there are' }).toBe(1);
    const rename = graphPage.getNodeById(conceptId).getByRole('textbox', { name: /Rename/ });
    await expect(rename).toBeVisible(POLL);
    // The label stays as it is: closing the input without a change adds no step.
    await rename.press('Enter');
    await expect(rename).toHaveCount(0);
    stateFor(scenarioKey).createdConceptId = conceptId;
  },
);

Then('{string} sees the newly created node', async ({ userSessions, scenarioKey }, userName: string) => {
  const { page, graphPage } = sessionFor(userSessions, userName);
  const conceptId = createdConceptId(stateFor(scenarioKey));
  await expect.poll(() => getYjsEntity(page, conceptId), POLL).not.toBeNull();
  await expect(graphPage.getNodeById(conceptId)).toHaveCount(1, POLL);
});

When(
  '{string} connects an arrow from the node {string} to the newly created node',
  async ({ userSessions, scenarioKey }, userName: string, sourceTitle: string) => {
    const { page, graphPage } = sessionFor(userSessions, userName);
    const state = stateFor(scenarioKey);
    const targetId = createdConceptId(state);
    const sourceId = await conceptIdOf(page, sourceTitle);
    const source = graphPage.getNodeById(sourceId);
    const target = graphPage.getNodeById(targetId);
    await graphPage.waitForViewportStable();
    // A card paints the target handle of a side over its source handle at the same spot (CustomNode.jsx), so a
    // press on a side grabs the target handle: dragging from the source node's right side would make the reverse
    // arrow. While a drag from a target handle runs, React Flow takes `connectionindicator` (and with it pointer
    // events) from the other target handles, so a drop on the right side of the source node reaches the source
    // handle beneath. The arrow from the source node to the new node is therefore dragged from the left side of the
    // new node to the right side of the source node.
    await expectHandleReachable(graphPage.getTargetHandle(target, 'target-left'), 'left handle of the new node');
    await expectHandleReachable(graphPage.getTargetHandle(source, 'target-right'), `right handle of "${sourceTitle}"`);
    const before = await getYjsEdgeIds(page);
    await graphPage.dragHandleToHandle(target, 'left', source, 'target-right');
    await expect.poll(async () => (await getYjsEdgeIds(page)).filter((id) => !before.includes(id)).length, {
      ...POLL, message: 'Exactly one new arrow must appear in the document after the drag, but there are',
    }).toBe(1);
    const [arrowId] = (await getYjsEdgeIds(page)).filter((id) => !before.includes(id));
    const arrow = await page.evaluate((id) => {
      // @ts-expect-error - window.ydoc is exposed by src/yjs/ydoc.js
      const record = window.graphRecords.readGraphRecord(window.ydoc?.getMap('edges').get(id));
      return { source: String(record?.source_concept_uuid), target: String(record?.target_concept_uuid) };
    }, arrowId);
    expect(arrow).toEqual({ source: sourceId, target: targetId });
    // A new arrow opens its label input; closing it unchanged leaves the arrow as the only edit.
    const label = page.getByLabel('Edit edge label', { exact: true });
    await expect(label).toBeVisible();
    await label.press('Enter');
    await expect(label).toHaveCount(0);
    state.connectedArrowId = arrowId;
  },
);

Then('{string} sees the arrow connected to the newly created node', async ({ userSessions, scenarioKey }, userName: string) => {
  const { page } = sessionFor(userSessions, userName);
  const arrowId = connectedArrowId(stateFor(scenarioKey));
  await expect.poll(() => filterExistingYjsArrowIds(page, [arrowId]), POLL).toEqual([arrowId]);
  await expect(page.getByTestId(`rf__edge-${arrowId}`)).toHaveCount(1, POLL);
});

Then('{string} still sees the newly created node and the arrow connected to it', async ({ userSessions, scenarioKey }, userName: string) => {
  const { page, graphPage } = sessionFor(userSessions, userName);
  const state = stateFor(scenarioKey);
  const conceptId = createdConceptId(state);
  const arrowId = connectedArrowId(state);
  await expect.poll(() => getYjsEntity(page, conceptId), POLL).not.toBeNull();
  await expect(graphPage.getNodeById(conceptId)).toHaveCount(1, POLL);
  await expect.poll(() => filterExistingYjsArrowIds(page, [arrowId]), POLL).toEqual([arrowId]);
  await expect(page.getByTestId(`rf__edge-${arrowId}`)).toHaveCount(1, POLL);
});

// ─────────────────────────────────────────────────
// Changes
// ─────────────────────────────────────────────────

When('{string} flushes the knowledgebase to the backend', async ({ userSessions }, userName: string) => {
  const session = sessionFor(userSessions, userName);
  await flushKnowledgebaseDocument(session.page, HOCUSPOCUS_CONTROL_URL, session.kbSlug, resolveHocuspocusServiceToken());
});

When('{string} opens the Changes drawer', async ({ userSessions }, userName: string) => {
  const { page } = sessionFor(userSessions, userName);
  await page.getByRole('button', { name: 'Changes', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Changes', exact: true })).toBeVisible();
});

Then(
  'the Changes feed read by {string} holds one creation of the node {string} contributed only by {string}',
  async ({ userSessions, workspaceFactory, scenarioKey }, readerName: string, title: string, contributorName: string) => {
    const reader = sessionFor(userSessions, readerName);
    // The contributor must be a user of this scenario: an unknown name would otherwise create a new account.
    sessionFor(userSessions, contributorName);
    const { conceptId } = notedNode(stateFor(scenarioKey), title);
    const contributor = await workspaceFactory.getOrCreateAccount(contributorName);
    const creations = async () => (await getChangesFeed<ChangesEntry>(reader, BACKEND_URL)).items
      .filter((entry) => entry.category === 'creation'
        && entry.targets.some((target) => target.object_kind === 'concept' && target.object_id === conceptId));
    await expect.poll(async () => (await creations()).length, POLL).toBe(1);
    const [entry] = await creations();
    expect(entry.contributors.map(({ user_id, name }) => ({ user_id, name })))
      .toEqual([{ user_id: contributor.userId, name: contributor.name }]);
  },
);

Then(
  '{string} sees the {word} of the node {string} by {string} in the Changes drawer',
  async ({ userSessions, workspaceFactory, scenarioKey }, userName: string, category: string, title: string, contributorName: string) => {
    if (category !== 'creation' && category !== 'deletion') throw new Error(`Expected a creation or a deletion, not a "${category}"`);
    const session = sessionFor(userSessions, userName);
    // The contributor must be a user of this scenario: an unknown name would otherwise create a new account.
    sessionFor(userSessions, contributorName);
    const contributor = await workspaceFactory.getOrCreateAccount(contributorName);
    const { conceptId } = notedNode(stateFor(scenarioKey), title);
    // The row is located by the group identity of the retained entry, not by its wording. Exactly one entry of
    // this category holds the concept, and only the named account contributed to it.
    const entries = async () => (await getChangesFeed<ChangesEntry>(session, BACKEND_URL)).items
      .filter((entry) => entry.category === category
        && entry.targets.some((target) => target.object_kind === 'concept' && target.object_id === conceptId));
    await expect.poll(async () => (await entries()).length, POLL).toBe(1);
    const [entry] = await entries();
    expect(entry.contributors.map(({ user_id }) => user_id)).toEqual([contributor.userId]);
    const row = session.page.locator(`[data-change-group-id="${entry.group_id}"]`);
    await expect(row).toHaveCount(1, POLL);
    await expect(row.getByText(contributorName, { exact: true })).toBeVisible();
    await expect(row.getByRole('img', { name: contributorName, exact: true })).toBeVisible();
    await row.getByRole('button', { expanded: false }).click();
    await expect(row.locator(`[data-change-target-id="${conceptId}"][data-object-kind="concept"]`)).toBeVisible();
    // A dependent wiki can repeat the concept's title in a deletion group.
    await expect(row.getByText(`« ${title} »`, { exact: true }).first()).toBeVisible();
  },
);

// ─────────────────────────────────────────────────
// Moves and the wiki editor
// ─────────────────────────────────────────────────

When('{string} notes the position of the node {string}', async ({ userSessions, scenarioKey }, userName: string, title: string) => {
  const { page, graphPage } = sessionFor(userSessions, userName);
  // The automatic first layout is not undoable and moves nodes: note the position it ends with.
  await graphPage.waitForAutoLayoutSettled();
  await graphPage.waitForViewportStable();
  const conceptId = await conceptIdOf(page, title);
  const position = getEntityPosition(await getYjsEntity(page, conceptId));
  if (!position) throw new Error(`"${title}" has no position to note`);
  stateFor(scenarioKey).positions.set(title, { conceptId, position });
});

Then('{string} sees the node {string} at its noted position', async ({ userSessions, scenarioKey }, userName: string, title: string) => {
  const { page } = sessionFor(userSessions, userName);
  const { conceptId, position } = notedPosition(stateFor(scenarioKey), title);
  await expect.poll(() => getYjsEntityPosition(page, conceptId), POLL).toEqual(position);
});

Then('{string} sees the node {string} away from its noted position', async ({ userSessions, scenarioKey }, userName: string, title: string) => {
  const { page } = sessionFor(userSessions, userName);
  const { conceptId, position } = notedPosition(stateFor(scenarioKey), title);
  await expect.poll(async () => {
    const current = await getYjsEntityPosition(page, conceptId);
    return current !== null && Math.hypot(current.x - position.x, current.y - position.y) > 5;
  }, { ...POLL, message: `"${title}" must have moved more than 5 px from its noted position ${JSON.stringify(position)}` }).toBe(true);
});

When('{string} notes the text of the open wiki editor', async ({ userSessions, scenarioKey }, userName: string) => {
  const editor = getWikiEditor(sessionFor(userSessions, userName).page);
  await expect(editor).toBeEditable(POLL);
  // The seeded article must have loaded, or "exactly the noted text" would hold for an empty editor.
  await expect(editor).not.toHaveText('', POLL);
  stateFor(scenarioKey).wikiText = normalizeText(await editor.textContent());
});

When('{string} presses Mod+Z in the wiki editor', async ({ userSessions }, userName: string) => {
  const { page } = sessionFor(userSessions, userName);
  const editor = getWikiEditor(page);
  await expect(editor).toBeEditable();
  // Typing left the caret in the editor; the key must reach it there, as it does for a user.
  await expect.poll(() => editor.evaluate((element) => element.contains(document.activeElement)), {
    ...POLL, message: 'The caret must still be in the wiki editor before Mod+Z',
  }).toBe(true);
  await page.keyboard.press('ControlOrMeta+z');
});

Then('{string} sees exactly the noted text in the wiki editor', async ({ userSessions, scenarioKey }, userName: string) => {
  const { wikiText } = stateFor(scenarioKey);
  if (wikiText === undefined) throw new Error('The wiki text was not noted before this step');
  await expect(getWikiEditor(sessionFor(userSessions, userName).page)).toHaveText(wikiText, POLL);
});
