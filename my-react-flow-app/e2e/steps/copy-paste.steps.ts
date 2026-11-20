import { expect, type Locator } from '@playwright/test';

import { Given, Then, When, type UserSession } from '../fixtures/test';
import {
  flushKnowledgebaseDocument,
  getInternalKnowledgebaseGraph,
  resolveHocuspocusServiceToken,
} from '../support/api-helpers';
import { waitForYjsEntityByLabel } from '../support/yjs-helpers';

/**
 * Copy/cut/paste across services: the real keyboard shortcuts in the browser,
 * Hocuspocus acceptance, and the concepts, arrows and wiki markdown TypeDB
 * stores. Clipboard behaviour itself is owned by the component feature.
 *
 * TypeDB keeps wiki links as markdown (`[[target]]` or `[[display|target]]`),
 * so the link tokens are what proves a link still points at the right concept
 * after a reload.
 */

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const HOCUSPOCUS_CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235';
const POLL = { timeout: 30_000 } as const;
const COPY_SUFFIX = ' (copy)';

type StoredRecord = Record<string, unknown>;

type RememberedConcept = { uuid: string; label: string; wiki: string; arrowUuids: string[] };
type CopyPasteState = { concept?: RememberedConcept; linked?: { uuid: string; label: string } };

const states = new WeakMap<object, CopyPasteState>();

function stateFor(scenarioKey: object): CopyPasteState {
  let state = states.get(scenarioKey);
  if (!state) {
    state = {};
    states.set(scenarioKey, state);
  }
  return state;
}

function sessionFor(sessions: Map<string, UserSession>, alias: string): UserSession {
  const session = sessions.get(alias);
  if (!session) throw new Error(`No user session exists for ${alias}.`);
  return session;
}

function remembered(state: CopyPasteState): Required<CopyPasteState> {
  if (!state.concept || !state.linked) {
    throw new Error('No remembered concept; run "Alice remembers a saved concept…" first');
  }
  return { concept: state.concept, linked: state.linked };
}

type LinkToken = { display: string | null; target: string };

/** Wiki links as the markdown stores them; `[[x|x]]` and `[[x]]` are the same link. */
function linkTokens(markdown: string): LinkToken[] {
  return [...markdown.matchAll(/\[\[([^\]]+)\]\]/g)].map(([, content]) => {
    const pipe = content.lastIndexOf('|');
    const target = (pipe < 0 ? content : content.slice(pipe + 1)).trim();
    const display = pipe < 0 ? null : content.slice(0, pipe).trim();
    return { display: display && display !== target ? display : null, target };
  });
}

function sameTitle(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

async function readStoredGraph(kbSlug: string) {
  const response = await getInternalKnowledgebaseGraph(BACKEND_URL, kbSlug, resolveHocuspocusServiceToken());
  expect(response.status, `Internal graph read for ${kbSlug}`).toBe(200);
  return response.json;
}

function arrowsTouching(arrows: StoredRecord[], conceptUuid: string): string[] {
  return arrows
    .filter((arrow) => arrow.source_concept_uuid === conceptUuid || arrow.target_concept_uuid === conceptUuid)
    .map((arrow) => String(arrow.arrow_uuid))
    .sort();
}

async function saveDocument(session: UserSession): Promise<void> {
  const flush = await flushKnowledgebaseDocument(
    session.page, HOCUSPOCUS_CONTROL_URL, session.kbSlug, resolveHocuspocusServiceToken(),
  );
  expect(flush.status, 'Hocuspocus flush').toBe(200);
}

async function pointAtCanvas(session: UserSession): Promise<void> {
  // Any point over the flow element anchors a keyboard paste there.
  await session.graphPage.moveMouseToEmptyArea();
}

/**
 * Shift-click a card. After Fit map a card can lie under the bottom-right
 * toolbar (undo, Fit map, layout, help), where a click would press a button
 * instead: scrolling pans the canvas until the card's centre is on top.
 */
async function shiftClickCard(session: UserSession, card: Locator): Promise<void> {
  const offsetWhenUnreachable = () => card.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const top = document.elementFromPoint(x, y);
    return top && element.contains(top) ? null : { dx: x - window.innerWidth / 2, dy: y - window.innerHeight / 2 };
  });
  await session.graphPage.moveMouseToEmptyArea();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const offset = await offsetWhenUnreachable();
    if (!offset) break;
    // Each scroll moves the card part of the way to the middle of the window.
    await session.page.mouse.wheel(offset.dx, offset.dy);
    await session.graphPage.waitForViewportStable();
  }
  await card.click({ modifiers: ['Shift'] });
}

Given('Alice remembers a saved concept whose wiki links to another concept', async ({ userSessions, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const graph = await readStoredGraph(alice.kbSlug);
  const renderedIds = new Set(await alice.page.$$eval('.react-flow__node', (nodes) => (
    nodes.map((node) => node.getAttribute('data-id')).filter((id): id is string => Boolean(id))
  )));
  // Unique, finished titles only: a link must resolve to exactly one concept.
  const titleCounts = new Map<string, number>();
  for (const concept of graph.concepts) {
    const key = String(concept.label ?? '').toLowerCase();
    titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
  }
  const usable = graph.concepts.filter((concept) => {
    const label = String(concept.label ?? '');
    return renderedIds.has(String(concept.concept_uuid)) && label && !label.includes('????')
      && titleCounts.get(label.toLowerCase()) === 1;
  });
  for (const concept of usable) {
    const uuid = String(concept.concept_uuid);
    const label = String(concept.label);
    const wiki = String(concept.wiki_content ?? '').trim();
    if (!wiki || arrowsTouching(graph.arrows, uuid).length === 0) continue;
    const linked = linkTokens(wiki)
      .map(({ target }) => usable.find((candidate) => sameTitle(String(candidate.label), target)))
      .find((candidate) => candidate && candidate.concept_uuid !== concept.concept_uuid);
    if (!linked) continue;
    Object.assign(stateFor(scenarioKey), {
      concept: { uuid, label, wiki, arrowUuids: arrowsTouching(graph.arrows, uuid) },
      linked: { uuid: String(linked.concept_uuid), label: String(linked.label) },
    });
    return;
  }
  throw new Error('The seeded Music graph has no rendered concept whose wiki links to another rendered concept');
});

When('Alice cuts the remembered concept with the keyboard and the deletion is saved', async ({ userSessions, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const { concept } = remembered(stateFor(scenarioKey));
  await alice.graphPage.clickNodeByLabel(concept.label);
  await expect(alice.graphPage.getNodeById(concept.uuid)).toHaveClass(/selected/);
  await alice.graphPage.waitForViewportStable();
  await alice.page.keyboard.press('ControlOrMeta+x');
  await expect(alice.graphPage.getNodeById(concept.uuid)).toHaveCount(0);
  await saveDocument(alice);
  await expect.poll(async () => (await readStoredGraph(alice.kbSlug)).concepts
    .some((candidate) => candidate.concept_uuid === concept.uuid), POLL).toBe(false);
});

When('Alice pastes with the keyboard over the canvas and the change is saved', async ({ userSessions, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const { concept } = remembered(stateFor(scenarioKey));
  await pointAtCanvas(alice);
  await alice.page.keyboard.press('ControlOrMeta+v');
  await expect(alice.graphPage.getNodeById(concept.uuid)).toHaveCount(1);
  await saveDocument(alice);
});

Then('TypeDB holds the remembered concept under its original UUID with its relations and wiki links', async ({ userSessions, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const { concept } = remembered(stateFor(scenarioKey));
  await expect.poll(async () => {
    const graph = await readStoredGraph(alice.kbSlug);
    const stored = graph.concepts.find((candidate) => candidate.concept_uuid === concept.uuid);
    return {
      label: stored?.label,
      links: linkTokens(String(stored?.wiki_content ?? '')),
      arrows: arrowsTouching(graph.arrows, concept.uuid),
    };
  }, POLL).toEqual({ label: concept.label, links: linkTokens(concept.wiki), arrows: concept.arrowUuids });
});

When('Alice copies the remembered concept together with the concept it links to and pastes them over the canvas', async ({ userSessions, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const { concept, linked } = remembered(stateFor(scenarioKey));
  // Fit map shows every card and clears the selection; then select both.
  await alice.page.getByRole('button', { name: /fit map/i }).click();
  await alice.graphPage.waitForViewportStable();
  await shiftClickCard(alice, alice.graphPage.getNodeById(concept.uuid));
  await shiftClickCard(alice, alice.graphPage.getNodeById(linked.uuid));
  await expect.poll(() => alice.graphPage.getSelectedNodeCount()).toBe(2);
  await alice.page.keyboard.press('ControlOrMeta+c');
  await pointAtCanvas(alice);
  await alice.page.keyboard.press('ControlOrMeta+v');
  await waitForYjsEntityByLabel(alice.page, `${concept.label}${COPY_SUFFIX}`, 15_000);
  await waitForYjsEntityByLabel(alice.page, `${linked.label}${COPY_SUFFIX}`, 15_000);
});

Then('Bob sees both pasted copies, titled like the originals plus the copy suffix', async ({ userSessions, scenarioKey }) => {
  const bob = sessionFor(userSessions, 'Bob');
  const { concept, linked } = remembered(stateFor(scenarioKey));
  for (const title of [`${concept.label}${COPY_SUFFIX}`, `${linked.label}${COPY_SUFFIX}`]) {
    await waitForYjsEntityByLabel(bob.page, title, 15_000);
    await expect(bob.graphPage.getNodeByLabel(title)).toHaveCount(1);
  }
});

Then('after the change is saved, TypeDB holds the copy\'s wiki with its link pointing at the copied concept', async ({ userSessions, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const { concept, linked } = remembered(stateFor(scenarioKey));
  await saveDocument(alice);
  // Links to a copied concept follow the copy's title (custom display text is
  // kept); every other link is unchanged.
  const expectedLinks = linkTokens(concept.wiki).map(({ display, target }) => {
    if (sameTitle(target, linked.label)) return { display, target: `${linked.label}${COPY_SUFFIX}` };
    if (sameTitle(target, concept.label)) return { display, target: `${concept.label}${COPY_SUFFIX}` };
    return { display, target };
  });
  await expect.poll(async () => {
    const graph = await readStoredGraph(alice.kbSlug);
    const copies = graph.concepts.filter((candidate) => candidate.label === `${concept.label}${COPY_SUFFIX}`);
    const linkedCopies = graph.concepts.filter((candidate) => candidate.label === `${linked.label}${COPY_SUFFIX}`);
    return {
      copies: copies.map((copy) => ({
        isNew: copy.concept_uuid !== concept.uuid,
        links: linkTokens(String(copy.wiki_content ?? '')),
      })),
      linkedCopyIsNew: linkedCopies.length === 1 && linkedCopies[0].concept_uuid !== linked.uuid,
    };
  }, POLL).toEqual({ copies: [{ isNew: true, links: expectedLinks }], linkedCopyIsNew: true });
});
