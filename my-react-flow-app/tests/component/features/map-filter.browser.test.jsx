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
  dismissSearchSuggestions, frames, getScreen, idsOf, openMap, openSearchPanel, searchHandle, searchInput, selectedIds, shownIds, sorted,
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
const inSearch = (step) => async () => {
  await openSearchPanel();
  await dismissSearchSuggestions();
  await step();
};

async function typeInBox(text) {
  await openSearchPanel();
  await searchInput().click();
  await userEvent.keyboard(text);
}
async function applyWithBox(filter) {
  await typeInBox(filter);
  await userEvent.keyboard('{Shift>}{Enter}{/Shift}');
}
const filterIsApplied = (filter, props) => () => openMap({ initialFilter: filter, ...props });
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
const flowPane = () => document.querySelector('.react-flow');
const spotlight = () => document.querySelector('[data-testid="filtered-node-spotlight"]');
const preview = (title) => [...spotlight()?.querySelectorAll('[data-filtered-preview]') ?? []].find((card) => card.textContent.endsWith(title));
const previewEdge = (id) => spotlight()?.querySelector(`[data-filtered-preview-edge="${id}"]`);
const HELP = SEARCH_CONCEPTS.find((entity) => entity.concept_uuid === 'help');

function helpPosition(offsetY = 0) {
  const { left, top } = flowPane().getBoundingClientRect();
  const matrix = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform);
  const point = matrix.transformPoint({ x: HELP.position_x + 80, y: HELP.position_y + 40 + offsetY });
  return { clientX: left + point.x, clientY: top + point.y };
}

function moveNearHelp(offsetY = 0) {
  flowPane().dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', ...helpPosition(offsetY) }));
}

function leaveSpotlight() {
  flowPane().dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
}

const helpOpacity = () => Number(getComputedStyle(preview('Help!')).opacity);
const transitionDuration = () => Number.parseFloat(getComputedStyle(preview('Help!')).transitionDuration) * 1000;

async function renameOnCard(name, title) {
  const id = idsOf([name])[0];
  const node = getScreen().getByTestId(`rf__node-${id}`);
  await node.dblClick();
  const input = node.getByRole('textbox');
  await input.fill(title);
  await userEvent.type(input, '{Enter}');
  await expect.poll(() => cardTitle(id)).toBe(title);
}

describeFeature(feature, ({ AfterEachScenario, Background, Scenario }) => {
  AfterEachScenario(() => cleanup());
  Background(({ Given }) => {
    Given('a map with three musicians, a band, two songs and a concept without a type', () => openMap());
  });

  Scenario('Shift+Enter shows only the matches', ({ When, Then, And }) => {
    When('I type "is a:musician" in the search box', () => typeInBox('is a:musician'));
    And('I press Shift+Enter', () => userEvent.keyboard('{Shift>}{Enter}{/Shift}'));
    Then('only "Miles Davis", "John Coltrane" and "Björk" are on the map', onlyOnMap('"Miles Davis", "John Coltrane" and "Björk"'));
    And('the filter row holds the chip "is a: musician"', () => expect.poll(() => filterChips().map(chipLabel)).toEqual(['is a: musician']));
    And('the search box is empty', () => {
      expect(searchInput().element().value).toBe('');
      expect(document.querySelectorAll('[data-testid="draft-chip"]')).toHaveLength(0);
    });
  });

  Scenario('A relation to a hidden concept is not part of the interactive map', ({ Given, Then, And }) => {
    Given('the filter "is a:musician" is applied', filterIsApplied('is a:musician'));
    Then('the relations "miles-trane" and "bjork-miles" are drawn', () => {
      const edges = drawnEdges();
      expect(edges).toContain('miles-trane');
      expect(edges).toContain('bjork-miles');
    });
    And('the relations "miles-kob", "beatles-help" and "miles-beatles" are not drawn', () => {
      expect(drawnEdges()).toEqual(['bjork-miles', 'miles-trane']);
    });
  });

  Scenario('The pointer reveals only previews of concepts hidden by the filter', ({ Given, When, Then, And }) => {
    Given('the filter "is a:musician" is applied with "The Beatles" outside the team subset', filterIsApplied('is a:musician', {
      teamSubset: TEAM,
      initialEntities: OUTSIDE_THE_TEAM.map((entity) => entity.concept_uuid === 'beatles'
        ? { ...entity, position_x: HELP.position_x, position_y: HELP.position_y } : entity),
    }));
    When('I move the pointer near "Help!" without hovering its preview', () => moveNearHelp(-65));
    Then('"Help!" appears at ten percent opacity under a soft spotlight', async () => {
      await expect.poll(() => preview('Help!')?.textContent).toContain('Help!');
      expect(getComputedStyle(preview('Help!')).opacity).toBe('0.1');
      expect(getComputedStyle(spotlight()).maskImage).toMatch(/radial-gradient.*200px.*80%.*100%/);
    });
    And('the spotlight does not show "The Beatles" at the same position', () => {
      expect(preview('The Beatles')).toBeUndefined();
      expect(previewEdge('beatles-help')).toBeNull();
    });
    And('the preview leaves the map and its selection unchanged', () => {
      const { clientX, clientY } = helpPosition();
      expect(document.elementFromPoint(clientX, clientY)?.closest('.react-flow__pane')).not.toBeNull();
      expect(shownIds()).toEqual(['bjork', 'miles', 'trane']);
      expect(drawnEdges()).toEqual(['bjork-miles', 'miles-trane']);
      expect(selectedIds()).toEqual([]);
    });
    When('I move the pointer over the position of "Help!"', () => moveNearHelp());
    Then('its preview fades up to eighty percent opacity over one and a half seconds', async () => {
      await expect.poll(() => helpOpacity() > 0.1 && helpOpacity() < 0.8, { interval: 16 }).toBe(true);
      expect(transitionDuration()).toBe(1500);
      await expect.poll(helpOpacity, { timeout: 2400 }).toBe(0.8);
    });
    When('I move the pointer just off its preview', () => moveNearHelp(-65));
    Then('it fades back to ten percent over four tenths of a second', async () => {
      await expect.poll(() => helpOpacity() > 0.1 && helpOpacity() < 0.8, { interval: 16 }).toBe(true);
      expect(transitionDuration()).toBe(400);
      await expect.poll(helpOpacity).toBe(0.1);
    });
    When('the pointer leaves the map', leaveSpotlight);
    Then('the preview disappears', () => expect.poll(() => preview('Help!')).toBeUndefined());
  });

  Scenario('Filtered relations appear faintly in the spotlight', ({ Given, When, Then }) => {
    Given('the filter "is a:musician" is applied', filterIsApplied('is a:musician'));
    When('I move the spotlight near "Help!"', () => moveNearHelp(-65));
    Then('filtered relations appear faintly behind the cards without becoming interactive', async () => {
      await expect.poll(() => previewEdge('beatles-help')?.getTotalLength()).toBeGreaterThan(0);
      const edge = previewEdge('beatles-help');
      expect(getComputedStyle(edge).opacity).toBe('0.1');
      expect(getComputedStyle(edge).pointerEvents).toBe('none');
      expect(previewEdge('miles-trane')).toBeNull();
      expect(drawnEdges()).toEqual(['bjork-miles', 'miles-trane']);
      // Behind the cards: an occlusion mask cuts the card shapes out of the strokes, and the strokes are drawn
      // before the preview cards.
      const mask = document.getElementById(edge.closest('g[mask]').getAttribute('mask').slice(5, -1));
      const cutOut = [...mask.querySelectorAll('rect[fill="black"]')].map((rect) => `${rect.getAttribute('x')},${rect.getAttribute('y')}`);
      expect(cutOut).toContain(`${HELP.position_x},${HELP.position_y}`);
      expect(edge.compareDocumentPosition(preview('Help!')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
    When('the spotlight leaves the map', leaveSpotlight);
    Then('the filtered relations disappear', () => expect.poll(() => previewEdge('beatles-help')).toBeNull());
  });

  Scenario('Clicking a hidden preview opens its wiki and holds its card', ({ Given, When, Then, And }) => {
    Given('the filter "is a:musician" is applied', filterIsApplied('is a:musician'));
    When('I point at the hidden "Help!" card', async () => {
      moveNearHelp();
      await expect.poll(() => preview('Help!')?.textContent).toContain('Help!');
    });
    And('I click the preview', async () => {
      const { clientX, clientY } = helpPosition();
      const pane = document.querySelector('.react-flow__pane');
      const { left, top } = pane.getBoundingClientRect();
      await userEvent.click(pane, { position: { x: clientX - left, y: clientY - top } });
    });
    Then('the wiki of "Help!" is open', async () => {
      const panel = getScreen().getByTestId('component-detail-panel');
      await expect.element(panel).toHaveAttribute('data-node-id', 'help');
      await expect.element(panel.getByRole('textbox')).toBeVisible();
    });
    And('"Help!" stays on the map when the spotlight leaves', async () => {
      leaveSpotlight();
      await expect.poll(heldCards).toEqual(['help']);
      expect(preview('Help!')).toBeUndefined();
    });
    And('the filter is still applied', () => expect.element(searchHandle()).toHaveTextContent('4 of 7'));
  });

  Scenario('The Search tab shows the count and keeps filter controls in the drawer', ({ Given, When, Then, And }) => {
    Given('the filter "is a:musician" is applied', filterIsApplied('is a:musician'));
    Then('the closed Search tab says "3 of 7"', () => expect.element(searchHandle()).toHaveTextContent('3 of 7'));
    And('the map has no filter row', () => expect.poll(filterRow).toBeNull());
    When('I open Search', openSearchPanel);
    Then('the filter row says "3 of 7 shown"', () => expect.poll(count).toBe('3 of 7 shown'));
  });

  Scenario('Removing a chip applies at once', ({ Given, When, Then }) => {
    Given('the filter "is a:musician birth_year:1926" is applied', filterIsApplied('is a:musician birth_year:1926'));
    Then('only "Miles Davis" and "John Coltrane" are on the map', onlyOnMap('"Miles Davis" and "John Coltrane"'));
    When('I remove the chip "Birth Year: 1926"', inSearch(() => buttonNamed('Remove filter Birth Year: 1926').click()));
    Then('only "Miles Davis", "John Coltrane" and "Björk" are on the map', onlyOnMap('"Miles Davis", "John Coltrane" and "Björk"'));
  });

  Scenario('Clear shows everything again', ({ Given, When, Then, And }) => {
    Given('the filter "is a:musician" is applied', filterIsApplied('is a:musician'));
    When('I click Clear', inSearch(() => buttonNamed('Clear').click()));
    Then('all seven concepts are on the map', allOnMap);
    And('there is no filter row', () => expect.poll(() => filterRow()).toBeNull());
  });

  Scenario('A filter on an unknown key is flagged and hides nothing', ({ Given, Then, And }) => {
    Given('the filter "colour:red" is applied', filterIsApplied('colour:red'));
    Then('the filter row flags the chip "colour: red" as "no such field"', async () => {
      await openSearchPanel();
      const [chip] = filterChips();
      expect(chipLabel(chip)).toBe('colour: red');
      expect(chip.getAttribute('data-problem')).toBe('unknown-key');
      expect(chip.textContent).toContain('(no such field)');
    });
    And('all seven concepts are on the map', allOnMap);
  });

  Scenario('A filter that matches nothing says so', ({ Given, When, Then }) => {
    Given('the filter "is a:instrument" is applied', filterIsApplied('is a:instrument'));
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
    When('I apply the filter "is a:musician" with the search box', () => applyWithBox('is a:musician'));
    Then('the concept "Miles Davis" is selected', () => expect.poll(selectedIds).toEqual(idsIn('"Miles Davis"')));
    And('"The Beatles" is not on the map', () => expect(shownIds()).not.toContain('beatles'));
    When('I dismiss the search suggestions', dismissSearchSuggestions);
    When('I click Clear', () => buttonNamed('Clear').click());
    Then('"The Beatles" is on the map again and not selected', async () => {
      await expect.poll(shownIds).toContain('beatles');
      expect(selectedIds()).not.toContain('beatles');
    });
  });

  Scenario('Select all selects the shown concepts only', ({ Given, When, Then }) => {
    Given('the filter "is a:musician" is applied', filterIsApplied('is a:musician'));
    When('I press the select-all shortcut on the map', async () => {
      const modifier = IS_MAC ? 'Meta' : 'Control';
      await userEvent.keyboard(`{${modifier}>}a{/${modifier}}`);
    });
    Then('the concepts "Miles Davis", "John Coltrane" and "Björk" are selected', () => expect.poll(selectedIds).toEqual(idsIn('"Miles Davis", "John Coltrane" and "Björk"')));
  });

  Scenario('Fit map keeps the filter and fits the shown concepts', ({ Given, When, Then, And }) => {
    Given('the filter "is a:musician birth_year:1926" is applied', filterIsApplied('is a:musician birth_year:1926', { undoToolbar: true }));
    And('the map is zoomed in on its top-left corner', async () => {
      const pane = document.querySelector('.react-flow__pane');
      const { left, top } = pane.getBoundingClientRect();
      for (let step = 0; step < 6; step += 1) {
        pane.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, clientX: left + 10, clientY: top + 10, bubbles: true, cancelable: true }));
      }
      // The start view is already fitted to these two: Fit map is only proven by a view that moved away first.
      await expect.poll(() => inView('trane')).toBe(false);
    });
    When('I click Fit map', () => buttonNamed('Fit map').click());
    Then('the filter row says "2 of 7 shown"', inSearch(() => expect.poll(count).toBe('2 of 7 shown')));
    And('"Miles Davis" and "John Coltrane" are in view', () => {
      // fitView animates for 500 ms. Fitted to these two: together they fill most of the pane, as they would not among the seven.
      const fitted = () => {
        if (!inView('miles') || !inView('trane')) return false;
        const pane = document.querySelector('.react-flow').getBoundingClientRect();
        const a = document.querySelector('.react-flow__node[data-id="miles"]').getBoundingClientRect();
        const b = document.querySelector('.react-flow__node[data-id="trane"]').getBoundingClientRect();
        const width = Math.max(a.right, b.right) - Math.min(a.left, b.left);
        const height = Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top);
        return Math.max(width / pane.width, height / pane.height) > 0.6;
      };
      return expect.poll(fitted, { timeout: 3000 }).toBe(true);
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
    When('I apply the filter "is a:musician" with the search box', () => applyWithBox('is a:musician'));
    Then('"The Beatles" is not on the map', () => expect.poll(shownIds).not.toContain('beatles'));
    And('the wiki link to "The Beatles" has no status', async () => {
      // Let the status plugin classify again after the filter changed what is shown.
      await new Promise((resolve) => setTimeout(resolve, 300));
      await expect.element(link()).not.toHaveAttribute('data-link-status');
    });
  });

  Scenario('Naming a concept like a hidden one on the card says so', ({ Given, When, Then }) => {
    Given('the filter "is a:musician" is applied', filterIsApplied('is a:musician'));
    When('I rename "Björk" on the card to " the beatles"', () => renameOnCard('Björk', ' the beatles'));
    Then('the map says "“The Beatles” already exists but is hidden by the filter"',
      () => expect.poll(duplicateMessage).toContain('“The Beatles” already exists but is hidden by the filter'));
  });

  Scenario('Naming a concept like a hidden one in the panel says so and the title gets a number', ({ Given, When, Then, And }) => {
    Given('the filter "is a:musician" is applied with "Miles Davis" open in the panel', async () => {
      mswWorker.use(http.get('*/schema/knowledgebases/*/concept-types', () => HttpResponse.json({
        ...musicSchema,
        graph_subset: { field_name: null, values: [], assigned_values: [] },
        graph_subset_field: null,
      })));
      await filterIsApplied('is a:musician', {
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
    And('the map says "“The Beatles” already exists but is hidden by the filter"',
      () => expect.poll(duplicateMessage).toContain('“The Beatles” already exists but is hidden by the filter'));
  });

  Scenario('Show it shows, selects and reveals the hidden concept', ({ Given, When, Then, And }) => {
    Given('the filter "is a:musician" is applied', filterIsApplied('is a:musician'));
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
    And('the map has no duplicate-title notice', () => expect.poll(duplicateMessage).toBeNull());
  });

  Scenario('A concept outside the team subset does not trigger the message', ({ Given, When, Then, And }) => {
    Given('the filter "is a:musician" is applied and "The Beatles" is outside the team subset',
      filterIsApplied('is a:musician', { initialEntities: OUTSIDE_THE_TEAM, teamSubset: TEAM }));
    When('I rename "Björk" on the card to "The Beatles"', () => renameOnCard('Björk', 'The Beatles'));
    Then('the card of "Björk" is titled "The Beatles"', () => expect(cardTitle('bjork')).toBe('The Beatles'));
    And('the map has no duplicate-title notice', async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(duplicateMessage()).toBeNull();
    });
  });

  Scenario('Without a filter there is no message', ({ When, Then, And }) => {
    When('I rename "Björk" on the card to "The Beatles"', () => renameOnCard('Björk', 'The Beatles'));
    Then('the card of "Björk" is titled "The Beatles"', () => expect(cardTitle('bjork')).toBe('The Beatles'));
    And('the map has no duplicate-title notice', async () => {
      // The notice is published with the title; a few frames let a late one show.
      await frames(4);
      expect(duplicateMessage()).toBeNull();
    });
  });
});
