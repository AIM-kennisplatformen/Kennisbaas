import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react/pure';
import { http, HttpResponse } from 'msw';

import { CollaborationStartupScreen } from '@/App';
import { CollaborationStatus } from '@/components/CollaborationStatus';
import { runUserMutation } from '@/collaboration/collaborationSession';
import { ACTIVITY_CAPTURE_FORMAT, StartupState, useYjsProvider } from '@/hooks/useYjsProvider';
import { createEntityRecord, readGraphRecord, setGraphField } from '@/yjs/graphRecords';
import musicSchema from '../../fixtures/musicSchema.json';
import { act } from '../react-act';
import { mswWorker } from '../msw-worker';

const transport = vi.hoisted(() => ({ instances: [] }));
vi.mock('@hocuspocus/provider', () => ({
  HocuspocusProvider: class {
    constructor(options) {
      this.options = options;
      this.awareness = { setLocalStateField() {} };
      this.destroyed = false;
      this.requests = [];
      transport.instances.push(this);
    }
    connect() { this.options.onConnect(); return Promise.resolve(); }
    disconnect() {}
    destroy() { this.destroyed = true; }
    flushPendingUpdates() {}
    sendStateless(payload) {
      const request = JSON.parse(payload);
      this.requests.push(request);
      queueMicrotask(() => this.options.onStateless({ payload: JSON.stringify({
        type: request.type === 'accept' ? 'acceptance' : 'projection-status',
        request_id: request.request_id, room_generation: request.room_generation, status: 'ok',
        kb_id: '08c99e60-4aa7-411a-b362-7e3fdfb71270', data_epoch: 'a6de67fd-5692-4459-8941-76a76a021270',
        accepted_sequence: 0, applied_sequence: 0, batch_id: null, accepted_at: null,
      }) }));
    }
  },
}));

const feature = await loadFeature('./activity-format-mismatch.feature');
const conceptId = '2d6c7c1d-3fd4-4d65-87ec-c3cf11021270';
const generation = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA1';
const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbGljZSIsImtiX3NsdWciOiJtdXNpYyJ9.signature';
let screen;
let scenario;

function StartupConsumer({ state }) {
  const value = useYjsProvider({ teamSlug: 'music', token });
  state.value = value;
  return value.readyForIdentity && value.isReady
    ? <CollaborationStatus session={value.collaborationSession} />
    : <CollaborationStartupScreen startupState={value.startupState} error={value.error} onRetry={value.reconnect} />;
}

function installStartupResponse(state = scenario) {
  mswWorker.use(http.get('*/startup-status/:room', () => {
    state.startupRequests += 1;
    return HttpResponse.json(state.startupBody, { status: state.httpStatus });
  }));
}

async function openStartup(body, { status = 200, kind = 'activity-format-mismatch', reason = 'ACTIVITY_FORMAT_MISMATCH' } = {}) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  transport.instances.length = 0;
  scenario = { startupBody: body, httpStatus: status, startupRequests: 0, expectedKind: kind, expectedReason: reason, value: null };
  installStartupResponse();
  screen = await render(<StartupConsumer state={scenario} />);
  await expect.poll(() => Boolean(scenario.value?.error) || transport.instances.length > 0).toBe(true);
  if (transport.instances.length > 0) {
    const provider = transport.instances[0];
    await act(async () => {
      provider.options.document.transact(() => {
        provider.options.document.getMap('entities').set(conceptId, createEntityRecord({
          concept_uuid: conceptId, type_name: 'musician', label: 'Miles Davis', description: 'Trumpeter.',
          birth_year: 1926, position_x: 12, position_y: 34,
        }, musicSchema));
        provider.options.document.getArray('entityIds').push([conceptId]);
      }, 'typedb:hydrate');
      provider.options.onSynced({ state: true });
    });
    await expect.poll(() => scenario.value.readyForIdentity).toBe(true);
    await act(async () => { expect(await scenario.value.confirmPendingChanges()).toBe(true); });
    await expect.poll(() => scenario.value.persistenceState).toBe('accepted');
  }
}

const matchedStartup = () => ({ room_generation: generation, loadState: 'loaded', graph_record_format: 2, activity_capture_format: ACTIVITY_CAPTURE_FORMAT });

async function readyWithUnconfirmedLabel() {
  await openStartup(matchedStartup());
  expect(scenario.value.editingState).toBe('enabled');
  scenario.originalProvider = transport.instances[0];
  scenario.originalDocument = scenario.value.ydoc;
  await act(async () => {
    expect(runUserMutation(scenario.value.collaborationSession, () => {
      expect(setGraphField(scenario.value.ydoc.getMap('entities').get(conceptId), 'label', 'Unconfirmed Miles correction', musicSchema)).toBe(true);
    })).toBe(true);
  });
  expect(scenario.value.persistenceState).toBe('unconfirmed');
}

async function permanentlyBlocked() {
  expect(scenario.value).toMatchObject({
    startupState: StartupState.ERROR, errorKind: scenario.expectedKind, editingState: 'blocked',
    readyForIdentity: false, isReady: false, editBlockAt: null,
  });
  expect(scenario.value.error.reason).toBe(scenario.expectedReason);
  await expect.element(screen.getByTestId('collaboration-error-state')).toBeVisible();
  await expect.element(screen.getByRole('button', { name: 'Try again', exact: true })).not.toBeInTheDocument();
}

async function noRetryBypass() {
  installStartupResponse();
  const requests = scenario.startupRequests;
  const instances = [...transport.instances];
  expect(instances).toEqual([]);
  await act(async () => {
    scenario.value.reconnect();
    await vi.advanceTimersByTimeAsync(130_000);
  });
  expect(scenario.startupRequests).toBe(requests);
  expect(transport.instances).toEqual(instances);
  await permanentlyBlocked();
}

async function unconfirmedLabelIsProtected() {
  expect(scenario.value.ydoc).toBe(scenario.originalDocument);
  expect(readGraphRecord(scenario.value.ydoc.getMap('entities').get(conceptId)).label).toBe('Unconfirmed Miles correction');
  expect(scenario.value.persistenceState).toBe('unconfirmed');
  expect(scenario.value.error.hasUnconfirmedChanges).toBe(true);
  expect(scenario.originalProvider.destroyed).toBe(true);
  await expect.element(screen.getByRole('alert')).toHaveTextContent('Your local edits are still unconfirmed. Do not assume they were saved.');
  await act(async () => {
    expect(runUserMutation(scenario.value.collaborationSession, () => {
      setGraphField(scenario.value.ydoc.getMap('entities').get(conceptId), 'label', 'Must not enter shared state', musicSchema);
    })).toBe(false);
    expect(await scenario.value.confirmPendingChanges()).toBe(false);
  });
  expect(readGraphRecord(scenario.value.ydoc.getMap('entities').get(conceptId)).label).toBe('Unconfirmed Miles correction');
}

async function lateCallbacksCannotReopen() {
  installStartupResponse();
  const requests = scenario.startupRequests;
  const instances = [...transport.instances];
  await act(async () => {
    scenario.originalProvider.options.onConnect();
    scenario.originalProvider.options.onSynced({ state: true });
    scenario.value.reconnect();
    await vi.advanceTimersByTimeAsync(130_000);
  });
  expect(scenario.startupRequests).toBe(requests);
  expect(transport.instances).toEqual(instances);
  await permanentlyBlocked();
  await unconfirmedLabelIsProtected();
}


describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(async () => {
    await cleanup();
    vi.useRealTimers();
    transport.instances.length = 0;
    scenario = null;
  });

  for (const row of [
    { name: 'Missing Changes capture support blocks startup', given: 'the collaboration service advertises graph format 2 without Changes capture support',
      body: { room_generation: generation, loadState: 'loaded', graph_record_format: 2 } },
    { name: 'A different Changes capture format blocks startup', given: 'the collaboration service advertises graph format 2 and Changes capture format 7',
      body: { ...matchedStartup(), activity_capture_format: 7 } },
    { name: 'Legacy action-only Changes capture blocks startup', given: 'the collaboration service advertises graph format 2 and Changes capture format 1',
      body: { ...matchedStartup(), activity_capture_format: 1 } },
    { name: 'Legacy label-only Changes capture blocks startup', given: 'the collaboration service advertises graph format 2 and Changes capture format 2',
      body: { ...matchedStartup(), activity_capture_format: 2 } },
    { name: 'Legacy lifecycle-only Changes capture blocks startup', given: 'the collaboration service advertises graph format 2 and Changes capture format 3',
      body: { ...matchedStartup(), activity_capture_format: 3 } },
    { name: 'Legacy property-only Changes capture blocks startup', given: 'the collaboration service advertises graph format 2 and Changes capture format 4',
      body: { ...matchedStartup(), activity_capture_format: 4 } },
    { name: 'Legacy layout-only Changes capture blocks startup', given: 'the collaboration service advertises graph format 2 and Changes capture format 5',
      body: { ...matchedStartup(), activity_capture_format: 5 } },
    { name: 'An incompatible backend cannot be opened as an offline graph', given: 'startup reports HTTP 409 ACTIVITY_BACKEND_INCOMPATIBLE',
      body: { status: 'error', documentName: 'kb-music', errorCode: 'ACTIVITY_BACKEND_INCOMPATIBLE' },
      options: { status: 409, reason: 'ACTIVITY_BACKEND_INCOMPATIBLE' } },
  ]) {
    Scenario(row.name, ({ Given, Then, And }) => {
      Given(row.given, () => openStartup(row.body, row.options));
      Then('editing is paused for a matching-version update without a retry control', permanentlyBlocked);
      And('no connection or retry loop can bypass that version block', noRetryBypass);
    });
  }

  Scenario('Matching Changes capture permits normal ready editing', ({ Given, Then, And }) => {
    Given('graph format 2 and Changes capture format 6 open the shared graph', () => openStartup(matchedStartup()));
    Then('the ready connection sends activity capture format 6 independently of graph format 2', async () => {
      expect(scenario.value).toMatchObject({ readyForIdentity: true, isReady: true, editingState: 'enabled', error: null });
      const parameters = new URL(transport.instances[0].options.url).searchParams;
      expect(parameters.get('activityCaptureFormat')).toBe('6');
      expect(parameters.get('graphRecordFormat')).toBe('2');
      expect(parameters.get('roomGeneration')).toBe(generation);
      await expect.element(screen.getByRole('status')).toBeVisible();
      await expect.element(screen.getByTestId('collaboration-error-state')).not.toBeInTheDocument();
    });
    And('a real guarded concept label edit updates the shared document', async () => {
      await act(async () => {
        expect(runUserMutation(scenario.value.collaborationSession, () => {
          expect(setGraphField(scenario.value.ydoc.getMap('entities').get(conceptId), 'label', 'Miles Dewey Davis', musicSchema)).toBe(true);
        })).toBe(true);
      });
      expect(readGraphRecord(scenario.value.ydoc.getMap('entities').get(conceptId)).label).toBe('Miles Dewey Davis');
      expect(scenario.value.persistenceState).toBe('unconfirmed');
    });
  });

  for (const row of [
    { name: 'Capture authentication denial permanently pauses an open editor', when: 'authentication denies ACTIVITY_FORMAT_MISMATCH', source: 'authentication' },
    { name: 'Capture mismatch closure never enters offline editing grace', when: 'the connection closes with ACTIVITY_FORMAT_MISMATCH', source: 'close' },
  ]) {
    Scenario(row.name, ({ Given, When, Then, And }) => {
      Given('a matching shared graph has an unconfirmed local concept label edit', readyWithUnconfirmedLabel);
      When(row.when, async () => {
        await act(async () => {
          if (row.source === 'authentication') scenario.originalProvider.options.onAuthenticationFailed({ reason: 'ACTIVITY_FORMAT_MISMATCH' });
          else scenario.originalProvider.options.onClose({ event: { code: 4205, reason: 'ACTIVITY_FORMAT_MISMATCH' } });
        });
      });
      Then('editing is paused for a matching-version update without a retry control', permanentlyBlocked);
      And('the local label stays unconfirmed and further edits are refused', unconfirmedLabelIsProtected);
      And('late callbacks and reconnect attempts cannot reopen editing', lateCallbacksCannotReopen);
    });
  }

  Scenario('Graph format mismatch keeps priority over capture mismatch', ({ Given, Then, And }) => {
    Given('both graph format 1 and Changes capture format 7 are incompatible', () => openStartup({
      room_generation: generation, loadState: 'loaded', graph_record_format: 1, activity_capture_format: 7,
    }, { kind: 'graph-format-mismatch', reason: 'GRAPH_FORMAT_MISMATCH' }));
    Then('the existing graph-version block takes priority over Changes capture', async () => {
      await permanentlyBlocked();
    });
    And('no connection or retry loop can bypass that version block', noRetryBypass);
  });
});
