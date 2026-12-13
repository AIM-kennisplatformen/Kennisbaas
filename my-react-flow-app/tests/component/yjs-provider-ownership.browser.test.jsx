import { act } from './react-act';
import { beforeEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { http, HttpResponse } from 'msw';

import { mswWorker } from './msw-worker';
import { ACTIVITY_CAPTURE_FORMAT, useYjsProvider } from '../../src/hooks/useYjsProvider';
import * as Y from 'yjs';
import { createEntityRecord } from '../../src/yjs/graphRecords';

const schema = {
  concept_types: [
    { type_name: 'person', attributes: [{ name: 'nickname', value_type: 'string', required: false, multi_valued: false }] },
    { type_name: 'group', attributes: [] },
  ],
  arrow_types: [],
  base_attributes: [
    { name: 'concept_uuid', value_type: 'string', required: true },
    { name: 'label', value_type: 'string', required: true },
    { name: 'description', value_type: 'string', required: false },
    { name: 'position_x', value_type: 'double', required: true },
    { name: 'position_y', value_type: 'double', required: true },
  ],
};

function entityRecord(flat) {
  return createEntityRecord({ type_name: 'person', label: '', position_x: 0, position_y: 0, ...flat }, schema);
}

const transport = vi.hoisted(() => ({ instances: [] }));

vi.mock('@hocuspocus/provider', () => ({
  HocuspocusProvider: class {
    constructor(options) {
      this.options = options;
      this.awareness = { setLocalStateField() {} };
      this.destroyed = false;
      this.requests = [];
      this.autoAccept = true;
      this.sequence = 0;
      this.appliedSequence = 0;
      this.flushed = false;
      transport.instances.push(this);
    }

    connect() {
      this.options.onConnect();
      return Promise.resolve();
    }

    flushPendingUpdates() {
      this.flushed = true;
    }

    sendStateless(payload) {
      const request = JSON.parse(payload);
      this.requests.push({ ...request, flushed: this.flushed });
      this.flushed = false;
      if (this.autoAccept) queueMicrotask(() => this.reply(request));
    }

    reply(request = this.requests.at(-1), overrides = {}) {
      this.options.onStateless({ payload: JSON.stringify({
        type: request.type === 'accept' ? 'acceptance' : 'projection-status',
        request_id: request.request_id,
        room_generation: request.room_generation,
        status: 'ok',
        kb_id: this.options.name,
        data_epoch: 'epoch-one',
        accepted_sequence: this.sequence,
        applied_sequence: this.appliedSequence,
        batch_id: this.sequence ? `batch-${this.sequence}` : null,
        accepted_at: this.sequence ? '2026-10-08T12:00:00.000Z' : null,
        ...overrides,
      }) });
    }

    disconnect() {}

    destroy() {
      this.destroyed = true;
    }
  },
}));

const credentialForTeam = (teamId) => `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify({
  sub: '1f50f919-6ef8-4673-b20e-21b92e311271', team_id: teamId,
}))}.signature`;
const TOKEN_A = credentialForTeam('e11cd96d-ff85-4f74-b849-e94667021270');
const TOKEN_B = credentialForTeam('9f6d82ee-5b25-4d39-9a64-72825a921270');

function Probe({ teamSlug = 'demand', token = TOKEN_A, capture }) {
  const value = useYjsProvider({ teamSlug, token });
  capture(value);
  return null;
}
function writeWiki(document, text) {
  const root = document.getXmlElement('wiki-root-concept');
  document.transact(() => {
    if (root.length) root.delete(0, root.length);
    root.insert(0, [new Y.XmlText(text)]);
  });
}

function readWiki(document) {
  return document.getXmlElement('wiki-root-concept').get(0)?.toString() ?? '';
}


async function readyProbe() {
  const captures = [];
  const capture = (value) => captures.push(value);
  const screen = await render(<Probe capture={capture} />);
  await expect.poll(() => transport.instances.length).toBe(1);
  const first = transport.instances[0];
  await act(async () => first.options.onSynced({ state: true }));
  await expect.poll(() => captures.at(-1).readyForIdentity).toBe(true);
  await expect.poll(() => captures.at(-1).persistenceState).toBe('accepted');
  return { screen, captures, capture, first };
}

beforeEach(() => {
  transport.instances.length = 0;
  mswWorker.use(http.get('*/startup-status/:room', () => HttpResponse.json({
    room_generation: 'shared-generation', loadState: 'existing', graph_record_format: 3, activity_capture_format: ACTIVITY_CAPTURE_FORMAT,
  })));
});

test('nested graph edits invalidate acceptance while derived metadata and superseded scopes do not', async () => {
  const { captures, first } = await readyProbe();
  const document = captures.at(-1).ydoc;
  const record = entityRecord({ concept_uuid: 'concept', label: 'Original', nickname: 'Original' });
  await act(async () => document.getMap('entities').set('concept', record));
  const typed = record.get('typed');
  await act(async () => { await captures.at(-1).confirmPendingChanges(); });
  expect(captures.at(-1).persistenceState).toBe('accepted');
  const version = captures.at(-1).collaborationSession.documentVersion;
  const requests = first.requests.length;

  await act(async () => document.transact(() => {
    record.set('label', 'Edited');
  }));
  expect(captures.at(-1).collaborationSession.documentVersion).toBe(version + 1);
  expect(captures.at(-1).persistenceState).toBe('unconfirmed');
  await act(async () => { expect(await captures.at(-1).confirmPendingChanges()).toBe(true); });
  expect(first.requests.length).toBe(requests + 1);
  expect(captures.at(-1).persistenceState).toBe('accepted');

  const typedVersion = captures.at(-1).collaborationSession.documentVersion;
  const typedRequests = first.requests.length;
  await act(async () => document.transact(() => {
    typed.set('nickname', 'Edited nickname');
  }));
  expect(captures.at(-1).collaborationSession.documentVersion).toBe(typedVersion + 1);
  expect(captures.at(-1).persistenceState).toBe('unconfirmed');
  await act(async () => { expect(await captures.at(-1).confirmPendingChanges()).toBe(true); });
  expect(first.requests.length).toBe(typedRequests + 1);
  expect(captures.at(-1).persistenceState).toBe('accepted');
  const acceptedVersion = captures.at(-1).collaborationSession.documentVersion;
  const acceptedRequests = first.requests.length;

  await act(async () => record.set('has_wiki', true));
  expect(captures.at(-1).collaborationSession.documentVersion).toBe(acceptedVersion);
  expect(captures.at(-1).persistenceState).toBe('accepted');
  await act(async () => { expect(await captures.at(-1).confirmPendingChanges()).toBe(true); });
  expect(first.requests.length).toBe(acceptedRequests);
  await act(async () => record.set('typed', new Y.Map([['type_name', 'group']])));
  await act(async () => { expect(await captures.at(-1).confirmPendingChanges()).toBe(true); });
  expect(captures.at(-1).persistenceState).toBe('accepted');
  const replacementVersion = captures.at(-1).collaborationSession.documentVersion;
  const afterReplacement = first.requests.length;
  await act(async () => typed.set('nickname', 'Obsolete scope'));
  expect(captures.at(-1).collaborationSession.documentVersion).toBe(replacementVersion);
  expect(captures.at(-1).persistenceState).toBe('accepted');
  await act(async () => { expect(await captures.at(-1).confirmPendingChanges()).toBe(true); });
  expect(first.requests.length).toBe(afterReplacement);
});

test.each([undefined, 1, 2, '3'])('startup format %s blocks editing before constructing a provider', async (format) => {
  mswWorker.use(http.get('*/startup-status/:room', () => HttpResponse.json({
    room_generation: 'shared-generation', loadState: 'existing', graph_record_format: format, activity_capture_format: ACTIVITY_CAPTURE_FORMAT,
  })));
  const captures = [];
  await render(<Probe capture={(value) => captures.push(value)} />);
  await expect.poll(() => captures.at(-1)?.startupState).toBe('error');
  expect(captures.at(-1)).toMatchObject({
    errorKind: 'graph-format-mismatch', editingState: 'blocked', readyForIdentity: false,
  });
  expect(transport.instances).toEqual([]);
});

test('matching startup format is bound to the provider connection', async () => {
  const { captures, first } = await readyProbe();
  const parameters = new URL(first.options.url).searchParams;
  expect(parameters.get('graphRecordFormat')).toBe('3');
  expect(parameters.get('roomGeneration')).toBe('shared-generation');
  expect(captures.at(-1).isSynced).toBe(true);
});

test.each(['authentication', 'close'])('format mismatch during %s retains unconfirmed edits without grace or reconnect', async (source) => {
  const { captures, first } = await readyProbe();
  const document = captures.at(-1).ydoc;
  await act(async () => writeWiki(document, 'Unconfirmed local article'));
  vi.useFakeTimers();
  try {
    await act(async () => {
      if (source === 'authentication') first.options.onAuthenticationFailed({ reason: 'GRAPH_FORMAT_MISMATCH' });
      else first.options.onClose({ event: { reason: 'GRAPH_FORMAT_MISMATCH' } });
    });
    expect(captures.at(-1)).toMatchObject({
      editingState: 'blocked', readyForIdentity: false, startupState: 'error',
      errorKind: 'graph-format-mismatch', persistenceState: 'unconfirmed',
      error: { hasUnconfirmedChanges: true },
    });
    expect(captures.at(-1).ydoc).toBe(document);
    expect(readWiki(document)).toBe('Unconfirmed local article');
    expect(first.destroyed).toBe(true);
    expect(await captures.at(-1).confirmPendingChanges()).toBe(false);
    await act(async () => {
      first.options.onSynced({ state: true });
      captures.at(-1).reconnect();
      await vi.advanceTimersByTimeAsync(130_000);
    });
    expect(transport.instances).toEqual([first]);
    expect(captures.at(-1).editingState).toBe('blocked');
    expect(captures.at(-1).errorKind).toBe('graph-format-mismatch');
  } finally {
    vi.useRealTimers();
  }
});

test('preflight mismatch preserves the previous document before generation selection', async () => {
  const { screen, captures, capture, first } = await readyProbe();
  const document = captures.at(-1).ydoc;
  await act(async () => writeWiki(document, 'Preserve this local article'));
  mswWorker.use(http.get('*/startup-status/:room', () => HttpResponse.json({
    room_generation: 'incompatible-generation', graph_record_format: 1, activity_capture_format: ACTIVITY_CAPTURE_FORMAT,
  })));
  await screen.rerender(<Probe token={TOKEN_B} capture={capture} />);
  await expect.poll(() => captures.at(-1).errorKind).toBe('graph-format-mismatch');
  expect(captures.at(-1).ydoc).toBe(document);
  expect(readWiki(document)).toBe('Preserve this local article');
  expect(captures.at(-1).error.hasUnconfirmedChanges).toBe(true);
  expect(captures.at(-1).editingState).toBe('blocked');
  expect(transport.instances).toEqual([first]);
});

test('token replacement masks outgoing readiness during render and preserves the same-KB wiki document', async () => {
  const { screen, captures, capture, first } = await readyProbe();
  const outgoing = captures.at(-1).ydoc;
  await act(async () => writeWiki(outgoing, 'Unsaved wiki text'));
  const before = captures.length;

  await screen.rerender(<Probe token={TOKEN_B} capture={capture} />);

  expect(captures[before]).toMatchObject({
    readyForIdentity: false, isReady: false, isSynced: false, provider: null,
  });
  expect(captures[before].ydoc).toBe(outgoing);
  await expect.poll(() => transport.instances.length).toBe(2);
  const incoming = transport.instances[1];
  expect(first.destroyed).toBe(true);
  expect(incoming.options.token).toBe(TOKEN_B);
  expect(incoming.options.document).toBe(outgoing);
  expect(readWiki(outgoing)).toBe('Unsaved wiki text');
  expect(captures.at(-1).readyForIdentity).toBe(false);

  await act(async () => incoming.options.onSynced({ state: true }));
  expect(captures.at(-1).readyForIdentity).toBe(true);
});

test('cross-KB render never exposes the outgoing document or receipt even when generations match', async () => {
  const { screen, captures, capture } = await readyProbe();
  const outgoing = captures.at(-1).ydoc;
  const before = captures.length;

  await screen.rerender(<Probe teamSlug="music" capture={capture} />);

  expect(captures[before].ydoc).toBeNull();
  expect(captures[before].readyForIdentity).toBe(false);
  expect(await captures.at(-1).confirmPendingChanges()).toBe(false);
  await expect.poll(() => transport.instances.length).toBe(2);
  const incoming = transport.instances[1];
  expect(incoming.options.document).not.toBe(outgoing);
  expect(captures.at(-1).readyForIdentity).toBe(false);
  await act(async () => incoming.options.onSynced({ state: true }));
  await expect.poll(() => incoming.requests.filter((request) => request.type === 'accept').length).toBe(1);
  expect(captures.at(-1).readyForIdentity).toBe(true);
});

test('replaced provider callbacks cannot authenticate or publish awareness for the new token', async () => {
  const { screen, captures, capture, first } = await readyProbe();
  await screen.rerender(<Probe token={TOKEN_B} capture={capture} />);
  await expect.poll(() => transport.instances.length).toBe(2);

  await act(async () => {
    first.options.onConnect();
    first.options.onSynced({ state: true });
    first.options.onAwarenessUpdate({ states: [{ clientId: 1, user: { name: 'Old identity' } }] });
    first.options.onAuthenticationFailed({ reason: 'obsolete' });
  });

  expect(captures.at(-1).readyForIdentity).toBe(false);
  expect(captures.at(-1).isSynced).toBe(false);
  expect(captures.at(-1).users).toEqual([]);
  expect(captures.at(-1).error).toBeNull();
});

test('ordinary reconnect retains readiness, offline edit grace, and the accepted checkpoint', async () => {
  const { captures, first } = await readyProbe();
  const outgoing = captures.at(-1).ydoc;

  await act(async () => first.options.onClose({ event: { reason: 'Connection Timeout' } }));

  expect(captures.at(-1).readyForIdentity).toBe(true);
  expect(captures.at(-1).isReady).toBe(true);
  expect(captures.at(-1).isSynced).toBe(false);
  expect(captures.at(-1).editingState).toBe('grace');
  expect(captures.at(-1).persistenceState).toBe('accepted');
  expect(captures.at(-1).ydoc).toBe(outgoing);
  expect(await captures.at(-1).confirmPendingChanges()).toBe(true);
});

test('ordinary loss retries the existing transport across repeated outages and accepts offline wiki edits', async () => {
  const { captures, first } = await readyProbe();
  const document = captures.at(-1).ydoc;
  vi.useFakeTimers();
  try {
    await act(async () => first.options.onClose({ event: { code: 4408, reason: 'Connection Timeout' } }));
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(transport.instances).toEqual([first]);
    expect(first.destroyed).toBe(false);
    writeWiki(document, 'Written during ordinary loss');
    expect(await captures.at(-1).confirmPendingChanges()).toBe(false);
    await act(async () => {
      first.options.onConnect();
      first.options.onSynced({ state: true });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(captures.at(-1).ydoc).toBe(document);
    expect(readWiki(document)).toBe('Written during ordinary loss');
    expect(await captures.at(-1).confirmPendingChanges()).toBe(true);
    await act(async () => first.options.onClose({ event: { code: 1006, reason: '' } }));
    expect(captures.at(-1).isSynced).toBe(false);
    expect(captures.at(-1).editingState).toBe('grace');
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(captures.at(-1).editingState).toBe('blocked');
    expect(transport.instances).toEqual([first]);
  } finally {
    vi.useRealTimers();
  }
});

test.each(['authentication', 'close'])('temporary authentication verification outage during %s preserves accepted state and recovers through preflight', async (source) => {
  const { captures, first } = await readyProbe();
  const document = captures.at(-1).ydoc;
  await act(async () => {
    writeWiki(document, 'Durably accepted article');
    expect(await captures.at(-1).confirmPendingChanges()).toBe(true);
  });
  const acceptedVersion = captures.at(-1).collaborationSession.documentVersion;
  vi.useFakeTimers();
  try {
    await act(async () => {
      if (source === 'authentication') first.options.onAuthenticationFailed({ reason: 'AUTHENTICATION_SERVICE_UNAVAILABLE' });
      else first.options.onClose({ event: { code: 4401, reason: 'AUTHENTICATION_SERVICE_UNAVAILABLE' } });
    });
    expect(captures.at(-1).errorKind).not.toBe('authentication-failed');
    expect(captures.at(-1).persistenceState).toBe('accepted');
    expect(captures.at(-1).ydoc).toBe(document);
    expect(captures.at(-1).collaborationSession.documentVersion).toBe(acceptedVersion);
    expect(readWiki(document)).toBe('Durably accepted article');
    await act(async () => first.options.onSynced({ state: true }));
    expect(captures.at(-1).isSynced).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  } finally {
    vi.useRealTimers();
  }
  await expect.poll(() => transport.instances.length).toBe(2);
  const recovered = transport.instances[1];
  expect(first.destroyed).toBe(true);
  expect(recovered.options.token).toBe(TOKEN_A);
  expect(recovered.options.document).toBe(document);
  await act(async () => recovered.options.onSynced({ state: true }));
  await expect.poll(() => captures.at(-1).isSynced).toBe(true);
  expect(captures.at(-1).errorKind).toBeNull();
  expect(captures.at(-1).readyForIdentity).toBe(true);
  expect(captures.at(-1).persistenceState).toBe('accepted');
  expect(await captures.at(-1).confirmPendingChanges()).toBe(true);
  expect(readWiki(document)).toBe('Durably accepted article');
});

test.each(['STALE_DOCUMENT', 'ROOM_GENERATION_CHANGED', 'GRAPH_DATA_UNAVAILABLE', 'STARTUP_STATUS_UNAVAILABLE'])('%s leaves native transport retry for generation-aware preflight', async (reason) => {
  const { captures, first } = await readyProbe();
  const outgoing = captures.at(-1).ydoc;
  mswWorker.use(http.get('*/startup-status/:room', () => HttpResponse.json({
    room_generation: 'replacement-generation', loadState: 'existing', graph_record_format: 3, activity_capture_format: ACTIVITY_CAPTURE_FORMAT,
  })));
  await act(async () => first.options.onClose({ event: { reason } }));
  await expect.poll(() => transport.instances.length).toBe(2);
  expect(first.destroyed).toBe(true);
  await expect.poll(() => captures.at(-1).ydoc).not.toBe(outgoing);
  expect(captures.at(-1).isSynced).toBe(false);
});

test('GRAPH_LIMIT_EXCEEDED discards the rejected document even when the room generation is unchanged', async () => {
  const { captures, first } = await readyProbe();
  const rejected = captures.at(-1).ydoc;
  await act(async () => rejected.getMap('entities').set('over-limit', entityRecord({ concept_uuid: 'over-limit' })));
  await act(async () => first.options.onClose({ event: { reason: 'GRAPH_LIMIT_EXCEEDED' } }));
  await expect.poll(() => transport.instances.length).toBe(2);
  expect(first.destroyed).toBe(true);
  await expect.poll(() => captures.at(-1).ydoc).not.toBe(rejected);
  expect(transport.instances[1].options.document).not.toBe(rejected);
  expect(captures.at(-1).ydoc.getMap('entities').has('over-limit')).toBe(false);
  expect(captures.at(-1).capacityError).toContain('10,000-node-and-edge limit');
});

test('authentication failure blocks editing and never resumes the rejected transport', async () => {
  const { captures, first } = await readyProbe();
  await act(async () => first.options.onAuthenticationFailed({ reason: 'TOKEN_EXPIRED' }));
  expect(captures.at(-1).readyForIdentity).toBe(false);
  expect(captures.at(-1).editingState).toBe('blocked');
  expect(captures.at(-1).errorKind).toBe('authentication-failed');
  await act(async () => {
    first.options.onConnect();
    first.options.onSynced({ state: true });
  });
  expect(captures.at(-1).isSynced).toBe(false);
  expect(captures.at(-1).errorKind).toBe('authentication-failed');
});

test('startup authentication denial never enters offline editing grace', async () => {
  mswWorker.use(http.get('*/startup-status/:room', () => HttpResponse.json({}, { status: 401 })));
  const captures = [];
  await render(<Probe capture={(value) => captures.push(value)} />);
  await expect.poll(() => captures.at(-1)?.startupState).toBe('error');
  expect(captures.at(-1).errorKind).toBe('authentication-failed');
  expect(captures.at(-1).editingState).toBe('blocked');
  expect(transport.instances).toEqual([]);
});

test('a structurally invalid token blocks editing before any transport starts', async () => {
  const captures = [];
  await render(<Probe token="invalid" capture={(value) => captures.push(value)} />);
  await expect.poll(() => captures.at(-1)?.startupState).toBe('error');
  expect(captures.at(-1).editingState).toBe('blocked');
  expect(transport.instances).toEqual([]);
});

test('ordered acceptance covers immediate delete-only navigation without waiting for projection', async () => {
  const { captures, first } = await readyProbe();
  const outgoing = captures.at(-1).ydoc;
  outgoing.getMap('entities').set('concept', entityRecord({ concept_uuid: 'concept', label: 'Delete me' }));
  await captures.at(-1).confirmPendingChanges();
  const before = first.requests.length;
  first.sequence = 2;
  first.appliedSequence = 1;

  // No render or settling interval between the editor flush and navigation.
  outgoing.getMap('entities').delete('concept');
  const accepted = await captures.at(-1).confirmPendingChanges();

  expect(accepted).toBe(true);
  expect(first.requests.slice(before)).toEqual([expect.objectContaining({
    type: 'accept', room_generation: 'shared-generation', flushed: true,
  })]);
  await expect.poll(() => captures.at(-1).collaborationSession.acceptedSequence).toBe(2);
  expect(captures.at(-1).collaborationSession.appliedSequence).toBe(1);
  expect(outgoing.getMap('entities').has('concept')).toBe(false);
});

test('unchanged accepted navigation and same-generation token replacement do not request another acceptance', async () => {
  const { screen, captures, capture, first } = await readyProbe();
  const before = first.requests.length;
  expect(await captures.at(-1).confirmPendingChanges()).toBe(true);
  expect(first.requests.length).toBe(before);

  await screen.rerender(<Probe token={TOKEN_B} capture={capture} />);
  await expect.poll(() => transport.instances.length).toBe(2);
  const incoming = transport.instances[1];
  await act(async () => incoming.options.onSynced({ state: true }));

  expect(await captures.at(-1).confirmPendingChanges()).toBe(true);
  expect(incoming.requests.filter((request) => request.type === 'accept')).toEqual([]);
  expect(captures.at(-1).persistenceState).toBe('accepted');
});

test('a receipt accepts its captured revision while later edits remain unconfirmed', async () => {
  const { captures, first } = await readyProbe();
  first.autoAccept = false;
  const outgoing = captures.at(-1).ydoc;
  writeWiki(outgoing, 'First update');
  const pending = captures.at(-1).confirmPendingChanges();
  const request = first.requests.at(-1);
  writeWiki(outgoing, 'Later update');

  await act(async () => first.reply(request, { accepted_sequence: 1, applied_sequence: 0 }));

  expect(await pending).toBe(true);
  expect(captures.at(-1).persistenceState).toBe('unconfirmed');
  expect(captures.at(-1).collaborationSession.acceptedSequence).toBe(1);
  expect(readWiki(outgoing)).toBe('Later update');
});

test('navigation during an older in-flight acceptance immediately requests its newly flushed revision next', async () => {
  const { captures, first } = await readyProbe();
  first.autoAccept = false;
  const outgoing = captures.at(-1).ydoc;
  writeWiki(outgoing, 'First update');
  const older = captures.at(-1).confirmPendingChanges();
  const firstRequest = first.requests.at(-1);
  writeWiki(outgoing, 'Flushed before navigation');
  const navigation = captures.at(-1).confirmPendingChanges();
  await act(async () => first.reply(firstRequest, { accepted_sequence: 1 }));
  expect(await older).toBe(true);
  await expect.poll(() => first.requests.at(-1).request_id).not.toBe(firstRequest.request_id);
  await act(async () => first.reply(first.requests.at(-1), { accepted_sequence: 2 }));

  expect(await navigation).toBe(true);
  expect(captures.at(-1).persistenceState).toBe('accepted');
});

test('a receipt from the outgoing token cannot authorize leaving under its replacement', async () => {
  const { screen, captures, capture, first } = await readyProbe();
  first.autoAccept = false;
  writeWiki(captures.at(-1).ydoc, 'Pending old identity');
  const pending = captures.at(-1).confirmPendingChanges();
  const request = first.requests.at(-1);

  await screen.rerender(<Probe token={TOKEN_B} capture={capture} />);
  await act(async () => first.reply(request));

  expect(await pending).toBe(false);
  expect(captures.at(-1).readyForIdentity).toBe(false);
});

test('a changed generation replaces the document and cannot reuse its accepted checkpoint', async () => {
  const { captures, first } = await readyProbe();
  const outgoing = captures.at(-1).ydoc;
  writeWiki(outgoing, 'Unconfirmed old-generation edit');
  mswWorker.use(http.get('*/startup-status/:room', () => HttpResponse.json({
    room_generation: 'new-generation', loadState: 'existing', graph_record_format: 3, activity_capture_format: ACTIVITY_CAPTURE_FORMAT,
  })));

  await act(async () => {
    first.options.onClose({ event: { reason: 'ROOM_GENERATION_CHANGED' } });
    captures.at(-1).reconnect();
  });
  await expect.poll(() => transport.instances.length).toBe(2);

  expect(captures.at(-1).ydoc).not.toBe(outgoing);
  expect(captures.at(-1).readyForIdentity).toBe(false);
  expect(captures.at(-1).collaborationSession.discardedUnconfirmedChanges).toBe(true);
  await act(async () => transport.instances[1].options.onSynced({ state: true }));
  await expect.poll(() => transport.instances[1].requests.filter((request) => request.type === 'accept').length).toBe(1);
  expect(captures.at(-1).readyForIdentity).toBe(true);
});

test('authentication rejection revokes readiness without ordinary reconnect grace', async () => {
  const { captures, first } = await readyProbe();
  await act(async () => first.options.onAuthenticationFailed({ reason: 'AUTHENTICATION_FAILED' }));
  expect(captures.at(-1).readyForIdentity).toBe(false);
  expect(captures.at(-1).isSynced).toBe(false);
  expect(captures.at(-1).isReady).toBe(false);
  expect(captures.at(-1).errorKind).toBe('authentication-failed');
  expect(await captures.at(-1).confirmPendingChanges()).toBe(false);
});

test('journal failure refuses navigation, retains edits, and does not heuristically retry explicit acceptance', async () => {
  const { captures, first } = await readyProbe();
  first.autoAccept = false;
  const outgoing = captures.at(-1).ydoc;
  writeWiki(outgoing, 'Not yet accepted');
  const pending = captures.at(-1).confirmPendingChanges();
  const before = first.requests.length;
  await act(async () => first.reply(first.requests.at(-1), {
    status: 'error', errorCode: 'JOURNAL_CAPACITY_EXCEEDED',
  }));

  expect(await pending).toBe(false);
  expect(captures.at(-1).persistenceState).toBe('failed');
  expect(captures.at(-1).collaborationSession.acceptanceError).toBe('JOURNAL_CAPACITY_EXCEEDED');
  expect(readWiki(outgoing)).toBe('Not yet accepted');
  expect(first.requests.length).toBe(before);
});

test('projection status advances application independently of local acceptance', async () => {
  const { captures, first } = await readyProbe();
  first.sequence = 3;
  first.appliedSequence = 1;
  writeWiki(captures.at(-1).ydoc, 'Accepted content');
  await captures.at(-1).confirmPendingChanges();
  first.appliedSequence = 3;

  expect(await captures.at(-1).requestProjectionStatus()).toBe(true);
  await expect.poll(() => captures.at(-1).collaborationSession.appliedSequence).toBe(3);
  expect(captures.at(-1).persistenceState).toBe('accepted');
});

test('remote hydration and derived metadata do not invalidate a cached acceptance', async () => {
  const { captures, first } = await readyProbe();
  const outgoing = captures.at(-1).ydoc;
  outgoing.getMap('entities').set('concept', entityRecord({ concept_uuid: 'concept', label: 'Title' }));
  await captures.at(-1).confirmPendingChanges();
  const before = first.requests.length;
  outgoing.transact(() => outgoing.getMap('entities').get('concept').set('has_wiki', true));
  outgoing.transact(() => outgoing.getMap('wikis').set('concept', 'registered'), 'wiki:register');
  outgoing.transact(() => outgoing.getXmlElement('wiki-root-hydrated').insert(0, [new Y.XmlText('Hydrated content')]), 'typedb:hydrate');

  expect(await captures.at(-1).confirmPendingChanges()).toBe(true);
  expect(first.requests.length).toBe(before);
});

test('a receipt for another request or generation cannot confirm current edits', async () => {
  const { captures, first } = await readyProbe();
  first.autoAccept = false;
  writeWiki(captures.at(-1).ydoc, 'Current content');
  let completed = false;
  const pending = captures.at(-1).confirmPendingChanges();
  void pending.then(() => { completed = true; });
  const request = first.requests.at(-1);
  await act(async () => {
    first.reply(request, { request_id: 'other-request' });
    first.reply(request, { room_generation: 'obsolete-generation' });
  });
  expect(completed).toBe(false);
  expect(captures.at(-1).persistenceState).toBe('accepting');
  await act(async () => first.reply(request));
  expect(await pending).toBe(true);
});

test('acceptance timeout retains unconfirmed content without retrying the explicit barrier', async () => {
  const { captures, first } = await readyProbe();
  first.autoAccept = false;
  vi.useFakeTimers();
  try {
    writeWiki(captures.at(-1).ydoc, 'Waiting for the journal');
    const pending = captures.at(-1).confirmPendingChanges();
    const before = first.requests.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(await pending).toBe(false);
    expect(captures.at(-1).persistenceState).toBe('failed');
    expect(captures.at(-1).collaborationSession.acceptanceError).toBe('ACCEPTANCE_TIMEOUT');
    expect(readWiki(captures.at(-1).ydoc)).toBe('Waiting for the journal');
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(first.requests.length).toBe(before);
  } finally {
    vi.useRealTimers();
  }
});

test('clearing a wiki invalidates its acceptance even when the state vector does not advance', async () => {
  const { captures, first } = await readyProbe();
  const outgoing = captures.at(-1).ydoc;
  writeWiki(outgoing, 'Remove this wiki');
  await captures.at(-1).confirmPendingChanges();
  const before = first.requests.length;
  const vector = Y.encodeStateVector(outgoing);
  const root = outgoing.getXmlElement('wiki-root-concept');
  root.delete(0, root.length);
  expect(Y.encodeStateVector(outgoing)).toEqual(vector);

  expect(await captures.at(-1).confirmPendingChanges()).toBe(true);
  expect(first.requests.length).toBe(before + 1);
});

test('same-generation reconnect keeps a clean acceptance without another barrier', async () => {
  const { captures, first } = await readyProbe();
  const outgoing = captures.at(-1).ydoc;
  await act(async () => {
    first.options.onClose({ event: { reason: 'Connection Timeout' } });
    captures.at(-1).reconnect();
  });
  await expect.poll(() => transport.instances.length).toBe(2);
  const incoming = transport.instances[1];
  await act(async () => incoming.options.onSynced({ state: true }));

  expect(captures.at(-1).ydoc).toBe(outgoing);
  expect(await captures.at(-1).confirmPendingChanges()).toBe(true);
  expect(incoming.requests.filter((request) => request.type === 'accept')).toEqual([]);
});

test('removing a wiki registry entry invalidates acceptance while its content root survives', async () => {
  const { captures, first } = await readyProbe();
  const outgoing = captures.at(-1).ydoc;
  outgoing.getMap('entities').set('concept', entityRecord({ concept_uuid: 'concept', label: 'Wiki owner' }));
  outgoing.getMap('wikis').set('concept', 'registered');
  writeWiki(outgoing, 'Content to clear');
  await captures.at(-1).confirmPendingChanges();
  const before = first.requests.length;

  outgoing.getMap('wikis').delete('concept');
  expect(readWiki(outgoing)).toBe('Content to clear');
  expect(await captures.at(-1).confirmPendingChanges()).toBe(true);
  expect(first.requests.length).toBe(before + 1);
});

test.each([
  ['graph value', (document) => document.getMap('entities').get('concept').set('label', 'Remote title')],
  ['delete-only graph change', (document) => document.getMap('entities').delete('concept')],
  ['wiki content', (document) => writeWiki(document, 'Remote wiki text')],
])('remote persistable edits invalidate the accepted document checkpoint: %s', async (_kind, mutateRemote) => {
  const { captures, first } = await readyProbe();
  const outgoing = captures.at(-1).ydoc;
  outgoing.getMap('entities').set('concept', entityRecord({ concept_uuid: 'concept', label: 'Original title' }));
  writeWiki(outgoing, 'Original wiki text');
  await captures.at(-1).confirmPendingChanges();
  const before = first.requests.length;
  const remote = new Y.Doc();
  Y.applyUpdate(remote, Y.encodeStateAsUpdate(outgoing));
  mutateRemote(remote);
  Y.applyUpdate(outgoing, Y.encodeStateAsUpdate(remote));
  remote.destroy();

  expect(await captures.at(-1).confirmPendingChanges()).toBe(true);
  expect(first.requests.length).toBe(before + 1);
});

test('identical resynchronization preserves the accepted document checkpoint', async () => {
  const { captures, first } = await readyProbe();
  const outgoing = captures.at(-1).ydoc;
  outgoing.getMap('entities').set('concept', entityRecord({ concept_uuid: 'concept', label: 'Original title' }));
  writeWiki(outgoing, 'Original wiki text');
  await captures.at(-1).confirmPendingChanges();
  const before = first.requests.length;
  Y.applyUpdate(outgoing, Y.encodeStateAsUpdate(outgoing));

  expect(await captures.at(-1).confirmPendingChanges()).toBe(true);
  expect(first.requests.length).toBe(before);
});

test('initial room hydration is not mistaken for unaccepted editing', async () => {
  const captures = [];
  await render(<Probe capture={(value) => captures.push(value)} />);
  await expect.poll(() => transport.instances.length).toBe(1);
  const first = transport.instances[0];
  const server = new Y.Doc();
  server.getMap('entities').set('concept', entityRecord({ concept_uuid: 'concept', label: 'Hydrated title' }));
  writeWiki(server, 'Hydrated wiki');
  Y.applyUpdate(first.options.document, Y.encodeStateAsUpdate(server));
  server.destroy();
  await act(async () => first.options.onSynced({ state: true }));
  await expect.poll(() => captures.at(-1).persistenceState).toBe('accepted');

  expect(captures.at(-1).collaborationSession.documentVersion).toBe(0);
  expect(first.requests.filter((request) => request.type === 'accept').length).toBe(1);
});

test('changed content received during same-generation resynchronization invalidates the old receipt', async () => {
  const { captures, first } = await readyProbe();
  const outgoing = captures.at(-1).ydoc;
  outgoing.getMap('entities').set('concept', entityRecord({ concept_uuid: 'concept', label: 'Original title' }));
  await captures.at(-1).confirmPendingChanges();
  await act(async () => {
    first.options.onClose({ event: { reason: 'Connection Timeout' } });
    captures.at(-1).reconnect();
  });
  await expect.poll(() => transport.instances.length).toBe(2);
  const incoming = transport.instances[1];
  const remote = new Y.Doc();
  Y.applyUpdate(remote, Y.encodeStateAsUpdate(outgoing));
  remote.getMap('entities').get('concept').set('label', 'Changed while disconnected');
  Y.applyUpdate(outgoing, Y.encodeStateAsUpdate(remote));
  remote.destroy();
  await act(async () => incoming.options.onSynced({ state: true }));
  await expect.poll(() => incoming.requests.filter((request) => request.type === 'accept').length).toBe(1);

  expect(captures.at(-1).ydoc).toBe(outgoing);
});

test('registry bookkeeping without an existing wiki content root preserves acceptance', async () => {
  const { captures, first } = await readyProbe();
  const outgoing = captures.at(-1).ydoc;
  const before = first.requests.length;
  outgoing.getMap('wikis').set('unowned', 'registered');
  outgoing.getMap('wikis').delete('unowned');

  expect(await captures.at(-1).confirmPendingChanges()).toBe(true);
  expect(first.requests.length).toBe(before);
});

test('restoring a wiki registry entry during acceptance cannot confirm only the deletion', async () => {
  const { captures, first } = await readyProbe();
  const document = captures.at(-1).ydoc;
  await act(async () => {
    document.getMap('entities').set('concept', entityRecord({ concept_uuid: 'concept', label: 'Wiki owner' }));
    document.getMap('wikis').set('concept', 'wiki-root-concept');
    writeWiki(document, 'Retained article');
    await captures.at(-1).confirmPendingChanges();
  });
  first.autoAccept = false;
  await act(async () => document.getMap('wikis').delete('concept'));
  let deleting;
  await act(async () => {
    deleting = captures.at(-1).confirmPendingChanges();
  });
  await act(async () => document.getMap('wikis').set('concept', 'wiki-root-concept'));
  await act(async () => {
    first.reply();
    await deleting;
  });
  expect(captures.at(-1).persistenceState).toBe('unconfirmed');
  expect(readWiki(document)).toBe('Retained article');
  first.autoAccept = true;
  await act(async () => {
    expect(await captures.at(-1).confirmPendingChanges()).toBe(true);
  });
  expect(captures.at(-1).persistenceState).toBe('accepted');
});

const ATTEMPT_ID = '2b7c2f2e-3f0b-4c25-9b52-5d1c0f6f2a11';
const captureResult = (request, overrides = {}) => ({
  type: 'publish-capture-result', request_id: request.request_id, room_generation: request.room_generation,
  attempt_id: request.attempt_id, status: 'ok', ...overrides,
});

test('capturePublication flushes pending updates, sends the barrier frame and resolves on its result', async () => {
  const { captures, first } = await readyProbe();
  first.autoAccept = false;
  writeWiki(captures.at(-1).ydoc, 'Edited just before publishing');
  let pending;
  await act(async () => { pending = captures.at(-1).capturePublication(ATTEMPT_ID); });
  const request = first.requests.at(-1);
  expect(request).toMatchObject({ type: 'publish-capture', room_generation: 'shared-generation', attempt_id: ATTEMPT_ID, flushed: true });

  await act(async () => first.options.onStateless({ payload: JSON.stringify(captureResult(request)) }));
  expect(await pending).toEqual({ status: 'ok' });
});

test('capturePublication reports the server error code and ignores results for another request or attempt', async () => {
  const { captures, first } = await readyProbe();
  first.autoAccept = false;
  let pending;
  await act(async () => { pending = captures.at(-1).capturePublication(ATTEMPT_ID); });
  const request = first.requests.at(-1);
  let settled = false;
  void pending.then(() => { settled = true; });
  await act(async () => {
    first.options.onStateless({ payload: JSON.stringify(captureResult(request, { request_id: 'other' })) });
    first.options.onStateless({ payload: JSON.stringify(captureResult(request, { attempt_id: '00000000-0000-4000-8000-000000000000' })) });
    first.options.onStateless({ payload: JSON.stringify(captureResult(request, { room_generation: 'obsolete-generation' })) });
  });
  expect(settled).toBe(false);

  await act(async () => first.options.onStateless({ payload: JSON.stringify(captureResult(request, { status: 'error', errorCode: 'CHECKPOINT_MISMATCH' })) }));
  expect(await pending).toEqual({ status: 'error', errorCode: 'CHECKPOINT_MISMATCH' });
});

test('capturePublication fails closed when the connection is lost while the barrier is pending', async () => {
  const { captures, first } = await readyProbe();
  first.autoAccept = false;
  let pending;
  await act(async () => { pending = captures.at(-1).capturePublication(ATTEMPT_ID); });
  await act(async () => first.options.onClose({ event: { reason: 'Connection Timeout' } }));
  expect(await pending).toEqual({ status: 'error', errorCode: 'COLLABORATION_UNAVAILABLE' });
  expect(first.requests.filter((request) => request.type === 'publish-capture')).toHaveLength(1);
  expect(await captures.at(-1).capturePublication(ATTEMPT_ID)).toEqual({ status: 'error', errorCode: 'COLLABORATION_UNAVAILABLE' });
});

test('capturePublication rejects a missing attempt id without contacting the server', async () => {
  const { captures, first } = await readyProbe();
  expect(await captures.at(-1).capturePublication('')).toEqual({ status: 'error', errorCode: 'INVALID_REQUEST' });
  expect(first.requests.filter((request) => request.type === 'publish-capture')).toEqual([]);
});
