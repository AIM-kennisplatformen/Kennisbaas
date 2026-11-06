import { expect, type Page, type Route } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import type { WorkspaceEntry } from '../support/test-workspace';
import { flushKnowledgebaseDocument, resolveHocuspocusServiceToken } from '../support/api-helpers';
import { getYjsEntityByLabel } from '../support/yjs-helpers';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const HOCUSPOCUS_CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235';

type SubsetSchema = {
  graph_subset_field?: string;
  concept_types?: Array<{
    type_name?: string;
    attributes?: Array<{ name?: string; multi_valued?: boolean }>;
  }>;
};

type GraphSubsetState = {
  entry?: WorkspaceEntry;
  lastSchema?: SubsetSchema;
  createdConceptId?: string;
  pendingWikiResponse?: PendingWikiResponse;
  conceptIdsByAlias: Map<string, string>;
};

const graphSubsetStates = new WeakMap<object, GraphSubsetState>();

function getGraphSubsetState(scenarioKey: object): GraphSubsetState {
  let state = graphSubsetStates.get(scenarioKey);
  if (!state) {
    state = { conceptIdsByAlias: new Map() };
    graphSubsetStates.set(scenarioKey, state);
  }
  return state;
}

function requireEntry(state: GraphSubsetState): WorkspaceEntry {
  if (!state.entry) throw new Error('The Demand knowledgebase has not been created for this scenario');
  return state.entry;
}

const WIKI_TIMEOUT_MS = 15000;

interface PendingWikiResponse {
  pattern: string;
  handler: (route: Route) => Promise<void>;
  release: () => void;
  requestCount: number;
  requestsBeforeTypeChange: number;
}


function getWikiLink(page: Page, displayText: string) {
  const exactText = new RegExp(`^${displayText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
  return page
    .getByTestId('detail-panel')
    .locator('.wiki-link')
    .filter({ hasText: exactText });
}

async function waitForRenderedUi(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const firstFrame = Promise.withResolvers<void>();
    requestAnimationFrame(() => firstFrame.resolve());
    await firstFrame.promise;
    const secondFrame = Promise.withResolvers<void>();
    requestAnimationFrame(() => secondFrame.resolve());
    await secondFrame.promise;
  });
}

async function addRelatedConcepts(
  page: Page,
  sourceTitle: string,
  targetTitle: string,
  subset: string,
): Promise<{ sourceId: string; targetId: string }> {
  return page.evaluate(({ sourceTitle: sourceLabel, targetTitle: targetLabel, subset: domain }) => {
    // @ts-expect-error - window.ydoc is exposed by the app for E2E state setup.
    const ydoc = window.ydoc;
    if (!ydoc) {
      throw new Error('window.ydoc is not available');
    }

    const entitiesMap = ydoc.getMap('entities');
    let sourceId = '';
    let sourceEntity = null;
    for (const [key, value] of entitiesMap.entries()) {
      const entity = window.graphRecords.readGraphRecord(value);
      const domains = Array.isArray(entity?.domain) ? entity.domain : [];
      if (domains.includes(domain) && entity?.has_wiki === true) {
        sourceId = String(key);
        sourceEntity = entity;
        break;
      }
    }
    if (!sourceId || !sourceEntity) {
      throw new Error(`No persisted wiki concept exists in subset "${domain}"`);
    }

    const randomId = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `id-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`);
    const targetId = randomId();
    const edgeId = randomId();
    const edgesMap = ydoc.getMap('edges');
    const entityIds = ydoc.getArray('entityIds');
    const sourceX = 0;
    const sourceY = 0;

    ydoc.transact(() => {
      // Preserve the persisted UUID and wiki association while giving the
      // fixture source its scenario-named identity.
      const sourceRecord = entitiesMap.get(sourceId);
      if (!window.graphRecords.setGraphField(sourceRecord, 'label', sourceLabel, window.graphSchema)
        || !window.graphRecords.setGraphField(sourceRecord, 'domain', [domain], window.graphSchema,
          { expectedTypedScope: sourceRecord.get('typed') })
        || !window.graphRecords.setGraphPosition(sourceRecord, { x: sourceX, y: sourceY })) {
        throw new Error(`Could not update fixture source ${sourceId}`);
      }
      entitiesMap.set(targetId, window.graphRecords.createEntityRecord({
        concept_uuid: targetId,
        type_name: 'problem',
        label: targetLabel,
        description: '',
        domain: [domain],
        position_x: sourceX + 300,
        position_y: sourceY,
        has_wiki: false,
        is_unplaced: false,
      }, window.graphSchema));
      entityIds.push([targetId]);
      edgesMap.set(edgeId, window.graphRecords.createEdgeRecord({
        arrow_uuid: edgeId,
        type_name: 'demand_arrow',
        source_concept_uuid: sourceId,
        target_concept_uuid: targetId,
        label_forward: 'relates to',
        label_backward: 'relates to',
        flipped_direction: false,
        description: '',
      }, window.graphSchema));
      let offset = 0;
      for (const [id, value] of entitiesMap.entries()) {
        if (id === sourceId || id === targetId) continue;
        const entity = window.graphRecords.readGraphRecord(value);
        const domains = Array.isArray(entity?.domain) ? entity.domain : [];
        if (!domains.includes(domain)) continue;
        if (!window.graphRecords.setGraphPosition(value, {
          x: (offset % 5) * 320,
          y: 600 + Math.floor(offset / 5) * 220,
        })) throw new Error(`Could not position fixture entity ${id}`);
        offset += 1;
      }
    });

    return { sourceId, targetId };
  }, { sourceTitle, targetTitle, subset });
}

async function moveConceptToSubset(page: Page, title: string, subset: string): Promise<string> {
  const conceptId = await page.evaluate(({ title: conceptTitle, subset: domain }) => {
    // @ts-expect-error - window.ydoc is exposed by the app for E2E state setup.
    const ydoc = window.ydoc;
    if (!ydoc) {
      throw new Error('window.ydoc is not available');
    }

    const entitiesMap = ydoc.getMap('entities');
    for (const [key, value] of entitiesMap.entries()) {
      const entity = window.graphRecords.readGraphRecord(value);
      if (entity?.label === conceptTitle) {
        if (!window.graphRecords.setGraphField(value, 'domain', [domain], window.graphSchema,
          { expectedTypedScope: value.get('typed') })) {
          throw new Error(`Could not move concept ${String(key)} to subset ${domain}`);
        }
        return String(key);
      }
    }
    return '';
  }, { title, subset });

  if (!conceptId) {
    throw new Error(`Could not move concept "${title}" to subset "${subset}"`);
  }
  return conceptId;
}

Given(
  'I have a Demand knowledgebase with a team named {string}',
  async ({ workspaceFactory, graphPage, page, scenarioKey }, teamName: string) => {
    const state = getGraphSubsetState(scenarioKey);
    state.entry = await workspaceFactory.enterAsUser(
      'Subset User',
      'subset-demand',
      teamName,
      'demand',
    );
    await workspaceFactory.installEntry(page, state.entry);
    graphPage.setWorkspace(state.entry);
  },
);

Given(
  'the knowledgebase has subset values {string} and {string}',
  async ({ workspaceFactory, scenarioKey }, first: string, second: string) => {
    const entry = requireEntry(getGraphSubsetState(scenarioKey));
    await workspaceFactory.replaceSubsetValues(entry.knowledgebase, [first, second]);
  },
);

Given(
  'the active team is assigned only subset {string}',
  async ({ workspaceFactory, scenarioKey }, value: string) => {
    const entry = requireEntry(getGraphSubsetState(scenarioKey));
    await workspaceFactory.replaceTeamSubsets(entry.knowledgebase, entry.team!, [value]);
  },
);

Given(
  'the active team is assigned subsets {string} and {string}',
  async ({ workspaceFactory, scenarioKey }, first: string, second: string) => {
    const entry = requireEntry(getGraphSubsetState(scenarioKey));
    await workspaceFactory.replaceTeamSubsets(entry.knowledgebase, entry.team!, [first, second]);
  },
);

When('I read the active knowledgebase schema', async ({ page, scenarioKey }) => {
  const state = getGraphSubsetState(scenarioKey);
  const entry = requireEntry(state);
  const response = await page.request.get(
    `${BACKEND_URL}/schema/knowledgebases/${encodeURIComponent(entry.knowledgebase.slug)}/concept-types`,
    { headers: { Authorization: `Bearer ${entry.userToken}` } },
  );
  expect(response.status()).toBe(200);
  state.lastSchema = await response.json();
});

When('I open the subset knowledgebase', async ({ graphPage, page }) => {
  await graphPage.goto();
  await expect(page.locator('.react-flow')).toBeVisible();
});

When(
  'I add related concepts {string} and {string} in subset {string}',
  async ({ graphPage, page, scenarioKey }, sourceTitle: string, targetTitle: string, subset: string) => {
    const { sourceId, targetId } = await addRelatedConcepts(page, sourceTitle, targetTitle, subset);
    const state = getGraphSubsetState(scenarioKey);
    state.conceptIdsByAlias.set(sourceTitle, sourceId);
    await flushKnowledgebaseDocument(
      page,
      HOCUSPOCUS_CONTROL_URL,
      requireEntry(state).knowledgebase.slug,
      resolveHocuspocusServiceToken(),
      { waitForLabel: targetTitle },
    );
    await expect(graphPage.getNodeById(sourceId)).toBeVisible({ timeout: WIKI_TIMEOUT_MS });
    await expect(graphPage.getNodeById(sourceId)).toContainText(sourceTitle);
    await page.getByRole('button', { name: /fit map/i }).click();
    await graphPage.waitForViewportStable();
    await expect(graphPage.getNodeById(targetId)).toBeVisible({ timeout: WIKI_TIMEOUT_MS });
  },
);

When(
  'I add a blank concept {string} in subset {string}',
  async ({ graphPage, page }, title: string, subset: string) => {
    const conceptId = await page.evaluate(({ title: label, subset: domain }) => {
      // @ts-expect-error - window.ydoc is exposed by the app for E2E state setup.
      const ydoc = window.ydoc;
      if (!ydoc) {
        throw new Error('window.ydoc is not available');
      }
      const id = typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `id-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
      ydoc.transact(() => {
        ydoc.getMap('entities').set(id, window.graphRecords.createEntityRecord({
          concept_uuid: id,
          type_name: 'problem',
          label,
          description: '',
          domain: [domain],
          position_x: 200,
          position_y: 200,
          has_wiki: false,
          is_unplaced: false,
        }, window.graphSchema));
        ydoc.getArray('entityIds').push([id]);
      });
      return id;
    }, { title, subset });
    await expect(graphPage.getNodeById(conceptId)).toBeVisible({ timeout: WIKI_TIMEOUT_MS });
  },
);

When(
  'I begin opening the wiki for {string} with a delayed empty response',
  async ({ graphPage, page, scenarioKey }, title: string) => {
    const entity = await getYjsEntityByLabel(page, title);
    const conceptId = entity?.concept_uuid != null ? String(entity.concept_uuid) : '';
    expect(conceptId, `concept "${title}" should exist in Y.js`).not.toBe('');

    const responseGate = Promise.withResolvers<void>();
    const pattern = `**/knowledgebases/*/concepts/${conceptId}/wiki`;
    let pending: PendingWikiResponse;
    const handler = async (route: Route) => {
      pending.requestCount += 1;
      await responseGate.promise;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ wiki_content: '' }),
      });
    };
    pending = {
      pattern,
      release: responseGate.resolve,
      requestCount: 0,
      requestsBeforeTypeChange: 0,
      handler,
    };
    getGraphSubsetState(scenarioKey).pendingWikiResponse = pending;
    await page.route(pattern, handler);

    await graphPage.clickNodeByLabel(title);
    await expect.poll(
      () => graphPage.getCcnNodeId(),
      { timeout: WIKI_TIMEOUT_MS },
    ).toBe(conceptId);
    await expect.poll(
      () => pending.requestCount,
      { timeout: WIKI_TIMEOUT_MS },
    ).toBeGreaterThan(0);
    await waitForRenderedUi(page);
    pending.requestsBeforeTypeChange = pending.requestCount;
  },
);

When(
  'I change the concept {string} to type {string}',
  async ({ page, scenarioKey }, title: string, typeName: string) => {
    const changed = await page.evaluate(({ title: label, typeName: nextType }) => {
      // @ts-expect-error - window.ydoc is exposed by the app for E2E state setup.
      const entities = window.ydoc?.getMap('entities');
      if (!entities) return false;
      for (const value of entities.values()) {
        const entity = window.graphRecords.readGraphRecord(value);
        if (entity?.label === label) {
          return window.graphRecords.replaceGraphType(value, nextType, window.graphSchema);
        }
      }
      return false;
    }, { title, typeName });
    expect(changed).toBe(true);

    const pending = getGraphSubsetState(scenarioKey).pendingWikiResponse;
    expect(pending).toBeDefined();
    await expect.poll(
      () => pending!.requestCount,
      { timeout: WIKI_TIMEOUT_MS },
    ).toBeGreaterThan(pending!.requestsBeforeTypeChange);
  },
);

When('the delayed empty wiki response completes', async ({ page, scenarioKey }) => {
  const pending = getGraphSubsetState(scenarioKey).pendingWikiResponse;
  if (!pending) throw new Error('No delayed wiki response was started for this scenario');
  pending.release();
  await waitForRenderedUi(page);
});

When(
  'I open the wiki for subset concept {string}',
  async ({ graphPage, page, scenarioKey }, title: string) => {
    const conceptId = getGraphSubsetState(scenarioKey).conceptIdsByAlias.get(title)
      ?? (await getYjsEntityByLabel(page, title))?.concept_uuid;
    expect(conceptId, `concept alias "${title}" should resolve to an exact UUID`).toBeTruthy();
    const wikiRoute = `**/knowledgebases/*/concepts/${conceptId}/wiki`;
    const fulfillFixtureWiki = async (route: Route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ wiki_content: '## Subset projection fixture\n\nReady for wiki-link assertions.' }),
      });
    };
    await page.route(wikiRoute, fulfillFixtureWiki);
    try {
      const node = graphPage.getNodeById(String(conceptId));
      await expect(node).toBeVisible();
      await node.scrollIntoViewIfNeeded();
      await node.click();
      await expect(graphPage.detailPanel).toHaveAttribute('data-node-id', String(conceptId));
      const editor = graphPage.detailPanel.locator('[contenteditable="true"]');
      await expect(editor).toBeVisible({ timeout: WIKI_TIMEOUT_MS });
      await expect(editor).toBeEditable({ timeout: WIKI_TIMEOUT_MS });
    } finally {
      if (!page.isClosed()) await page.unroute(wikiRoute, fulfillFixtureWiki);
    }
  },
);

When('I hover over the healthy wiki link {string}', async ({ page }, displayText: string) => {
  const link = getWikiLink(page, displayText);
  await expect(link).toBeVisible({ timeout: WIKI_TIMEOUT_MS });
  await expect(link).not.toHaveAttribute('data-link-status', /.+/);
  await link.hover();
});

When(
  'I move the concept {string} to subset {string}',
  async ({ page }, title: string, subset: string) => {
    await moveConceptToSubset(page, title, subset);
  },
);

When('I try to open the filtered wiki link {string}', async ({ page }, displayText: string) => {
  const link = getWikiLink(page, displayText);
  await expect(link).toHaveAttribute('data-link-status', 'filtered', { timeout: WIKI_TIMEOUT_MS });
  await link.hover();
  await waitForRenderedUi(page);

  // Locator.click correctly refuses aria-disabled controls. A low-level pointer
  // click is the genuine user input here and reaches the capture-phase guard.
  const bounds = await link.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.click(
    bounds!.x + (bounds!.width / 2),
    bounds!.y + (bounds!.height / 2),
  );
  // Leave the link so the restored healthy hover is a new mouseover event.
  await page.mouse.move(1, 1);
  await waitForRenderedUi(page);
});

When('I create a new problem concept', async ({ graphPage, page, scenarioKey }) => {
  await graphPage.doubleClickCanvasAt(0.7, 0.7);
  await page.getByTestId('tsm-type-problem').click();
  const state = getGraphSubsetState(scenarioKey);
  state.createdConceptId = await page.evaluate(() => window.__lastTsmSelection?.conceptUuid || '');
  if (!state.createdConceptId) throw new Error('Problem concept creation did not expose a concept UUID');
  await expect(graphPage.getNodeById(state.createdConceptId).getByRole('textbox', { name: /Rename/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await graphPage.getNodeById(state.createdConceptId).click();
  await expect(graphPage.detailPanel).toBeVisible({ timeout: 10000 });
});

When('I add subset tag {string}', async ({ page }, value: string) => {
  await page.getByTestId('subset-control').getByRole('button', { name: 'Add' }).click();
  await page.getByRole('option', { name: value, exact: true }).click();
});

When(
  'the manager replaces the active team\'s subsets with {string}',
  async ({ workspaceFactory, scenarioKey }, value: string) => {
    const entry = requireEntry(getGraphSubsetState(scenarioKey));
    await workspaceFactory.replaceTeamSubsets(entry.knowledgebase, entry.team!, [value]);
  },
);

Then('the schema subset field should be {string}', async ({ scenarioKey }, fieldName: string) => {
  const schema = getGraphSubsetState(scenarioKey).lastSchema;
  if (!schema) throw new Error('The active knowledgebase schema has not been read');
  expect(schema.graph_subset_field).toBe(fieldName);
});

Then('the subset field should allow multiple values', async ({ scenarioKey }) => {
  const schema = getGraphSubsetState(scenarioKey).lastSchema;
  if (!schema) throw new Error('The active knowledgebase schema has not been read');
  const problem = schema.concept_types?.find((item) => item.type_name === 'problem');
  const domain = problem?.attributes?.find((item) => item.name === 'domain');
  expect(domain?.multi_valued).toBe(true);
});

Then('the new concept subset values should be {string}', async ({ page, scenarioKey }, value: string) => {
  const conceptId = getGraphSubsetState(scenarioKey).createdConceptId;
  if (!conceptId) throw new Error('No new problem concept was created for this scenario');
  await expect.poll(() => page.evaluate((id) => {
    const entity = window.graphRecords.readGraphRecord(window.ydoc?.getMap('entities').get(id));
    return Array.isArray(entity?.domain) ? entity.domain.join(',') : '';
  }, conceptId)).toBe(value);
});

Then('the new concept subset values should be empty', async ({ page, scenarioKey }) => {
  const conceptId = getGraphSubsetState(scenarioKey).createdConceptId;
  if (!conceptId) throw new Error('No new problem concept was created for this scenario');
  await expect.poll(() => page.evaluate((id) => {
    const entity = window.graphRecords.readGraphRecord(window.ydoc?.getMap('entities').get(id));
    return Array.isArray(entity?.domain) ? entity.domain.length : -1;
  }, conceptId)).toBe(0);
});

Then('the subset control should be below the concept title', async ({ page }) => {
  const panel = page.getByTestId('detail-panel');
  await expect(panel.locator('h1')).toBeVisible();
  const control = page.getByTestId('subset-control');
  await expect(control).toBeVisible();
  await expect(async () => {
    const { titleCenterY, controlCenterY } = await panel.evaluate((element) => {
      const title = element.querySelector('h1');
      const subsetControl = element.querySelector('[data-testid="subset-control"]');
      if (!title || !subsetControl) {
        throw new Error('The concept title and subset control must both be present');
      }
      const titleBox = title.getBoundingClientRect();
      const controlBox = subsetControl.getBoundingClientRect();
      return {
        titleCenterY: titleBox.y + titleBox.height / 2,
        controlCenterY: controlBox.y + controlBox.height / 2,
      };
    });
    expect(controlCenterY).toBeGreaterThan(titleCenterY);
  }).toPass({ timeout: WIKI_TIMEOUT_MS });
});

Then('the subset control should be read-only', async ({ page }) => {
  await expect(page.getByTestId('subset-control')).toHaveAttribute('aria-readonly', 'true');
});

Then('the subset control should start on a single line', async ({ page }) => {
  const control = page.getByTestId('subset-control');
  const label = control.getByText('Domain', { exact: true });
  const value = control.getByText('DataOps', { exact: true });
  const [labelBox, valueBox] = await Promise.all([label.boundingBox(), value.boundingBox()]);
  expect(labelBox).not.toBeNull();
  expect(valueBox).not.toBeNull();
  expect(valueBox!.y).toBeLessThan(labelBox!.y + labelBox!.height);
  expect(labelBox!.y).toBeLessThan(valueBox!.y + valueBox!.height);
});

Then('the subset control should not explain team assignment', async ({ page }) => {
  await expect(page.getByTestId('subset-control')).not.toContainText('Set by your team');
});

Then('the subset control should have no enclosing surface', async ({ page }) => {
  const surface = await page.getByTestId('subset-control').evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      backgroundColor: style.backgroundColor,
      borderTopWidth: style.borderTopWidth,
    };
  });
  expect(surface.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(surface.borderTopWidth).toBe('0px');
});

Then('the Data panel should not contain the subset field', async ({ page }) => {
  await expect(page.locator('#properties-body').getByText('Domain', { exact: false })).toHaveCount(0);
});

Then('the subset control should allow an explicit choice', async ({ page }) => {
  const control = page.getByTestId('subset-control');
  await expect(control).toHaveAttribute('aria-readonly', 'false');
  await expect(control.getByRole('button', { name: 'Add', exact: true })).toBeEnabled();
});

Then(
  'the active team should be assigned only subset {string}',
  async ({ workspaceFactory, scenarioKey }, value: string) => {
    const entry = requireEntry(getGraphSubsetState(scenarioKey));
    const context = await workspaceFactory.getTeamSubsetContext(entry.knowledgebase, entry.team!);
    expect(context.assigned_values).toEqual([value]);
  },
);

Then(
  'the filtered wiki link {string} should remain readable and disabled',
  async ({ page }, displayText: string) => {
    const link = getWikiLink(page, displayText);
    await expect(link).toBeVisible({ timeout: WIKI_TIMEOUT_MS });
    await expect(link).toContainText(displayText);
    await expect(link).toHaveAttribute('role', 'link');
    await expect(link).toHaveAttribute('tabindex', '0');
    await expect(link).toHaveAttribute('aria-disabled', 'true');
    await expect(link).toHaveAttribute('title', /outside the active subset/i);
    await expect(link).not.toHaveAttribute('aria-label', /broken|orphaned|missing/i);

    const appearance = await link.evaluate((element) => ({
      textDecorationLine: getComputedStyle(element).textDecorationLine,
      indicator: getComputedStyle(element, '::after').content,
    }));
    expect(appearance.textDecorationLine).not.toContain('line-through');
    expect(appearance.indicator).not.toBe('"!"');
  },
);


Then('the wiki link navigation action should be visible', async ({ page }) => {
  await expect(page.locator('.wiki-link-hover-open')).toBeVisible({ timeout: WIKI_TIMEOUT_MS });
});


Then('the wiki link edit popover should be closed', async ({ page }) => {
  await expect(page.getByTestId('wiki-link-edit-popover')).toHaveCount(0, {
    timeout: WIKI_TIMEOUT_MS,
  });
});
Then('the wiki link navigation action should be closed', async ({ page }) => {
  await expect(page.locator('.wiki-link-hover-open')).toHaveCount(0, { timeout: WIKI_TIMEOUT_MS });
});
Then('the filtered wiki link should offer no navigation or repair actions', async ({ page }) => {
  await expect(page.locator('.wiki-link-hover-open')).toHaveCount(0);
  await expect(page.getByTestId('wiki-link-edit-popover')).toHaveCount(0);
  await expect(page.getByTestId('wiki-link-repair-menu')).toHaveCount(0);
  await expect(page.getByTestId('wiki-link-repair-create-entity')).toHaveCount(0);
  await expect(page.getByTestId('wiki-link-repair-recreate-relation')).toHaveCount(0);
});

Then('the wiki editor should contain heading {string}', async ({ page, scenarioKey }, heading: string) => {
  const editor = page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
  const state = getGraphSubsetState(scenarioKey);
  try {
    await expect(editor.getByRole('heading', { name: heading, exact: true })).toBeVisible({
      timeout: WIKI_TIMEOUT_MS,
    });
  } finally {
    const pending = state.pendingWikiResponse;
    if (pending) {
      await page.unroute(pending.pattern, pending.handler);
      delete state.pendingWikiResponse;
    }
  }
});

Then('the wiki editor should not contain heading {string}', async ({ page }, heading: string) => {
  const editor = page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
  await expect(editor.getByRole('heading', { name: heading, exact: true })).toHaveCount(0);
});

When('I trigger the wiki link autocomplete by typing {string}', async ({ page }, query: string) => {
  const editor = page.getByTestId('detail-panel').locator('[contenteditable="true"]');
  await editor.focus();
  await page.keyboard.type('[[');
  const input = page.getByTestId('wiki-link-autocomplete-input');
  await expect(input).toBeVisible({ timeout: WIKI_TIMEOUT_MS });
  await input.fill(query);
});

When('I click the autocomplete concept {string}', async ({ page }, title: string) => {
  await page.getByTestId('wiki-link-autocomplete-item').filter({ hasText: title }).click();
});

Then('a wiki link for the concept titled {string} should appear in the editor', async ({ page }, title: string) => {
  const entity = await getYjsEntityByLabel(page, title);
  if (!entity?.concept_uuid) throw new Error(`No exact concept UUID for "${title}"`);
  const link = page.locator(`.wiki-link[data-wiki-target-id="${entity.concept_uuid}"]`);
  await expect(link).toHaveCount(1);
  await expect(link).toHaveText(title);
});

When('I place the caret inside the wiki link for concept {string}', async ({ page }, title: string) => {
  const link = getWikiLink(page, title);
  await expect(link).toHaveCount(1);
  const selected = await link.evaluate((element) => {
    const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode();
    const selection = window.getSelection();
    if (!text || !selection) return false;
    const range = document.createRange();
    range.setStart(text, Math.min(1, text.textContent?.length ?? 0));
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    (element.closest('[contenteditable="true"]') as HTMLElement)?.focus();
    document.dispatchEvent(new Event('selectionchange'));
    return selection.isCollapsed;
  });
  expect(selected).toBe(true);
});

Then('the link edit popover should be visible', async ({ page }) => {
  await expect(page.getByTestId('wiki-link-edit-popover')).toBeVisible();
});

Then('the wiki link {string} should have status {string}', async ({ page }, title: string, status: string) => {
  const link = getWikiLink(page, title);
  if (status === 'healthy') {
    await expect(link).not.toHaveAttribute('data-link-status');
  } else {
    await expect(link).toHaveAttribute('data-link-status', status);
  }
});

When('I open the wiki link for the concept titled {string}', async ({ page }, title: string) => {
  await getWikiLink(page, title).click();
  await page.getByTestId('wiki-link-edit-open').click();
});

Then('the unmentioned relations list should contain {string}', async ({ page }, title: string) => {
  const item = page.getByTestId('unmentioned-relation-item').filter({ hasText: title });
  await expect(item).toHaveCount(1);
});

Then('the unmentioned relations list should not contain {string}', async ({ page }, title: string) => {
  const item = page.getByTestId('unmentioned-relation-item').filter({ hasText: title });
  await expect(item).toHaveCount(0);
});

Then(
  'the detail panel and URL should still reference subset source alias {string}',
  async ({ graphPage, page, scenarioKey }, alias: string) => {
    const conceptId = getGraphSubsetState(scenarioKey).conceptIdsByAlias.get(alias);
    if (!conceptId) throw new Error(`No exact UUID captured for subset source alias "${alias}"`);
    await expect(graphPage.detailPanel).toHaveAttribute('data-node-id', conceptId);
    await expect(page).toHaveURL(new RegExp(`/node/${conceptId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  },
);