import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { cleanup } from 'vitest-browser-react/pure';

import { SEARCH_CONCEPTS } from '../../fixtures/searchMapConcepts';
import { openMap, shownIds } from '../search-map';

const feature = await loadFeature('./map-filter-neighbours.feature');

const cardOf = (id) => document.querySelector(`.react-flow__node[data-id="${id}"]`);
const badgeOf = (id) => cardOf(id)?.querySelector('[data-testid="hidden-neighbours"]') ?? null;
const allBadges = () => document.querySelectorAll('[data-testid="hidden-neighbours"]');
const heldCards = () => [...document.querySelectorAll('[data-held="true"]')]
  .map((card) => card.closest('.react-flow__node').getAttribute('data-id')).sort();
const drawnEdges = () => [...document.querySelectorAll('.react-flow__edge')].map((edge) => edge.getAttribute('data-id')).sort();
const boxOf = (id) => {
  const { offsetWidth: width, offsetHeight: height } = cardOf(id).querySelector('[data-graph-card]');
  return { width, height };
};
const filterRowShown = () => expect.poll(() => document.querySelector('[data-testid="filter-row"]')).not.toBeNull();

async function openFiltered(props = {}) {
  await openMap({ initialFilter: 'type:musician', ...props });
  await filterRowShown();
}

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
    Given('the filter "type:musician" is applied', () => openFiltered());
    Then('"Miles Davis" carries the control "Show 2 hidden related concepts" with the text "+2"', async () => {
      await expect.poll(() => badgeOf('miles')?.getAttribute('aria-label')).toBe('Show 2 hidden related concepts');
      expect(badgeOf('miles').textContent).toBe('+2');
    });
    And('"John Coltrane" and "Björk" carry no such control', () => {
      expect(badgeOf('trane')).toBeNull();
      expect(badgeOf('bjork')).toBeNull();
    });
  });

  Scenario('Concepts outside the team subset are not counted', ({ Given, Then }) => {
    Given('the filter "type:musician" is applied and "The Beatles" is outside the team subset',
      () => openFiltered({ initialEntities: OUTSIDE_THE_TEAM, teamSubset: TEAM }));
    Then('"Miles Davis" carries the control "Show 1 hidden related concept" with the text "+1"', async () => {
      await expect.poll(() => badgeOf('miles')?.getAttribute('aria-label')).toBe('Show 1 hidden related concept');
      expect(badgeOf('miles').textContent).toBe('+1');
    });
  });

  Scenario('Clicking it shows the concepts with their relations', ({ Given, When, Then, And }) => {
    Given('the filter "type:musician" is applied', () => openFiltered());
    When('I click the control "Show 2 hidden related concepts" on "Miles Davis"', async () => {
      await expect.poll(() => badgeOf('miles')).not.toBeNull();
      badgeOf('miles').click();
    });
    Then('"Kind of Blue" and "The Beatles" are on the map and held', async () => {
      await expect.poll(shownIds).toEqual(['beatles', 'bjork', 'kob', 'miles', 'trane']);
      await expect.poll(heldCards).toEqual(['beatles', 'kob']);
    });
    And('the relations "miles-kob" and "miles-beatles" are drawn', () => expect.poll(drawnEdges)
      .toEqual(['bjork-miles', 'miles-beatles', 'miles-kob', 'miles-trane']));
    And('"Miles Davis" carries no such control', () => expect.poll(() => badgeOf('miles')).toBeNull());
  });

  Scenario('The control does not change the card', ({ Given, Then }) => {
    let withoutFilter;
    Given('the filter "type:musician" is applied', async () => {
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
