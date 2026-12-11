import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react/pure';

import {
  getScreen, idsOf, listRows, openMap, ringedIds, searchInput, selectedIds, sorted,
} from '../search-map';

const feature = await loadFeature('./search-box.feature');

const namesIn = (text) => [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
const input = () => searchInput().element();
const draftChips = () => [...document.querySelectorAll('[data-testid="draft-chip"]')].map((chip) => chip.textContent.trim());
const statusText = () => document.querySelector('[data-testid="search-status"]')?.textContent.trim() ?? null;
const openConceptId = () => getScreen().getByTestId('component-detail-panel').element().getAttribute('data-node-id');
const wikiEditor = () => document.querySelector('[data-testid="component-detail-panel"] [contenteditable="true"]');

async function putCursorInBox() {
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

  Scenario('Putting the cursor in the box offers the keys', ({ When, Then }) => {
    When('I put the cursor in the search box', putCursorInBox);
    Then('the list offers the keys "type", "is" and "has" before the fields of the schema', async () => {
      await expect.poll(() => listRows().length).toBeGreaterThan(3);
      const rows = listRows();
      expect(rows.every((row) => row.kind === 'key')).toBe(true);
      expect(rows.slice(0, 3).map((row) => row.title)).toEqual(['type', 'is', 'has']);
      expect(rows.slice(3).map((row) => row.title)).toEqual(expect.arrayContaining(['birth_year', 'formed_year', 'release_year']));
    });
  });

  Scenario('A key and a colon offer the values of that field with their counts', ({ When, Then }) => {
    When('I type "birth_year:" in the search box', () => typeInBox('birth_year:'));
    Then('the list offers the values "1926" with 2, "1965" with 1 and the ranges "1920..1929" with 2 and "1960..1969" with 1', async () => {
      await expect.poll(() => listRows().map(({ title, count }) => `${title} ${count}`))
        .toEqual(['1926 2', '1965 1', '1920..1929 2', '1960..1969 1']);
    });
  });

  Scenario('A value is found without naming its field', ({ When, Then }) => {
    When('I type "1926" in the search box', () => typeInBox('1926'));
    Then('the list offers "birth_year 1926" under "Found as a value" with 2', async () => {
      await expect.poll(() => listRows().filter((row) => row.group === 'Found as a value')
        .map(({ title, count }) => `${title} ${count}`)).toContain('birth_year 1926 2');
    });
    When('I choose "birth_year 1926" in the list', () => choose('I choose "birth_year 1926" in the list'));
    Then('the draft holds the chip "birth_year 1926"', draftHolds('the draft holds the chip "birth_year 1926"'));
  });

  Scenario('A key typed in another spelling names the same field', ({ When, Then }) => {
    When('I type "birth-year:1926 " in the search box', () => typeInBox('birth-year:1926 '));
    Then('the draft holds the chip "birth_year 1926"', draftHolds('the draft holds the chip "birth_year 1926"'));
  });

  Scenario('Words before a colon join into a key with a space', ({ When, Then, And }) => {
    When('I type "miles birth year:1926 " in the search box', () => typeInBox('miles birth year:1926 '));
    Then('the draft holds the chip "birth_year 1926"', draftHolds('the draft holds the chip "birth_year 1926"'));
    And('the box still holds the word "miles"', () => expect.poll(() => input().value.trim()).toBe('miles'));
  });

  Scenario('A short key stands for every field it is a word of', ({ When, Then, And }) => {
    When('I type "year:1926 " in the search box', () => typeInBox('year:1926 '));
    Then('the draft holds the chip "year (5 fields) 1926"', draftHolds('the draft holds the chip "year (5 fields) 1926"'));
    And('the concepts "Miles Davis" and "John Coltrane" carry the ring', carryRing('the concepts "Miles Davis" and "John Coltrane" carry the ring'));
  });

  Scenario('Typing rings the matches and selects nothing', ({ When, Then, And }) => {
    When('I type "miles" in the search box', () => typeInBox('miles'));
    Then('the concept "Miles Davis" carries the ring and no other concept does', carryRing('the concept "Miles Davis" carries the ring and no other concept does'));
    And('the box says "1 match"', () => expect.poll(statusText).toBe('1 match'));
    And('no concept is selected', () => expect(selectedIds()).toEqual([]));
  });

  Scenario('Enter selects the matches and Backspace then edits the text', ({ When, Then, And }) => {
    When('I type "birth_year:1926" in the search box', () => typeInBox('birth_year:1926'));
    And('I press Enter', () => userEvent.keyboard('{Enter}'));
    Then('the concepts "Miles Davis" and "John Coltrane" are selected', areSelected('the concepts "Miles Davis" and "John Coltrane" are selected'));
    And('the cursor is still in the search box', () => expect.element(searchInput()).toHaveFocus());
    When('I press Backspace', () => userEvent.keyboard('{Backspace}'));
    Then('the box holds "birth_year:192"', () => expect.poll(() => input().value).toBe('birth_year:192'));
    And('the concepts "Miles Davis" and "John Coltrane" are still selected', areSelected('the concepts "Miles Davis" and "John Coltrane" are still selected'));
  });

  Scenario('A concept in the list is opened', ({ When, Then, And }) => {
    When('I type "coltrane" in the search box', () => typeInBox('coltrane'));
    And('I choose "John Coltrane" in the list', () => choose('I choose "John Coltrane" in the list'));
    Then('the concept "John Coltrane" is open', () => expect.poll(openConceptId).toBe('trane'));
    And('the search box is empty', () => {
      expect(input().value).toBe('');
      expect(draftChips()).toEqual([]);
    });
  });

  Scenario('A search without a match says so once the word is finished', ({ When, Then, And }) => {
    When('I type "bir" in the search box', () => typeInBox('bir'));
    Then('the box does not say "No concept matches" yet', async () => {
      await expect.poll(statusText).toBe('');
      expect(ringedIds()).toEqual([]);
    });
    When('I type a space', () => userEvent.keyboard(' '));
    Then('the box says "No concept matches"', () => expect.poll(statusText).toBe('No concept matches'));
    And('no concept carries the ring', () => expect(ringedIds()).toEqual([]));
  });

  Scenario('The slash key puts the cursor in the box from the map', ({ When, Then, And }) => {
    When('I press the slash key on the map', () => userEvent.keyboard('/'));
    Then('the cursor is in the search box', () => expect.element(searchInput()).toHaveFocus());
    And('the box is still empty', () => expect(input().value).toBe(''));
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
    And('the cursor is not in the search box', () => expect(document.activeElement).not.toBe(input()));
  });
});
