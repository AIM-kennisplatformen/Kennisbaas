import { expect, Locator, Page } from '@playwright/test';
import { Given, When, Then, UserSession } from '../fixtures/test';
import { flushKnowledgebaseDocument, resolveHocuspocusServiceToken } from '../support/api-helpers';
import {
  getAwarenessUsers,
  getYjsEntityByLabel,
  waitForAwarenessUser,
  waitForYjsConnection,
  waitForYjsEntityByLabel,
} from '../support/yjs-helpers';

const FORMAT_MODIFIER_KEY = process.platform === 'darwin' ? 'Meta' : 'Control';
const DEFAULT_WIKI_TIMEOUT_MS = 15000;
const HOCUSPOCUS_CONTROL_URL = process.env.HOCUSPOCUS_CONTROL_URL || 'http://localhost:1235';

type WikiCreationBaseline = {
  sourceId: string;
  knownEntityIds: string[];
  edgeIds: string[];
  position: { x: number; y: number };
};
const wikiCreationBaselines = new WeakMap<Page, WikiCreationBaseline>();

function getSession(userSessions: Map<string, UserSession>, userName: string): UserSession {
  const session = userSessions.get(userName);
  if (!session) {
    throw new Error(`User ${userName} not found`);
  }

  return session;
}

function getDetailPanel(page: Page): Locator {
  return page.getByTestId('detail-panel');
}

function getWikiEditor(page: Page): Locator {
  return getDetailPanel(page).locator('[contenteditable="true"]').first();
}

function getDetailPanelTitle(page: Page): Locator {
  return getDetailPanel(page).locator('h1').first();
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

async function waitForWikiEditor(page: Page, timeout = 15000): Promise<Locator> {
  const detailPanel = getDetailPanel(page);
  const editor = getWikiEditor(page);

  await expect(detailPanel).toBeVisible({ timeout });
  await expect(editor).toBeVisible({ timeout });
  await expect(editor).toBeEditable({ timeout });
  await expect(detailPanel.getByText('Loading wiki text…', { exact: true })).toHaveCount(0);
  await expect(detailPanel.getByText(/collaborative editing unavailable/i)).toHaveCount(0);

  return editor;
}

function countOccurrences(content: string, search: string): number {
  if (!search) {
    return 0;
  }

  return content.split(search).length - 1;
}

async function assertPanelTitle(page: Page, expectedTitle: string, timeout = DEFAULT_WIKI_TIMEOUT_MS): Promise<void> {
  await expect(getDetailPanelTitle(page)).toContainText(expectedTitle, { timeout });
}

async function getWikiEditorText(page: Page): Promise<string> {
  const editor = await waitForWikiEditor(page);
  return normalizeText(await editor.textContent());
}

async function openWikiForNode(session: UserSession, nodeTitle: string): Promise<void> {
  await waitForYjsConnection(session.page, DEFAULT_WIKI_TIMEOUT_MS);
  await waitForYjsEntityByLabel(session.page, nodeTitle, DEFAULT_WIKI_TIMEOUT_MS);
  const entity = await getYjsEntityByLabel(session.page, nodeTitle);
  if (!entity?.concept_uuid) throw new Error(`No exact UUID found for "${nodeTitle}"`);
  const panel = getDetailPanel(session.page);
  const alreadyOpen = await panel.count() > 0
    && await panel.getAttribute('data-node-id') === entity.concept_uuid;
  if (!alreadyOpen) await session.graphPage.clickNodeByLabel(nodeTitle);
  await session.graphPage.waitForDetailPanel();
  await expect(getDetailPanel(session.page)).toHaveAttribute('data-node-id', entity.concept_uuid);
  await assertPanelTitle(session.page, nodeTitle, DEFAULT_WIKI_TIMEOUT_MS);
  await waitForWikiEditor(session.page, DEFAULT_WIKI_TIMEOUT_MS);
  await expect.poll(() => session.page.evaluate((rootName) => (
    window.ydoc?.share.has(rootName) ?? false
  ), `wiki-root-${entity.concept_uuid}`)).toBe(true);
}


async function setCaretPosition(page: Page, position: 'start' | 'end'): Promise<void> {
  const editor = await waitForWikiEditor(page);
  await editor.evaluate(
    (element, caretPosition) => {
      const editorElement = element as HTMLElement;
      editorElement.focus();

      const selection = window.getSelection();
      if (!selection) {
        return;
      }

      const range = document.createRange();
      range.selectNodeContents(editorElement);
      range.collapse(caretPosition === 'start');
      selection.removeAllRanges();
      selection.addRange(range);
    },
    position,
  );
}

async function typeText(page: Page, text: string): Promise<void> {
  const editor = await waitForWikiEditor(page);
  await editor.focus();
  await page.keyboard.insertText(text);
}

async function selectTextInWikiEditor(page: Page, targetText: string): Promise<void> {
  const editor = await waitForWikiEditor(page);
  const textWasSelected = await editor.evaluate((element, text) => {
    const editorElement = element as HTMLElement;
    const selection = window.getSelection();

    if (!selection) {
      return false;
    }

    const walker = document.createTreeWalker(editorElement, NodeFilter.SHOW_TEXT);
    let currentNode = walker.nextNode();

    while (currentNode) {
      const content = currentNode.textContent ?? '';
      const startOffset = content.indexOf(text);

      if (startOffset !== -1) {
        const range = document.createRange();
        range.setStart(currentNode, startOffset);
        range.setEnd(currentNode, startOffset + text.length);
        selection.removeAllRanges();
        selection.addRange(range);
        editorElement.focus();
        return !selection.isCollapsed && selection.toString() === text;
      }

      currentNode = walker.nextNode();
    }

    return false;
  }, targetText);

  if (!textWasSelected) {
    throw new Error(`Could not select text in wiki editor: ${targetText}`);
  }
}

async function applyBoldFormatting(page: Page): Promise<void> {
  await page.keyboard.press(`${FORMAT_MODIFIER_KEY}+B`);
}

async function blurWikiEditor(page: Page): Promise<void> {
  const editor = await waitForWikiEditor(page);
  await editor.evaluate((element) => {
    const editorElement = element as HTMLElement;
    editorElement.blur();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
}

function getRemoteCursorLayer(page: Page): Locator {
  return page.locator('.collaboration-cursors-layer');
}

function getRemoteCursorNameLabel(page: Page, username: string): Locator {
  const exactName = new RegExp(`^${username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
  return getRemoteCursorLayer(page).locator('span[data-remote-user-label="true"]').filter({ hasText: exactName });
}

async function assertRemoteDecorationOwnership(page: Page, username: string): Promise<void> {
  const awarenessUsers = await getAwarenessUsers(page);
  const user = awarenessUsers.find((candidate) => candidate.name === username);
  expect(user, `canonical awareness user ${username}`).toBeDefined();
  const entityId = await getDetailPanel(page).getAttribute('data-node-id');
  expect(entityId).toBeTruthy();
  const label = getRemoteCursorNameLabel(page, username);
  await expect(label).toHaveCount(1);
  await expect(label).toHaveAttribute('data-remote-client-id', String(user!.clientId));
  await expect(label).toHaveAttribute('data-entity-id', entityId!);
  await expect(getRemoteCursorLayer(page)).toHaveAttribute('data-entity-id', entityId!);
}

async function hasRemoteCursor(page: Page, username: string): Promise<boolean> {
  const labelCount = await getRemoteCursorNameLabel(page, username).count();
  return labelCount > 0;
}

async function hasVisibleRemoteCursorLabel(page: Page, username: string): Promise<boolean> {
  const editor = await waitForWikiEditor(page);

  return await editor.evaluate((element, targetUser) => {
    const rootElement = element as HTMLElement;
    const cursorLayer = rootElement.ownerDocument.querySelector('.collaboration-cursors-layer');

    if (!(cursorLayer instanceof HTMLElement)) {
      return false;
    }

    return Array.from(cursorLayer.querySelectorAll('span')).some((node) => {
      if (!(node instanceof HTMLElement)) {
        return false;
      }

      const text = (node.textContent ?? '').trim();
      if (text !== targetUser) {
        return false;
      }

      const style = window.getComputedStyle(node);
      const rect = node.getBoundingClientRect();

      return style.visibility !== 'hidden'
        && style.display !== 'none'
        && Number.parseFloat(style.opacity || '1') > 0
        && rect.width > 0
        && rect.height > 0;
    });
  }, username);
}

async function hasRemoteSelection(page: Page, username: string): Promise<boolean> {
  const editor = await waitForWikiEditor(page);

  return await editor.evaluate((element, targetUser) => {
    const rootElement = element as HTMLElement;
    const cursorLayer = rootElement.ownerDocument.querySelector('.collaboration-cursors-layer');
    if (!(cursorLayer instanceof HTMLElement)) {
      return false;
    }

    const label = Array.from(cursorLayer.querySelectorAll('span')).find((node) => {
      return (node.textContent ?? '').trim() === targetUser;
    });

    if (!(label instanceof HTMLElement)) {
      return false;
    }

    const selectionContainer = label.parentElement?.parentElement;
    const highlight = selectionContainer?.firstElementChild;
    if (!(highlight instanceof HTMLElement)) {
      return false;
    }

    const style = window.getComputedStyle(highlight);
    return Number.parseFloat(style.width) > 0 && Number.parseFloat(style.height) > 0;
  }, username);
}

async function hasBoldText(page: Page, targetText: string): Promise<boolean> {
  const editor = await waitForWikiEditor(page);

  return editor.evaluate((element, text) => {
    const rootElement = element as HTMLElement;
    const walker = document.createTreeWalker(rootElement, NodeFilter.SHOW_TEXT);
    let currentNode = walker.nextNode();

    while (currentNode) {
      const content = currentNode.textContent ?? '';

      if (content.includes(text)) {
        let currentElement = currentNode.parentElement;

        while (currentElement && currentElement !== rootElement) {
          const fontWeight = window.getComputedStyle(currentElement).fontWeight;
          const numericFontWeight = Number.parseInt(fontWeight, 10);

          if (
            currentElement.tagName === 'STRONG'
            || currentElement.tagName === 'B'
            || fontWeight === 'bold'
            || (!Number.isNaN(numericFontWeight) && numericFontWeight >= 600)
          ) {
            return true;
          }

          currentElement = currentElement.parentElement;
        }
      }

      currentNode = walker.nextNode();
    }

    return false;
  }, targetText);
}

async function appendToWikiEditor(page: Page, text: string): Promise<void> {
  await setCaretPosition(page, 'end');
  await typeText(page, text);
}

async function typeAtBeginning(page: Page, text: string): Promise<void> {
  await setCaretPosition(page, 'start');
  await typeText(page, text);
}

async function typeAtEnd(page: Page, text: string): Promise<void> {
  await setCaretPosition(page, 'end');
  await typeText(page, text);
}

async function waitForEditorText(page: Page, expectedText: string, timeoutMs: number): Promise<void> {
  await expect.poll(
    async () => (await getWikiEditorText(page)).includes(expectedText),
    {
      timeout: timeoutMs,
      intervals: [200, 400, 800, 1200],
    },
  ).toBe(true);
}

async function expectEditorTextAbsentFor(page: Page, unexpectedText: string, durationMs: number): Promise<void> {
  const deadline = Date.now() + durationMs;
  let observedUnexpectedText = false;

  await expect.poll(
    async () => {
      const content = await getWikiEditorText(page);
      observedUnexpectedText ||= content.includes(unexpectedText);
      return observedUnexpectedText || Date.now() < deadline;
    },
    {
      timeout: durationMs + 1000,
      intervals: [200],
      message: `Expected the wiki editor to remain free of "${unexpectedText}" for ${durationMs}ms`,
    },
  ).toBe(false);
}

async function waitForMatchingContentContaining(
  firstPage: Page,
  secondPage: Page,
  expectedText: string,
  timeoutMs = DEFAULT_WIKI_TIMEOUT_MS,
): Promise<void> {
  await expect.poll(
    async () => {
      const [firstContent, secondContent] = await Promise.all([
        getWikiEditorText(firstPage),
        getWikiEditorText(secondPage),
      ]);

      return {
        firstContent,
        secondContent,
        matches: firstContent === secondContent
          && firstContent.length > 0
          && firstContent.includes(expectedText),
      };
    },
    {
      timeout: timeoutMs,
      intervals: [250, 500, 1000, 2000],
    },
  ).toMatchObject({ matches: true });
}

async function assertNoBrowserRuntimeErrors(session: UserSession): Promise<void> {
  expect(session.pageErrors).toEqual([]);
  expect(session.consoleErrors).toEqual([]);
}

Given('the collaborative wiki seed is persisted', async ({ userSessions }) => {
  const session = userSessions.values().next().value as UserSession | undefined;
  if (!session) {
    throw new Error('No collaboration session exists');
  }
  await flushKnowledgebaseDocument(
    session.page,
    HOCUSPOCUS_CONTROL_URL,
    session.kbSlug,
    resolveHocuspocusServiceToken(),
    { waitForLabel: 'Luna Rivers' },
  );
});

Given(
  '{string} and {string} have opened the wiki for node {string}',
  async ({ userSessions }, firstUser: string, secondUser: string, nodeTitle: string) => {
    const firstSession = getSession(userSessions, firstUser);
    const secondSession = getSession(userSessions, secondUser);

    await openWikiForNode(firstSession, nodeTitle);
    await openWikiForNode(secondSession, nodeTitle);
  },
);

When('{string} appends {string} to the wiki editor', async ({ userSessions }, userName: string, text: string) => {
  const session = getSession(userSessions, userName);
  await appendToWikiEditor(session.page, text);
});

When('{string} types {string} in the wiki editor', async ({ userSessions }, userName: string, text: string) => {
  const session = getSession(userSessions, userName);
  await appendToWikiEditor(session.page, text);
});

Given('{string} has room south-east of the current concept for wiki creation', async ({ userSessions }, userName: string) => {
  const session = getSession(userSessions, userName);
  await session.graphPage.contextClickEmptyCanvas();
  await session.page.getByTestId('graph-context-menu').getByText('Zoom to 100%', { exact: true }).click();
  await session.graphPage.waitForViewportStable();
  const baseline = await session.page.evaluate(() => {
    const sourceId = document.querySelector('[data-testid="detail-panel"]')?.getAttribute('data-node-id');
    const ydoc = window.ydoc;
    const source = sourceId && window.graphRecords.readGraphRecord(ydoc.getMap('entities').get(sourceId));
    const canvas = document.querySelector('.react-flow');
    const viewport = document.querySelector('.react-flow__viewport');
    const panel = document.querySelector('[data-testid="detail-panel"]');
    if (!sourceId || !source || !canvas || !viewport || !panel) throw new Error('Wiki creation has no current source or graph viewport');
    const position = { x: source.position_x + 160, y: source.position_y + 160 };
    const transform = new DOMMatrixReadOnly(getComputedStyle(viewport).transform);
    const bounds = canvas.getBoundingClientRect();
    const topLeft = transform.transformPoint(position);
    const bottomRight = transform.transformPoint({ x: position.x + 160, y: position.y + 80 });
    return {
      sourceId,
      knownEntityIds: [...ydoc.getMap('entities').keys()],
      edgeIds: [...ydoc.getMap('edges').keys()],
      position,
      southEastIsVisible: topLeft.x + bounds.left >= panel.getBoundingClientRect().right
        && topLeft.y + bounds.top >= 0
        && bottomRight.x + bounds.left <= window.innerWidth
        && bottomRight.y + bounds.top <= window.innerHeight,
    };
  });
  expect(baseline.southEastIsVisible).toBe(true);
  wikiCreationBaselines.set(session.page, baseline);
});

When(
  '{string} creates wiki concept {string} with type {string}',
  async ({ userSessions }, userName: string, label: string, typeName: string) => {
    const page = getSession(userSessions, userName).page;
    const editor = await waitForWikiEditor(page);
    await editor.focus();
    await page.keyboard.type('[[');
    const autocomplete = page.getByTestId('wiki-link-autocomplete-input');
    await expect(autocomplete).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
    await autocomplete.fill(label);
    await page.getByTestId('wiki-link-autocomplete-create').click();
    await expect(page.getByTestId('type-selector-menu')).toBeVisible({ timeout: DEFAULT_WIKI_TIMEOUT_MS });
    await page.getByTestId(`tsm-type-${typeName}`).click();
  },
);

Then(
  '{string} should see the complete linked concept contract for {string} with type {string}',
  async ({ userSessions }, userName: string, label: string, typeName: string) => {
    const page = getSession(userSessions, userName).page;
    const baseline = wikiCreationBaselines.get(page);
    if (!baseline) throw new Error('No source and placement baseline was captured before wiki creation');
    await expect.poll(() => page.evaluate(({ knownEntityIds, edgeIds }) => {
      const ydoc = window.ydoc;
      return {
        entities: [...ydoc.getMap('entities')].filter(([id]) => !knownEntityIds.includes(String(id)))
          .map(([id, record]) => ({ id: String(id), ...window.graphRecords.readGraphRecord(record) })),
        edges: [...ydoc.getMap('edges')].filter(([id]) => !edgeIds.includes(String(id)))
          .map(([id, record]) => ({ id: String(id), ...window.graphRecords.readGraphRecord(record) })),
      };
    }, baseline), { timeout: DEFAULT_WIKI_TIMEOUT_MS }).toMatchObject({
      entities: [{ label, type_name: typeName, is_unplaced: true, position_x: baseline.position.x, position_y: baseline.position.y }],
      edges: [{ source_concept_uuid: baseline.sourceId, label_forward: '????' }],
    });
    const created = await page.evaluate(({ knownEntityIds, edgeIds }) => {
      const ydoc = window.ydoc;
      const addedEntityIds = [...ydoc.getMap('entities').keys()].filter((id) => !knownEntityIds.includes(String(id)));
      const edgeIdsAdded = [...ydoc.getMap('edges').keys()].filter((id) => !edgeIds.includes(String(id)));
      const id = String(addedEntityIds[0]);
      const edgeId = String(edgeIdsAdded[0]);
      const entity = window.graphRecords.readGraphRecord(ydoc.getMap('entities').get(id));
      const edge = window.graphRecords.readGraphRecord(ydoc.getMap('edges').get(edgeId));
      const rootName = `wiki-root-${id}`;
      return {
        id, edgeId,
        entityUuid: entity.concept_uuid,
        arrowUuid: edge.arrow_uuid,
        targetUuid: edge.target_concept_uuid,
        wikiRegistration: ydoc.getMap('wikis').get(id),
        rootExists: ydoc.share.has(rootName),
        rootLength: ydoc.share.get(rootName)?.length,
        activeConceptId: document.querySelector('[data-testid="detail-panel"]')?.getAttribute('data-node-id'),
      };
    }, baseline);
    expect(created.entityUuid).toBe(created.id);
    expect(created.arrowUuid).toBe(created.edgeId);
    expect(created.targetUuid).toBe(created.id);
    expect(created.wikiRegistration).toBe('registered');
    expect(created.rootExists).toBe(true);
    expect(created.rootLength).toBe(0);
    expect(created.activeConceptId).toBe(baseline.sourceId);
    await expect(getDetailPanel(page).getByRole('link', { name: label, exact: true }))
      .toHaveAttribute('data-wiki-target-id', created.id);
    await expect(page.locator(`.react-flow__node[data-id="${created.id}"] [data-unplaced="true"]`)).toBeVisible();
    await expect(getWikiEditor(page)).toBeEditable();
  },
);

When('{string} places the caret in the wiki editor', async ({ userSessions }, userName: string) => {
  const session = getSession(userSessions, userName);
  await setCaretPosition(session.page, 'start');
});

When('{string} selects the seeded excerpt {string}', async ({ userSessions }, userName: string, text: string) => {
  const session = getSession(userSessions, userName);
  await selectTextInWikiEditor(session.page, text);
});

When('{string} blurs the wiki editor', async ({ userSessions }, userName: string) => {
  const session = getSession(userSessions, userName);
  await blurWikiEditor(session.page);
});

When(
  '{string} and {string} type {string} and {string} in the wiki editor simultaneously',
  async ({ userSessions }, firstUser: string, secondUser: string, firstText: string, secondText: string) => {
    const firstSession = getSession(userSessions, firstUser);
    const secondSession = getSession(userSessions, secondUser);

    await Promise.all([
      (async () => {
        await typeAtBeginning(firstSession.page, firstText);
      })(),
      (async () => {
        await typeAtEnd(secondSession.page, secondText);
      })(),
    ]);
  },
);

When('{string} selects {string} and applies bold formatting', async ({ userSessions }, userName: string, text: string) => {
  const session = getSession(userSessions, userName);
  await selectTextInWikiEditor(session.page, text);
  await applyBoldFormatting(session.page);
});

When(
  '{string} reloads the page and reopens the wiki for node {string}',
  async ({ userSessions }, userName: string, nodeTitle: string) => {
    const session = getSession(userSessions, userName);
    await session.page.reload({ waitUntil: 'domcontentloaded' });
    await session.graphPage.waitForGraphLoaded();
    await openWikiForNode(session, nodeTitle);
  },
);

Then('{string} should see the wiki editor and it should be editable', async ({ userSessions }, userName: string) => {
  const session = getSession(userSessions, userName);
  await waitForWikiEditor(session.page, DEFAULT_WIKI_TIMEOUT_MS);
});

Then('{string} and {string} should see the same wiki content', async ({ userSessions }, firstUser: string, secondUser: string) => {
  const firstSession = getSession(userSessions, firstUser);
  const secondSession = getSession(userSessions, secondUser);

  await expect.poll(
    async () => {
      const [firstContent, secondContent] = await Promise.all([
        getWikiEditorText(firstSession.page),
        getWikiEditorText(secondSession.page),
      ]);

      return firstContent === secondContent;
    },
    {
      timeout: 15000,
      intervals: [250, 500, 1000, 2000],
    },
  ).toBe(true);
});

Then(
  '{string} should see wiki content containing the seeded excerpt {string}',
  async ({ userSessions }, userName: string, excerpt: string) => {
    const session = getSession(userSessions, userName);
    await waitForEditorText(session.page, excerpt, DEFAULT_WIKI_TIMEOUT_MS);
  },
);

Then(
  'both {string} and {string} should eventually see matching wiki content containing the seeded excerpt {string}',
  async ({ userSessions }, firstUser: string, secondUser: string, excerpt: string) => {
    const firstSession = getSession(userSessions, firstUser);
    const secondSession = getSession(userSessions, secondUser);
    await waitForMatchingContentContaining(firstSession.page, secondSession.page, excerpt);
  },
);

Then(
  'both {string} and {string} should eventually see matching wiki content containing {string}',
  async ({ userSessions }, firstUser: string, secondUser: string, expectedText: string) => {
    const firstSession = getSession(userSessions, firstUser);
    const secondSession = getSession(userSessions, secondUser);
    await waitForMatchingContentContaining(firstSession.page, secondSession.page, expectedText);
  },
);

Then('{string} should see {string} in the wiki editor within {int} seconds', async ({ userSessions }, userName: string, text: string, seconds: number) => {
  const session = getSession(userSessions, userName);
  await waitForEditorText(session.page, text, seconds * 1000);
});

Then(
  '{string} should see wiki-created concept {string} with its edge and wiki link within {int} seconds',
  async ({ userSessions }, userName: string, label: string, seconds: number) => {
    const page = getSession(userSessions, userName).page;
    await expect.poll(
      async () => page.evaluate((expectedLabel) => {
        // @ts-expect-error - window.ydoc is exposed by the app for collaboration diagnostics.
        const ydoc = window.ydoc;
        if (!ydoc) return null;

        const entities = ydoc.getMap('entities');
        const edges = ydoc.getMap('edges');
        let sourceId = '';
        let targetId = '';
        let targetEntity: Record<string, unknown> | null = null;

        for (const [entityId, value] of entities.entries()) {
          const entity = window.graphRecords.readGraphRecord(value);
          if (entity?.label === 'Luna Rivers') sourceId = String(entityId);
          if (entity?.label === expectedLabel) {
            targetId = String(entityId);
            targetEntity = entity as Record<string, unknown>;
          }
        }

        let matchingEdge: Record<string, unknown> | null = null;
        for (const value of edges.values()) {
          const edge = window.graphRecords.readGraphRecord(value);
          if (
            String(edge?.source_concept_uuid ?? '') === sourceId
            && String(edge?.target_concept_uuid ?? '') === targetId
          ) {
            matchingEdge = edge as Record<string, unknown>;
            break;
          }
        }

        const node = targetId
          ? document.querySelector(`.react-flow__node[data-id="${targetId}"] [data-unplaced="true"]`)
          : null;
        const link = targetId
          ? document.querySelector(`[data-testid="detail-panel"] .wiki-link[data-wiki-target-id="${targetId}"]`)
          : null;

        return {
          label: targetEntity?.label ?? null,
          typeName: targetEntity?.type_name ?? null,
          isUnplaced: targetEntity?.is_unplaced === true,
          edgeLabel: matchingEdge?.label_forward ?? null,
          renderedUnplacedNode: node !== null,
          linkText: link?.textContent?.trim() ?? null,
        };
      }, label),
      {
        timeout: seconds * 1000,
        intervals: [100, 200, 400, 800],
      },
    ).toEqual({
      label,
      typeName: 'genre',
      isUnplaced: true,
      edgeLabel: '????',
      renderedUnplacedNode: true,
      linkText: label,
    });
  },
);

Then('{string} should not see {string} in the wiki editor', async ({ userSessions }, userName: string, text: string) => {
  const session = getSession(userSessions, userName);
  await waitForWikiEditor(session.page, DEFAULT_WIKI_TIMEOUT_MS);
  await expectEditorTextAbsentFor(session.page, text, 2000);
});

Then(
  '{string} should recognize {string} as a collaborator in the shared wiki session within {int} seconds',
  async ({ userSessions }, userName: string, observedUser: string, seconds: number) => {
    const session = getSession(userSessions, userName);
    const awarenessUser = await waitForAwarenessUser(session.page, observedUser, seconds * 1000);
    expect(awarenessUser.name).toBe(observedUser);
    expect(awarenessUser.color).toBeTruthy();
  },
);

Then(
  '{string} should see a remote wiki caret for {string} within {int} seconds',
  async ({ userSessions }, userName: string, observedUser: string, seconds: number) => {
    const session = getSession(userSessions, userName);
    await expect.poll(
      async () => await hasRemoteCursor(session.page, observedUser),
      {
        timeout: seconds * 1000,
        intervals: [200, 400, 800, 1200],
      },
    ).toBe(true);
    await assertRemoteDecorationOwnership(session.page, observedUser);
  },
);

Then(
  '{string} should see a remote wiki caret label for {string}',
  async ({ userSessions }, userName: string, observedUser: string) => {
    const session = getSession(userSessions, userName);
    await expect.poll(
      async () => await hasVisibleRemoteCursorLabel(session.page, observedUser),
      {
        timeout: 5000,
        intervals: [200, 400, 800, 1200],
      },
    ).toBe(true);
    await assertRemoteDecorationOwnership(session.page, observedUser);
  },
);

Then(
  '{string} should see a remote wiki selection for {string} within {int} seconds',
  async ({ userSessions }, userName: string, observedUser: string, seconds: number) => {
    const session = getSession(userSessions, userName);
    await expect.poll(
      async () => await hasRemoteSelection(session.page, observedUser),
      {
        timeout: seconds * 1000,
        intervals: [200, 400, 800, 1200],
      },
    ).toBe(true);
    await assertRemoteDecorationOwnership(session.page, observedUser);
  },
);

Then(
  '{string} should not see a remote wiki caret for {string} within {int} seconds',
  async ({ userSessions }, userName: string, observedUser: string, seconds: number) => {
    const session = getSession(userSessions, userName);
    await expect.poll(
      async () => await hasRemoteCursor(session.page, observedUser),
      {
        timeout: seconds * 1000,
        intervals: [250, 500, 1000, 2000],
      },
    ).toBe(false);
  },
);

Then(
  'both {string} and {string} should see wiki content containing {string} and {string}',
  async ({ userSessions }, firstUser: string, secondUser: string, firstText: string, secondText: string) => {
    const sessions = [
      getSession(userSessions, firstUser),
      getSession(userSessions, secondUser),
    ];

    for (const session of sessions) {
      await expect.poll(
        async () => {
          const content = await getWikiEditorText(session.page);
          return content.includes(firstText) && content.includes(secondText);
        },
        {
          timeout: 15000,
          intervals: [250, 500, 1000, 2000],
        },
      ).toBe(true);
    }
  },
);

Then(
  'both {string} and {string} should converge on identical wiki content containing {string} and {string} exactly once',
  async ({ userSessions }, firstUser: string, secondUser: string, firstText: string, secondText: string) => {
    const firstSession = getSession(userSessions, firstUser);
    const secondSession = getSession(userSessions, secondUser);

    await expect.poll(
      async () => {
        const [firstContent, secondContent] = await Promise.all([
          getWikiEditorText(firstSession.page),
          getWikiEditorText(secondSession.page),
        ]);

        return {
          firstContent,
          secondContent,
          contentsMatch: firstContent === secondContent,
          firstOccurrences: countOccurrences(firstContent, firstText),
          secondOccurrences: countOccurrences(secondContent, secondText),
        };
      },
      {
        timeout: DEFAULT_WIKI_TIMEOUT_MS,
        intervals: [250, 500, 1000, 2000],
      },
    ).toMatchObject({
      contentsMatch: true,
      firstOccurrences: 1,
      secondOccurrences: 1,
    });
  },
);

Then(
  'no wiki collaboration startup or loading error should be shown in either {string} or {string} browser',
  async ({ userSessions }, firstUser: string, secondUser: string) => {
    const sessions = [
      getSession(userSessions, firstUser),
      getSession(userSessions, secondUser),
    ];

    for (const session of sessions) {
      await expect(session.page.getByTestId('collaboration-error-state')).toHaveCount(0);
      await waitForWikiEditor(session.page, DEFAULT_WIKI_TIMEOUT_MS);
      await expect(session.page.getByText('Loading collaborative wiki content...')).toHaveCount(0);
    }
  },
);

Then(
  'neither {string} nor {string} should have browser collaboration runtime errors',
  async ({ userSessions }, firstUser: string, secondUser: string) => {
    const sessions = [
      getSession(userSessions, firstUser),
      getSession(userSessions, secondUser),
    ];

    for (const session of sessions) {
      await assertNoBrowserRuntimeErrors(session);
    }
  },
);

Then(
  '{string} should see bold text containing {string} within {int} seconds',
  async ({ userSessions }, userName: string, boldText: string, seconds: number) => {
    const session = getSession(userSessions, userName);

    // `hasBoldText` already verifies the specific target text is wrapped in a
    // bold element. The previous trailing `<strong|b>` catch-all on the whole
    // editor HTML could pass on unrelated bold content, so it is intentionally
    // dropped to keep this assertion targeted.
    await expect.poll(
      async () => hasBoldText(session.page, boldText),
      {
        timeout: seconds * 1000,
        intervals: [200, 400, 800, 1200],
      },
    ).toBe(true);
  },
);
