import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { expect, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { FloatingButtonBar } from '@/components/FloatingButtonBar';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { CURRENT_VERSION, OPEN_RELEASES, RELEASES } from '@/help/releases';
import { SEEN_RELEASE_STORAGE_KEY } from '@/help/seenRelease';
import { GraphWorkspace } from '../renderers/render-graph-workspace';

const feature = await loadFeature('./help-manual.feature');
let keysThatEscapedTheManual = [];
let stopRecording = () => {};
const DEFAULT_VIEWPORT = { width: window.innerWidth, height: window.innerHeight };
let screen;

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location-search">{location.search}</output>;
}

// The real FloatingButtonBar is what App.jsx mounts; rendering it proves the
// manual is reachable from the editor without App.jsx knowing about it.
function EditorChrome({ entries = ['/kb/music'], children = null }) {
  return (
    <MemoryRouter initialEntries={entries}>
      <LocationProbe />
      {children}
      <FloatingButtonBar dispatch={() => {}} />
    </MemoryRouter>
  );
}

async function renderChrome(props = {}) {
  screen = await render(<EditorChrome {...props} />);
  await expect.element(screen.getByTestId('help-button')).toBeVisible();
}

function manual() {
  return screen.getByRole('dialog', { name: 'How Kennisbaas works' });
}

async function expectManualOn(label) {
  await expect.element(manual()).toBeVisible();
  await expect.element(manual().getByRole('tab', { name: new RegExp(`^${label}`) })).toHaveAttribute('aria-selected', 'true');
}

async function expectManualClosed() {
  await expect.poll(() => document.querySelector('[data-testid="help-manual"]')).toBeNull();
}

async function openWithButton() {
  await screen.getByTestId('help-button').click();
  await expect.element(manual()).toBeVisible();
}

async function openOnReleases() {
  await openWithButton();
  await manual().getByRole('tab', { name: /^Releases/ }).click();
  await expectManualOn('Releases');
}

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(async () => {
    stopRecording();
    stopRecording = () => {};
    keysThatEscapedTheManual = [];
    vi.restoreAllMocks();
    await cleanup();
    window.localStorage.removeItem(SEEN_RELEASE_STORAGE_KEY);
    await page.viewport(DEFAULT_VIEWPORT.width, DEFAULT_VIEWPORT.height);
  });

  Scenario('The editor hides the Clean-up layout button', ({ Given, Then }) => {
    Given('the editor\'s floating buttons are on screen', () => renderChrome());
    Then('Clean-up layout is absent while Fit Map and help remain available', async () => {
      expect(document.querySelector('[data-testid="cleanup-layout-button"]')).toBeNull();
      await expect.element(screen.getByRole('button', { name: 'Fit Map', exact: true })).toBeVisible();
      await expect.element(screen.getByTestId('help-button')).toBeVisible();
    });
  });

  Scenario('The help button opens the manual on Basics', ({ Given, When, Then, And }) => {
    Given('the editor\'s floating buttons are on screen', () => renderChrome());
    When('I click the help button', () => screen.getByTestId('help-button').click());
    Then('the manual is open on the "Basics" tab', () => expectManualOn('Basics'));
    And('its drawings are large enough to read', () => {
      const drawing = manual().element().querySelector('[data-figure]');
      expect(drawing).not.toBeNull();
      // 264 px wide (twice the drawing), or as wide as the column allows.
      // Layout widths: the dialog's opening zoom must not count.
      const width = parseFloat(getComputedStyle(drawing).width);
      const room = parseFloat(getComputedStyle(drawing.parentElement).width);
      expect(width).toBeGreaterThanOrEqual(Math.min(264, room) - 1);
      expect(width).toBeGreaterThan(132);
    });
  });

  Scenario('Pressing ? on the map opens the manual', ({ Given, When, Then }) => {
    Given('the editor\'s floating buttons are on screen', () => renderChrome());
    When('I press "?" with nothing focused', async () => {
      document.activeElement?.blur?.();
      await userEvent.keyboard('?');
    });
    Then('the manual is open on the "Basics" tab', () => expectManualOn('Basics'));
  });

  Scenario('Pressing ? while typing types a question mark', ({ Given, And, When, Then }) => {
    Given('the editor\'s floating buttons are on screen', () => renderChrome({ children: <input aria-label="Notes" /> }));
    And('a text field has focus', () => screen.getByLabelText('Notes').click());
    When('I type "?"', () => userEvent.keyboard('?'));
    Then('the text field contains "?"', () => expect.element(screen.getByLabelText('Notes')).toHaveValue('?'));
    And('the manual is closed', expectManualClosed);
  });

  Scenario('Pressing ? does nothing while another dialog is open', ({ Given, And, When, Then }) => {
    Given('the editor\'s floating buttons are on screen', () => renderChrome({
      children: (
        <Dialog open>
          <DialogContent>
            <DialogTitle>Delete concept?</DialogTitle>
            <DialogDescription>Another dialog</DialogDescription>
            <button type="button">Inside</button>
          </DialogContent>
        </Dialog>
      ),
    }));
    And('another dialog is open', () => expect.element(screen.getByRole('dialog', { name: 'Delete concept?' })).toBeVisible());
    When('I press "?" inside that dialog', async () => {
      screen.getByRole('button', { name: 'Inside' }).element().focus();
      await userEvent.keyboard('?');
    });
    Then('the manual is closed', expectManualClosed);
  });

  Scenario('Escape closes the manual and returns focus to the help button', ({ Given, And, When, Then }) => {
    Given('the editor\'s floating buttons are on screen', () => renderChrome());
    And('I opened the manual with the help button', openWithButton);
    When('I press Escape', () => userEvent.keyboard('{Escape}'));
    Then('the manual is closed', expectManualClosed);
    And('the help button has focus', () => expect.element(screen.getByTestId('help-button')).toHaveFocus());
  });

  Scenario('A manual opened with ? returns focus to where it was', ({ Given, And, When, Then }) => {
    Given('the editor\'s floating buttons are on screen', () => renderChrome({ children: <button type="button">Elsewhere</button> }));
    And('a button elsewhere on the page has focus', () => screen.getByRole('button', { name: 'Elsewhere' }).element().focus());
    When('I press "?"', async () => {
      await userEvent.keyboard('?');
      await expect.element(manual()).toBeVisible();
    });
    And('I press Escape', async () => {
      await userEvent.keyboard('{Escape}');
      await expectManualClosed();
    });
    Then('that button has focus again', () => expect.element(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus());
  });

  Scenario('Arrow keys move between tabs and the Releases tab shows the version', ({ Given, And, When, Then }) => {
    Given('the editor\'s floating buttons are on screen', () => renderChrome());
    And('I opened the manual with the help button', openWithButton);
    When('I move to the last tab with the arrow keys', async () => {
      manual().getByRole('tab', { name: 'Basics' }).element().focus();
      await userEvent.keyboard('{ArrowLeft}');
    });
    Then('the "Releases" tab is selected', async () => {
      await expectManualOn('Releases');
      await expect.element(manual().getByRole('tab', { name: /^Releases/ })).toHaveFocus();
    });
    And('the Releases tab shows the current version', () => (
      expect.element(manual().getByRole('tab', { name: /^Releases/ })).toHaveTextContent(`Releases ${CURRENT_VERSION}`)
    ));
  });

  Scenario('The two newest releases are open and earlier releases are folded', ({ Given, And, Then }) => {
    Given('the editor\'s floating buttons are on screen', () => renderChrome());
    And('I opened the manual on the Releases tab', openOnReleases);
    Then('the two newest releases are visible', async () => {
      expect(OPEN_RELEASES).toBe(2);
      for (const release of RELEASES.slice(0, OPEN_RELEASES)) {
        await expect.element(screen.getByTestId(`help-release-${release.version}`)).toBeVisible();
      }
    });
    And('the earlier releases are folded under "Earlier releases"', async () => {
      const earlier = screen.getByTestId('help-earlier-releases');
      const oldest = RELEASES.at(-1).version;
      const newestFolded = RELEASES[OPEN_RELEASES].version;
      await expect.element(earlier).not.toHaveAttribute('open');
      const summary = earlier.element().querySelector('summary');
      expect(summary.textContent.trim()).toMatch(new RegExp(`^Earlier releases[\\s,·]+${oldest.replace('.', '\\.')} to ${newestFolded.replace('.', '\\.')}$`));
      await expect.element(screen.getByTestId(`help-release-${newestFolded}`)).not.toBeVisible();
    });
  });

  Scenario('An unseen release shows a dot until the Releases tab has been opened', ({ Given, And, Then, When }) => {
    Given('this browser has not seen the current release', () => {
      window.localStorage.removeItem(SEEN_RELEASE_STORAGE_KEY);
    });
    And('the editor\'s floating buttons are on screen', () => renderChrome());
    Then('the help button shows a new-release dot', async () => {
      await expect.element(screen.getByTestId('help-new-release-dot')).toBeInTheDocument();
      await expect.element(screen.getByTestId('help-button')).toHaveAccessibleName(`Help and manual, new release ${CURRENT_VERSION}`);
    });
    When('I open the manual on the Releases tab', openOnReleases);
    And('I close the manual', async () => {
      await userEvent.keyboard('{Escape}');
      await expectManualClosed();
    });
    Then('the help button shows no new-release dot', async () => {
      await expect.element(screen.getByTestId('help-new-release-dot')).not.toBeInTheDocument();
      await expect.element(screen.getByTestId('help-button')).toHaveAccessibleName('Help and manual');
    });
    And('the dot stays gone after the editor is opened again', async () => {
      await cleanup();
      await renderChrome();
      await expect.element(screen.getByTestId('help-new-release-dot')).not.toBeInTheDocument();
      expect(window.localStorage.getItem(SEEN_RELEASE_STORAGE_KEY)).toBe(CURRENT_VERSION);
    });
  });

  Scenario('Search finds rows from any tab and the first Escape clears it', ({ Given, And, When, Then }) => {
    Given('the editor\'s floating buttons are on screen', () => renderChrome());
    And('I opened the manual with the help button', openWithButton);
    When('I search the manual for "flip"', () => manual().getByRole('searchbox', { name: 'Search the manual' }).fill('flip'));
    Then('the results include "Direction" from "Basics"', async () => {
      const results = screen.getByTestId('help-search-results');
      await expect.element(results.getByText('Direction', { exact: true })).toBeVisible();
      const crumb = results.getByTestId('help-result-crumb').first().element();
      expect(crumb.textContent).toBe('Basics, Relations');
    });
    And('no tab looks selected while the results show', () => {
      for (const tab of manual().getByRole('tab').elements()) {
        expect(tab.getAttribute('aria-selected'), tab.textContent).toBe('false');
      }
    });
    When('I press Escape', () => userEvent.keyboard('{Escape}'));
    Then('the search is empty and the manual is still open', async () => {
      await expect.element(manual().getByRole('searchbox', { name: 'Search the manual' })).toHaveValue('');
      await expect.element(manual()).toBeVisible();
    });
  });

  Scenario('A help address opens the manual on Releases', ({ Given, Then, And }) => {
    Given('the editor is opened at an address asking for the Releases help tab', () => (
      renderChrome({ entries: ['/kb/music?help=releases'] })
    ));
    Then('the manual is open on the "Releases" tab', () => expectManualOn('Releases'));
    And('the address no longer asks for help', async () => {
      const probe = screen.getByTestId('location-search').element();
      await expect.poll(() => probe.textContent).toBe('');
    });
  });

  Scenario('Keys pressed inside the manual never act on the map', ({ Given, And, When, Then }) => {
    Given('a concept is open on the map with another concept selected', async () => {
      screen = await render(
        <>
          <GraphWorkspace appKeyboard initialSelectedIds={['entity-b']} />
          <EditorChrome />
        </>,
      );
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-a');
      await expect.element(screen.getByTestId('rf__node-entity-b')).toHaveClass('selected');
    });
    And('the editor\'s floating buttons are on screen', () => expect.element(screen.getByTestId('help-button')).toBeVisible());
    And('I opened the manual with the help button', openWithButton);
    When('I press Backspace on a manual tab', async () => {
      const record = (event) => {
        if (event.target instanceof Element && event.target.closest('[data-testid="help-manual"]')) {
          keysThatEscapedTheManual.push(event.key);
        }
      };
      window.addEventListener('keydown', record);
      document.addEventListener('keydown', record);
      stopRecording = () => {
        window.removeEventListener('keydown', record);
        document.removeEventListener('keydown', record);
      };
      manual().getByRole('tab', { name: 'Basics' }).element().focus();
      await userEvent.keyboard('{Backspace}');
    });
    Then('nothing on the map is deleted', async () => {
      // Give a window listener every chance to delete the selected concept.
      await new Promise((resolve) => { setTimeout(resolve, 150); });
      await expect.element(screen.getByTestId('rf__node-entity-b')).toBeVisible();
      // This guards bubble-phase listeners on window and document (App.jsx's
      // Escape and Delete handlers, React Flow's key watchers). A capture-phase
      // listener runs before the manual sees the key and must guard itself.
      expect(keysThatEscapedTheManual).toEqual([]);
    });
    When('I press Escape', () => userEvent.keyboard('{Escape}'));
    Then('the manual is closed', expectManualClosed);
    And('the concept is still open and the other concept still selected', async () => {
      await expect.element(screen.getByTestId('component-detail-panel')).toHaveAttribute('data-node-id', 'entity-a');
      await expect.element(screen.getByTestId('rf__node-entity-b')).toHaveClass('selected');
    });
  });

  Scenario('The manual fits a phone screen', ({ Given, And, Then }) => {
    Given('the screen is as narrow as a phone', () => page.viewport(375, 740));
    And('the editor\'s floating buttons are on screen', () => renderChrome());
    And('I opened the manual with the help button', openWithButton);
    Then('the manual has no sideways scrolling', () => {
      const dialog = manual().element();
      const frame = dialog.getBoundingClientRect();
      expect(frame.left).toBeGreaterThanOrEqual(0);
      expect(frame.right).toBeLessThanOrEqual(window.innerWidth);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
      for (const element of [dialog, ...dialog.querySelectorAll('*')]) {
        const scrolls = element === dialog || ['auto', 'scroll'].includes(getComputedStyle(element).overflowX);
        const tabStrip = element.getAttribute('role') === 'tablist';
        if (scrolls && !tabStrip && element.scrollWidth > element.clientWidth + 1) {
          throw new Error(`Sideways scrolling in <${element.tagName.toLowerCase()}>`);
        }
        if (!element.closest('[role="tablist"]') && element.getBoundingClientRect().right > frame.right + 1) {
          throw new Error(`<${element.tagName.toLowerCase()}> sticks out of the manual`);
        }
      }
    });
    And('only its content scrolls, so the title and tabs stay in view', () => {
      const dialog = manual().element();
      expect(dialog.scrollHeight).toBeLessThanOrEqual(dialog.clientHeight + 1);
      const panel = document.getElementById('help-tabpanel').parentElement;
      expect(panel.scrollHeight).toBeGreaterThan(panel.clientHeight);
    });
    And('the tabs stay on one line and the introduction makes room', () => {
      const tabs = manual().getByRole('tab').elements();
      const middles = new Set(tabs.map((tab) => {
        const box = tab.getBoundingClientRect();
        return Math.round((box.top + box.bottom) / 2);
      }));
      expect(middles.size).toBe(1);
      const intro = manual().element().querySelector('[data-slot="dialog-description"]');
      expect(intro.getBoundingClientRect().height).toBeLessThanOrEqual(1);
    });
    And('each row puts its explanation under its name', () => {
      const row = screen.getByTestId('help-row-fit-map').element();
      const term = row.querySelector('dt').getBoundingClientRect();
      const body = row.querySelector('dd').getBoundingClientRect();
      expect(body.top).toBeGreaterThanOrEqual(term.bottom - 1);
    });
  });
  Scenario('Closing the manual does not leave a tooltip open', ({ Given, And, When, Then }) => {
    Given('the editor\'s floating buttons are on screen', () => renderChrome());
    And('I opened the manual with the help button', openWithButton);
    When('I close the manual with its close button', async () => {
      await screen.getByTestId('help-manual-close').click();
      await expectManualClosed();
    });
    Then('the help button has focus', () => expect.element(screen.getByTestId('help-button')).toHaveFocus());
    And('no tooltip is showing', async () => {
      await new Promise((resolve) => { setTimeout(resolve, 200); });
      expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull();
    });
    And('the next Escape reaches the editor', async () => {
      const seen = [];
      const listener = (event) => { if (event.key === 'Escape') seen.push(event.defaultPrevented); };
      window.addEventListener('keydown', listener);
      try {
        await userEvent.keyboard('{Escape}');
      } finally {
        window.removeEventListener('keydown', listener);
      }
      expect(seen).toEqual([false]);
    });
  });

  Scenario('After closing with Escape, Space on the map does not reopen the manual', ({ Given, When, And, Then }) => {
    Given('the editor\'s floating buttons are on screen', () => renderChrome());
    When('I press "?" with nothing focused', async () => {
      document.activeElement?.blur?.();
      await userEvent.keyboard('?');
      await expect.element(manual()).toBeVisible();
    });
    And('I press Escape', async () => {
      await userEvent.keyboard('{Escape}');
      await expectManualClosed();
    });
    Then('the help button does not have focus', async () => {
      await new Promise((resolve) => { setTimeout(resolve, 100); });
      expect(document.activeElement).not.toBe(screen.getByTestId('help-button').element());
    });
    When('I press Space', () => userEvent.keyboard(' '));
    Then('the manual is closed', async () => {
      await new Promise((resolve) => { setTimeout(resolve, 200); });
      expect(document.querySelector('[data-testid="help-manual"]')).toBeNull();
    });
  });

  Scenario('One Escape closes the manual while the close button shows its tooltip', ({ Given, And, When, Then }) => {
    Given('the editor\'s floating buttons are on screen', () => renderChrome());
    And('I opened the manual with the help button', openWithButton);
    When('I move to the close button with Tab', async () => {
      await expect.element(manual().getByRole('searchbox', { name: 'Search the manual' })).toHaveFocus();
      await userEvent.tab();
      await expect.element(screen.getByTestId('help-manual-close')).toHaveFocus();
    });
    Then('the close button\'s tooltip is showing', async () => {
      await expect.poll(() => document.querySelector('[data-slot="tooltip-content"]:not([data-state="closed"])')?.textContent ?? '').toContain('Close');
    });
    When('I press Escape', () => userEvent.keyboard('{Escape}'));
    Then('the manual is closed', expectManualClosed);
  });

  Scenario('Without storage there is no dot that could never be dismissed', ({ Given, And, Then, When }) => {
    Given('this browser cannot store anything', () => {
      window.localStorage.removeItem(SEEN_RELEASE_STORAGE_KEY);
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('Storage is full');
      });
    });
    And('the editor\'s floating buttons are on screen', () => renderChrome());
    Then('the help button shows no new-release dot', async () => {
      await expect.element(screen.getByTestId('help-new-release-dot')).not.toBeInTheDocument();
      await expect.element(screen.getByTestId('help-button')).toHaveAccessibleName('Help and manual');
    });
    When('I open the manual on the Releases tab', openOnReleases);
    Then('the Releases tab shows no new-release dot either', () => (
      expect.element(manual().getByRole('tab', { name: /^Releases/ })).not.toHaveTextContent('(new)')
    ));
  });

  Scenario('The number of search results is announced', ({ Given, And, Then, When }) => {
    Given('the editor\'s floating buttons are on screen', () => renderChrome());
    And('I opened the manual with the help button', openWithButton);
    Then('the manual has an empty live region for search results', async () => {
      const region = screen.getByTestId('help-search-status');
      await expect.element(region).toHaveAttribute('role', 'status');
      expect(region.element().textContent).toBe('');
    });
    When('I search the manual for "flip"', () => manual().getByRole('searchbox', { name: 'Search the manual' }).fill('flip'));
    Then('the live region says how many rows match', () => (
      expect.element(screen.getByTestId('help-search-status')).toHaveTextContent(/^\d+ match(es)?$/)
    ));
    And('no tab points at a panel that is not shown', () => {
      for (const tab of manual().getByRole('tab').elements()) {
        const controls = tab.getAttribute('aria-controls');
        if (controls) expect(document.getElementById(controls), controls).not.toBeNull();
      }
    });
  });

  // Overpass draws its middle dot off-centre in its advance box, so a typed "·"
  // hugs the next word whatever margins it gets. A drawn dot is its own ink box.
  Scenario('Separators in headings are drawn dots with even space on both sides', ({ Given, And, Then }) => {
    const separators = () => [
      ...screen.getByTestId(`help-release-${RELEASES[0].version}`).element().querySelectorAll('[data-help-sep]'),
    ];
    Given('the editor\'s floating buttons are on screen', () => renderChrome());
    And('I opened the manual on the Releases tab', openOnReleases);
    Then('every separator in the release headings is a drawn dot, not a font glyph', () => {
      const seps = separators();
      expect(seps).toHaveLength(2);
      for (const sep of seps) {
        expect(sep.textContent).toBe('');
        const box = sep.getBoundingClientRect();
        expect(box.width).toBeGreaterThan(0);
        expect(box.width).toBe(box.height);
      }
    });
    And('each separator has the same space on its left and its right', () => {
      for (const sep of separators()) {
        const style = getComputedStyle(sep);
        expect(parseFloat(style.marginLeft)).toBeGreaterThan(0);
        expect(style.marginLeft).toBe(style.marginRight);
      }
    });
  });
});
