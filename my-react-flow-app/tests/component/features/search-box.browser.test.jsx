import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react/pure';

import {
  dismissSearchSuggestions, getScreen, idsOf, listRows, openMap, openSearchPanel, ringedIds, searchHandle as handle, searchInput, selectedIds, shownIds, sorted,
} from '../search-map';

const feature = await loadFeature('./search-box.feature');

const namesIn = (text) => [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
const input = () => searchInput().element();
const draftChips = () => [...document.querySelectorAll('[data-testid="draft-chip"]')].map((chip) => chip.textContent.trim());
const resultsHeading = (name) => page.getByRole('heading', { name, exact: true });
const action = (name) => page.getByRole('button', { name, exact: true });
const matchesList = () => page.getByRole('list', { name: 'Matches', exact: true });
const openConceptId = () => getScreen().getByTestId('component-detail-panel').element().getAttribute('data-node-id');
const wikiEditor = () => document.querySelector('[data-testid="component-detail-panel"] [contenteditable="true"]');

async function putCursorInBox() {
  await openSearchPanel();
  await searchInput().click();
  await expect.element(searchInput()).toHaveFocus();
}

async function typeInBox(text) {
  await putCursorInBox();
  await userEvent.keyboard(text);
}

async function choose(text) {
  const [title] = namesIn(text);
  await page.getByRole('option', { name: new RegExp(`^${title}`) }).click();
}

const draftHolds = (text) => async () => {
  const [chip] = namesIn(text);
  await expect.poll(draftChips).toContain(chip);
};
const carryRing = (text) => () => expect.poll(ringedIds).toEqual(sorted(idsOf(namesIn(text))));
const areSelected = (text) => () => expect.poll(selectedIds).toEqual(sorted(idsOf(namesIn(text))));

describeFeature(feature, ({ AfterEachScenario, Background, Scenario }) => {
  AfterEachScenario(() => cleanup());
  Background(({ Given }) => {
    Given('a map with three musicians, a band, two songs and a concept without a type', () => openMap());
  });

  Scenario('Field suggestions close when the search input loses focus', ({ When, Then, And }) => {
    When('I put the cursor in the search box', putCursorInBox);
    Then('the dropdown offers "is a", "finished", "has" and "has empty" before field labels such as "Birth Year"', async () => {
      await expect.poll(() => listRows().length).toBeGreaterThan(3);
      const rows = listRows();
      expect(rows.every((row) => row.kind === 'key')).toBe(true);
      expect(rows.slice(0, 4).map((row) => row.title)).toEqual(['is a', 'finished', 'has', 'has empty']);
      const fieldTitles = rows.slice(4).map((row) => row.title);
      expect(fieldTitles).toEqual(expect.arrayContaining(['Birth Year', 'Formed Year', 'Release Year']));
      expect(fieldTitles).not.toContain('birth_year');
    });
    And('the dropdown has no "Keys" heading', () => expect.element(page.getByText('Keys', { exact: true })).not.toBeInTheDocument());
    When('I press Escape', () => userEvent.keyboard('{Escape}'));
    Then('the suggestions dropdown is closed', () => expect.element(page.getByRole('listbox')).not.toBeInTheDocument());
    And('the search box no longer has focus', () => expect.element(searchInput()).not.toHaveFocus());
  });

  Scenario('A key and a colon offer the values of that field with their counts', ({ When, Then, And }) => {
    When('I type "birth_year:" in the search box', () => typeInBox('birth_year:'));
    Then('the list offers the values "1926" with 2, "1965" with 1 and the ranges "1920..1929" with 2 and "1960..1969" with 1', async () => {
      await expect.poll(() => listRows().filter(({ kind }) => kind === 'value').map(({ title, count }) => `${title} ${count}`))
        .toEqual(['1926 2', '1965 1', '1920..1929 2', '1960..1969 1']);
    });
    And('the dropdown has no "Values" heading', () => expect.element(page.getByText('Values', { exact: true })).not.toBeInTheDocument());
  });

  Scenario('A value is found without naming its field', ({ When, Then }) => {
    When('I type "1926" in the search box', () => typeInBox('1926'));
    Then('the dropdown offers "Birth Year: 1926" under the visible "Found as a value" heading with 2', async () => {
      await expect.element(page.getByText('Found as a value', { exact: true })).toBeVisible();
      await expect.poll(() => listRows().filter((row) => row.group === 'Found as a value')
        .map(({ title, count }) => `${title} ${count}`)).toContain('Birth Year: 1926 2');
    });
    When('I choose "Birth Year: 1926" in the dropdown', () => choose('"Birth Year: 1926"'));
    Then('the draft holds the chip "Birth Year: 1926"', draftHolds('"Birth Year: 1926"'));
  });

  Scenario('A key typed in another spelling names the same field', ({ When, Then }) => {
    When('I type "birth-year:1926 " in the search box', () => typeInBox('birth-year:1926 '));
    Then('the draft holds the chip "Birth Year: 1926"', draftHolds('"Birth Year: 1926"'));
  });

  Scenario('Words before a colon join into a key with a space', ({ When, Then, And }) => {
    When('I type "miles birth year:1926 " in the search box', () => typeInBox('miles birth year:1926 '));
    Then('the draft holds the chip "Birth Year: 1926"', draftHolds('"Birth Year: 1926"'));
    And('the box still holds the word "miles"', () => expect.poll(() => input().value.trim()).toBe('miles'));
  });

  Scenario('A short key stands for every field it is a word of', ({ When, Then, And }) => {
    When('I type "year:1965 " in the search box', () => typeInBox('year:1965 '));
    Then('the draft holds the chip "year (5 fields): 1965"', draftHolds('"year (5 fields): 1965"'));
    And('the concepts "Björk" and "Help!" carry the ring', carryRing('the concepts "Björk" and "Help!" carry the ring'));
  });

  Scenario('Typing rings matches only while Search is open', ({ When, Then, And }) => {
    When('I type "miles" in the search box', () => typeInBox('miles'));
    Then('the concept "Miles Davis" carries the ring and no other concept does', carryRing('the concept "Miles Davis" carries the ring and no other concept does'));
    And('the results heading reads "1 match:"', () => expect.element(resultsHeading('1 match:')).toBeVisible());
    And('no concept is selected', () => expect(selectedIds()).toEqual([]));
    When('I close Search', () => handle().click());
    Then('no concept carries the ring', () => expect.poll(ringedIds).toEqual([]));
  });

  Scenario('Selecting several matches closes the wiki without filtering the map', ({ Given, When, And, Then }) => {
    Given('the wiki of "The Beatles" is open', async () => {
      await openMap({ initialOpenId: 'beatles', initialWiki: '# The Beatles' });
      await expect.poll(openConceptId).toBe('beatles');
      await expect.poll(wikiEditor).not.toBeNull();
    });
    When('I type "is a:musician" in the search box', () => typeInBox('is a:musician'));
    Then('Select and Filter share the row with "3 matches:"', async () => {
      await expect.poll(() => resultsHeading('3 matches:').elements().length).toBe(1);
      const heading = resultsHeading('3 matches:').element().getBoundingClientRect();
      const select = action('Select').element();
      const filter = action('Filter').element();
      const a = select.getBoundingClientRect();
      const b = filter.getBoundingClientRect();
      expect(a.top).toBeCloseTo(b.top);
      expect(heading.top + heading.height / 2).toBeCloseTo(a.top + a.height / 2);
      expect(getComputedStyle(select).borderColor).toBe(getComputedStyle(filter).borderColor);
      expect(getComputedStyle(select).backgroundColor).toBe(getComputedStyle(filter).backgroundColor);
    });
    When('I dismiss the dropdown', dismissSearchSuggestions);
    When('I click Select', () => action('Select').click());
    Then('the concepts "Miles Davis", "John Coltrane" and "Björk" are selected',
      areSelected('"Miles Davis", "John Coltrane" and "Björk"'));
    And('the wiki is closed and no concept is current', async () => {
      await expect.poll(openConceptId).toBeNull();
      expect(wikiEditor()).toBeNull();
    });
    And('all seven concepts are still on the map', () => expect(shownIds()).toHaveLength(7));
    When('I click Filter', () => action('Filter').click());
    Then('only the three musicians remain on the map', () => expect.poll(shownIds).toEqual(['bjork', 'miles', 'trane']));
  });

  Scenario('Suggestions open directly below the search box and cover the match controls', ({ When, Then }) => {
    When('I type "is a:musician " in the search box', () => typeInBox('is a:musician '));
    Then('the dropdown starts at the bottom of the box and covers Select, Filter and the results', () => {
      const box = page.getByTestId('search-box').element().getBoundingClientRect();
      const dropdown = page.getByRole('listbox', { name: 'Search suggestions' }).element();
      expect(dropdown.getBoundingClientRect().top).toBeCloseTo(box.bottom);
      for (const target of [action('Select'), action('Filter'), matchesList()]) {
        const { left, top } = target.element().getBoundingClientRect();
        expect(dropdown.contains(document.elementFromPoint(left + 8, top + 8))).toBe(true);
      }
    });
  });

  Scenario('A field with a value can be completed in the dropdown', ({ When, And, Then }) => {
    When('I type "has:birth_year" in the search box', () => typeInBox('has:birth_year'));
    And('I choose the suggested value with the arrow key and Enter', () => userEvent.keyboard('{ArrowDown}{Enter}'));
    Then('the draft holds the chip "has: Birth Year"', draftHolds('"has: Birth Year"'));
    And('three concepts are listed in Matches', () => expect.poll(() => matchesList().getByRole('listitem').elements().length).toBe(3));
  });

  Scenario('A field without a value can be completed in the dropdown', ({ When, And, Then }) => {
    When('I type "has empty:wiki" in the search box', () => typeInBox('has empty:wiki'));
    And('I choose the suggested value with the arrow key and Enter', () => userEvent.keyboard('{ArrowDown}{Enter}'));
    Then('the draft holds the chip "has empty: wiki"', draftHolds('"has empty: wiki"'));
    And('six concepts are listed in Matches', () => expect.poll(() => matchesList().getByRole('listitem').elements().length).toBe(6));
  });

  Scenario('Every matching concept is listed', ({ Given, When, Then, And }) => {
    Given('a map with 101 songs named "Take 1" through "Take 101"', () => openMap({
      initialEntities: Array.from({ length: 101 }, (_, index) => ({
        concept_uuid: index === 0 ? 'miles' : `take-${index + 1}`,
        type_name: 'song', label: `Take ${index + 1}`, position_x: index * 30, position_y: 100,
      })),
      initialEdges: [],
    }));
    When('I type "Take" in the search box', () => typeInBox('Take'));
    Then('all 101 matches are listed', () => expect.poll(() => page.getByRole('list', { name: 'Matches' }).getByRole('listitem').elements().length).toBe(101));
    And('the results heading reads "101 matches:"', () => expect.element(resultsHeading('101 matches:')).toBeVisible());
  });

  Scenario('Enter selects the matches and Backspace then edits the text', ({ When, Then, And }) => {
    When('I type "birth_year:1926" in the search box', () => typeInBox('birth_year:1926'));
    And('I press Enter', () => userEvent.keyboard('{Enter}'));
    Then('the concepts "Miles Davis" and "John Coltrane" are selected', areSelected('the concepts "Miles Davis" and "John Coltrane" are selected'));
    And('the cursor is still in the search box', () => expect.element(searchInput()).toHaveFocus());
    And('all seven concepts are still on the map', () => expect(shownIds()).toHaveLength(7));
    When('I press Backspace', () => userEvent.keyboard('{Backspace}'));
    Then('the box holds "birth_year:192"', () => expect.poll(() => input().value).toBe('birth_year:192'));
    And('the concepts "Miles Davis" and "John Coltrane" are still selected', areSelected('the concepts "Miles Davis" and "John Coltrane" are still selected'));
  });

  Scenario('Backspace editing a pill removes the value, then the key', ({ When, Then, And }) => {
    When('I type "is a:musician birth_year:1926,1965 miles" in the search box',
      () => typeInBox('is a:musician birth_year:1926,1965 miles'));
    And('I press Home and Backspace', () => userEvent.keyboard('{Home}{Backspace}'));
    const remaining = () => expect(draftChips()).toEqual(['is a: musician']);
    Then('only the "is a: musician" pill remains', remaining);
    And('the box holds "miles birth_year:" with the cursor after the colon', () => {
      expect(input().value).toBe('miles birth_year:');
      expect(input().selectionStart).toBe(input().value.length);
    });
    When('I press Backspace again', () => userEvent.keyboard('{Backspace}'));
    Then('the box holds "miles" with the cursor before it', () => {
      expect(input().value).toBe('miles');
      expect(input().selectionStart).toBe(0);
    });
    And('the "is a: musician" pill is still there', remaining);
    And('all seven concepts are still on the map', () => expect(shownIds()).toHaveLength(7));
  });

  Scenario('Two Backspaces between pills leave the cursor before the next pill', ({ When, Then, And }) => {
    When('I type "birth_year:1926 finished:yes " in the search box', () => typeInBox('birth_year:1926 finished:yes '));
    And('I press Left, then Backspace twice', () => userEvent.keyboard('{ArrowLeft}{Backspace}{Backspace}'));
    Then('only the "finished: yes" pill remains', () => expect(draftChips()).toEqual(['finished: yes']));
    And('it has keyboard focus', () => expect.element(action('finished: yes')).toHaveFocus());
  });

  Scenario('Delete before a pill removes it without touching its neighbours', ({ When, Then, And }) => {
    When('I type "is a:musician birth_year:1926 finished:yes miles" in the search box',
      () => typeInBox('is a:musician birth_year:1926 finished:yes miles'));
    And('I move left from the text to the Birth Year pill', async () => {
      await userEvent.keyboard('{Home}{ArrowLeft}{ArrowLeft}');
      await expect.element(action('Birth Year: 1926')).toHaveFocus();
    });
    And('I press Delete', () => userEvent.keyboard('{Delete}'));
    Then('the pills are "is a: musician" and "finished: yes"',
      () => expect(draftChips()).toEqual(['is a: musician', 'finished: yes']));
    When('I move right into the text and press Delete', () => userEvent.keyboard('{ArrowRight}{Delete}'));
    Then('the box holds "iles"', () => expect(input().value).toBe('iles'));
    And('all seven concepts are still on the map', () => expect(shownIds()).toHaveLength(7));
  });

  Scenario('A result hidden by the filter opens without losing the draft', ({ Given, When, Then, And }) => {
    Given('the filter "is a:band" is applied', () => openMap({ initialFilter: 'is a:band' }));
    When('I type "birth_year:1926" in the search box', () => typeInBox('birth_year:1926'));
    const result = () => page.getByRole('button', { name: 'John Coltrane hidden by the filter' });
    Then('"John Coltrane" is listed as hidden by the filter', () => expect.element(result()).toBeVisible());
    And('Filter is enabled', () => expect.element(action('Filter')).toBeEnabled());
    When('I choose "John Coltrane" in the list', () => result().click());
    Then('the concept "John Coltrane" is open', () => expect.poll(openConceptId).toBe('trane'));
    And('the search panel is closed', () => expect.element(handle()).toHaveAttribute('aria-expanded', 'false'));
    When('I press the slash key on the map', () => userEvent.keyboard('/'));
    Then('the box holds "birth_year:1926"', () => expect.element(searchInput()).toHaveValue('birth_year:1926'));
  });

  Scenario('A search without a match says so once the word is finished', ({ When, Then, And }) => {
    When('I type "bir" in the search box', () => typeInBox('bir'));
    Then('"No matches:" is not shown yet', () => {
      expect(resultsHeading('No matches:').elements()).toHaveLength(0);
      expect(ringedIds()).toEqual([]);
    });
    When('I type a space', () => userEvent.keyboard(' '));
    Then('the results heading reads "No matches:"', () => expect.element(resultsHeading('No matches:')).toBeVisible());
    And('no concept carries the ring', () => expect(ringedIds()).toEqual([]));
    And('Filter is disabled', () => expect.element(action('Filter')).toBeDisabled());
    When('I press Shift+Enter', () => userEvent.keyboard('{Shift>}{Enter}{/Shift}'));
    Then('the search text is unchanged and all seven concepts are still on the map', async () => {
      await expect.element(searchInput()).toHaveValue('bir ');
      expect(shownIds()).toHaveLength(7);
    });
  });

  Scenario('Slash opens Search and Escape returns focus to its handle', ({ Given, When, Then, And }) => {
    Given('the search panel is closed', () => expect.element(handle()).toHaveAttribute('aria-expanded', 'false'));
    When('I press the slash key on the map', () => userEvent.keyboard('/'));
    Then('the cursor is in the search box', () => expect.element(searchInput()).toHaveFocus());
    And('the box is still empty', () => expect(input().value).toBe(''));
    And('the map is not dimmed', () => expect.element(page.getByRole('button', { name: 'Close drawer' })).not.toBeInTheDocument());
    When('I press Escape', () => userEvent.keyboard('{Escape}'));
    Then('the search panel is still open but the box is not focused', async () => {
      await expect.element(handle()).toHaveAttribute('aria-expanded', 'true');
      await expect.element(searchInput()).not.toHaveFocus();
    });
    When('I press Escape again', () => userEvent.keyboard('{Escape}'));
    Then('the search panel is closed', () => expect.element(handle()).toHaveAttribute('aria-expanded', 'false'));
    And('the Search handle has focus', () => expect.element(handle()).toHaveFocus());
  });

  Scenario('The slash key is a character in the wiki', ({ Given, When, Then, And }) => {
    Given('the cursor is in the wiki of "Miles Davis"', async () => {
      // Arrows leave the card's top centre: click its left side.
      await getScreen().getByTestId('rf__node-miles').click({ position: { x: 12, y: 40 } });
      await expect.poll(openConceptId).toBe('miles');
      await expect.poll(wikiEditor).not.toBeNull();
      await getScreen().getByTestId('component-detail-panel').getByRole('textbox').click();
      await expect.poll(() => document.activeElement).toBe(wikiEditor());
    });
    When('I press the slash key', () => userEvent.keyboard('/'));
    Then('the wiki of "Miles Davis" contains a slash', () => expect.poll(() => wikiEditor().textContent).toContain('/'));
    And('the cursor is not in the search box', () => expect.element(handle()).toHaveAttribute('aria-expanded', 'false'));
  });
});
