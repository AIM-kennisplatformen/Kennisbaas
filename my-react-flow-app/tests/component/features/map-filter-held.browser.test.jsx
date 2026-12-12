import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react/pure';
import * as Y from 'yjs';

import { IS_MAC } from '@/utils/platform';
import { createEntityRecord, readGraphRecord, setGraphField } from '@/yjs/graphRecords';
import { mswWorker } from '../msw-worker';
import musicSchema from '../../fixtures/musicSchema.json';
import {
  dismissSearchSuggestions, getScreen, idsOf, openMap, openSearchPanel, searchHandle, selectedIds, shownIds,
} from '../search-map';
// The wiki link popover's layer order (z-index above the detail panel) lives in App.css,
// which App.jsx imports in production.
import '@/App.css';

const feature = await loadFeature('./map-filter-held.feature');

const nameIn = (text) => text.match(/"([^"]+)"/)[1];
const idOf = (text) => idsOf([nameIn(text)])[0];
const buttonNamed = (name) => page.getByRole('button', { name, exact: true });
async function clickRefresh() {
  await openSearchPanel();
  await dismissSearchSuggestions();
  await buttonNamed('Refresh').click();
}
const heldCards = () => [...document.querySelectorAll('[data-held="true"]')]
  .map((card) => card.closest('.react-flow__node').getAttribute('data-id')).sort();
const MOD = IS_MAC ? 'Meta' : 'Control';

let ydoc;
let binding;
const capture = { onDocumentReady: (document) => { ydoc = document; }, onBindingReady: (value) => { binding = value; } };

// A collaborator's edit reaches the document from outside this tab.
function remoteEdit(edit) {
  const remote = new Y.Doc();
  Y.applyUpdate(remote, Y.encodeStateAsUpdate(ydoc));
  remote.transact(() => edit(remote.getMap('entities')), 'collaborator');
  Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(ydoc)), 'remote');
  remote.destroy();
}

const withFilter = (filter, props) => () => openMap({ initialFilter: filter, ...capture, ...props });

const linkToBeatles = () => getScreen().getByTestId('component-detail-panel').getByRole('link', { name: 'The Beatles', exact: true });
async function openWithWikiLink(filter, extra = {}) {
  mswWorker.use(http.get('*/schema/knowledgebases/*/concept-types', () => HttpResponse.json({
    ...musicSchema,
    graph_subset: { field_name: null, values: [], assigned_values: [] },
    graph_subset_field: null,
  })));
  await openMap({
    initialFilter: filter,
    initialOpenId: 'miles',
    initialWiki: '[[The Beatles]]',
    realDetailPanel: true,
    schemaContext: { kbSlug: 'music', teamId: 'team-a' },
    ...capture,
    ...extra,
  });
  await expect.element(linkToBeatles()).toHaveAttribute('data-wiki-target-id', 'beatles');
}

// A click on a healthy link opens its menu; "Open" in it goes to the concept.
async function openBeatlesByLink() {
  await linkToBeatles().click({ force: true });
  await getScreen().getByTestId('wiki-link-edit-open').click();
}

// The type menu of a concept created from the wiki, which opens in creation mode with the filter's suggestion.
const NEW_CONCEPT = 'entity-created-1';
const subsetField = { name: 'domain', value_type: 'string', required: false, multi_valued: true, label: 'Domain' };
const DOMAIN_SCHEMA = {
  ...musicSchema,
  graph_subset_field: 'domain',
  graph_subset: { field_name: 'domain', values: ['Jazz', 'Rock', 'Folk'], assigned_values: ['Jazz', 'Rock'] },
  concept_types: musicSchema.concept_types.map((type) => (
    ['musician', 'band'].includes(type.type_name) ? { ...type, attributes: [subsetField, ...type.attributes] } : type
  )),
};
const TEAM = { fieldName: 'domain', assignedValues: ['Jazz', 'Rock'] };
const highlightedType = () => document.querySelector('[data-testid="type-selector-menu"] [cmdk-item][aria-selected="true"]')
  ?.getAttribute('data-value');
const newConcept = () => readGraphRecord(ydoc.getMap('entities').get(NEW_CONCEPT));

async function openTypeMenuForNewConcept(filter) {
  const withDomains = /domain/.test(filter);
  mswWorker.use(http.get('*/schema/knowledgebases/*/concept-types', () => HttpResponse.json(
    withDomains ? DOMAIN_SCHEMA : {
      ...musicSchema,
      graph_subset: { field_name: null, values: [], assigned_values: [] },
      graph_subset_field: null,
    },
  )));
  await openMap({
    initialFilter: filter,
    initialOpenId: 'miles',
    initialWiki: 'Guitar',
    realDetailPanel: true,
    schemaContext: { kbSlug: 'music', teamId: 'team-a' },
    ...(withDomains ? { schema: DOMAIN_SCHEMA, teamSubset: TEAM } : {}),
    ...capture,
  });
  await getScreen().getByTestId('component-detail-panel').getByRole('textbox').filter({ hasText: 'Guitar' }).click();
  await userEvent.keyboard('[BracketLeft][BracketLeft]');
  const input = getScreen().getByTestId('wiki-link-autocomplete-input');
  await expect.element(input).toBeEnabled();
  await input.fill('Brand New Concept');
  // A DOM click: the real pointer stays off the menu, which cmdk would otherwise take for a hover on an item.
  getScreen().getByTestId('wiki-link-autocomplete-create').element().click();
  await expect.element(getScreen().getByTestId('type-selector-menu')).toBeVisible();
  // The menu focuses its input a moment after it opens; Enter goes to what has focus.
  await expect.poll(() => document.activeElement?.getAttribute('data-testid')).toBe('tsm-search-input');
}

const onMapAndHeld = (held) => async (text) => {
  const id = idOf(text);
  await expect.poll(shownIds).toContain(id);
  await expect.poll(heldCards).toEqual(held ? [id] : []);
};

describeFeature(feature, ({ AfterEachScenario, Background, Scenario }) => {
  AfterEachScenario(() => cleanup());
  Background(({ Given }) => {
    Given('a map with three musicians, a band, two songs and a concept without a type', () => openMap());
  });

  Scenario('A new concept stays', ({ Given, And, When, Then }) => {
    Given('the filter "title:Miles Davis" is applied', async () => {
      await openMap({ initialFilter: 'title:"Miles Davis"', initialSelectedIds: ['miles'], ...capture });
    });
    And('the concept "Miles Davis" is selected', () => expect.poll(selectedIds).toEqual(['miles']));
    When('I duplicate the selection', async () => {
      await userEvent.keyboard(`{${MOD}>}d{/${MOD}}`);
    });
    Then('the concept "Miles Davis (copy)" is on the map and held', async () => {
      await expect.poll(() => shownIds().length).toBe(2);
      const copy = shownIds().find((id) => id !== 'miles');
      await expect.poll(() => document.querySelector(`.react-flow__node[data-id="${copy}"] [data-testid="node-title"]`)?.textContent)
        .toBe('Miles Davis (copy)');
      await expect.poll(heldCards).toEqual([copy]);
    });
    And('the applied filter says "1 outside filter"', async () => {
      await openSearchPanel();
      await expect.element(page.getByTestId('filter-held')).toHaveTextContent('1 outside filter');
      await searchHandle().click();
    });
    And('hovering the held card says "Does not match the filter."', async () => {
      await userEvent.hover(document.querySelector('[data-held="true"]'));
      await expect.element(getScreen().getByRole('tooltip')).toHaveTextContent('Does not match the filter.');
    });
  });

  Scenario('An edit that stops matching keeps the card', ({ Given, When, Then }) => {
    Given('the filter "birth_year:1926" is applied', withFilter('birth_year:1926'));
    When('I change the birth year of "John Coltrane" to 1927', () => binding.updateEntityField('trane', 'birth_year', 1927));
    Then('"John Coltrane" is on the map and held', () => onMapAndHeld(true)('"John Coltrane"'));
  });

  Scenario('A collaborator\'s edit that stops matching keeps the card', ({ Given, When, Then }) => {
    Given('the filter "birth_year:1926" is applied', withFilter('birth_year:1926'));
    When('a collaborator changes the birth year of "John Coltrane" to 1927', () => remoteEdit(
      (entities) => setGraphField(entities.get('trane'), 'birth_year', 1927, musicSchema),
    ));
    Then('"John Coltrane" is on the map and held', () => onMapAndHeld(true)('"John Coltrane"'));
  });

  Scenario('A collaborator\'s edit that starts matching shows the card', ({ Given, When, Then }) => {
    Given('the filter "birth_year:1926" is applied', withFilter('birth_year:1926'));
    When('a collaborator changes the birth year of "Björk" to 1926', () => remoteEdit(
      (entities) => setGraphField(entities.get('bjork'), 'birth_year', 1926, musicSchema),
    ));
    Then('"Björk" is on the map and not held', () => onMapAndHeld(false)('"Björk"'));
  });

  Scenario('A collaborator\'s new concept that does not match stays hidden', ({ Given, When, Then }) => {
    Given('the filter "birth_year:1926" is applied', withFilter('birth_year:1926'));
    When('a collaborator creates the song "Blue in Green"', () => remoteEdit((entities) => entities.set('blue', createEntityRecord({
      concept_uuid: 'blue', type_name: 'song', label: 'Blue in Green', position_x: 900, position_y: 60,
    }, musicSchema))));
    Then('"Blue in Green" is not on the map', async () => {
      // The concept reached this tab: the subset behind the count has it, while the map does not show it.
      await expect.element(searchHandle()).toHaveTextContent('2 of 8');
      expect(shownIds()).toEqual(idsOf(['Miles Davis', 'John Coltrane']).sort());
    });
  });

  Scenario('Refresh hides held concepts and deselects them', ({ Given, And, When, Then }) => {
    Given('the filter "birth_year:1926" is applied', withFilter('birth_year:1926', { initialSelectedIds: ['trane'] }));
    And('the concept "John Coltrane" is selected', () => expect.poll(selectedIds).toEqual(['trane']));
    And('I change the birth year of "John Coltrane" to 1927', async () => {
      binding.updateEntityField('trane', 'birth_year', 1927);
      await expect.poll(heldCards).toEqual(['trane']);
    });
    When('I click Refresh', clickRefresh);
    Then('"John Coltrane" is not on the map', () => expect.poll(shownIds).not.toContain('trane'));
    And('there is no Refresh button', () => expect(document.body.textContent).not.toContain('Refresh'));
    // A hidden concept has no selection to read: bring it back to see that Refresh left it unselected.
    When('I click Clear', async () => {
      await openSearchPanel();
      await dismissSearchSuggestions();
      await buttonNamed('Clear').click();
    });
    Then('"John Coltrane" is on the map again and not selected', async () => {
      await expect.poll(shownIds).toContain('trane');
      expect(selectedIds()).not.toContain('trane');
    });
  });

  Scenario('The open concept survives Refresh', ({ Given, And, When, Then }) => {
    Given('the filter "birth_year:1926" is applied with "John Coltrane" open', withFilter('birth_year:1926', { initialOpenId: 'trane' }));
    And('I change the birth year of "John Coltrane" and "Miles Davis" to 1927', async () => {
      binding.updateEntityField('trane', 'birth_year', 1927);
      binding.updateEntityField('miles', 'birth_year', 1927);
      await expect.poll(heldCards).toEqual(['miles', 'trane']);
    });
    When('I click Refresh', clickRefresh);
    // Refresh ran: the held concept that is not open is gone, the open one stays.
    Then('"Miles Davis" is not on the map', () => expect.poll(shownIds).not.toContain('miles'));
    And('"John Coltrane" is on the map', () => expect(shownIds()).toContain('trane'));
  });

  Scenario('A wiki link opens a hidden concept', ({ Given, When, Then }) => {
    Given('the filter "is a:musician" is applied with the wiki of "Miles Davis" open and linking to "The Beatles"',
      () => openWithWikiLink('is a:musician'));
    When('I click the wiki link to "The Beatles"', openBeatlesByLink);
    Then('"The Beatles" is on the map and held', () => onMapAndHeld(true)('"The Beatles"'));
  });

  Scenario('Undo of a delete shows the concept', ({ Given, And, When, Then }) => {
    Given('the filter "title:Miles Davis" is applied with the undo toolbar', withFilter('title:"Miles Davis"', { undoToolbar: true }));
    And('"The Beatles" was deleted', async () => {
      expect(binding.deleteEntities(['beatles'])).not.toBe(false);
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    When('I click the Undo button', () => getScreen().getByRole('button', { name: /^Undo/ }).click());
    Then('"The Beatles" is on the map and held', () => onMapAndHeld(true)('"The Beatles"'));
  });

  Scenario('Reload releases held concepts except the open one', ({ Given, And, When, Then }) => {
    Given('the filter "is a:musician" is applied with the wiki of "Miles Davis" open and linking to "The Beatles"',
      () => openWithWikiLink('is a:musician'));
    And('I click the wiki link to "The Beatles"', async () => {
      await openBeatlesByLink();
      await expect.poll(heldCards).toEqual(['beatles']);
    });
    When('I reload the page with "Miles Davis" open', async () => {
      await cleanup();
      await openMap({ initialFilter: 'is a:musician', initialOpenId: 'miles' });
    });
    Then('"The Beatles" is not on the map', () => expect.poll(shownIds).not.toContain('beatles'));
    When('I reload the page with "The Beatles" open', async () => {
      await cleanup();
      await openMap({ initialFilter: 'is a:musician', initialOpenId: 'beatles' });
    });
    Then('"The Beatles" is on the map', () => expect.poll(shownIds).toContain('beatles'));
  });

  const withTypeMenu = (filter) => () => openTypeMenuForNewConcept(filter);

  Scenario('One type in the filter is preselected in the type menu', ({ Given, Then, And, When }) => {
    Given('the filter "is a:band" is applied and the type menu is open for a new concept',
      withTypeMenu('is a:band'));
    Then('the type menu highlights "band"', () => expect.poll(highlightedType).toBe('band'));
    And('the new concept is on the map and held', async () => {
      await expect.poll(shownIds).toContain(NEW_CONCEPT);
      await expect.poll(heldCards).toContain(NEW_CONCEPT);
    });
    When('I press Enter in the type menu', () => userEvent.keyboard('{Enter}'));
    Then('the new concept is a "band"', () => expect.poll(() => newConcept().type_name).toBe('band'));
    And('the new concept is on the map', () => expect.poll(shownIds).toContain(NEW_CONCEPT));
  });

  Scenario('Two types in the filter preselect nothing', ({ Given, Then }) => {
    Given('the filter "is a:band,song" is applied and the type menu is open for a new concept',
      withTypeMenu('is a:band,song'));
    Then('the type menu highlights "musician"', () => expect.poll(highlightedType).toBe('musician'));
  });

  Scenario('A negated type in the filter preselects nothing', ({ Given, Then }) => {
    Given('the filter "-is a:band" is applied and the type menu is open for a new concept',
      withTypeMenu('-is a:band'));
    Then('the type menu highlights "musician"', () => expect.poll(highlightedType).toBe('musician'));
  });

  Scenario('One assigned domain in the filter is written to the new concept', ({ Given, When, Then }) => {
    Given('the filter "is a:band domain:Rock" is applied and the type menu is open for a new concept',
      withTypeMenu('is a:band domain:Rock'));
    When('I press Enter in the type menu', () => userEvent.keyboard('{Enter}'));
    Then('the new concept is a "band" with the domains "Rock"', async () => {
      await expect.poll(() => newConcept().type_name).toBe('band');
      expect(newConcept().domain).toEqual(['Rock']);
    });
  });

  Scenario('A domain the team is not assigned is not written', ({ Given, When, Then }) => {
    Given('the filter "is a:band domain:Folk" is applied and the type menu is open for a new concept',
      withTypeMenu('is a:band domain:Folk'));
    When('I press Enter in the type menu', () => userEvent.keyboard('{Enter}'));
    Then('the new concept is a "band" with no domain', async () => {
      await expect.poll(() => newConcept().type_name).toBe('band');
      expect(newConcept().domain ?? []).toEqual([]);
    });
  });

  Scenario('A range is never prefilled', ({ Given, When, Then }) => {
    Given('the filter "is a:musician birth_year:1920..1929 domain:Jazz..Rock" is applied and the type menu is open for a new concept',
      withTypeMenu('is a:musician birth_year:1920..1929 domain:Jazz..Rock'));
    When('I press Enter in the type menu', () => userEvent.keyboard('{Enter}'));
    Then('the new concept is a "musician" with no domain and no birth year', async () => {
      await expect.poll(() => newConcept().type_name).toBe('musician');
      expect(newConcept().domain ?? []).toEqual([]);
      expect(newConcept().birth_year).toBeUndefined();
    });
  });
});
