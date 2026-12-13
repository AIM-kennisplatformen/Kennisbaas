import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { Provider as JotaiProvider, createStore } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import { expect, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react/pure';

import { KnowledgebaseTeamChooser } from '@/components/KnowledgebaseTeamChooser';
import { KnowledgebasesPage } from '@/pages/KnowledgebasesPage';
import { installComponentSession } from '../renderers/render-management-shell';
import { mswWorker } from '../msw-worker';

const feature = await loadFeature('./knowledgebase-file-transfer.feature');

const ADMIN_ID = 'user-admin';
const MUSIC = { kb_id: 'kb-music', slug: 'jazz-archive', name: 'Jazz Archive', schema_name: 'music' };
const DEMAND = { kb_id: 'kb-demand', slug: 'demand-research', name: 'Demand Research', schema_name: 'demand' };
const CREATED = { kb_id: 'kb-field', slug: 'field-notes', name: 'Field notes', schema_name: 'field_research' };
const RECEIPT = { kb_id: 'kb-music', data_epoch: 'epoch-1', accepted_sequence: 42, room_generation: 'gen-7' };
const FILE_TEXT = 'format: kennisbaas.kb\nversion: 1\nschema: {}\ngraph: {}\n';
const POLL_MS = 40;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function previewBody(mode) {
  const withData = mode === 'schema_and_data';
  return {
    preview_id: 'preview-1',
    mode,
    schema_name: 'Field research',
    schema_revision: 'sha256:abc',
    catalogue: {
      base_concept_attributes: {},
      concept_types: {
        observation: {
          attributes: {
            sample_count: { type: 'integer', required: true },
            notes: { type: 'string', required: false, multiple: true },
          },
        },
        site: { attributes: {} },
      },
      arrow_types: {
        located_at: { roles: ['from', 'to'], attributes: { distance: { type: 'double', required: false } } },
      },
      subset_field: 'domain',
    },
    subset_values: ['Fieldwork', 'Lab'],
    counts: withData ? { concepts: 2, arrows: 1, wikis: 1 } : { concepts: 0, arrows: 0, wikis: 0 },
    skipped: withData ? { concepts: 0, arrows: 0, wikis: 0 } : { concepts: 2, arrows: 1, wikis: 0 },
    warnings: withData ? [] : [{
      code: 'graph_skipped', path: '/graph', message: '2 concept(s) and 1 arrow(s) in the file will not be imported.',
    }],
  };
}

const accepted = () => HttpResponse.json(
  { operation_id: 'op-1', status: 'queued', status_url: '/registry/knowledgebases/import-operations/op-1' },
  { status: 202 },
);
const provisioning = () => HttpResponse.json({ operation_id: 'op-1', status: 'provisioning' });
const readyStatus = () => HttpResponse.json({ operation_id: 'op-1', status: 'ready', knowledgebase: CREATED });

/**
 * One fake backend per test. Each behaviour receives the 1-based call number,
 * so a scenario can lose the first response, delay one, or change over time.
 */
function installBackend(behaviour = {}) {
  const calls = { loads: 0, previews: [], confirms: [], statuses: 0, exports: [] };
  const list = [MUSIC, DEMAND];
  installComponentSession({ userId: ADMIN_ID, isAdmin: true });
  // Vitest resets runtime handlers after each Gherkin step.
  mswWorker.resetHandlers(
    http.get('*/auth/me', () => HttpResponse.json({
      user_id: ADMIN_ID, email: 'admin@example.com', name: 'Admin', is_admin: true,
    })),
    http.get('*/schema/catalog', () => HttpResponse.json({
      schemas: [{ schema_name: 'demand', label: 'Demand' }, { schema_name: 'music', label: 'Music' }],
    })),
    http.get('*/registry/knowledgebases/my-access', () => {
      calls.loads += 1;
      return HttpResponse.json([{ team_id: 'team-a', team_name: 'Curators', admin_context: false, knowledgebases: [...list] }]);
    }),
    http.get('*/registry/knowledgebases', () => {
      calls.loads += 1;
      return HttpResponse.json([...list]);
    }),
    http.post('*/registry/knowledgebases/import-previews', async ({ request }) => {
      const url = new URL(request.url);
      const call = { name: url.searchParams.get('name'), mode: url.searchParams.get('mode'), body: await request.text() };
      calls.previews.push(call);
      return behaviour.preview ? behaviour.preview(calls.previews.length, call) : HttpResponse.json(previewBody(call.mode));
    }),
    http.post('*/registry/knowledgebases/import-previews/:previewId/confirm', async ({ params }) => {
      calls.confirms.push({ previewId: params.previewId });
      return behaviour.confirm ? behaviour.confirm(calls.confirms.length) : accepted();
    }),
    http.get('*/registry/knowledgebases/import-operations/:operationId', async () => {
      calls.statuses += 1;
      const response = behaviour.status ? await behaviour.status(calls.statuses) : provisioning();
      if (response.status === 200 && (await response.clone().json()).status === 'ready') list.push(CREATED);
      return response;
    }),
    http.post('*/registry/knowledgebases/:kbId/exports', async ({ params, request }) => {
      const call = { kbId: params.kbId, body: await request.json() };
      calls.exports.push(call);
      if (behaviour.exportFile) await behaviour.exportFile(calls.exports.length);
      return new HttpResponse('format: kennisbaas.kb\nversion: 1\n', {
        headers: {
          'Content-Type': 'application/yaml',
          'Content-Disposition': `attachment; filename="${params.kbId === MUSIC.kb_id ? MUSIC.slug : DEMAND.slug}.kb.yaml"`,
          'X-KB-Export-Warnings': JSON.stringify([{ code: 'link_unresolved', count: 2 }]),
          'Access-Control-Expose-Headers': 'Content-Disposition, X-KB-Export-Warnings',
        },
      });
    }),
  );
  return calls;
}

const downloads = [];

/** Observe real download bytes; every other anchor click stays real. */
function observeDownloads() {
  const blobs = new Map();
  const createObjectURL = URL.createObjectURL;
  const click = HTMLAnchorElement.prototype.click;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(function (blob) {
    const href = createObjectURL.call(this, blob);
    blobs.set(href, blob);
    return href;
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
    const blob = blobs.get(this.href);
    if (blob && /\.kb\.yaml$/.test(this.download)) {
      downloads.push({ blob, filename: this.download });
      return undefined;
    }
    return click.call(this);
  });
}

function pageUi(store, props = {}) {
  return (
    <JotaiProvider store={store}>
      <MemoryRouter>
        <KnowledgebasesPage
          session={{ userId: ADMIN_ID, isAdmin: true }}
          importPollIntervalMs={POLL_MS}
          {...props}
        />
      </MemoryRouter>
    </JotaiProvider>
  );
}

async function renderPage(props) {
  const store = createStore();
  const screen = await render(pageUi(store, props));
  await expect.element(screen.getByTestId(`kb-row-${MUSIC.slug}`)).toBeVisible();
  return { screen, store };
}

async function renderChooser() {
  const screen = await render(
    <JotaiProvider store={createStore()}>
      <MemoryRouter>
        <KnowledgebaseTeamChooser canCreate autoEnter={false} importPollIntervalMs={POLL_MS} />
      </MemoryRouter>
    </JotaiProvider>,
  );
  await expect.element(screen.getByTestId('kb-team-chooser-create-button')).toBeVisible();
  return screen;
}

async function openPageDialogOnFile(screen) {
  await screen.getByTestId('kb-create-button').click();
  await screen.getByTestId('kb-create-source-file').click();
  await expect.element(screen.getByTestId('kb-file-input')).toBeVisible();
}

async function openChooserFormOnFile(screen) {
  await screen.getByTestId('kb-team-chooser-create-button').click();
  await screen.getByTestId('kb-create-source-file').click();
  await expect.element(screen.getByTestId('kb-file-input')).toBeVisible();
}

async function nameAndChoose(screen, name = 'Field notes', text = FILE_TEXT) {
  await screen.getByTestId('kb-create-name-input').fill(name);
  const input = screen.getByTestId('kb-file-input').element();
  const transfer = new DataTransfer();
  transfer.items.add(new File([text], 'field.kb.yaml', { type: 'application/yaml' }));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function previewFile(screen) {
  await screen.getByTestId('kb-file-preview-button').click();
}

async function previewedOnPage(behaviour) {
  const calls = installBackend(behaviour);
  const { screen, store } = await renderPage();
  await openPageDialogOnFile(screen);
  await nameAndChoose(screen);
  await previewFile(screen);
  await expect.element(screen.getByTestId('kb-file-preview')).toBeVisible();
  return { calls, screen, store };
}

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(async () => {
    await cleanup();
    vi.restoreAllMocks();
    downloads.length = 0;
  });

  Scenario('Creating from a file defaults to schema only and shows what is skipped', ({ Given, When, Then, And }) => {
    let context;
    Given('an admin has chosen From .kb.yaml in the New knowledgebase dialog', async () => {
      const calls = installBackend();
      const { screen } = await renderPage();
      await screen.getByTestId('kb-create-button').click();
      // The built-in choice is unchanged and still the default.
      await expect.element(screen.getByTestId('kb-create-schema-select')).toBeVisible();
      await expect.element(screen.getByRole('radio', { name: 'Built-in schema', exact: true })).toBeChecked();
      await screen.getByRole('radio', { name: 'From .kb.yaml', exact: true }).click();
      context = { calls, screen };
    });
    When('they name the knowledgebase and choose a file with a schema and a graph', async () => {
      await expect.element(context.screen.getByTestId('kb-create-schema-select')).not.toBeInTheDocument();
      await nameAndChoose(context.screen);
      await previewFile(context.screen);
    });
    Then('Schema only is selected and the preview shows the schema name, types, fields and vocabulary', async () => {
      await expect.element(context.screen.getByRole('radio', { name: 'Schema only', exact: true })).toBeChecked();
      await expect.element(context.screen.getByRole('radio', { name: 'Schema and data', exact: true })).not.toBeChecked();
      const preview = context.screen.getByTestId('kb-file-preview');
      await expect.element(preview).toHaveTextContent('Field research');
      for (const text of ['observation', 'site', 'sample_count', 'notes', 'located_at', 'distance', 'Fieldwork', 'Lab']) {
        await expect.element(preview).toHaveTextContent(text);
      }
      await expect.element(context.screen.getByTestId('kb-file-preview-summary'))
        .toHaveTextContent('Creates an empty knowledgebase “Field notes” with this schema.');
    });
    And("the preview says the file's concepts and arrows will be skipped", async () => {
      await expect.element(context.screen.getByTestId('kb-file-preview-skipped'))
        .toHaveTextContent("The file's graph will be skipped: 2 concepts and 1 arrow.");
      // The server's duplicate warning is not repeated next to the skipped note.
      await expect.element(context.screen.getByTestId('kb-file-warnings')).not.toBeInTheDocument();
    });
    And('the file was uploaded unchanged with the typed name and the schema_only mode', () => {
      expect(context.calls.previews).toEqual([{ name: 'Field notes', mode: 'schema_only', body: FILE_TEXT }]);
      expect(context.calls.confirms).toEqual([]);
    });
  });

  Scenario('Schema and data is chosen explicitly and needs its own preview', ({ Given, When, Then }) => {
    let context;
    Given('an admin has previewed a combined file as schema only', async () => {
      context = await previewedOnPage();
    });
    When('they choose Schema and data', async () => {
      await context.screen.getByRole('radio', { name: 'Schema and data', exact: true }).click();
    });
    Then('the earlier preview is withdrawn and cannot be confirmed', async () => {
      await expect.element(context.screen.getByTestId('kb-file-preview')).not.toBeInTheDocument();
      await expect.element(context.screen.getByTestId('kb-file-confirm')).not.toBeInTheDocument();
      expect(context.calls.confirms).toEqual([]);
    });
    When('they preview the file again', async () => {
      await previewFile(context.screen);
    });
    Then('the preview shows the concept, arrow and wiki counts that will be created', async () => {
      await expect.element(context.screen.getByTestId('kb-file-preview-summary'))
        .toHaveTextContent('Creates “Field notes” with 2 concepts, 1 arrow and 1 wiki page.');
      await expect.element(context.screen.getByTestId('kb-file-preview-skipped')).not.toBeInTheDocument();
      expect(context.calls.previews.map(({ mode }) => mode)).toEqual(['schema_only', 'schema_and_data']);
    });
  });

  Scenario('A rejected file shows where it is wrong and offers no creation', ({ Given, When, Then }) => {
    let context;
    Given('a team chooser with the create form open on From .kb.yaml', async () => {
      const calls = installBackend({
        preview: () => HttpResponse.json({
          detail: {
            issues: [{
              code: 'unknown_field',
              path: '/graph/concepts/2/attributes/tempo',
              line: 14,
              column: 7,
              message: 'Unknown field tempo.',
            }],
            truncated: false,
          },
        }, { status: 422 }),
      });
      const screen = await renderChooser();
      await openChooserFormOnFile(screen);
      context = { calls, screen };
    });
    When('an admin previews a file the server rejects', async () => {
      await nameAndChoose(context.screen);
      await previewFile(context.screen);
    });
    Then('the problems are listed with their path and line and nothing can be confirmed', async () => {
      await expect.element(context.screen.getByTestId('kb-file-errors'))
        .toHaveTextContent('/graph/concepts/2/attributes/tempo (line 14, column 7): Unknown field tempo.');
      await expect.element(context.screen.getByTestId('kb-file-confirm')).not.toBeInTheDocument();
      expect(context.calls.confirms).toEqual([]);
    });
  });

  Scenario('A lost confirmation response is retried on the same preview until the knowledgebase is ready', ({ Given, When, Then, And }) => {
    let context;
    const job = { ready: false };
    Given('an admin has a valid preview and the first confirmation response is lost', async () => {
      context = await previewedOnPage({
        confirm: (n) => (n === 1 ? HttpResponse.error() : accepted()),
        status: () => (job.ready ? readyStatus() : provisioning()),
      });
    });
    When('they confirm creation', async () => {
      await context.screen.getByTestId('kb-file-confirm').click();
    });
    Then('they are told creation may not have started and can try again with the same preview', async () => {
      await expect.element(context.screen.getByTestId('kb-file-unconfirmed')).toHaveTextContent('may not have started');
      await expect.element(context.screen.getByTestId('kb-file-retry')).toBeVisible();
      expect(context.calls.confirms).toHaveLength(1);
      expect(context.calls.statuses).toBe(0);
    });
    When('they try again and the job is still provisioning', async () => {
      await context.screen.getByTestId('kb-file-retry').click();
      await expect.poll(() => context.calls.statuses).toBeGreaterThanOrEqual(2);
    });
    Then('the form shows progress and no ready message', async () => {
      await expect.element(context.screen.getByTestId('kb-file-status')).toHaveTextContent('Creating “Field notes”');
      await expect.element(context.screen.getByTestId('kb-import-ready')).not.toBeInTheDocument();
      await expect.element(context.screen.getByTestId(`kb-row-${CREATED.slug}`)).not.toBeInTheDocument();
    });
    When('the job becomes ready', () => {
      job.ready = true;
    });
    Then('the new knowledgebase is listed and announced once and polling stops', async () => {
      await expect.element(context.screen.getByTestId('kb-import-ready')).toHaveTextContent('“Field notes” is ready.');
      await expect.element(context.screen.getByTestId(`kb-row-${CREATED.slug}`)).toBeVisible();
      const polled = context.calls.statuses;
      const loaded = context.calls.loads;
      await sleep(POLL_MS * 5);
      expect(context.calls.statuses).toBe(polled);
      expect(context.calls.loads).toBe(loaded);
      expect(loaded).toBe(2);
    });
    And('both confirmations named the same preview', () => {
      expect(context.calls.confirms).toEqual([{ previewId: 'preview-1' }, { previewId: 'preview-1' }]);
      expect(context.calls.previews).toHaveLength(1);
    });
  });

  Scenario('A double click confirms once', ({ Given, When, Then }) => {
    let context;
    Given('a team chooser create form with a valid preview and a slow confirmation', async () => {
      const calls = installBackend({
        confirm: async () => {
          await sleep(200);
          return accepted();
        },
        status: () => readyStatus(),
      });
      const screen = await renderChooser();
      await openChooserFormOnFile(screen);
      await nameAndChoose(screen);
      await previewFile(screen);
      await expect.element(screen.getByTestId('kb-file-preview')).toBeVisible();
      context = { calls, screen };
    });
    When('an admin double-clicks Create knowledgebase', async () => {
      await context.screen.getByTestId('kb-file-confirm').dblClick();
    });
    Then('exactly one confirmation request is sent and the new option appears when ready', async () => {
      await expect.element(context.screen.getByTestId('kb-team-chooser-notice')).toHaveTextContent('“Field notes” is ready.');
      await expect.element(context.screen.getByTestId(`kb-team-option-team-a-${CREATED.slug}`)).toBeVisible();
      expect(context.calls.confirms).toHaveLength(1);
    });
  });

  Scenario('Closing the form during provisioning ignores a late status', ({ Given, When, Then }) => {
    let context;
    Given('an admin has confirmed creation and the job is still provisioning', async () => {
      context = await previewedOnPage({
        status: async (n) => {
          if (n === 1) return provisioning();
          await sleep(300);
          return readyStatus();
        },
      });
      await context.screen.getByTestId('kb-file-confirm').click();
      await expect.poll(() => context.calls.statuses).toBe(2);
    });
    When('they close the dialog while a slow status says ready', async () => {
      await context.screen.getByTestId('kb-file-close').click();
      await expect.element(context.screen.getByTestId('kb-create-dialog')).not.toBeInTheDocument();
    });
    Then('no ready message appears, the list is not reloaded and polling has stopped', async () => {
      const loaded = context.calls.loads;
      await sleep(600);
      expect(context.calls.statuses).toBe(2);
      expect(context.calls.loads).toBe(loaded);
      await expect.element(context.screen.getByTestId('kb-import-ready')).not.toBeInTheDocument();
    });
  });

  Scenario('A delayed preview is dropped when the account changes', ({ Given, When, Then }) => {
    let context;
    Given('an admin is waiting for a slow preview', async () => {
      const calls = installBackend({
        preview: async (_n, call) => {
          await sleep(300);
          return HttpResponse.json(previewBody(call.mode));
        },
      });
      const { screen, store } = await renderPage();
      await openPageDialogOnFile(screen);
      await nameAndChoose(screen);
      await previewFile(screen);
      await expect.poll(() => calls.previews.length).toBe(1);
      context = { calls, screen, store };
    });
    When('the signed-in account changes before it arrives', async () => {
      await context.screen.rerender(pageUi(context.store, { session: { userId: 'user-other', isAdmin: true } }));
    });
    Then('the late preview is not shown to the new account', async () => {
      await sleep(600);
      await expect.element(context.screen.getByTestId('kb-file-preview')).not.toBeInTheDocument();
      await expect.element(context.screen.getByTestId('kb-file-confirm')).not.toBeInTheDocument();
      expect(context.calls.confirms).toEqual([]);
    });
  });

  Scenario('Exporting the whole knowledgebase from a row downloads one file and reports warnings', ({ Given, When, Then, And }) => {
    let context;
    const requestExportReceipt = vi.fn(async (kbId) => (kbId === MUSIC.kb_id ? RECEIPT : null));
    Given('an admin page whose open knowledgebase is Jazz Archive', async () => {
      observeDownloads();
      const calls = installBackend();
      const { screen } = await renderPage({ requestExportReceipt });
      context = { calls, screen };
    });
    When('they export Jazz Archive and then Demand Research', async () => {
      await context.screen.getByRole('button', { name: `Export: ${MUSIC.name}`, exact: true }).click();
      await expect.poll(() => downloads.length).toBe(1);
      await context.screen.getByRole('button', { name: `Export: ${DEMAND.name}`, exact: true }).click();
      await expect.poll(() => downloads.length).toBe(2);
    });
    Then("the open knowledgebase's export carries its save receipt and the other carries none", () => {
      expect(requestExportReceipt.mock.calls).toEqual([[MUSIC.kb_id], [DEMAND.kb_id]]);
      expect(context.calls.exports).toEqual([
        { kbId: MUSIC.kb_id, body: { scope: 'full', receipt: RECEIPT } },
        { kbId: DEMAND.kb_id, body: { scope: 'full' } },
      ]);
      expect(downloads.map(({ filename }) => filename)).toEqual(['jazz-archive.kb.yaml', 'demand-research.kb.yaml']);
    });
    And('the page lists the warnings from the export', async () => {
      const status = context.screen.getByTestId('kb-export-status');
      await expect.element(status).toHaveTextContent('Exported “Demand Research”.');
      await expect.element(context.screen.getByTestId('kb-export-warnings'))
        .toHaveTextContent('Wiki links to concepts that do not exist were exported as plain text (2).');
    });
  });

  Scenario('An export that cannot confirm the open knowledgebase is saved requests nothing', ({ Given, When, Then }) => {
    let context;
    Given('an admin page whose save receipt cannot be confirmed for the open knowledgebase', async () => {
      observeDownloads();
      const calls = installBackend();
      const { screen } = await renderPage({
        requestExportReceipt: async () => { throw new Error('Your latest edits are not saved yet.'); },
      });
      context = { calls, screen };
    });
    When('they export it', async () => {
      await context.screen.getByRole('button', { name: `Export: ${MUSIC.name}`, exact: true }).click();
    });
    Then('they are told nothing was exported and no export request is sent', async () => {
      const failure = context.screen.getByTestId('kb-export-error');
      await expect.element(failure).toHaveTextContent('Could not export “Jazz Archive”.');
      await expect.element(failure).toHaveTextContent('Your latest edits are not saved yet.');
      expect(context.calls.exports).toEqual([]);
      expect(downloads).toEqual([]);
    });
  });

  Scenario('Leaving the page abandons a pending export', ({ Given, When, Then }) => {
    let context;
    Given('an admin has started a slow export', async () => {
      observeDownloads();
      const calls = installBackend({ exportFile: () => sleep(300) });
      const { screen } = await renderPage();
      await screen.getByRole('button', { name: `Export: ${MUSIC.name}`, exact: true }).click();
      await expect.poll(() => calls.exports.length).toBe(1);
      context = { calls, screen };
    });
    When('they press Export again and the page is closed before the file arrives', async () => {
      for (const name of [MUSIC.name, DEMAND.name]) {
        const button = context.screen.getByRole('button', { name: `Export: ${name}`, exact: true });
        await expect.element(button).toHaveAttribute('aria-disabled', 'true');
        button.element().click();
      }
      await context.screen.unmount();
    });
    Then('only one export request was sent and nothing is downloaded', async () => {
      await sleep(600);
      expect(context.calls.exports).toHaveLength(1);
      expect(downloads).toEqual([]);
    });
  });
});
