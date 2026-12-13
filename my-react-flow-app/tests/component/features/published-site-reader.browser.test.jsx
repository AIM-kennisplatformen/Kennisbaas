import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { PublishedReader } from '@/published/PublishedReader';
import { USER_TOKEN_STORAGE_KEY } from '@/utils/authSession';

const feature = await loadFeature('./published-site-reader.feature');

// ---------------------------------------------------------------------------
// A stand-in for the published site's JSON API. It derives every payload from one
// set of concepts and relationships the way the contract describes, and can be
// republished or taken down while a reader has the page open.
// ---------------------------------------------------------------------------

const TYPES = {
  principle: { label: 'Principle', color: '#2563eb', bg_color: '#dbeafe', icon: 'p' },
  role: { label: 'Role', color: '#059669', bg_color: '#d1fae5', icon: 'r' },
  item: { label: 'Item', color: '#d97706', bg_color: '#fef3c7', icon: 'i' },
};

function concept(uuid, label, type_name, groups, extra = {}) {
  return {
    uuid,
    type_name,
    type_label: TYPES[type_name].label,
    label,
    label_is_fallback: false,
    description: `${label} description`,
    groups,
    fields: [],
    wiki_html: '',
    has_article: false,
    search_text: `${label} description`.toLowerCase(),
    ...extra,
  };
}

function summary(full) {
  return { uuid: full.uuid, label: full.label, type_name: full.type_name, groups: full.groups, has_article: full.has_article };
}

function byLabel(a, b) {
  return a.label.localeCompare(b.label) || a.uuid.localeCompare(b.uuid);
}

function buildSite({ snapshotId = 'snap-1', title, mode, groups, concepts, relationships = [] }) {
  const groupLinks = new Map();
  const membership = new Map(concepts.map((entry) => [entry.uuid, entry.groups]));
  for (const relationship of relationships) {
    const pairs = new Set();
    for (const from of membership.get(relationship.source_uuid)) {
      for (const to of membership.get(relationship.target_uuid)) {
        if (from !== to) pairs.add(`${from}\u0000${to}`);
      }
    }
    for (const pair of pairs) groupLinks.set(pair, (groupLinks.get(pair) ?? 0) + 1);
  }
  const small = concepts.length <= 150;
  return {
    snapshotId,
    concepts,
    relationships,
    groups,
    overview: {
      snapshot_id: snapshotId,
      title,
      grouping: { mode, field_name: mode === 'subset' ? 'domain' : null, groups },
      totals: { concepts: concepts.length, relationships: relationships.length },
      types: TYPES,
      small,
      concepts: small ? concepts.map(summary).sort(byLabel) : null,
      group_links: [...groupLinks].map(([pair, count]) => {
        const [from, to] = pair.split('\u0000');
        return { from, to, count };
      }),
    },
  };
}

const QUALITY = { key: 'g-quality', label: 'Quality' };
const GOVERNANCE = { key: 'g-governance', label: 'Governance' };

function subsetSite({ withUnassigned = false, snapshotId = 'snap-1', title = 'Data Quality Handbook' } = {}) {
  const concepts = [
    concept('c-1', 'Completeness', 'principle', ['g-quality'], {
      fields: [
        { name: 'code', label: 'Code', value: 'P-1' },
        { name: 'aliases', label: 'Aliases', value: ['Fullness', 'Wholeness'] },
      ],
      wiki_html: '<p>Read about <a href="/music/concepts/c-2">Lineage</a> and <a href="https://example.com/x">outside</a>.</p>',
      has_article: true,
      search_text: 'completeness description p-1 fullness read about lineage',
    }),
    concept('c-2', 'Lineage', 'principle', ['g-quality', 'g-governance'], {
      fields: [{ name: 'owner', label: 'Owner', value: 'Ada' }],
      wiki_html: '<p>Lineage traces data.</p>',
      has_article: true,
    }),
    concept('c-3', 'Stewardship', 'role', ['g-governance']),
  ];
  const groups = [
    { ...QUALITY, count: 2 },
    { ...GOVERNANCE, count: 2 },
  ];
  if (withUnassigned) {
    concepts.push(concept('c-4', 'Loose idea', 'principle', ['no-subset']));
    groups.push({ key: 'no-subset', label: 'No subset', count: 1 });
  }
  return buildSite({
    snapshotId,
    title,
    mode: 'subset',
    groups,
    concepts,
    relationships: [
      { uuid: 'r-1', type_name: 'safeguards', source_uuid: 'c-3', target_uuid: 'c-1', label_forward: 'safeguards', label_backward: 'is safeguarded by' },
      { uuid: 'r-2', type_name: 'precedes', source_uuid: 'c-1', target_uuid: 'c-2', label_forward: 'precedes', label_backward: 'follows' },
    ],
  });
}

function typeSite() {
  const concepts = [
    concept('t-1', 'Accuracy', 'principle', ['g-principle']),
    concept('t-2', 'Timeliness', 'principle', ['g-principle']),
    concept('t-3', 'Data steward', 'role', ['g-role']),
  ];
  return buildSite({
    title: 'Plain Handbook',
    mode: 'type',
    groups: [
      { key: 'g-principle', label: 'Principle', count: 2 },
      { key: 'g-role', label: 'Role', count: 1 },
    ],
    concepts,
  });
}

function largeSite() {
  const items = Array.from({ length: 160 }, (_, index) => {
    const number = String(index + 1).padStart(3, '0');
    return concept(`big-${number}`, `Item ${number}`, 'item', ['g-items']);
  });
  const extras = [
    concept('x-1', 'Crossing guard', 'role', ['g-extra'], {
      wiki_html: '<p>Zebra patterns matter.</p>',
      has_article: true,
      search_text: 'crossing guard description zebra patterns matter',
    }),
    concept('x-2', 'Lollipop', 'role', ['g-extra']),
  ];
  return buildSite({
    title: 'Large Handbook',
    mode: 'subset',
    groups: [
      { key: 'g-items', label: 'Items', count: 160 },
      { key: 'g-extra', label: 'Extras', count: 2 },
    ],
    concepts: [...items, ...extras],
    relationships: [{ uuid: 'r-big', type_name: 'x', source_uuid: 'big-001', target_uuid: 'x-1', label_forward: 'guards', label_backward: 'is guarded by' }],
  });
}

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const API_BASE_URL = 'http://api.test';
const EDITOR_ACCESS_URL = `${API_BASE_URL}/registry/knowledgebases/by-public-slug/music/editor-access`;
const SESSION_TOKEN = 'test-session-token';

/** The editor API's answer: the concept's editor path when it exists there, else the editor root. */
function editorAnswer(canOpen, conceptUuid = null) {
  return json(200, {
    can_open: canOpen,
    editor_path: canOpen ? `/music/editor${conceptUuid ? `/concepts/${conceptUuid}` : ''}` : null,
  });
}

const signIn = () => window.localStorage.setItem(USER_TOKEN_STORAGE_KEY, SESSION_TOKEN);
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

function serve(initialSite) {
  const server = {
    site: initialSite,
    published: true,
    unavailable: false,
    // While set, snapshot reads wait for it.
    gate: null,
    calls: [],
    editorCalls: [],
    // Answers each editor-access request; scenarios replace it.
    editor: (conceptUuid) => editorAnswer(true, conceptUuid),
    fetchImpl: null,
  };

  server.fetchImpl = async (path, init = {}) => {
    if (path.startsWith(EDITOR_ACCESS_URL)) {
      const conceptUuid = new URL(path).searchParams.get('concept_uuid');
      server.editorCalls.push({
        path,
        conceptUuid,
        authorization: init.headers?.Authorization ?? null,
        credentials: init.credentials,
      });
      return server.editor(conceptUuid);
    }
    if (server.gate) await server.gate;
    const snapshotHeader = init.headers?.['X-Published-Snapshot'] ?? null;
    server.calls.push({ path, snapshotHeader, credentials: init.credentials, authorization: init.headers?.Authorization ?? null });
    if (server.unavailable) return json(503, { error: 'UNAVAILABLE' });
    if (!server.published) return json(404, { error: 'UNPUBLISHED' });

    const { site } = server;
    if (snapshotHeader && snapshotHeader !== site.snapshotId) {
      return json(409, { error: 'SNAPSHOT_CHANGED', snapshot_id: site.snapshotId });
    }
    const url = new URL(path, 'http://published.test');

    if (url.pathname === '/music/api/overview') return json(200, site.overview);

    const groupMatch = /^\/music\/api\/groups\/([^/]+)$/.exec(url.pathname);
    if (groupMatch) {
      const key = decodeURIComponent(groupMatch[1]);
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 60);
      const members = site.concepts.filter((entry) => entry.groups.includes(key)).sort(byLabel);
      return json(200, {
        snapshot_id: site.snapshotId,
        group: key,
        total: members.length,
        offset,
        limit,
        concepts: members.slice(offset, offset + limit).map(summary),
        outside_links: site.overview.group_links
          .filter((link) => link.from === key)
          .map((link) => ({ group: link.to, count: link.count })),
      });
    }

    const conceptMatch = /^\/music\/api\/concepts\/([^/]+)$/.exec(url.pathname);
    if (conceptMatch) {
      const uuid = decodeURIComponent(conceptMatch[1]);
      const found = site.concepts.find((entry) => entry.uuid === uuid);
      if (!found) return json(404, { error: 'NOT_FOUND' });
      const { search_text: _searchText, ...payload } = found;
      const byUuid = new Map(site.concepts.map((entry) => [entry.uuid, entry]));
      const relationships = site.relationships
        .filter((relationship) => relationship.source_uuid === uuid || relationship.target_uuid === uuid)
        .map((relationship) => {
          const outgoing = relationship.source_uuid === uuid;
          const other = byUuid.get(outgoing ? relationship.target_uuid : relationship.source_uuid);
          return {
            uuid: relationship.uuid,
            type_name: relationship.type_name,
            direction: outgoing ? 'outgoing' : 'incoming',
            label: outgoing ? relationship.label_forward : relationship.label_backward,
            other: summary(other),
          };
        });
      return json(200, { snapshot_id: site.snapshotId, concept: payload, relationships });
    }

    if (url.pathname === '/music/api/search') {
      const query = (url.searchParams.get('q') ?? '').toLowerCase();
      const results = site.concepts
        .filter((entry) => entry.search_text.includes(query))
        .sort(byLabel)
        .map((entry) => ({ concept: summary(entry), snippet: `…${query}…` }));
      return json(200, { snapshot_id: site.snapshotId, query, results });
    }
    return json(404, { error: 'NOT_FOUND' });
  };
  return server;
}

function memoryNavigation(initialPath = '/music') {
  let current = initialPath;
  const listeners = new Set();
  return {
    pushed: [],
    currentPath: () => current,
    push(path) {
      current = path;
      this.pushed.push(path);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// ---------------------------------------------------------------------------

let server;
let navigation;
let screen;

function configFor(site, overrides = {}) {
  return {
    snapshot_id: site.snapshotId,
    title: site.overview.title,
    focus_concept_uuid: null,
    public_slug: 'music',
    base_path: '/music',
    api_base_url: API_BASE_URL,
    ...overrides,
  };
}

async function openSite({ path = '/music', focus = null } = {}) {
  navigation = memoryNavigation(path);
  screen = await render(
    <PublishedReader
      config={configFor(server.site, { focus_concept_uuid: focus })}
      fetchImpl={server.fetchImpl}
      navigation={navigation}
    />,
  );
}

const drawnNodes = (uuid) => document.querySelectorAll(`[data-testid="graph-node-${uuid}"]`);
const allDrawnNodes = () => document.querySelectorAll('[data-testid^="graph-node-"]');
const listedLinks = (groupKey) => document.querySelectorAll(`[data-testid="group-body-${groupKey}"] li a`);

async function focusConcept(label) {
  await screen.getByTestId('group-g-quality').click();
  await screen.getByTestId('group-body-g-quality').getByRole('link', { name: label }).click();
  await expect.element(screen.getByTestId('concept-title')).toHaveTextContent(label);
}

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(async () => {
    await cleanup();
    window.localStorage.removeItem(USER_TOKEN_STORAGE_KEY);
    server = undefined;
  });

  Scenario('Subsets group the site and a shared concept counts once', ({ Given, When, Then, And }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    When('the reader opens the site', () => openSite());
    Then('each subset is listed with its own count', async () => {
      await expect.element(screen.getByTestId('group-count-g-quality')).toHaveTextContent('2');
      await expect.element(screen.getByTestId('group-count-g-governance')).toHaveTextContent('2');
    });
    And('the site total counts the shared concept once', async () => {
      await expect.element(screen.getByTestId('site-totals')).toHaveTextContent('3 concepts');
    });
    When('the reader expands both subsets', async () => {
      await screen.getByTestId('group-g-quality').click();
      await screen.getByTestId('group-g-governance').click();
    });
    Then('the shared concept is listed under each subset', async () => {
      await expect.element(screen.getByTestId('group-body-g-quality').getByRole('link', { name: 'Lineage' })).toBeVisible();
      await expect.element(screen.getByTestId('group-body-g-governance').getByRole('link', { name: 'Lineage' })).toBeVisible();
      expect(listedLinks('g-quality')).toHaveLength(2);
      expect(listedLinks('g-governance')).toHaveLength(2);
    });
  });

  Scenario('No subset appears only when some concept has none', ({ Given, When, Then }) => {
    Given('a published site grouped by subset where one concept has no subset', () => {
      server = serve(subsetSite({ withUnassigned: true }));
    });
    When('the reader opens the site', () => openSite());
    Then('a "No subset" group is listed with one concept', async () => {
      await expect.element(screen.getByTestId('group-no-subset')).toHaveTextContent('No subset');
      await expect.element(screen.getByTestId('group-count-no-subset')).toHaveTextContent('1');
    });
  });

  Scenario('A site whose concepts all have a subset has no No subset group', ({ Given, When, Then }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    When('the reader opens the site', () => openSite());
    Then('no "No subset" group is listed', async () => {
      await expect.element(screen.getByTestId('group-g-quality')).toBeVisible();
      await expect.element(screen.getByTestId('group-no-subset')).not.toBeInTheDocument();
      expect(document.body.textContent).not.toContain('No subset');
    });
  });

  Scenario('Sites without subsets are grouped by concept type', ({ Given, When, Then }) => {
    Given('a published site without subsets', () => {
      server = serve(typeSite());
    });
    When('the reader opens the site', () => openSite());
    Then('the groups are the concept types with their counts', async () => {
      await expect.element(screen.getByRole('navigation', { name: 'Concept types' })).toBeVisible();
      await expect.element(screen.getByTestId('group-g-principle')).toHaveTextContent('Principle');
      await expect.element(screen.getByTestId('group-count-g-principle')).toHaveTextContent('2');
      await expect.element(screen.getByTestId('group-g-role')).toHaveTextContent('Role');
      await expect.element(screen.getByTestId('group-count-g-role')).toHaveTextContent('1');
    });
  });

  Scenario('A small site draws its concepts immediately', ({ Given, When, Then }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    When('the reader opens the site', () => openSite());
    Then('every concept is drawn in each of its groups without opening anything', async () => {
      await expect.element(screen.getByTestId('graph-view')).toBeVisible();
      expect(allDrawnNodes()).toHaveLength(4);
      expect(drawnNodes('c-2')).toHaveLength(2);
      expect(drawnNodes('c-1')).toHaveLength(1);
      // Aggregated links between the two subsets: r-1 and r-2 each cross once.
      await expect.element(screen.getByTestId('graph-bundle-g-governance>g-quality')).toBeInTheDocument();
    });
  });

  Scenario('A large group reveals a bounded page at a time', ({ Given, When, Then }) => {
    Given('a published site with a group of 160 concepts', () => {
      server = serve(largeSite());
    });
    When('the reader opens the site', () => openSite());
    Then('the large group is a single node and no concept is drawn', async () => {
      await expect.element(screen.getByTestId('graph-group-g-items')).toBeVisible();
      expect(allDrawnNodes()).toHaveLength(0);
      expect(server.calls.some((call) => call.path.startsWith('/music/api/groups/'))).toBe(false);
    });
    When('the reader expands the large group', () => screen.getByTestId('group-g-items').click());
    Then('60 concepts are listed and drawn', async () => {
      await expect.element(screen.getByTestId('group-progress-g-items')).toHaveTextContent('60 of 160 shown');
      expect(listedLinks('g-items')).toHaveLength(60);
      expect(allDrawnNodes()).toHaveLength(60);
      expect(server.calls.at(-1).path).toBe('/music/api/groups/g-items?offset=0&limit=60');
    });
    When('the reader shows more twice', async () => {
      await screen.getByRole('button', { name: 'Show more' }).click();
      await expect.element(screen.getByTestId('group-progress-g-items')).toHaveTextContent('120 of 160 shown');
      await screen.getByRole('button', { name: 'Show more' }).click();
    });
    Then('all 160 concepts are listed and no further reveal is offered', async () => {
      await expect.element(screen.getByTestId('group-progress-g-items')).toHaveTextContent('All 160 shown');
      expect(listedLinks('g-items')).toHaveLength(160);
      await expect.element(screen.getByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
      expect(server.calls.filter((call) => call.path.startsWith('/music/api/groups/')).map((call) => call.path)).toEqual([
        '/music/api/groups/g-items?offset=0&limit=60',
        '/music/api/groups/g-items?offset=60&limit=60',
        '/music/api/groups/g-items?offset=120&limit=60',
      ]);
    });
  });

  Scenario('Search covers the whole site, not the group being browsed', ({ Given, And, When, Then }) => {
    Given('a published site with a group of 160 concepts', () => {
      server = serve(largeSite());
    });
    And('the reader has the large group open', async () => {
      await openSite();
      await screen.getByTestId('group-g-items').click();
      await expect.element(screen.getByTestId('group-progress-g-items')).toHaveTextContent('60 of 160 shown');
    });
    When('the reader searches for text only found in another group', async () => {
      await screen.getByRole('searchbox', { name: 'Search this site' }).fill('zebra');
    });
    Then('the matching concept is listed once', async () => {
      await expect.element(screen.getByTestId('search-result-x-1')).toBeVisible();
      expect(document.querySelectorAll('[data-testid^="search-result-"]')).toHaveLength(1);
      expect(document.querySelector('[data-testid="group-body-g-extra"]')).toBeNull();
    });
    When('the reader opens the result', () => screen.getByTestId('search-result-x-1').click());
    Then('the concept is focused at its own address', async () => {
      await expect.element(screen.getByTestId('concept-title')).toHaveTextContent('Crossing guard');
      expect(navigation.pushed).toEqual(['/music/concepts/x-1']);
      await expect.element(screen.getByTestId('concept-panel')).toHaveAttribute('data-concept-uuid', 'x-1');
    });
  });

  Scenario('Focus shows relationships with their stored direction across groups', ({ Given, When, Then, And }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    When('the reader focuses the concept "Completeness"', async () => {
      await openSite();
      await focusConcept('Completeness');
    });
    Then('its fields and article are shown', async () => {
      await expect.element(screen.getByTestId('concept-fields')).toHaveTextContent('Code');
      await expect.element(screen.getByTestId('concept-fields')).toHaveTextContent('P-1');
      await expect.element(screen.getByTestId('concept-fields')).toHaveTextContent('Wholeness');
      await expect.element(screen.getByTestId('concept-article')).toHaveTextContent('Read about Lineage');
    });
    And('the incoming and outgoing relationships name their real neighbours with the stored labels', async () => {
      const outgoing = document.querySelector('[data-testid="concept-relationships"] [data-direction="outgoing"]');
      const incoming = document.querySelector('[data-testid="concept-relationships"] [data-direction="incoming"]');
      expect(outgoing.textContent).toContain('precedes');
      expect(outgoing.textContent).toContain('Lineage');
      expect(incoming.textContent).toContain('is safeguarded by');
      expect(incoming.textContent).toContain('Stewardship');
    });
    And('the graph shows the focused concept with its neighbours', async () => {
      await expect.element(screen.getByTestId('graph-view')).toHaveAttribute('aria-label', 'Relationships of Completeness');
      expect(Array.from(allDrawnNodes(), (node) => node.dataset.testid).sort()).toEqual([
        'graph-node-c-1',
        'graph-node-c-2',
        'graph-node-c-3',
      ]);
      expect(document.querySelectorAll('line[marker-end]')).toHaveLength(2);
    });
  });

  Scenario('A shared concept address opens the site focused', ({ Given, When, Then }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    When('the reader opens the site at the address of "Lineage"', () => openSite({ path: '/music/concepts/c-2', focus: 'c-2' }));
    Then('"Lineage" is focused', async () => {
      await expect.element(screen.getByTestId('concept-title')).toHaveTextContent('Lineage');
      await expect.element(screen.getByTestId('concept-panel')).toHaveAttribute('data-concept-uuid', 'c-2');
      expect(document.title).toContain('Lineage');
    });
  });

  Scenario('Following a link inside an article stays in the app', ({ Given, When, Then, And }) => {
    let pathBefore;
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    When('the reader focuses the concept "Completeness"', async () => {
      await openSite();
      await focusConcept('Completeness');
      pathBefore = window.location.pathname;
    });
    And('the reader follows the article link to "Lineage"', async () => {
      await screen.getByTestId('concept-article').getByRole('link', { name: 'Lineage' }).click();
    });
    Then('"Lineage" is focused at its own address without leaving the page', async () => {
      await expect.element(screen.getByTestId('concept-title')).toHaveTextContent('Lineage');
      expect(navigation.pushed.at(-1)).toBe('/music/concepts/c-2');
      expect(window.location.pathname).toBe(pathBefore);
    });
  });

  Scenario('Concepts can be reached with the keyboard', ({ Given, And, When, Then }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    And('the reader has expanded the "Quality" subset', async () => {
      await openSite();
      await screen.getByTestId('group-g-quality').click();
    });
    When('the reader tabs to the concept "Completeness" and presses Enter', async () => {
      const link = screen.getByTestId('group-body-g-quality').getByRole('link', { name: 'Completeness' });
      await expect.element(link).toBeVisible();
      for (let step = 0; step < 40 && document.activeElement?.textContent?.includes('Completeness') !== true; step += 1) {
        await userEvent.tab();
      }
      expect(document.activeElement?.getAttribute('href')).toBe('/music/concepts/c-1');
      await userEvent.keyboard('{Enter}');
    });
    Then('"Completeness" is focused', async () => {
      await expect.element(screen.getByTestId('concept-title')).toHaveTextContent('Completeness');
      expect(navigation.pushed).toEqual(['/music/concepts/c-1']);
    });
  });

  Scenario('A concept removed by a later publish says so', ({ Given, When, Then }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    When('the reader opens the site at an address that is not in the snapshot', () => openSite({ path: '/music/concepts/gone', focus: 'gone' }));
    Then('the reader says the concept is not part of the published site', async () => {
      await expect.element(screen.getByTestId('concept-panel')).toHaveTextContent('This concept is not part of the published site.');
      await expect.element(screen.getByRole('link', { name: 'Back to the published homepage' })).toBeVisible();
    });
  });

  Scenario('A republish is picked up before navigating', ({ Given, And, When, Then }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    And('the reader has opened the site', async () => {
      await openSite();
      await expect.element(screen.getByTestId('site-title')).toHaveTextContent('Data Quality Handbook');
    });
    When('the site is republished while the page stays open', () => {
      server.site = subsetSite({ snapshotId: 'snap-2', title: 'Data Quality Handbook v2' });
      server.calls.length = 0;
    });
    And('the reader focuses the concept "Completeness"', async () => {
      await screen.getByTestId('group-g-quality').click();
      await screen.getByTestId('group-body-g-quality').getByRole('link', { name: 'Completeness' }).click();
    });
    Then('the reader reloads the overview of the new snapshot and then shows the concept', async () => {
      await expect.element(screen.getByTestId('concept-title')).toHaveTextContent('Completeness');
      await expect.element(screen.getByTestId('site-title')).toHaveTextContent('Data Quality Handbook v2');
      expect(server.calls.map((call) => [call.path, call.snapshotHeader])).toEqual([
        ['/music/api/concepts/c-1', 'snap-1'],
        ['/music/api/overview', null],
        ['/music/api/concepts/c-1', 'snap-2'],
      ]);
    });
    And('later reads carry the new snapshot', async () => {
      server.calls.length = 0;
      await screen.getByRole('searchbox', { name: 'Search this site' }).fill('lineage');
      await expect.element(screen.getByTestId('search-result-c-2')).toBeVisible();
      expect(server.calls.at(-1).snapshotHeader).toBe('snap-2');
    });
  });

  Scenario('A taken-down site clears what was on screen', ({ Given, And, When, Then }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    And('the reader has opened the site', async () => {
      await openSite();
      await screen.getByTestId('group-g-quality').click();
      await expect.element(screen.getByTestId('group-body-g-quality')).toHaveTextContent('Completeness');
    });
    When('the site is taken down while the page stays open', () => {
      server.published = false;
    });
    And('the reader focuses the concept "Completeness"', async () => {
      await screen.getByTestId('group-body-g-quality').getByRole('link', { name: 'Completeness' }).click();
    });
    Then('nothing of the knowledge base remains on screen', async () => {
      await expect.element(screen.getByTestId('published-reader')).not.toBeInTheDocument();
      expect(document.body.textContent).not.toContain('Completeness');
      expect(document.body.textContent).not.toContain('Lineage');
      expect(document.body.textContent).not.toContain('Data Quality Handbook');
      expect(document.querySelector('svg')).toBeNull();
    });
    And('the reader says the site is not available', async () => {
      await expect.element(screen.getByText('This site is not available')).toBeVisible();
    });
  });

  Scenario('The reader adds no heading while it loads', ({ Given, When, Then, And }) => {
    let openGate;
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    And('the site is slow to answer', () => {
      server.gate = new Promise((resolve) => {
        openGate = resolve;
      });
    });
    When('the reader opens the site', () => openSite());
    Then('the reader shows a loading status without a heading', async () => {
      await expect.element(screen.getByRole('status')).toHaveTextContent('Loading');
      expect(document.querySelector('h1, h2, h3')).toBeNull();
    });
    When('the site answers', () => openGate());
    Then('the site is shown', async () => {
      await expect.element(screen.getByTestId('site-title')).toHaveTextContent('Data Quality Handbook');
    });
  });

  Scenario('A temporary failure can be retried', ({ Given, And, When, Then }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    And('the data store is temporarily unavailable', () => {
      server.unavailable = true;
    });
    When('the reader opens the site', () => openSite());
    Then('the reader offers a retry', async () => {
      await expect.element(screen.getByRole('alert')).toHaveTextContent('The site could not be loaded');
      await expect.element(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
      expect(document.querySelector('[data-testid="published-reader"]')).toBeNull();
      // The server-rendered page is still showing, so the reader adds no h1 of its own.
      expect(document.querySelector('h1')).toBeNull();
    });
    When('the data store recovers and the reader retries', async () => {
      server.unavailable = false;
      await screen.getByRole('button', { name: 'Try again' }).click();
    });
    Then('the site is shown', async () => {
      await expect.element(screen.getByTestId('site-title')).toHaveTextContent('Data Quality Handbook');
    });
  });

  Scenario('The reader only makes anonymous same-origin reads', ({ Given, When, Then }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    When('the reader opens the site and focuses the concept "Completeness"', async () => {
      await openSite();
      await focusConcept('Completeness');
    });
    Then('every request is a same-origin api path of the site without credentials carrying the snapshot', () => {
      expect(server.calls.length).toBeGreaterThanOrEqual(2);
      for (const call of server.calls) {
        expect(call.path.startsWith('/music/api/')).toBe(true);
        expect(call.credentials).toBe('omit');
        expect(call.authorization).toBeNull();
        expect(call.snapshotHeader).toBe('snap-1');
      }
    });
  });

  Scenario('Open in editor needs a signed-in session', ({ Given, And, When, Then }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    And('the visitor has no editor session', () => {});
    When('the reader opens the site', () => openSite());
    Then('no editor access request is made and no Open in editor link is shown', async () => {
      await expect.element(screen.getByTestId('site-title')).toBeVisible();
      await focusConcept('Completeness');
      await settle();
      expect(server.editorCalls).toHaveLength(0);
      expect(document.querySelector('[data-testid="open-in-editor"]')).toBeNull();
    });
  });

  Scenario('Open in editor appears after the editor confirms access', ({ Given, When, Then, And }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    And('the visitor has an editor session that may open this site', signIn);
    When('the reader opens the site', () => openSite());
    Then('an Open in editor link to the knowledge base editor is shown', async () => {
      await expect.element(screen.getByRole('link', { name: 'Open in editor' })).toHaveAttribute('href', '/music/editor');
    });
    When('the reader focuses the concept "Completeness"', () => focusConcept('Completeness'));
    Then('the Open in editor link points at that concept', async () => {
      await expect.element(screen.getByRole('link', { name: 'Open in editor' })).toHaveAttribute('href', '/music/editor/concepts/c-1');
    });
  });

  Scenario('The session token goes only to the editor access endpoint', ({ Given, When, Then, And }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    And('the visitor has an editor session that may open this site', signIn);
    When('the reader opens the site and focuses the concept "Completeness"', async () => {
      await openSite();
      await focusConcept('Completeness');
      await expect.poll(() => server.editorCalls.at(-1)?.conceptUuid).toBe('c-1');
    });
    Then('the token is sent only with the editor access requests, never to the api paths of the site', () => {
      expect(server.editorCalls.length).toBeGreaterThanOrEqual(2);
      for (const call of server.editorCalls) {
        expect(call.authorization).toBe(`Bearer ${SESSION_TOKEN}`);
        expect(call.credentials).toBe('omit');
        expect(call.path).not.toContain(SESSION_TOKEN);
      }
      expect(server.editorCalls[0].conceptUuid).toBeNull();
      expect(server.editorCalls.at(-1).conceptUuid).toBe('c-1');
      expect(server.calls.length).toBeGreaterThanOrEqual(2);
      for (const call of server.calls) {
        expect(call.path.startsWith('/music/api/')).toBe(true);
        expect(call.authorization).toBeNull();
      }
    });
  });

  Scenario('Open in editor is not shown when the editor denies access', ({ Given, When, Then, And }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    And('the visitor has an editor session without access to this site', () => {
      signIn();
      server.editor = () => editorAnswer(false);
    });
    When('the reader opens the site', () => openSite());
    Then('no Open in editor link is shown', async () => {
      await expect.element(screen.getByTestId('site-title')).toBeVisible();
      await expect.poll(() => server.editorCalls.length).toBeGreaterThan(0);
      await settle();
      expect(document.querySelector('[data-testid="open-in-editor"]')).toBeNull();
    });
  });

  Scenario('Open in editor is not shown when the session is rejected', ({ Given, When, Then, And }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    And('the visitor has an expired editor session', () => {
      signIn();
      server.editor = () => json(401, { detail: { errorCode: 'UNAUTHORIZED' } });
    });
    When('the reader opens the site', () => openSite());
    Then('no Open in editor link is shown', async () => {
      await expect.element(screen.getByTestId('site-title')).toBeVisible();
      await expect.poll(() => server.editorCalls.length).toBeGreaterThan(0);
      await settle();
      expect(document.querySelector('[data-testid="open-in-editor"]')).toBeNull();
      expect(document.querySelector('[role="alert"]')).toBeNull();
    });
  });

  Scenario('An answer for a previously focused concept is ignored', ({ Given, When, Then, And }) => {
    let releaseHomepageAnswer;
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    And('the visitor has an editor session whose answer for the homepage is slow', () => {
      signIn();
      server.editor = (conceptUuid) =>
        conceptUuid
          ? editorAnswer(false)
          : new Promise((resolve) => {
              releaseHomepageAnswer = () => resolve(editorAnswer(true));
            });
    });
    When('the reader opens the site', async () => {
      await openSite();
      await expect.poll(() => server.editorCalls.length).toBeGreaterThan(0);
    });
    And('the reader focuses the concept "Completeness" and the editor says it may not be opened', async () => {
      await focusConcept('Completeness');
      await expect.poll(() => server.editorCalls.length).toBeGreaterThan(1);
      await settle();
    });
    And('the slow answer for the homepage arrives', async () => {
      releaseHomepageAnswer();
      await settle();
    });
    Then('no Open in editor link is shown', () => {
      expect(document.querySelector('[data-testid="open-in-editor"]')).toBeNull();
    });
  });

  Scenario('Editor access is rechecked when the window regains focus', ({ Given, When, Then, And }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    And('the visitor has an editor session that may open this site', signIn);
    When('the reader opens the site', () => openSite());
    Then('an Open in editor link to the knowledge base editor is shown', async () => {
      await expect.element(screen.getByRole('link', { name: 'Open in editor' })).toHaveAttribute('href', '/music/editor');
    });
    When('the editor stops granting access and the window regains focus', () => {
      server.editor = () => editorAnswer(false);
      window.dispatchEvent(new Event('focus'));
    });
    Then('no Open in editor link is shown', async () => {
      await expect.poll(() => document.querySelector('[data-testid="open-in-editor"]')).toBeNull();
      expect(server.editorCalls.length).toBeGreaterThanOrEqual(2);
    });
  });

  Scenario('A visitor who signs out loses the link when the window regains focus', ({ Given, When, Then, And }) => {
    Given('a published site grouped by subset where one concept belongs to two subsets', () => {
      server = serve(subsetSite());
    });
    And('the visitor has an editor session that may open this site', signIn);
    When('the reader opens the site', () => openSite());
    Then('an Open in editor link to the knowledge base editor is shown', async () => {
      await expect.element(screen.getByRole('link', { name: 'Open in editor' })).toHaveAttribute('href', '/music/editor');
    });
    When('the visitor signs out and the window regains focus', () => {
      window.localStorage.removeItem(USER_TOKEN_STORAGE_KEY);
      window.dispatchEvent(new Event('focus'));
    });
    Then('no Open in editor link is shown', async () => {
      await expect.poll(() => document.querySelector('[data-testid="open-in-editor"]')).toBeNull();
    });
  });
});
