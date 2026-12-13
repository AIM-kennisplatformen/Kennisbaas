import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { http, HttpResponse } from 'msw';
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';
import { parse, stringify } from 'yaml';
import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { mswWorker } from '../msw-worker';
import { graphClipboardStore } from '@/clipboard/graphClipboardStore';
import { readWikiSnapshot } from '@/clipboard/wikiSnapshot';
import { CollaborationEditing } from '@/collaboration/collaborationSession';
import { MAX_GRAPH_RECORDS } from '@/yjs/graphCapacity';
import { createEdgeRecord, createEntityRecord, readGraphRecord } from '@/yjs/graphRecords';
import musicSchema from '../../fixtures/musicSchema.json';

const feature = await loadFeature('./graph-fragment-yaml.feature');
const KB = 'kb-music';
const TEAM = 'team-a';
const RECEIPT = { kb_id: KB, room_generation: 'generation-1', data_epoch: 'epoch-1', accepted_sequence: 4 };
const CONCEPTS = [
  { concept_uuid: 'entity-a', type_name: 'musician', label: 'Luna Rivers', position_x: 40, position_y: 60 },
  { concept_uuid: 'entity-b', type_name: 'band', label: 'The Neon Collective', position_x: 320, position_y: 180 },
  { concept_uuid: 'entity-c', type_name: 'band', label: 'Unselected Neighbour', position_x: 40, position_y: 320 },
];
const ARROWS = [
  { arrow_uuid: 'edge-a-b', type_name: 'generic_arrow', source_concept_uuid: 'entity-a', target_concept_uuid: 'entity-b', label_forward: 'member of', label_backward: 'has member' },
  { arrow_uuid: 'edge-b-c', type_name: 'generic_arrow', source_concept_uuid: 'entity-b', target_concept_uuid: 'entity-c', label_forward: 'works with' },
];
const PORTABLE_GRAPH = {
  scope: 'fragment',
  concepts: [
    { id: 'c1', type: 'musician', label: 'Luna Rivers', position: { x: 40, y: 60 }, description: '', attributes: { birth_year: 1975 }, wiki: 'Performs with [The Neon Collective](#concept-c2).' },
    { id: 'c2', type: 'band', label: 'The Neon Collective', position: { x: 320, y: 180 }, description: '', attributes: {} },
  ],
  arrows: [
    { id: 'a1', type: 'generic_arrow', source: 'c1', target: 'c2', label_forward: 'member of', label_backward: 'has member', description: '', flipped_direction: false, attributes: {} },
  ],
};
const LEGACY_YAML = stringify({ format: 'kennisbaas.graph', version: 1, ...PORTABLE_GRAPH });
const SCHEMA = {
  source: { kind: 'builtin', name: 'music', revision: `sha256:${'a'.repeat(64)}` },
  catalogue: {
    base_concept_attributes: { label: { type: 'string', required: true } },
    concept_types: { band: { attributes: {} }, musician: { attributes: { birth_year: { type: 'integer' } } }, instrument: { attributes: {} } },
    arrow_types: { generic_arrow: { roles: ['source', 'target'], attributes: {} } },
  },
};
const nativeYaml = (graph) => stringify({ format: 'kennisbaas.kb', version: 1, schema: SCHEMA, ...(graph ? { graph } : {}) });
const preview = () => HttpResponse.json({ preview_id: 'p1', graph: PORTABLE_GRAPH, counts: { concepts: 2, arrows: 1, wikis: 1 }, warnings: [] });
const all = (ydoc, map) => Array.from(ydoc.getMap(map).values(), readGraphRecord);
const graph = (ydoc) => ({ concepts: all(ydoc, 'entities'), arrows: all(ydoc, 'edges') });
const byLabel = (ydoc, label) => all(ydoc, 'entities').find((record) => record.label === label);
const pending = () => Promise.withResolvers();
const downloads = [];

function backend({ onPreview } = {}) {
  const calls = { uploads: [], exports: [], checks: [] };
  // Vitest resets runtime handlers after each Gherkin step.
  mswWorker.resetHandlers(
    http.post('*/registry/knowledgebases/:kbId/import-previews', async ({ params, request }) => {
      calls.uploads.push({ kbId: params.kbId, team: new URL(request.url).searchParams.get('team_id'), body: await request.text() });
      return onPreview ? onPreview() : preview();
    }),
    http.post('*/registry/knowledgebases/:kbId/import-previews/:previewId/recheck', ({ params }) => {
      calls.checks.push(params.previewId);
      return new HttpResponse(null, { status: 204 });
    }),
    http.post('*/registry/knowledgebases/:kbId/exports', async ({ params, request }) => {
      const spec = await request.json();
      calls.exports.push({ kbId: params.kbId, spec });
      return new HttpResponse(nativeYaml(spec.scope === 'selection' ? PORTABLE_GRAPH : null), { headers: {
        'Content-Type': 'application/yaml',
        'Content-Disposition': `attachment; filename="music-${spec.scope}.kb.yaml"`,
        'Access-Control-Expose-Headers': 'Content-Disposition',
      } });
    }),
  );
  return calls;
}

function observeDownloads() {
  const blobs = new Map();
  const create = URL.createObjectURL;
  const click = HTMLAnchorElement.prototype.click;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    const url = create.call(URL, blob);
    blobs.set(url, blob);
    return url;
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
    if (blobs.has(this.href) && this.download.endsWith('.kb.yaml')) {
      downloads.push({ filename: this.download, blob: blobs.get(this.href) });
    } else click.call(this);
  });
}

async function setup({ selection = [], paused = false, accept = async () => RECEIPT, onPreview } = {}) {
  const calls = backend({ onPreview });
  const requestAcceptanceReceipt = vi.fn(accept);
  let ydoc;
  const capture = (doc) => { ydoc = doc; };
  const workspace = (teamId = TEAM) => (
    <GraphWorkspace clipboard undoToolbar initialEntities={CONCEPTS} initialEdges={ARROWS}
      initialWiki="" initialSelectedIds={selection} onDocumentReady={capture}
      editingState={paused ? CollaborationEditing.BLOCKED : CollaborationEditing.ENABLED}
      transfer={{ kbId: KB, teamId, accountId: 'actor', roomGeneration: RECEIPT.room_generation, requestAcceptanceReceipt }} />
  );
  const screen = await render(workspace());
  await expect.element(screen.getByTestId('rf__node-entity-a')).toBeVisible();
  return { screen, ydoc, before: graph(ydoc), calls, requestAcceptanceReceipt, workspace };
}

async function blankMenu(screen) {
  const pane = screen.getByTestId('rf__wrapper');
  const bounds = pane.element().getBoundingClientRect();
  await pane.click({ button: 'right', position: { x: 245, y: Math.min(bounds.height - 20, 550) } });
}

async function upload(screen, text = LEGACY_YAML) {
  await blankMenu(screen);
  await screen.getByTestId('context-menu-import-yaml').click();
  const input = screen.getByTestId('graph-fragment-file').element();
  const files = new DataTransfer();
  files.items.add(new File([text], 'legacy.yaml', { type: 'application/yaml' }));
  input.files = files.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

const confirm = ({ screen }) => screen.getByTestId('graph-yaml-import-confirm').click();
const openPreview = async (context) => {
  await upload(context.screen);
  await expect.element(context.screen.getByTestId('graph-yaml-import-confirm')).toBeEnabled();
};

async function fileContents(expectedName) {
  await expect.poll(() => downloads.length).toBe(1);
  expect(downloads[0].filename).toBe(expectedName);
  return parse(await downloads[0].blob.text());
}

function assertWikiTarget(ydoc, wikiOwner, target) {
  const linkNodes = readWikiSnapshot(ydoc, wikiOwner.concept_uuid)?.root.children[0]?.children;
  expect(linkNodes).toContainEqual(expect.objectContaining({ type: 'wiki-link', target: target.label, targetId: target.concept_uuid }));
}

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(async () => {
    await cleanup();
    vi.restoreAllMocks();
    downloads.length = 0;
    graphClipboardStore.forget();
  });

  Scenario('Export a selection and add copies from a legacy fragment', ({ Given, When, Then }) => {
    let context;
    let originalWiki;
    Given('two related concepts are selected and their neighbour is not selected', async () => {
      observeDownloads();
      context = await setup({ selection: ['entity-a', 'entity-b'] });
      originalWiki = readWikiSnapshot(context.ydoc, 'entity-a');
    });
    When('I export the selected concepts as YAML from their menu', async () => {
      await context.screen.getByTestId('rf__node-entity-a').click({ button: 'right' });
      await context.screen.getByTestId('context-menu-export-yaml').click();
    });
    Then('the download contains the selection and its arrow with the full schema', async () => {
      expect(await fileContents('music-selection.kb.yaml')).toEqual({ format: 'kennisbaas.kb', version: 1, schema: SCHEMA, graph: PORTABLE_GRAPH });
      expect(context.calls.exports).toEqual([{ kbId: KB, spec: { scope: 'selection', team_id: TEAM, concept_ids: ['entity-a', 'entity-b'], receipt: RECEIPT } }]);
    });
    When('I choose a YAML fragment from the blank canvas import menu', () => upload(context.screen));
    Then('I can preview the import without changing the graph', async () => {
      await expect.element(context.screen.getByTestId('graph-yaml-import-renames')).toHaveTextContent('Luna Rivers (copy)');
      expect(context.calls.uploads[0]).toMatchObject({ kbId: KB, team: TEAM, body: LEGACY_YAML });
      expect(graph(context.ydoc)).toEqual(context.before);
    });
    When('I confirm the fragment import', () => confirm(context));
    Then('copies of the concepts, arrow and wiki link appear and are saved', async () => {
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent('Added 2 concepts and 1 arrow. Saved.');
      const luna = byLabel(context.ydoc, 'Luna Rivers (copy)');
      const neon = byLabel(context.ydoc, 'The Neon Collective (copy)');
      expect(luna.concept_uuid).not.toBe('c1');
      expect(luna.birth_year).toBe(1975);
      expect(neon.position_x - luna.position_x).toBe(280);
      expect(neon.position_y - luna.position_y).toBe(120);
      expect(all(context.ydoc, 'edges')).toContainEqual(expect.objectContaining({ source_concept_uuid: luna.concept_uuid, target_concept_uuid: neon.concept_uuid, label_forward: 'member of', label_backward: 'has member' }));
      assertWikiTarget(context.ydoc, luna, neon);
    });
    When('I undo the import once', async () => {
      const modifier = /Mac/.test(navigator.platform) ? 'Meta' : 'Control';
      await userEvent.keyboard(`{${modifier}>}z{/${modifier}}`);
    });
    Then('one undo restores the original graph and redo brings back the copied wiki', async () => {
      await expect.poll(() => graph(context.ydoc)).toEqual(context.before);
      expect(readWikiSnapshot(context.ydoc, 'entity-a')).toEqual(originalWiki);
      await context.screen.getByTestId('redo-button').click();
      await expect.poll(() => byLabel(context.ydoc, 'Luna Rivers (copy)')).toBeDefined();
      assertWikiTarget(context.ydoc, byLabel(context.ydoc, 'Luna Rivers (copy)'), byLabel(context.ydoc, 'The Neon Collective (copy)'));
    });
  });

  Scenario('Download the schema without graph content while editing is paused', ({ Given, When, Then }) => {
    let context;
    Given('editing is paused', async () => { observeDownloads(); context = await setup({ paused: true }); });
    When('I export the schema as YAML from the blank canvas menu', async () => {
      await blankMenu(context.screen);
      await context.screen.getByRole('button', { name: 'Export schema as YAML', exact: true }).click();
    });
    Then('the file describes the full schema without including graph content or waiting for saving', async () => {
      expect(await fileContents('music-schema.kb.yaml')).toEqual({ format: 'kennisbaas.kb', version: 1, schema: SCHEMA });
      expect(context.requestAcceptanceReceipt).not.toHaveBeenCalled();
      expect(context.calls.exports[0].spec).toEqual({ scope: 'schema', team_id: TEAM });
    });
  });

  Scenario('No download when the selected edits are not saved', ({ Given, When, Then }) => {
    let context;
    Given('I have a selection but no save receipt', async () => { context = await setup({ selection: ['entity-a'], accept: async () => null }); });
    When('I export a selected concept', async () => {
      await context.screen.getByTestId('rf__node-entity-a').click({ button: 'right' });
      await context.screen.getByTestId('context-menu-export-yaml').click();
    });
    Then('I am told the edits are not saved and no export is requested', async () => {
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent('Your latest edits are not saved yet.');
      expect(context.calls.exports).toEqual([]);
    });
  });

  Scenario('A file error gives its location without changing the graph', ({ Given, When, Then }) => {
    let context;
    Given('the importer will reject an unknown type', async () => {
      context = await setup({ onPreview: () => HttpResponse.json({ detail: { issues: [{ code: 'unknown_type', path: '/graph/concepts/0/type', line: 6, column: 11, message: 'Unknown concept type.' }] } }, { status: 422 }) });
    });
    When('I choose a YAML fragment from the blank canvas import menu', () => upload(context.screen, LEGACY_YAML.replace('type: musician', 'type: unknown')));
    Then('the import identifies the type error without adding anything', async () => {
      await expect.element(context.screen.getByTestId('graph-yaml-import-issues')).toHaveTextContent('/graph/concepts/0/type (line 6, column 11): Unknown concept type.');
      await expect.element(context.screen.getByTestId('graph-yaml-import-confirm')).not.toBeInTheDocument();
      expect(graph(context.ydoc)).toEqual(context.before);
    });
  });

  Scenario('A team change discards an in-flight preview', ({ Given, When, Then }) => {
    let context;
    const reply = pending();
    let fetchRequest;
    Given('a fragment upload has not yet returned', async () => {
      fetchRequest = vi.spyOn(window, 'fetch');
      context = await setup({ onPreview: () => reply.promise });
      await upload(context.screen);
      await expect.poll(() => context.calls.uploads.length).toBe(1);
    });
    When('I switch teams in the same graph and the preview arrives', async () => {
      await context.screen.rerender(context.workspace('team-b'));
      reply.resolve(preview());
    });
    Then('the old preview cannot be used and the graph is unchanged', async () => {
      const upload = fetchRequest.mock.calls.find(([url]) => url.includes('/import-previews?'));
      expect(upload?.[1].signal.aborted).toBe(true);
      await expect.element(context.screen.getByTestId('graph-yaml-import-dialog')).not.toBeInTheDocument();
      expect(graph(context.ydoc)).toEqual(context.before);
    });
  });

  Scenario('Observed title changes require reviewing the new copy titles', ({ Given, When, Then }) => {
    let context;
    Given('a fragment preview is open', async () => { context = await setup(); await openPreview(context); });
    When('another writer takes a planned title before I confirm', async () => {
      const incoming = { ...CONCEPTS[1], concept_uuid: 'other', label: 'The Neon Collective (copy)' };
      context.ydoc.transact(() => context.ydoc.getMap('entities').set('other', createEntityRecord(incoming, musicSchema)), 'remote');
      await confirm(context);
    });
    Then('I must review the revised name before anything is added', async () => {
      await expect.element(context.screen.getByTestId('graph-yaml-import-message')).toHaveTextContent('The graph changed.');
      await expect.element(context.screen.getByTestId('graph-yaml-import-renames')).toHaveTextContent('The Neon Collective (copy 2)');
      expect(all(context.ydoc, 'entities')).toHaveLength(4);
    });
    When('I confirm the fragment import', () => confirm(context));
    Then('the copies use the revised title and wiki target', async () => {
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent('Saved.');
      assertWikiTarget(context.ydoc, byLabel(context.ydoc, 'Luna Rivers (copy)'), byLabel(context.ydoc, 'The Neon Collective (copy 2)'));
    });
  });

  Scenario('A writer uses the last available capacity before confirmation', ({ Given, When, Then }) => {
    let context;
    Given('a fragment preview is open', async () => { context = await setup(); await openPreview(context); });
    When('another writer fills the room before I confirm', async () => {
      const edges = context.ydoc.getMap('edges');
      // Records outside the rendered view still require space in the shared room.
      context.ydoc.transact(() => {
        const free = MAX_GRAPH_RECORDS - context.ydoc.getMap('entities').size - edges.size;
        for (let i = 0; i < free; i++) {
          const id = `remote-${i}`;
          edges.set(id, createEdgeRecord({ ...ARROWS[0], arrow_uuid: id, target_concept_uuid: `off-pane-${i}` }, musicSchema));
        }
      }, 'remote');
      await confirm(context);
    });
    Then('nothing from the fragment is inserted and I see the capacity limit', async () => {
      await expect.element(context.screen.getByTestId('graph-yaml-import-message')).toHaveTextContent('10,000 nodes and edges combined');
      expect(all(context.ydoc, 'entities')).toHaveLength(3);
      expect(context.ydoc.getMap('edges').size).toBe(MAX_GRAPH_RECORDS - 3);
    });
  });

  Scenario('A missing save receipt does not repeat the local import', ({ Given, When, Then }) => {
    let context;
    const receipt = pending();
    Given('a fragment preview is open and saving will not be confirmed', async () => {
      context = await setup({ accept: () => receipt.promise });
      await openPreview(context);
    });
    When('I confirm the fragment import', () => confirm(context));
    Then('the copies remain local with a save warning and are not submitted again', async () => {
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent('Saving…');
      expect(all(context.ydoc, 'entities')).toHaveLength(5);
      receipt.resolve(null);
      await expect.element(context.screen.getByTestId('graph-notice')).toHaveTextContent('saving is not confirmed');
      expect(all(context.ydoc, 'entities')).toHaveLength(5);
      expect(context.calls.checks).toEqual(['p1']);
      expect(context.requestAcceptanceReceipt).toHaveBeenCalledTimes(1);
    });
  });
});
