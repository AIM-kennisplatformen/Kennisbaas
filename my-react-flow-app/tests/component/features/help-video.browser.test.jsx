import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { mswWorker } from '../msw-worker';
import { expect } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { HelpButton } from '@/help/HelpButton';
import { HelpPage } from '@/help/HelpPage';
import { WelcomeVideo } from '@/help/HelpVideo';

const feature = await loadFeature('./help-video.feature');

describeFeature(feature, ({ Scenario, AfterEachScenario }) => {
  AfterEachScenario(cleanup);
  function offerVideos() {
    mswWorker.use(
      http.get('/help-media/index.json', () => HttpResponse.json({
        select: { version: 'demo', seconds: 18, nl: 'Sleep.', en: 'Drag a box.' },
        'move-together': { version: 'demo', seconds: 18, nl: 'Samen verplaatsen' },
        undo: { version: 'demo', seconds: 18, draft: true, nl: 'Ongedaan maken', en: 'Undo' },
        'screen-map': { version: 'demo', seconds: 45, nl: 'Welkom.', en: 'Welcome.' },
      })),
      http.get('/help-media/:topic/demo/:file', () => new HttpResponse(null, { status: 404 })),
    );
  }

  Scenario('Play all published videos in manual order from any help topic', ({ Given, When, Then }) => {
    let screen, dialog, player;
    Given('I open the public help page on a single topic', async () => {
      offerVideos();
      screen = await render(<MemoryRouter initialEntries={['/help/advanced/selection']}>
        <Routes><Route path="/help/:tab/:section" element={<HelpPage />} /></Routes>
      </MemoryRouter>);
      await expect.element(screen.getByRole('button', { name: /Play all.*1:03/ })).toBeVisible();
      expect(document.querySelector('video')).toBeNull();
    });
    When('I choose Play all', () => screen.getByRole('button', { name: /Play all/ }).click());
    Then('the introduction starts first and only published topics are listed', () => {
      dialog = screen.getByRole('dialog');
      player = dialog.element().querySelector('video');
      expect(player.autoplay).toBe(true);
      expect(player.src).toContain('/screen-map/demo/nl.mp4');
      expect(dialog.element().querySelectorAll('option')).toHaveLength(2);
    });
    When('I choose English and the introduction ends', async () => {
      await dialog.getByRole('button', { name: 'English' }).click();
      expect(player.src).toContain('/screen-map/demo/en.mp4');
      player.dispatchEvent(new Event('ended'));
    });
    Then('the same player continues in English with the next topic and its captions', async () => {
      await expect.poll(() => player.src).toContain('/select/demo/en.mp4');
      expect(player.isConnected).toBe(true);
      expect(player.querySelector('track').src).toContain('/select/demo/en.vtt');
      await dialog.getByText('Transcript', { exact: true }).click();
      await expect.element(dialog.getByText('Drag a box.', { exact: true })).toBeVisible();
    });
    When('the final video ends', () => player.dispatchEvent(new Event('ended')));
    Then('playback stays at the last topic and I can close the player', async () => {
      expect(dialog.element().querySelector('select').selectedIndex).toBe(1);
      await userEvent.keyboard('{Escape}');
      await expect.element(dialog).not.toBeInTheDocument();
      expect(player.isConnected).toBe(false);
    });
  });

  Scenario('Watch the introduction once and find it again in Help', ({ Given, When, Then }) => {
    let screen;
    const enter = async (accountId) => {
      await cleanup();
      offerVideos();
      screen = await render(<><WelcomeVideo accountId={accountId} /><HelpButton /></>);
    };
    Given('I open the editor for the first time', async () => {
      await enter('alice');
      await expect.element(screen.getByRole('dialog')).toBeVisible();
    });
    Then('I see a Dutch preview without playback', () => {
      const dialog = screen.getByRole('dialog', { name: 'Welkom bij Kennisbaas' });
      expect(dialog.element().querySelector('video')).toBeNull();
      expect(dialog.element().querySelector('img').src).toContain('/screen-map/demo/nl.jpg');
    });
    When('I choose English and start the introduction', async () => {
      await screen.getByRole('button', { name: 'English' }).click();
      await screen.getByRole('button', { name: /Watch introduction/ }).click();
    });
    Then('the English welcome video has captions', () => {
      const video = screen.getByRole('dialog').element().querySelector('video');
      expect(video.src).toContain('/screen-map/demo/en.mp4');
      expect(video.querySelector('track').srclang).toBe('en');
    });
    When('I dismiss the welcome window and reopen the editor', async () => {
      await userEvent.keyboard('{Escape}');
      await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
      await enter('alice');
    });
    Then('I can replay the introduction from Help without another welcome window', async () => {
      await screen.getByTestId('help-button').click();
      const row = screen.getByTestId('help-row-screen-map');
      await row.getByRole('button', { name: /Watch video.*0:45/ }).click();
      expect(row.element().querySelector('video').src).toContain('/screen-map/demo/nl.mp4');
    });
    When('another account opens the editor in this browser', () => enter('bob'));
    Then('that account can choose to watch later', async () => {
      await screen.getByRole('button', { name: 'Later bekijken' }).click();
      await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
    });
  });

  Scenario('Use the keyboard to watch a topic in another language', ({ Given, When, Then }) => {
    let row, toggle, dutch;
    Given('I am reading the selection topic with a video available', async () => {
      offerVideos();
      const screen = await render(<HelpButton />);
      await screen.getByTestId('help-button').click();
      await screen.getByRole('tab', { name: 'Advanced', exact: true }).click();
      row = screen.getByTestId('help-row-select');
      toggle = row.getByRole('button', { name: /Watch video.*0:18/ });
      await expect.element(toggle).toBeVisible();
    });
    Then('the topic loads no video before I open it', () => expect(row.element().querySelector('video')).toBeNull());
    When('I open the video with Enter', async () => {
      toggle.element().focus();
      await userEvent.keyboard('{Enter}');
    });
    Then('the Dutch clip offers controls and captions without autoplay', () => {
      dutch = row.element().querySelector('video');
      expect(dutch.src).toContain('/help-media/select/demo/nl.mp4');
      expect(dutch.controls).toBe(true);
      expect(dutch.preload).toBe('none');
      expect(dutch.poster).toContain('/help-media/select/demo/nl.jpg');
      expect(row.element()).toHaveTextContent('AI-generated voice');
      expect(dutch.autoplay).toBe(false);
      expect(dutch.querySelector('track').srclang).toBe('nl');
    });
    When('I switch to English', () => row.getByRole('button', { name: 'English' }).click());
    Then('the English clip replaces the Dutch one', () => {
      expect(dutch.isConnected).toBe(false);
      expect(row.element().querySelector('video').src).toContain('/en.mp4');
      expect(row.element().querySelector('track').srclang).toBe('en');
    });
    When('the video cannot load', () => row.element().querySelector('video').dispatchEvent(new Event('error')));
    Then('the English instructions and the original figure remain available', async () => {
      await expect.element(row.getByRole('status')).toHaveTextContent('Video unavailable');
      await row.getByText('Transcript', { exact: true }).click();
      await expect.element(row.getByText('Drag a box.')).toBeVisible();
      expect(row.element().querySelector('dd svg')).toBeVisible();
    });
    When('I close the player with the keyboard', async () => {
      row.getByRole('button', { name: /Close video/ }).element().focus();
      await userEvent.keyboard(' ');
    });
    Then('the topic contains no player', () => expect(row.element().querySelector('video')).toBeNull());
  });
});
