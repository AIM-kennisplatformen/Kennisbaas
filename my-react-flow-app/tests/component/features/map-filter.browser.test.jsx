import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react/pure';

import { IS_MAC } from '@/utils/platform';
import { mswWorker } from '../msw-worker';
import musicSchema from '../../fixtures/musicSchema.json';
import { SEARCH_CONCEPTS } from '../../fixtures/searchMapConcepts';
import {
  getScreen, idsOf, openMap, searchInput, selectedIds, shownIds, sorted,
} from '../search-map';

const feature = await loadFeature('./map-filter.feature');

const namesIn = (text) => [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
const idsIn = (text) => sorted(idsOf(namesIn(text)));
const ALL_IDS = sorted(SEARCH_CONCEPTS.map((concept) => String(concept.concept_uuid)));
const filterRow = () => document.querySelector('[data-testid="filter-row"]');
const filterChips = () => [...document.querySelectorAll('[data-testid="filter-chip"]')];
const chipLabel = (chip) => chip.querySelector('button').firstChild.textContent.trim();
const drawnEdges = () => [...document.querySelectorAll('.react-flow__edge')].map((edge) => edge.getAttribute('data-id')).sort();
const buttonNamed = (name) => page.getByRole('button', { name, exact: true });

async function typeInBox(text) {
  await searchInput().click();
  await userEvent.keyboard(text);
}
async function applyWithBox(filter) {
  await typeInBox(filter);
  await userEvent.keyboard('{Shift>}{Enter}{/Shift}');
}
const filterIsApplied = (filter, props) => async () => {
  await openMap({ initialFilter: filter, ...props });
  await expect.poll(() => filterRow()).not.toBeNull();
};
const onlyOnMap = (text) => () => expect.poll(shownIds).toEqual(idsIn(text));
const allOnMap = () => expect.poll(shownIds).toEqual(ALL_IDS);
const count = () => document.querySelector('[data-testid="filter-count"]')?.textContent.replace(/\s+/g, ' ').trim();

/** The part of the pane a node's card is in view in. */
function inView(id) {
  const pane = document.querySelector('.react-flow').getBoundingClientRect();
  const card = document.querySelector(`.react-flow__node[data-id="${id}"]`).getBoundingClientRect();
  return card.left >= pane.left && card.right <= pane.right && card.top >= pane.top && card.bottom <= pane.bottom;
}

const DUPLICATE_MESSAGE = 'filter-duplicate';
const duplicateMessage = () => document.querySelector(`[data-testid="${DUPLICATE_MESSAGE}"]`)?.textContent.replace(/\s+/g, ' ').trim() ?? null;
const cardTitle = (id) => document.querySelector(`.react-flow__node[data-id="${id}"] [data-testid="node-title"]`)?.textContent;
const heldCards = () => [...document.querySelectorAll('[data-held="true"]')]
  .map((card) => card.closest('.react-flow__node').getAttribute('data-id')).sort();

/** The "The Beatles" band is disbanded, which the team (subset field: band status) is not assigned. */
const TEAM = { fieldName: 'band_status', assignedValues: ['active'] };
const OUTSIDE_THE_TEAM = SEARCH_CONCEPTS.map((concept) => (concept.concept_uuid === 'beatles' ? { ...concept, band_status: 'disbanded' } : concept));

async function renameOnCard(name, title) {
  const id = idsOf([name])[0];
  await getScreen().getByTestId(`rf__node-${id}`).dblClick();
  const input = getScreen().getByLabelText(`Rename ${name}`);
  await input.fill(title);
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => cardTitle(id)).toBe(title);
}

describeFeature(feature, ({ AfterEachScenario, Background, Scenario }) => {
  AfterEachScenario(() => cleanup());
  Background(({ Given }) => {
    Given('a map with three musicians, a band, two songs and a concept without a type', () => openMap());
  });

  Scenario('Shift+Enter shows only the matches', ({ When, Then, And }) => {
    When('I type "type:musician" in the search box', () => typeInBox('type:musician'));
    And('I press Shift+Enter', () => userEvent.keyboard('{Shift>}{Enter}{/Shift}'));
    Then('only "Miles Davis", "John Coltrane" and "Björk" are on the map', onlyOnMap('"Miles Davis", "John Coltrane" and "Björk"'));
    And('the filter row holds the chip "type musician"', () => expect.poll(() => filterChips().map(chipLabel)).toEqual(['type musician']));
    And('the search box is empty', () => {
      expect(searchInput().element().value).toBe('');
      expect(document.querySelectorAll('[data-testid="draft-chip"]')).toHaveLength(0);
    });
  });

  Scenario('A relation to a hidden concept is not drawn', ({ Given, Then, And }) => {
    Given('the filter "type:musician" is applied', filterIsApplied('type:musician'));
    Then('the relations "miles-trane" and "bjork-miles" are drawn', () => {
      const edges = drawnEdges();
      expect(edges).toContain('miles-trane');
      expect(edges).toContain('bjork-miles');
    });
    And('the relations "miles-kob", "beatles-help" and "miles-beatles" are not drawn', () => {
      expect(drawnEdges()).toEqual(['bjork-miles', 'miles-trane']);
    });
  });

  Scenario('The filter row counts the shown concepts', ({ Given, Then }) => {
    Given('the filter "type:musician" is applied', filterIsApplied('type:musician'));
    Then('the filter row says "3 of 7 shown"', () => expect.poll(count).toBe('3 of 7 shown'));
  });

  Scenario('Removing a chip applies at once', ({ Given, When, Then }) => {
    Given('the filter "type:musician birth_year:1926" is applied', filterIsApplied('type:musician birth_year:1926'));
    Then('only "Miles Davis" and "John Coltrane" are on the map', onlyOnMap('"Miles Davis" and "John Coltrane"'));
    When('I remove the chip "birth_year 1926"', () => buttonNamed('Remove filter birth_year 1926').click());
    Then('only "Miles Davis", "John Coltrane" and "Björk" are on the map', onlyOnMap('"Miles Davis", "John Coltrane" and "Björk"'));
  });

  Scenario('Clear shows everything again', ({ Given, When, Then, And }) => {
    Given('the filter "type:musician" is applied', filterIsApplied('type:musician'));
    When('I click Clear', () => buttonNamed('Clear').click());
    Then('all seven concepts are on the map', allOnMap);
    And('there is no filter row', () => expect.poll(() => filterRow()).toBeNull());
  });

  Scenario('A filter on an unknown key is flagged and hides nothing', ({ Given, Then, And }) => {
    Given('the filter "colour:red" is applied', filterIsApplied('colour:red'));
    Then('the filter row flags the chip "colour red" as "no such field"', () => {
      const [chip] = filterChips();
      expect(chipLabel(chip)).toBe('colour red');
      expect(chip.getAttribute('data-problem')).toBe('unknown-key');
      expect(chip.textContent).toContain('(no such field)');
    });
    And('all seven concepts are on the map', allOnMap);
  });

  Scenario('A filter that matches nothing says so', ({ Given, When, Then }) => {
    Given('the filter "type:instrument" is applied', filterIsApplied('type:instrument'));
    Then('the map says "No concept matches this filter"', async () => {
      await expect.element(getScreen().getByTestId('filter-empty')).toHaveTextContent('No concept matches this filter');
      expect(shownIds()).toEqual([]);
      // The notice sits over the whole map but takes no pointer events but its own: the pane under it stays reachable.
      const notice = document.querySelector('[data-testid="filter-empty"]').parentElement;
      expect(getComputedStyle(notice).pointerEvents).toBe('none');
      const pane = document.querySelector('.react-flow__pane').getBoundingClientRect();
      const reached = document.elementFromPoint(pane.left + 40, pane.bottom - 40);
      expect(reached?.closest('.react-flow__pane')).not.toBeNull();
    });
    When('I click Clear filter', () => buttonNamed('Clear filter').click());
    Then('all seven concepts are on the map', allOnMap);
  });

  Scenario('Hiding a selected concept deselects it', ({ Given, When, Then, And }) => {
    Given('the concepts "Miles Davis" and "The Beatles" are selected', async () => {
      await openMap({ initialSelectedIds: idsOf(['Miles Davis', 'The Beatles']) });
      await expect.poll(selectedIds).toEqual(idsIn('"Miles Davis" "The Beatles"'));
    });
    When('I apply the filter "type:musician" with the search box', () => applyWithBox('type:musician'));
    Then('the concept "Miles Davis" is selected', () => expect.poll(selectedIds).toEqual(idsIn('"Miles Davis"')));
    And('"The Beatles" is not on the map', () => expect(shownIds()).not.toContain('beatles'));
    When('I click Clear', () => buttonNamed('Clear').click());
    Then('"The Beatles" is on the map again and not selected', async () => {
      await expect.poll(shownIds).toContain('beatles');
      expect(selectedIds()).not.toContain('beatles');
    });
  });

  Scenario('Select all selects the shown concepts only', ({ Given, When, Then }) => {
    Given('the filter "type:musician" is applied', filterIsApplied('type:musician'));
    When('I press the select-all shortcut on the map', async () => {
      const modifier = IS_MAC ? 'Meta' : 'Control';
      await userEvent.keyboard(`{${modifier}>}a{/${modifier}}`);
    });
    Then('the concepts "Miles Davis", "John Coltrane" and "Björk" are selected', () => expect.poll(selectedIds).toEqual(idsIn('"Miles Davis", "John Coltrane" and "Björk"')));
  });

  Scenario('Fit map keeps the filter and fits the shown concepts', ({ Given, When, Then, And }) => {
    Given('the filter "type:musician birth_year:1926" is applied', filterIsApplied('type:musician birth_year:1926', { undoToolbar: true }));
    When('I click Fit map', async () => {
      await buttonNamed('Fit map').click();
      // fitView animates for 500 ms.
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    Then('the filter row says "2 of 7 shown"', () => expect.poll(count).toBe('2 of 7 shown'));
    And('"Miles Davis" and "John Coltrane" are in view', () => {
      expect(inView('miles')).toBe(true);
      expect(inView('trane')).toBe(true);
      // Fitted to these two: together they fill most of the pane, as they would not among the seven.
      const pane = document.querySelector('.react-flow').getBoundingClientRect();
      const a = document.querySelector('.react-flow__node[data-id="miles"]').getBoundingClientRect();
      const b = document.querySelector('.react-flow__node[data-id="trane"]').getBoundingClientRect();
      const width = Math.max(a.right, b.right) - Math.min(a.left, b.left);
      const height = Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top);
      expect(Math.max(width / pane.width, height / pane.height)).toBeGreaterThan(0.6);
    });
  });

  Scenario('A wiki link to a hidden concept is not marked as outside the team\'s domains', ({ Given, When, Then, And }) => {
    const link = () => getScreen().getByTestId('component-detail-panel').getByRole('link', { name: 'The Beatles', exact: true });
    Given('the open wiki of "Miles Davis" links to "The Beatles"', async () => {
      mswWorker.use(http.get('*/schema/knowledgebases/*/concept-types', () => HttpResponse.json({
        ...musicSchema,
        graph_subset: { field_name: null, values: [], assigned_values: [] },
        graph_subset_field: null,
      })));
      await openMap({
        initialOpenId: 'miles',
        initialWiki: '[[The Beatles]]',
        realDetailPanel: true,
        schemaContext: { kbSlug: 'music', teamId: 'team-a' },
      });
      await expect.element(link()).toHaveAttribute('data-wiki-target-id', 'beatles');
      await expect.element(link()).not.toHaveAttribute('data-link-status');
    });
    When('I apply the filter "type:musician" with the search box', () => applyWithBox('type:musician'));
    Then('"The Beatles" is not on the map', () => expect.poll(shownIds).not.toContain('beatles'));
    And('the wiki link to "The Beatles" has no status', async () => {
      // Let the status plugin classify again after the filter changed what is shown.
      await new Promise((resolve) => setTimeout(resolve, 300));
      await expect.element(link()).not.toHaveAttribute('data-link-status');
    });
  });

  Scenario('Naming a concept like a hidden one on the card says so', ({ Given, When, Then }) => {
    Given('the filter "type:musician" is applied', filterIsApplied('type:musician'));
    When('I rename "Björk" on the card to " the beatles"', () => renameOnCard('Björk', ' the beatles'));
    Then('the filter row says "“The Beatles” already exists but is hidden by the filter"',
      () => expect.poll(duplicateMessage).toContain('“The Beatles” already exists but is hidden by the filter'));
  });

  Scenario('Naming a concept like a hidden one in the panel says so and the title gets a number', ({ Given, When, Then, And }) => {
    Given('the filter "type:musician" is applied with "Miles Davis" open in the panel', async () => {
      mswWorker.use(http.get('*/schema/knowledgebases/*/concept-types', () => HttpResponse.json({
        ...musicSchema,
        graph_subset: { field_name: null, values: [], assigned_values: [] },
        graph_subset_field: null,
      })));
      await filterIsApplied('type:musician', {
        initialOpenId: 'miles', realDetailPanel: true, schemaContext: { kbSlug: 'music', teamId: 'team-a' },
      })();
      await expect.element(getScreen().getByTestId('detail-panel')).toHaveAttribute('data-node-id', 'miles');
    });
    When('I rename "Miles Davis" in the panel to "the beatles"', async () => {
      await userEvent.click(document.querySelector('[data-testid="detail-panel"] h1'));
      await getScreen().getByLabelText('Edit concept title').fill('the beatles');
      await userEvent.keyboard('{Enter}');
    });
    Then('the panel shows the title "the beatles (2)"',
      () => expect.poll(() => document.querySelector('[data-testid="detail-panel"] h1')?.textContent).toBe('the beatles (2)'));
    And('the filter row says "“The Beatles” already exists but is hidden by the filter"',
      () => expect.poll(duplicateMessage).toContain('“The Beatles” already exists but is hidden by the filter'));
  });

  Scenario('Show it shows, selects and reveals the hidden concept', ({ Given, When, Then, And }) => {
    Given('the filter "type:musician" is applied', filterIsApplied('type:musician'));
    And('I rename "Björk" on the card to "The Beatles"', async () => {
      await renameOnCard('Björk', 'The Beatles');
      await expect.poll(duplicateMessage).not.toBeNull();
    });
    When('I click Show it', () => buttonNamed('Show it').click());
    Then('"The Beatles" is on the map, held and selected', async () => {
      await expect.poll(shownIds).toContain('beatles');
      await expect.poll(heldCards).toEqual(['beatles']);
      await expect.poll(selectedIds).toEqual(['beatles']);
    });
    And('"The Beatles" is in view', () => expect.poll(() => inView('beatles')).toBe(true));
    And('the filter row has no duplicate-title message', () => expect.poll(duplicateMessage).toBeNull());
  });

  Scenario('A concept outside the team subset does not trigger the message', ({ Given, When, Then, And }) => {
    Given('the filter "type:musician" is applied and "The Beatles" is outside the team subset',
      filterIsApplied('type:musician', { initialEntities: OUTSIDE_THE_TEAM, teamSubset: TEAM }));
    When('I rename "Björk" on the card to "The Beatles"', () => renameOnCard('Björk', 'The Beatles'));
    Then('the card of "Björk" is titled "The Beatles"', () => expect(cardTitle('bjork')).toBe('The Beatles'));
    And('the filter row has no duplicate-title message', async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(duplicateMessage()).toBeNull();
    });
  });

  Scenario('Without a filter there is no message', ({ When, Then, And }) => {
    When('I rename "Björk" on the card to "The Beatles"', () => renameOnCard('Björk', 'The Beatles'));
    Then('the card of "Björk" is titled "The Beatles"', () => expect(cardTitle('bjork')).toBe('The Beatles'));
    And('there is no filter row', async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(filterRow()).toBeNull();
      expect(duplicateMessage()).toBeNull();
    });
  });
});
