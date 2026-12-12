import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react/pure';

import { SEARCH_CONCEPTS } from '../../fixtures/searchMapConcepts';
import { dismissSearchSuggestions, getScreen, openMap, openSearchPanel, shownIds } from '../search-map';

const feature = await loadFeature('./map-filter-neighbours.feature');

const cardOf = (id) => document.querySelector(`.react-flow__node[data-id="${id}"]`);
const badgeOf = (id) => cardOf(id)?.querySelector('[data-testid="hidden-neighbours"]') ?? null;
const allBadges = () => document.querySelectorAll('[data-testid="hidden-neighbours"]');
const heldCards = () => [...document.querySelectorAll('[data-held="true"]')]
  .map((card) => card.closest('.react-flow__node').getAttribute('data-id')).sort();
const drawnEdges = () => [...document.querySelectorAll('.react-flow__edge')].map((edge) => edge.getAttribute('data-id')).sort();
// The wrapper React Flow places and anchors its handles and arrows to, and the card inside it: the badge sits beside
// the card, so only the wrapper shows it growing the card's footprint.
const boxOf = (id) => {
  const node = cardOf(id);
  const card = node.querySelector('[data-graph-card]');
  return { node: [node.offsetWidth, node.offsetHeight], card: [card.offsetWidth, card.offsetHeight] };
};
const openFiltered = (props = {}) => openMap({ initialFilter: 'is a:musician', ...props });
const milesBadge = (label) => getScreen().getByTestId('rf__node-miles').getByRole('button', { name: label, exact: true });
const expectBadge = (label, expanded) => expect.element(milesBadge(label)).toHaveAttribute('aria-expanded', String(expanded));
const clickBadge = (label) => milesBadge(label).click();
const threeMusicians = () => expect.poll(shownIds).toEqual(['bjork', 'miles', 'trane']);

// The subset field is the band status. "The Beatles" are disbanded, which the team is not assigned; the concepts
// without a value (everything but bands) are open to every team.
const TEAM = { fieldName: 'band_status', assignedValues: ['active'] };
const OUTSIDE_THE_TEAM = SEARCH_CONCEPTS.map((concept) => (concept.concept_uuid === 'beatles' ? { ...concept, band_status: 'disbanded' } : concept));

describeFeature(feature, ({ AfterEachScenario, Background, Scenario }) => {
  AfterEachScenario(() => cleanup());
  Background(({ Given }) => {
    Given('a map with three musicians, a band, two songs and a concept without a type', () => openMap());
  });

  Scenario('A card counts its hidden related concepts', ({ Given, Then, And }) => {
    Given('the filter "is a:musician" is applied', () => openFiltered());
    Then('"Miles Davis" carries the control "reveal 2"', () => expectBadge('reveal 2', false));
    And('"John Coltrane" and "Björk" carry no such control', () => {
      expect(badgeOf('trane')).toBeNull();
      expect(badgeOf('bjork')).toBeNull();
    });
  });

  Scenario('Concepts outside the team subset are not counted', ({ Given, Then }) => {
    Given('the filter "is a:musician" is applied and "The Beatles" is outside the team subset',
      () => openFiltered({ initialEntities: OUTSIDE_THE_TEAM, teamSubset: TEAM }));
    Then('"Miles Davis" carries the control "reveal 1"', () => expectBadge('reveal 1', false));
  });

  Scenario('The badge reveals and hides related concepts and their relations', ({ Given, When, Then, And }) => {
    Given('the filter "is a:musician" is applied', () => openFiltered());
    When('I click "reveal 2" on "Miles Davis"', () => clickBadge('reveal 2'));
    Then('"Kind of Blue" and "The Beatles" are on the map and held', async () => {
      await expect.poll(shownIds).toEqual(['beatles', 'bjork', 'kob', 'miles', 'trane']);
      await expect.poll(heldCards).toEqual(['beatles', 'kob']);
    });
    And('the relations "miles-kob" and "miles-beatles" are drawn', () => expect.poll(drawnEdges)
      .toEqual(['bjork-miles', 'miles-beatles', 'miles-kob', 'miles-trane']));
    And('"Miles Davis" carries the control "hide 2"', () => expectBadge('hide 2', true));
    When('I click "hide 2" on "Miles Davis"', () => clickBadge('hide 2'));
    Then('only the three musicians remain on the map', threeMusicians);
    And('their relations are the only ones drawn', () => expect.poll(drawnEdges).toEqual(['bjork-miles', 'miles-trane']));
    And('"Miles Davis" offers "reveal 2" again', () => expectBadge('reveal 2', false));
  });

  Scenario('Hiding revealed concepts keeps the open wiki on the map', ({ Given, When, Then, And }) => {
    Given('the filter "is a:musician" is applied', () => openFiltered());
    When('I click "reveal 2" on "Miles Davis"', () => clickBadge('reveal 2'));
    And('I open the wiki of "Kind of Blue"', () => getScreen().getByTestId('rf__node-kob').click({ position: { x: 12, y: 30 } }));
    Then('only one revealed neighbour is still available to hide', () => expectBadge('hide 1', true));
    When('I click "hide 1" on "Miles Davis"', () => clickBadge('hide 1'));
    Then('"Kind of Blue" stays open and "The Beatles" is hidden', async () => {
      await expect.poll(shownIds).toEqual(['bjork', 'kob', 'miles', 'trane']);
      await expect.element(getScreen().getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'kob');
    });
  });

  Scenario('Refresh resets the reveal toggle', ({ Given, When, Then, And }) => {
    Given('the filter "is a:musician" is applied', () => openFiltered());
    When('I click "reveal 2" on "Miles Davis"', () => clickBadge('reveal 2'));
    And('I refresh the applied filter', async () => {
      await openSearchPanel();
      await dismissSearchSuggestions();
      await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    });
    Then('only the three musicians remain on the map', threeMusicians);
    And('"Miles Davis" offers "reveal 2" again', () => expectBadge('reveal 2', false));
  });

  Scenario('The control does not change the card', ({ Given, Then }) => {
    let withoutFilter;
    Given('the filter "is a:musician" is applied', async () => {
      await expect.poll(() => cardOf('miles')).not.toBeNull();
      withoutFilter = boxOf('miles');
      await openFiltered();
    });
    Then('the card of "Miles Davis" is as high and as wide as without a filter', async () => {
      await expect.poll(() => badgeOf('miles')).not.toBeNull();
      expect(boxOf('miles')).toEqual(withoutFilter);
    });
  });

  Scenario('No control without a filter', ({ Then }) => {
    Then('no card carries a control to show hidden related concepts', async () => {
      await expect.poll(() => cardOf('miles')).not.toBeNull();
      expect(allBadges()).toHaveLength(0);
    });
  });
});
