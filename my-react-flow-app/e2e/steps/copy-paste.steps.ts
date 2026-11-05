import { expect } from '@playwright/test';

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
 */

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const HOCUSPOCUS_CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235';
const POLL = { timeout: 30_000 } as const;

type StoredConcept = Record<string, unknown>;

type CopyPasteState = {
  conceptUuid?: string;
  label?: string;
  wiki?: string;
  arrowUuids?: string[];
};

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

function rememberedFrom(state: CopyPasteState): Required<CopyPasteState> {
  const { conceptUuid, label, wiki, arrowUuids } = state;
  if (!conceptUuid || !label || wiki === undefined || !arrowUuids) {
    throw new Error('No remembered concept; run "Alice remembers a saved concept…" first');
  }
  return { conceptUuid, label, wiki, arrowUuids };
}

async function readStoredGraph(kbSlug: string) {
  const response = await getInternalKnowledgebaseGraph(BACKEND_URL, kbSlug, resolveHocuspocusServiceToken());
  expect(response.status, `Internal graph read for ${kbSlug}`).toBe(200);
  return response.json;
}

/**
 * The words of a wiki, without markdown syntax or spacing. A seeded wiki is
 * stored as its original markdown, while a re-saved one is the server's
 * re-serialization of the same content, so formatting may differ.
 */
function wikiWords(markdown: string): string {
  return markdown.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function arrowsTouching(arrows: StoredConcept[], conceptUuid: string): string[] {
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

Given('Alice remembers a saved concept that has a wiki and relations', async ({ userSessions, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const graph = await readStoredGraph(alice.kbSlug);
  const labelCounts = new Map<string, number>();
  for (const concept of graph.concepts) {
    const label = String(concept.label ?? '');
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  }
  const renderedIds = new Set(await alice.page.$$eval('.react-flow__node', (nodes) => (
    nodes.map((node) => node.getAttribute('data-id')).filter((id): id is string => Boolean(id))
  )));
  const candidate = graph.concepts.find((concept) => {
    const uuid = String(concept.concept_uuid);
    const label = String(concept.label ?? '');
    return renderedIds.has(uuid)
      && label && !label.includes('????') && labelCounts.get(label) === 1
      && String(concept.wiki_content ?? '').trim().length > 0
      && arrowsTouching(graph.arrows, uuid).length > 0;
  });
  if (!candidate) throw new Error('The seeded Music graph has no rendered concept with a wiki and relations');
  const conceptUuid = String(candidate.concept_uuid);
  Object.assign(stateFor(scenarioKey), {
    conceptUuid,
    label: String(candidate.label),
    wiki: String(candidate.wiki_content).trim(),
    arrowUuids: arrowsTouching(graph.arrows, conceptUuid),
  });
});

When('Alice cuts the remembered concept with the keyboard and the deletion is saved', async ({ userSessions, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const { conceptUuid, label } = rememberedFrom(stateFor(scenarioKey));
  await alice.graphPage.clickNodeByLabel(label);
  await expect(alice.graphPage.getNodeById(conceptUuid)).toHaveClass(/selected/);
  await alice.graphPage.waitForViewportStable();
  await alice.page.keyboard.press('ControlOrMeta+x');
  await expect(alice.graphPage.getNodeById(conceptUuid)).toHaveCount(0);
  await saveDocument(alice);
  await expect.poll(async () => (await readStoredGraph(alice.kbSlug)).concepts
    .some((concept) => concept.concept_uuid === conceptUuid), POLL).toBe(false);
});

When('Alice pastes with the keyboard over the canvas and the change is saved', async ({ userSessions, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const { conceptUuid } = rememberedFrom(stateFor(scenarioKey));
  await pointAtCanvas(alice);
  await alice.page.keyboard.press('ControlOrMeta+v');
  await expect(alice.graphPage.getNodeById(conceptUuid)).toHaveCount(1);
  await saveDocument(alice);
});

Then('TypeDB holds the remembered concept under its original UUID with its relations and wiki', async ({ userSessions, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const { conceptUuid, label, wiki, arrowUuids } = rememberedFrom(stateFor(scenarioKey));
  await expect.poll(async () => {
    const graph = await readStoredGraph(alice.kbSlug);
    const concept = graph.concepts.find((candidate) => candidate.concept_uuid === conceptUuid);
    return {
      label: concept?.label,
      wiki: wikiWords(String(concept?.wiki_content ?? '')),
      arrows: arrowsTouching(graph.arrows, conceptUuid),
    };
  }, POLL).toEqual({ label, wiki: wikiWords(wiki), arrows: arrowUuids });
});

When('Alice copies the restored concept with the keyboard and pastes it over the canvas', async ({ userSessions, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const { conceptUuid, label } = rememberedFrom(stateFor(scenarioKey));
  // The pasted concept is the selection; copy it as it is.
  await expect(alice.graphPage.getNodeById(conceptUuid)).toHaveClass(/selected/);
  await alice.page.keyboard.press('ControlOrMeta+c');
  await pointAtCanvas(alice);
  await alice.page.keyboard.press('ControlOrMeta+v');
  await waitForYjsEntityByLabel(alice.page, `${label} (copy)`, 15_000);
});

Then('Bob sees the pasted copy, titled like the remembered concept plus the copy suffix', async ({ userSessions, scenarioKey }) => {
  const bob = sessionFor(userSessions, 'Bob');
  const { label } = rememberedFrom(stateFor(scenarioKey));
  await waitForYjsEntityByLabel(bob.page, `${label} (copy)`, 15_000);
  await expect(bob.graphPage.getNodeByLabel(`${label} (copy)`)).toHaveCount(1);
});

Then('after the change is saved, TypeDB holds the copy under a new UUID with the same wiki text', async ({ userSessions, scenarioKey }) => {
  const alice = sessionFor(userSessions, 'Alice');
  const { conceptUuid, label, wiki } = rememberedFrom(stateFor(scenarioKey));
  await saveDocument(alice);
  // A link from the wiki to its own concept follows the copy's title.
  const expectedWiki = wiki.split(`[[${label}]]`).join(`[[${label} (copy)]]`);
  await expect.poll(async () => {
    const graph = await readStoredGraph(alice.kbSlug);
    const copies = graph.concepts.filter((candidate) => candidate.label === `${label} (copy)`);
    return copies.map((copy) => ({
      isNew: copy.concept_uuid !== conceptUuid,
      wiki: wikiWords(String(copy.wiki_content ?? '')),
    }));
  }, POLL).toEqual([{ isNew: true, wiki: wikiWords(expectedWiki) }]);
});
