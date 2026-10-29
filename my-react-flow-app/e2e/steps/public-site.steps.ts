import { randomUUID } from 'node:crypto';
import { expect, request as playwrightRequest } from '@playwright/test';

import { Given, When, Then } from '../fixtures/test';
import { BACKEND_URL, BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD } from './user-authentication.steps';
import {
  getInternalKnowledgebaseGraph,
  postInternalKnowledgebaseDelta,
  resolveHocuspocusServiceToken,
} from '../support/api-helpers';
import { waitForYjsConnection } from '../support/yjs-helpers';
import { graphNodeSelector } from '../support/graph-helpers';

const PUBLIC_CONCEPT_UUID = '01a06666-0000-7000-8000-00000000c001';
const PUBLIC_NEIGHBOUR_UUID = '01a06666-0000-7000-8000-00000000c002';

/**
 * Steps for the public site (#109).
 *
 * The visitor here has no account at all, so nothing in this file may sign in
 * on their behalf. The admin-authenticated calls exist only to arrange the
 * fixture — publishing a knowledgebase — never to read it.
 */

interface PublicScenarioState {
  slugByName: Map<string, string>;
  lastPublicGraphStatus?: number;
  collaborativeSlug?: string;
}

const STATE = new WeakMap<object, PublicScenarioState>();

function state(scenarioKey: object): PublicScenarioState {
  let value = STATE.get(scenarioKey);
  if (!value) {
    value = { slugByName: new Map() };
    STATE.set(scenarioKey, value);
  }
  return value;
}

async function adminHeaders(): Promise<Record<string, string>> {
  const request = await playwrightRequest.newContext();
  try {
    const response = await request.post(`${BACKEND_URL}/auth/login`, {
      data: { email: BOOTSTRAP_ADMIN_EMAIL, password: BOOTSTRAP_ADMIN_PASSWORD },
    });
    expect(response.status(), 'bootstrap admin login').toBe(200);
    const body = (await response.json()) as { token: string };
    return { Authorization: `Bearer ${body.token}` };
  } finally {
    await request.dispose();
  }
}

async function findKb(name: string): Promise<{ kb_id: string; slug: string }> {
  const request = await playwrightRequest.newContext();
  try {
    const response = await request.get(`${BACKEND_URL}/registry/knowledgebases`, {
      headers: await adminHeaders(),
    });
    expect(response.status(), 'listing knowledgebases').toBe(200);
    const all = (await response.json()) as Array<{ kb_id: string; name: string; slug: string }>;
    const found = all.find((kb) => kb.name === name);
    if (!found) throw new Error(`Knowledgebase "${name}" was not found.`);
    return { kb_id: found.kb_id, slug: found.slug };
  } finally {
    await request.dispose();
  }
}

async function setPublication(scenarioKey: object, name: string, isPublished: boolean) {
  const kb = await findKb(name);
  state(scenarioKey).slugByName.set(name, kb.slug);
  const request = await playwrightRequest.newContext();
  try {
    const response = await request.put(
      `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(kb.kb_id)}/publication`,
      { headers: await adminHeaders(), data: { is_published: isPublished } },
    );
    expect(response.status(), `setting publication of "${name}"`).toBe(200);
  } finally {
    await request.dispose();
  }
}

async function slugFor(scenarioKey: object, name: string): Promise<string> {
  const known = state(scenarioKey).slugByName.get(name);
  if (known) return known;
  const kb = await findKb(name);
  state(scenarioKey).slugByName.set(name, kb.slug);
  return kb.slug;
}

Given('the knowledgebase {string} is published', async ({ scenarioKey }, name: string) => {
  await setPublication(scenarioKey, name, true);
});

Given(
  'the knowledgebase {string} is withdrawn from the public site',
  async ({ scenarioKey }, name: string) => {
    await setPublication(scenarioKey, name, false);
  },
);

When('the visitor opens the public site for {string}', async ({ page, scenarioKey }, name: string) => {
  const slug = await slugFor(scenarioKey, name);
  await page.goto(`/public/${slug}`);
});

When('the visitor chooses the domain {string}', async ({ page }, domain: string) => {
  await expect(page.getByTestId('public-domain-chooser')).toBeVisible({ timeout: 20000 });
  await page.getByTestId(`public-domain-option-${domain}`).check();
  await page.getByTestId('public-domain-confirm').click();
});

When('the visitor reloads the public page', async ({ page }) => {
  await page.reload();
});

Given(
  'the knowledgebase {string} holds linked concepts in the domain {string}',
  async ({ scenarioKey }, name: string, domain: string) => {
    // A freshly created knowledgebase is empty, and nothing seeds it for a
    // visitor: seeding runs when a collaboration room opens, which the public
    // site never does. Arrange graph and wiki data through Hocuspocus' internal
    // persistence routes without authenticating the visitor.
    const slug = await slugFor(scenarioKey, name);
    const serviceToken = resolveHocuspocusServiceToken();
    const kb = await findKb(name);
    const snapshot = await getInternalKnowledgebaseGraph(BACKEND_URL, slug, serviceToken);
    expect(snapshot.status, 'reading public fixture checkpoint').toBe(200);
    const checkpoint = snapshot.json.checkpoint;
    expect(checkpoint, 'internal graph checkpoint').toBeDefined();
    if (!checkpoint) throw new Error('Internal graph checkpoint is missing');
    expect(checkpoint.kb_id).toBe(kb.kb_id);
    expect(checkpoint.data_epoch).toEqual(expect.any(String));
    expect(checkpoint.data_epoch.length).toBeGreaterThan(0);
    expect(Number.isSafeInteger(checkpoint.applied_sequence)).toBe(true);
    expect(checkpoint.applied_sequence).toBeGreaterThanOrEqual(0);
    expect(checkpoint.applied_batch_id === null
      || (typeof checkpoint.applied_batch_id === 'string' && checkpoint.applied_batch_id.length > 0)).toBe(true);

    const sequence = checkpoint.applied_sequence + 1;
    const batchId = randomUUID();
    const concepts = [
      {
        concept_uuid: PUBLIC_CONCEPT_UUID,
        type_name: 'problem',
        label: 'Missing lineage',
        position_x: 120,
        position_y: 120,
        domain: [domain],
      },
      {
        concept_uuid: PUBLIC_NEIGHBOUR_UUID,
        type_name: 'problem',
        label: 'Trusted lineage',
        position_x: 420,
        position_y: 120,
        domain: [domain],
      },
    ];
    const arrow = {
      arrow_uuid: '01a06666-0000-7000-8000-00000000a001',
      type_name: 'demand_arrow',
      source_concept_uuid: PUBLIC_CONCEPT_UUID,
      target_concept_uuid: PUBLIC_NEIGHBOUR_UUID,
      label_forward: 'resolved by',
      label_backward: 'resolves',
      description: 'Public neighbour fixture',
    };
    const wikis = [
      { concept_uuid: PUBLIC_CONCEPT_UUID, wiki_content: '# Missing lineage\n\nPublic article one.' },
      { concept_uuid: PUBLIC_NEIGHBOUR_UUID, wiki_content: '# Trusted lineage\n\nPublic article two.' },
    ];
    const applied = await postInternalKnowledgebaseDelta(BACKEND_URL, slug, serviceToken, {
      format_version: 1,
      kb_id: checkpoint.kb_id,
      data_epoch: checkpoint.data_epoch,
      sequence,
      batch_id: batchId,
      concepts,
      arrows: [arrow],
      wikis,
    });
    expect(applied.status, 'seeding public graph and wiki fixtures').toBe(200);
    const expectedCheckpoint = {
      kb_id: kb.kb_id,
      data_epoch: checkpoint.data_epoch,
      applied_sequence: sequence,
      applied_batch_id: batchId,
    };
    expect(applied.json.checkpoint).toEqual(expectedCheckpoint);

    const readback = await getInternalKnowledgebaseGraph(BACKEND_URL, slug, serviceToken);
    expect(readback.status, 'reading persisted public fixtures before publication').toBe(200);
    expect(readback.json.checkpoint).toEqual(expectedCheckpoint);
    expect(readback.json.concepts).toEqual(expect.arrayContaining([
      expect.objectContaining({ ...concepts[0], wiki_content: wikis[0].wiki_content }),
      expect.objectContaining({ ...concepts[1], wiki_content: wikis[1].wiki_content }),
    ]));
    expect(readback.json.arrows).toEqual(expect.arrayContaining([expect.objectContaining(arrow)]));
  },
);

Then('the visitor is not redirected to the login screen', async ({ page }) => {
  // The acceptance criterion is specifically about NOT being sent to /login.
  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.getByTestId('login-email-input')).toHaveCount(0);
});

Then('the visitor is offered a domain choice', async ({ page }) => {
  await expect(page.getByTestId('public-domain-chooser')).toBeVisible({ timeout: 20000 });
});

Then('the visitor is not offered a domain choice', async ({ page }) => {
  await expect(page.getByTestId('public-domain-chooser')).toHaveCount(0);
});

Then('the page title names {string}', async ({ page }, name: string) => {
  await expect(page).toHaveTitle(new RegExp(name));
});

Then('the visitor sees the public graph', async ({ page }) => {
  await expect(page.getByTestId('public-graph-view')).toBeVisible({ timeout: 20000 });
});

Then('opening the first concept shows its stored wiki and linked neighbour', async ({ page }) => {
  const concept = page.getByTestId(`public-concept-${PUBLIC_CONCEPT_UUID}`);
  await expect(concept).toBeVisible({ timeout: 20000 });
  await concept.click();

  await expect(page.getByTestId('public-wiki-panel')).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId('public-wiki-panel')).toHaveAttribute('data-concept-uuid', PUBLIC_CONCEPT_UUID);
  await expect(page.getByTestId('public-wiki-content')).toContainText('Public article one.');
  await expect(page.locator('[contenteditable="true"]')).toHaveCount(0);
  await expect(page.locator('textarea')).toHaveCount(0);

  await page.getByTestId(`public-neighbour-${PUBLIC_NEIGHBOUR_UUID}`).click();
  await expect(page.getByTestId('public-wiki-panel'))
    .toHaveAttribute('data-concept-uuid', PUBLIC_NEIGHBOUR_UUID);
  await expect(page.getByTestId('public-wiki-content')).toContainText('Public article two.');
});

Then('the visitor is told the graph is not available', async ({ page }) => {
  await expect(page.getByTestId('public-not-found')).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId('public-graph-view')).toHaveCount(0);
});

Then(
  'the public API refuses the graph of {string}',
  async ({ scenarioKey }, name: string) => {
    // Server-side, not merely absent from the UI.
    const slug = await slugFor(scenarioKey, name);
    const request = await playwrightRequest.newContext();
    try {
      const response = await request.get(
        `${BACKEND_URL}/public/knowledgebases/${encodeURIComponent(slug)}/graph`,
      );
      expect(response.status(), `public graph of unpublished "${name}"`).toBe(404);
    } finally {
      await request.dispose();
    }
  },
);

When('the user enters the knowledgebase {string}', async ({ page, scenarioKey }, name: string) => {
  const slug = await slugFor(scenarioKey, name);
  state(scenarioKey).collaborativeSlug = slug;
  await page.goto(`/kb/${slug}`);
});

Then('the graph should be rendered from the collaborative document', async ({ page, scenarioKey }) => {
  // Publishing must not change anything for a signed-in user: they still get
  // the collaborative room, not the public reader.
  await expect(page.getByTestId('graph-canvas')).toBeVisible({ timeout: 30000 });
  const slug = state(scenarioKey).collaborativeSlug;
  if (!slug) throw new Error('No collaborative knowledgebase was entered.');
  const connection = await waitForYjsConnection(page, 30000);
  expect(connection.roomName).toBe(`kb-${slug}`);
  const snapshot = await getInternalKnowledgebaseGraph(BACKEND_URL, slug, resolveHocuspocusServiceToken());
  expect(snapshot.status).toBe(200);
  expect(snapshot.json.concepts.length).toBeGreaterThan(0);
  for (const concept of snapshot.json.concepts) {
    if (typeof concept.concept_uuid !== 'string' || typeof concept.label !== 'string') {
      throw new Error('Persisted collaborative concept lacks its UUID or label.');
    }
    await expect.poll(() => page.evaluate((uuid) => {
      const entity = window.ydoc?.getMap('entities').get(uuid);
      return typeof entity?.toJSON === 'function' ? entity.toJSON() : entity;
    }, concept.concept_uuid)).toEqual(expect.objectContaining({
      concept_uuid: concept.concept_uuid, label: concept.label, type_name: concept.type_name,
    }));
    await expect(page.locator(graphNodeSelector(concept.concept_uuid))).toContainText(concept.label);
  }
  await expect(page.getByTestId('public-graph-view')).toHaveCount(0);
  await expect(page.getByTestId('public-domain-chooser')).toHaveCount(0);
});
