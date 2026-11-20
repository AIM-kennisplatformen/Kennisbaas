import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { HelpButton } from '@/help/HelpButton';
import { HelpPage } from '@/help/HelpPage';

const feature = await loadFeature('./help-pages.feature');
let screen;
const TOPIC = '/help/advanced/copy-paste#copy-image';

function NavigationProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return <><output data-testid="help-address">{location.pathname}{location.search}{location.hash}</output>
    <button type="button" onClick={() => navigate(-1)}>Browser back</button></>;
}

async function renderPage(address = TOPIC) {
  screen = await render(<MemoryRouter initialEntries={[address]}><NavigationProbe />
    <Routes><Route path="/help/:tab?/:section?" element={<HelpPage />} /></Routes>
  </MemoryRouter>);
}

async function openModal() {
  screen = await render(<MemoryRouter><HelpButton /></MemoryRouter>);
  await screen.getByTestId('help-button').click();
  await screen.getByRole('tab', { name: 'Advanced', exact: true }).click();
}

function externalLink() { return screen.getByRole('link', { name: 'Open in new tab', exact: true }); }
function pdfLink() { return screen.getByRole('link', { name: 'Download complete manual (PDF)', exact: true }); }

function expectPdfLink() {
  expect(pdfLink().element().getAttribute('href')).toBe('/help/kennisbaas-manual.pdf');
  expect(pdfLink().element().hasAttribute('download')).toBe(true);
}

function expectPictureTopic() {
  expect(screen.getByRole('heading', { name: 'Advanced', exact: true }).element()).toBeVisible();
  const topic = screen.getByTestId('help-row-copy-image').element();
  expect(topic.textContent).toContain('wiki articles');
  expect(topic.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
  expect(topic.getBoundingClientRect().top).toBeLessThan(window.innerHeight);
}

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(async () => { await cleanup(); });

  Scenario('Open a link to an individual help topic', ({ Given, Then, And }) => {
    Given('I open the help page for the picture clipboard topic', () => renderPage());
    Then('the Advanced manual and picture clipboard topic are readable', expectPictureTopic);
    And('that topic offers its own permanent link', () => {
      const link = screen.getByTestId('help-row-copy-image').getByRole('link', { name: 'Paste into another application', exact: true });
      expect(link.element().getAttribute('href')).toBe(TOPIC);
    });
    And('I can download the complete manual', expectPdfLink);
  });

  Scenario('Follow help topics and return with browser history', ({ Given, When, Then }) => {
    Given('I open the help page for the picture clipboard topic', () => renderPage());
    When('I follow the screen section in Basics', async () => {
      const browse = screen.getByRole('button', { name: 'Browse the manual' }).element();
      if (browse.getClientRects().length) await screen.getByRole('button', { name: 'Browse the manual' }).click();
      await screen.getByRole('navigation', { name: 'Help topics' }).getByRole('link', { name: 'Basics', exact: true }).click();
      await expect.poll(() => screen.getByTestId('help-address').element().textContent).toBe('/help/basics');
      if (browse.getClientRects().length) await screen.getByRole('button', { name: 'Browse the manual' }).click();
      await screen.getByRole('navigation', { name: 'Help topics' }).getByRole('link', { name: 'The screen', exact: true }).click();
    });
    Then('the screen section has its own web address', async () => {
      await expect.poll(() => screen.getByTestId('help-address').element().textContent).toBe('/help/basics/screen');
      expect(screen.getByTestId('help-row-screen-map').element()).toBeVisible();
    });
    When('I go back', async () => {
      await screen.getByRole('button', { name: 'Browser back' }).click();
      await expect.poll(() => screen.getByTestId('help-address').element().textContent).toBe('/help/basics');
      await screen.getByRole('button', { name: 'Browser back' }).click();
    });
    Then('I return to the picture clipboard topic', async () => {
      await expect.poll(() => screen.getByTestId('help-address').element().textContent).toBe(TOPIC);
      expectPictureTopic();
    });
  });

  Scenario("Open the modal's current reading position separately", ({ Given, When, Then, And }) => {
    Given('the manual modal is open on Advanced', openModal);
    When('I scroll to the picture clipboard topic', async () => {
      screen.getByTestId('help-row-copy-image').element().scrollIntoView({ block: 'start' });
      await expect.poll(() => externalLink().element().getAttribute('href')).toBe(TOPIC);
    });
    Then('Open in new tab points to that topic', () => {
      expect(externalLink().element().getAttribute('href')).toBe(TOPIC);
      expect(externalLink().element().getAttribute('target')).toBe('_blank');
      expect(externalLink().element().getAttribute('rel')).toContain('noopener');
    });
    And('the modal offers the complete manual PDF', expectPdfLink);
    When('I select the already active Advanced tab', async () => {
      await screen.getByRole('tab', { name: 'Advanced', exact: true }).click();
    });
    Then('Open in new tab still points to the visible topic', () => {
      expect(externalLink().element().getAttribute('href')).toBe(TOPIC);
    });
  });

  Scenario('Keep a manual search when opening a separate page', ({ Given, When, Then }) => {
    let address;
    Given('the manual modal is open on Advanced', openModal);
    When('I search the manual for wiki', async () => { await screen.getByRole('searchbox', { name: 'Search the manual' }).fill('wiki'); });
    Then('Open in new tab preserves the search', () => {
      address = externalLink().element().getAttribute('href');
      expect(address).toBe('/help/advanced?q=wiki');
    });
    When('I open that help search page', async () => { await cleanup(); await renderPage(address); });
    Then('the search and its results are preserved', () => {
      expect(screen.getByRole('searchbox', { name: 'Search the manual' }).element()).toHaveValue('wiki');
      expect(screen.getByTestId('help-search-results').element().textContent).toContain('matches');
      expect(screen.getByTestId('help-search-results').getByRole('link', { name: 'The panel', exact: true }).element().getAttribute('href')).toBe('/help/basics/screen#screen-panel');
    });
  });

  Scenario('Keep typing a search on the help page', ({ Given, When, Then }) => {
    Given('I open the Basics help page', () => renderPage('/help/basics'));
    When('I type wiki into the help search', async () => {
      await screen.getByRole('searchbox', { name: 'Search the manual' }).click();
      await userEvent.keyboard('wiki');
    });
    Then('the complete search is entered without losing focus', async () => {
      await expect.element(screen.getByRole('searchbox', { name: 'Search the manual' })).toHaveValue('wiki');
      expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Search the manual' }).element());
      expect(screen.getByTestId('help-address').element().textContent).toBe('/help/basics?q=wiki');
    });
  });

  Scenario('Recover from an unknown help address', ({ Given, Then, And }) => {
    Given('I open an unknown manual section', () => renderPage('/help/basics/not-a-topic'));
    Then('the help page explains that the topic was not found', () => {
      expect(screen.getByRole('heading', { name: 'Help topic not found', exact: true }).element()).toBeVisible();
    });
    And('I can return to the manual without entering the editor', async () => {
      await screen.getByRole('link', { name: 'Return to the manual', exact: true }).click();
      await expect.poll(() => screen.getByTestId('help-address').element().textContent).toBe('/help/basics');
      expect(screen.getByTestId('help-row-screen-map').element()).toBeVisible();
    });
  });
});
