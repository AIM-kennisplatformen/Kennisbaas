import { expect, type Page, type Route } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import type { WorkspaceEntry } from '../support/test-workspace';
import { getYjsEntityByLabel } from '../support/yjs-helpers';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';

let entry: WorkspaceEntry;
let lastSchema: Record<string, any> | null = null;
let createdConceptId = '';

const WIKI_TIMEOUT_MS = 15000;

interface PendingWikiResponse {
  pattern: string;
  handler: (route: Route) => Promise<void>;
  release: () => void;
  requestCount: number;
  requestsBeforeTypeChange: number;
}

const pendingWikiResponses = new WeakMap<Page, PendingWikiResponse>();

function getWikiLink(page: Page, displayText: string) {
  return page
    .getByTestId('detail-panel')
    .locator('.wiki-link')
    .filter({ hasText: displayText })
    .first();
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
      const entity = typeof value?.toJSON === 'function' ? value.toJSON() : value;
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
    const sourceX = Number.isFinite(sourceEntity.position_x) ? sourceEntity.position_x : 160;
    const sourceY = Number.isFinite(sourceEntity.position_y) ? sourceEntity.position_y : 160;

    ydoc.transact(() => {
      // Reuse a backend-persisted concept so opening its collaborative wiki
      // exercises the normal loader instead of waiting on a synthetic UUID.
      entitiesMap.set(sourceId, {
        ...sourceEntity,
        label: sourceLabel,
        domain: [domain],
      });
      entitiesMap.set(targetId, {
        concept_uuid: targetId,
        type_name: 'problem',
        label: targetLabel,
        description: '',
        domain: [domain],
        position_x: sourceX + 300,
        position_y: sourceY,
        has_wiki: false,
        is_unplaced: false,
      });
      entityIds.push([targetId]);
      edgesMap.set(edgeId, {
        arrow_uuid: edgeId,
        type_name: 'generic_arrow',
        source_concept_uuid: sourceId,
        target_concept_uuid: targetId,
        label_forward: 'relates to',
        label_backward: 'relates to',
        flipped_direction: false,
        description: '',
      });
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
      const entity = typeof value?.toJSON === 'function' ? value.toJSON() : value;
      if (entity?.label === conceptTitle) {
        entitiesMap.set(key, { ...entity, domain: [domain] });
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
  async ({ workspaceFactory, graphPage, page }, teamName: string) => {
    entry = await workspaceFactory.enterAsUser(
      'Subset User',
      'subset-demand',
      teamName,
      'demand',
    );
    await workspaceFactory.installEntry(page, entry);
    graphPage.setWorkspace(entry);
  },
);

Given(
  'the knowledgebase has subset values {string} and {string}',
  async ({ workspaceFactory }, first: string, second: string) => {
    await workspaceFactory.replaceSubsetValues(entry.knowledgebase, [first, second]);
  },
);

Given(
  'the active team is assigned only subset {string}',
  async ({ workspaceFactory }, value: string) => {
    await workspaceFactory.replaceTeamSubsets(entry.knowledgebase, entry.team!, [value]);
  },
);

Given(
  'the active team is assigned subsets {string} and {string}',
  async ({ workspaceFactory }, first: string, second: string) => {
    await workspaceFactory.replaceTeamSubsets(entry.knowledgebase, entry.team!, [first, second]);
  },
);

When('I read the active knowledgebase schema', async ({ page }) => {
  const response = await page.request.get(
    `${BACKEND_URL}/schema/knowledgebases/${encodeURIComponent(entry.knowledgebase.slug)}/concept-types`,
    { headers: { Authorization: `Bearer ${entry.userToken}` } },
  );
  expect(response.status()).toBe(200);
  lastSchema = await response.json();
});

When('I open the subset knowledgebase', async ({ graphPage, page }) => {
  await graphPage.goto();
  await expect(page.locator('.react-flow')).toBeVisible();
});

When(
  'I add related concepts {string} and {string} in subset {string}',
  async ({ graphPage, page }, sourceTitle: string, targetTitle: string, subset: string) => {
    const { sourceId, targetId } = await addRelatedConcepts(page, sourceTitle, targetTitle, subset);
    await expect(graphPage.getNodeById(sourceId)).toBeVisible({ timeout: WIKI_TIMEOUT_MS });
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
        ydoc.getMap('entities').set(id, {
          concept_uuid: id,
          type_name: 'problem',
          label,
          description: '',
          domain: [domain],
          position_x: 200,
          position_y: 200,
          has_wiki: false,
          is_unplaced: false,
        });
        ydoc.getArray('entityIds').push([id]);
      });
      return id;
    }, { title, subset });
    await expect(graphPage.getNodeById(conceptId)).toBeVisible({ timeout: WIKI_TIMEOUT_MS });
  },
);

When(
  'I begin opening the wiki for {string} with a delayed empty response',
  async ({ graphPage, page }, title: string) => {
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
    pendingWikiResponses.set(page, pending);
    await page.route(pattern, handler);

    await graphPage.clickNodeByTitle(title);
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
  async ({ page }, title: string, typeName: string) => {
    const changed = await page.evaluate(({ title: label, typeName: nextType }) => {
      // @ts-expect-error - window.ydoc is exposed by the app for E2E state setup.
      const entities = window.ydoc?.getMap('entities');
      if (!entities) return false;
      for (const [key, value] of entities.entries()) {
        const entity = typeof value?.toJSON === 'function' ? value.toJSON() : value;
        if (entity?.label === label) {
          entities.set(key, { ...entity, type_name: nextType });
          return true;
        }
      }
      return false;
    }, { title, typeName });
    expect(changed).toBe(true);

    const pending = pendingWikiResponses.get(page);
    expect(pending).toBeDefined();
    await expect.poll(
      () => pending!.requestCount,
      { timeout: WIKI_TIMEOUT_MS },
    ).toBeGreaterThan(pending!.requestsBeforeTypeChange);
  },
);

When('the delayed empty wiki response completes', async ({ page }) => {
  const pending = pendingWikiResponses.get(page);
  expect(pending).toBeDefined();
  pending!.release();
  await waitForRenderedUi(page);
});

When(
  'I open the wiki for subset concept {string}',
  async ({ graphPage, page }, title: string) => {
    const entity = await getYjsEntityByLabel(page, title);
    const conceptId = entity?.concept_uuid != null ? String(entity.concept_uuid) : '';
    expect(conceptId, `concept "${title}" should exist in Y.js`).not.toBe('');

    // Demand's large TypeDB wiki lookup can return 503 after 10–20 seconds;
    // wiki storage is outside this projection scenario, so provide deterministic
    // markdown while still exercising the real collaborative Lexical bootstrap.
    const wikiRoute = `**/knowledgebases/*/concepts/${conceptId}/wiki`;
    const fulfillFixtureWiki = async (route: Route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          wiki_content: '## Subset projection fixture\n\nReady for wiki-link assertions.',
        }),
      });
    };
    await page.route(wikiRoute, fulfillFixtureWiki);

    try {
      await graphPage.clickNodeByTitle(title);
      await expect.poll(
        () => graphPage.getCcnNodeId(),
        {
          timeout: WIKI_TIMEOUT_MS,
          message: `detail panel did not focus subset concept "${title}"`,
        },
      ).toBe(conceptId);
      await graphPage.waitForDetailPanel();
      await expect(graphPage.detailPanel.locator('h1').first()).toContainText(title);

      const editor = graphPage.detailPanel.locator('[contenteditable="true"]').first();
      await expect(editor).toBeVisible({ timeout: WIKI_TIMEOUT_MS });
      await expect(editor).toBeEditable({ timeout: WIKI_TIMEOUT_MS });
    } finally {
      await page.unroute(wikiRoute, fulfillFixtureWiki);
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

When('I create a new problem concept', async ({ graphPage, page }) => {
  await graphPage.doubleClickCanvasAt(0.7, 0.7);
  await page.getByTestId('tsm-type-problem').click();
  createdConceptId = await page.evaluate(() => window.__lastTsmSelection?.conceptUuid || '');
  expect(createdConceptId).not.toBe('');
  await expect(graphPage.getNodeById(createdConceptId).getByRole('textbox', { name: /Rename/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await graphPage.getNodeById(createdConceptId).click();
  await expect(graphPage.detailPanel).toBeVisible({ timeout: 10000 });
});

When('I add subset tag {string}', async ({ page }, value: string) => {
  await page.getByTestId('subset-control').getByRole('button', { name: 'Add' }).click();
  await page.getByRole('option', { name: value, exact: true }).click();
});

When(
  'the manager replaces the active team\'s subsets with {string}',
  async ({ workspaceFactory }, value: string) => {
    await workspaceFactory.replaceTeamSubsets(entry.knowledgebase, entry.team!, [value]);
  },
);

Then('the schema subset field should be {string}', async ({ page }, fieldName: string) => {
  expect(page).toBeDefined();
  expect(lastSchema?.graph_subset_field).toBe(fieldName);
});

Then('the subset field should allow multiple values', async () => {
  const problem = lastSchema?.concept_types?.find((item: any) => item.type_name === 'problem');
  const domain = problem?.attributes?.find((item: any) => item.name === 'domain');
  expect(domain?.multi_valued).toBe(true);
});

Then('the new concept subset values should be {string}', async ({ page }, value: string) => {
  await expect.poll(() => page.evaluate((id) => {
    const entity = window.ydoc?.getMap('entities').get(id);
    return Array.isArray(entity?.domain) ? entity.domain.join(',') : '';
  }, createdConceptId)).toBe(value);
});

Then('the new concept subset values should be empty', async ({ page }) => {
  await expect.poll(() => page.evaluate((id) => {
    const entity = window.ydoc?.getMap('entities').get(id);
    return Array.isArray(entity?.domain) ? entity.domain.length : -1;
  }, createdConceptId)).toBe(0);
});

Then('the subset control should be below the concept title', async ({ page }) => {
  const panel = page.getByTestId('detail-panel');
  const title = panel.locator('h1');
  const control = page.getByTestId('subset-control');
  await expect(control).toBeVisible();
  const [titleBox, controlBox] = await Promise.all([title.boundingBox(), control.boundingBox()]);
  expect(titleBox).not.toBeNull();
  expect(controlBox).not.toBeNull();
  expect(controlBox!.y).toBeGreaterThan(titleBox!.y + titleBox!.height);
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

Then(
  'the new concept should be unfinished because {string} is needed',
  async ({ page }, label: string) => {
    await expect(page.getByTestId('detail-panel')).toContainText(`${label}' needs to be filled out`);
  },
);

Then(
  'the active team should be assigned only subset {string}',
  async ({ workspaceFactory }, value: string) => {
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

Then('the wiki editor should contain heading {string}', async ({ page }, heading: string) => {
  const editor = page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
  try {
    await expect(editor.getByRole('heading', { name: heading, exact: true })).toBeVisible({
      timeout: WIKI_TIMEOUT_MS,
    });
  } finally {
    const pending = pendingWikiResponses.get(page);
    if (pending) {
      await page.unroute(pending.pattern, pending.handler);
      pendingWikiResponses.delete(page);
    }
  }
});

Then('the wiki editor should not contain heading {string}', async ({ page }, heading: string) => {
  const editor = page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
  await expect(editor.getByRole('heading', { name: heading, exact: true })).toHaveCount(0);
});