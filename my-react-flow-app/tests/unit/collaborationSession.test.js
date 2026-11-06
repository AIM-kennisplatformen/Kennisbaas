import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import {
  CollaborationConnection,
  CollaborationEditing,
  CollaborationPersistence,
  collaborationSessionReducer,
  createCollaborationSession,
  isCurrentCollaborationAttempt,
  isCollaborationIdentityCurrent,
  offlineRemainingMs,
  retryDelayMs,
  runUserMutation,
  selectDocumentForGeneration,
} from '../../src/collaboration/collaborationSession';

describe('collaboration session state', () => {
  it('keeps connection, editing, and persistence as independent state fields', () => {
    const initial = createCollaborationSession();
    const disconnected = collaborationSessionReducer(initial, {
      type: 'disconnected',
      now: 1_000,
      graceMs: 120_000,
    });

    expect(disconnected).toMatchObject({
      connection: CollaborationConnection.DISCONNECTED,
      editing: CollaborationEditing.GRACE,
      persistence: CollaborationPersistence.UNCONFIRMED,
      disconnectedAt: 1_000,
      editBlockAt: 121_000,
    });
    expect(offlineRemainingMs(disconnected, 61_000)).toBe(60_000);
  });

  it('does not let duplicate close callbacks extend the absolute edit deadline', () => {
    const first = collaborationSessionReducer(createCollaborationSession(), {
      type: 'disconnected',
      now: 1_000,
      graceMs: 120_000,
    });
    const duplicate = collaborationSessionReducer(first, {
      type: 'disconnected',
      now: 40_000,
      graceMs: 120_000,
    });
    const blocked = collaborationSessionReducer(duplicate, { type: 'deadline', now: 121_000 });

    expect(duplicate.editBlockAt).toBe(121_000);
    expect(blocked.editing).toBe(CollaborationEditing.BLOCKED);
  });

  it('authentication rejection cancels in-flight acceptance without erasing the older accepted checkpoint', () => {
    const state = {
      ...createCollaborationSession(),
      documentVersion: 2, acceptedDocumentVersion: 1,
      persistence: CollaborationPersistence.ACCEPTING, acceptanceAttemptId: 7,
      acceptedSequence: 8, appliedSequence: 5,
    };
    const rejected = collaborationSessionReducer(state, { type: 'authentication_failed', now: 2_000 });

    expect(rejected).toMatchObject({
      editing: CollaborationEditing.BLOCKED,
      persistence: CollaborationPersistence.UNCONFIRMED,
      acceptanceAttemptId: null, acceptedSequence: 8, appliedSequence: 5,
      acceptedDocumentVersion: 1, documentVersion: 2,
    });
  });

  it('format rejection blocks an existing offline composition without losing unconfirmed revision or receipt', () => {
    const state = {
      ...createCollaborationSession(),
      connection: CollaborationConnection.DISCONNECTED,
      editing: CollaborationEditing.GRACE, editBlockAt: 2_000,
      documentVersion: 2, acceptedDocumentVersion: 1,
      acceptedSequence: 8, appliedSequence: 5,
      persistence: CollaborationPersistence.ACCEPTING, acceptanceAttemptId: 7,
    };
    const rejected = collaborationSessionReducer(state, { type: 'format_mismatch' });
    const mutation = vi.fn();
    expect(runUserMutation(rejected, mutation, { now: 3_000, compositionStartedAt: 1_000 })).toBe(false);
    expect(mutation).not.toHaveBeenCalled();
    expect(rejected).toMatchObject({
      editing: CollaborationEditing.BLOCKED, editBlockAt: null,
      documentVersion: 2, acceptedDocumentVersion: 1,
      acceptedSequence: 8, appliedSequence: 5,
      persistence: CollaborationPersistence.UNCONFIRMED, acceptanceAttemptId: null,
    });
  });

  it('accepts journal receipts only for the current generation and request', () => {
    let state = collaborationSessionReducer(createCollaborationSession(), {
      type: 'preflight_succeeded', generation: 'generation-one',
    });
    state = collaborationSessionReducer(state, { type: 'acceptance_started', attemptId: 7 });
    const receipt = {
      type: 'acceptance_succeeded', attemptId: 7, generation: 'generation-one',
      acceptedDocumentVersion: 0, acceptedAt: '2026-10-08T12:00:00.000Z',
      kbId: 'kb-one', dataEpoch: 'epoch-one', acceptedSequence: 8, appliedSequence: 5,
    };
    const obsolete = collaborationSessionReducer(state, { ...receipt, attemptId: 6 });
    const accepted = collaborationSessionReducer(state, receipt);

    expect(obsolete).toBe(state);
    expect(accepted).toMatchObject({
      persistence: CollaborationPersistence.ACCEPTED,
      lastAcceptedAt: '2026-10-08T12:00:00.000Z',
      acceptedSequence: 8, appliedSequence: 5, kbId: 'kb-one', dataEpoch: 'epoch-one',
    });
  });

  it('retains the captured receipt while later content remains unconfirmed', () => {
    let state = collaborationSessionReducer(createCollaborationSession(), {
      type: 'preflight_succeeded', generation: 'generation-one',
    });
    state = collaborationSessionReducer(state, { type: 'local_mutation', documentVersion: 1 });
    state = collaborationSessionReducer(state, { type: 'acceptance_started', attemptId: 9 });
    state = collaborationSessionReducer(state, { type: 'local_mutation', documentVersion: 2 });
    const result = collaborationSessionReducer(state, {
      type: 'acceptance_succeeded', attemptId: 9, generation: 'generation-one',
      acceptedDocumentVersion: 1, acceptedAt: '2026-10-08T12:00:00.000Z',
      kbId: 'kb-one', dataEpoch: 'epoch-one', acceptedSequence: 8, appliedSequence: 5,
    });

    expect(result).toMatchObject({
      persistence: CollaborationPersistence.UNCONFIRMED,
      acceptanceAttemptId: null, acceptedDocumentVersion: 1,
      acceptedSequence: 8, appliedSequence: 5, lastAcceptedAt: '2026-10-08T12:00:00.000Z',
    });
  });

  it('preserves an accepted revision across disconnect, sync, and same-KB token replacement', () => {
    let state = collaborationSessionReducer(createCollaborationSession(), {
      type: 'preflight_succeeded', generation: 'generation-one',
    });
    state = collaborationSessionReducer(state, { type: 'acceptance_started', attemptId: 1 });
    state = collaborationSessionReducer(state, {
      type: 'acceptance_succeeded', attemptId: 1, generation: 'generation-one',
      acceptedDocumentVersion: 0, acceptedSequence: 4, appliedSequence: 2,
      kbId: 'kb-one', dataEpoch: 'epoch-one', acceptedAt: '2026-10-08T12:00:00.000Z',
    });
    state = collaborationSessionReducer(state, { type: 'disconnected', now: 1_000, graceMs: 120_000 });
    state = collaborationSessionReducer(state, { type: 'identity_changed', knowledgebaseChanged: false });
    state = collaborationSessionReducer(state, { type: 'synced' });

    expect(state.persistence).toBe(CollaborationPersistence.ACCEPTED);
    expect(state.acceptedSequence).toBe(4);
    expect(state.appliedSequence).toBe(2);
  });

  it('advances TypeDB application without accepting later local edits or regressing checkpoints', () => {
    const state = {
      ...createCollaborationSession(), roomGeneration: 'generation-one',
      kbId: 'kb-one', dataEpoch: 'epoch-one', acceptedSequence: 4, appliedSequence: 1,
      persistence: CollaborationPersistence.UNCONFIRMED,
    };
    const applied = collaborationSessionReducer(state, {
      type: 'projection_status', generation: 'generation-one',
      kbId: 'kb-one', dataEpoch: 'epoch-one', acceptedSequence: 4, appliedSequence: 4,
    });
    const obsolete = collaborationSessionReducer(applied, {
      type: 'projection_status', generation: 'old-generation',
      kbId: 'kb-one', dataEpoch: 'epoch-one', acceptedSequence: 4, appliedSequence: 2,
    });

    expect(applied.appliedSequence).toBe(4);
    expect(applied.persistence).toBe(CollaborationPersistence.UNCONFIRMED);
    expect(obsolete).toBe(applied);
  });

  it.each([
    ['kb-one', 'epoch-one', 6, 6],
    ['kb-two', 'epoch-one', 5, 3],
    ['kb-one', 'epoch-two', 5, 3],
  ])('keeps receipt watermarks scoped to %s / %s', (kbId, dataEpoch, acceptedSequence, appliedSequence) => {
    let state = {
      ...createCollaborationSession(), roomGeneration: 'generation-one',
      kbId: 'kb-one', dataEpoch: 'epoch-one', acceptedSequence: 4, appliedSequence: 3,
      acceptanceAttemptId: 7,
    };
    state = collaborationSessionReducer(state, {
      type: 'projection_status', generation: 'generation-one',
      kbId: 'kb-one', dataEpoch: 'epoch-one', acceptedSequence: 6, appliedSequence: 6,
    });
    state = collaborationSessionReducer(state, {
      type: 'acceptance_succeeded', attemptId: 7, generation: 'generation-one',
      kbId, dataEpoch, acceptedSequence: 5, appliedSequence: 3, acceptedDocumentVersion: 0,
    });
    expect(state).toMatchObject({ kbId, dataEpoch, acceptedSequence, appliedSequence });
  });
  it('clears ordinary reconnect grace for an identity replacement without discarding same-KB changes', () => {
    let previous = collaborationSessionReducer(createCollaborationSession(), { type: 'local_mutation' });
    previous = collaborationSessionReducer(previous, { type: 'disconnected', now: 1_000, graceMs: 120_000 });

    const replaced = collaborationSessionReducer(previous, { type: 'identity_changed', knowledgebaseChanged: false });

    expect(replaced).toMatchObject({
      connection: CollaborationConnection.PREFLIGHT,
      editing: CollaborationEditing.ENABLED,
      persistence: CollaborationPersistence.UNCONFIRMED,
      disconnectedAt: null,
      editBlockAt: null,
      documentVersion: 1,
    });
  });

  it('does not carry the outgoing room generation or document version into a different KB', () => {
    let previous = collaborationSessionReducer(createCollaborationSession(), { type: 'local_mutation' });
    previous = collaborationSessionReducer(previous, { type: 'preflight_succeeded', generation: 'outgoing' });

    const replaced = collaborationSessionReducer(previous, { type: 'identity_changed', knowledgebaseChanged: true });

    expect(replaced.roomGeneration).toBeNull();
    expect(replaced.documentVersion).toBe(0);
    expect(replaced.discardedUnconfirmedChanges).toBe(false);
  });
});

describe('knowledgebase and generation-bound browser documents', () => {
  it('reuses the Y.Doc for the same knowledgebase and generation across token replacement', () => {
    const currentDocument = { destroy: vi.fn() };
    const createDocument = vi.fn(() => ({ destroy: vi.fn() }));

    const result = selectDocumentForGeneration({
      currentDocument,
      currentKnowledgebase: 'demand',
      nextKnowledgebase: 'demand',
      currentGeneration: 'generation-one',
      nextGeneration: 'generation-one',
      createDocument,
    });

    expect(result).toEqual({ document: currentDocument, reused: true });
    expect(currentDocument.destroy).not.toHaveBeenCalled();
    expect(createDocument).not.toHaveBeenCalled();
  });

  it('destroys the old Y.Doc before creating a document for a changed generation', () => {
    const order = [];
    const currentDocument = { destroy: vi.fn(() => order.push('destroy')) };
    const replacement = { destroy: vi.fn() };
    const createDocument = vi.fn(() => {
      order.push('create');
      return replacement;
    });

    const result = selectDocumentForGeneration({
      currentDocument,
      currentKnowledgebase: 'demand',
      nextKnowledgebase: 'demand',
      currentGeneration: 'generation-one',
      nextGeneration: 'generation-two',
      createDocument,
    });

    expect(result).toEqual({ document: replacement, reused: false });
    expect(order).toEqual(['destroy', 'create']);
  });

  it('replaces the Y.Doc across knowledgebases even when generation strings match', () => {
    const currentDocument = { destroy: vi.fn() };
    const replacement = { destroy: vi.fn() };

    const result = selectDocumentForGeneration({
      currentDocument,
      currentKnowledgebase: 'demand',
      nextKnowledgebase: 'music',
      currentGeneration: 'shared-generation',
      nextGeneration: 'shared-generation',
      createDocument: () => replacement,
    });

    expect(result).toEqual({ document: replacement, reused: false });
    expect(currentDocument.destroy).toHaveBeenCalledOnce();
  });

  it('rejects callbacks from obsolete attempts, documents, generations, and knowledgebases', () => {
    const document = {};
    const current = {
      attemptId: 4,
      knowledgebase: 'music',
      token: 'token-one',
      localOnly: false,
      generation: 'generation-four',
      document,
    };

    expect(isCurrentCollaborationAttempt(current, { ...current })).toBe(true);
    expect(isCurrentCollaborationAttempt(current, { ...current, attemptId: 3 })).toBe(false);
    expect(isCurrentCollaborationAttempt(current, { ...current, knowledgebase: 'other' })).toBe(false);
    expect(isCurrentCollaborationAttempt(current, { ...current, token: 'token-two' })).toBe(false);
    expect(isCurrentCollaborationAttempt(current, { ...current, localOnly: true })).toBe(false);
    expect(isCurrentCollaborationAttempt(current, { ...current, generation: 'old' })).toBe(false);
    expect(isCurrentCollaborationAttempt(current, { ...current, document: {} })).toBe(false);
  });
});

describe('collaboration identity ownership', () => {
  const identity = { knowledgebase: 'demand', token: 'team-one', localOnly: false };

  it('rejects outgoing ownership immediately when the requested token or knowledgebase changes', () => {
    expect(isCollaborationIdentityCurrent(identity, { ...identity })).toBe(true);
    expect(isCollaborationIdentityCurrent(identity, { ...identity, token: 'team-two' })).toBe(false);
    expect(isCollaborationIdentityCurrent(identity, { ...identity, knowledgebase: 'music' })).toBe(false);
    expect(isCollaborationIdentityCurrent(identity, { ...identity, localOnly: true })).toBe(false);
    expect(isCollaborationIdentityCurrent(null, identity)).toBe(false);
  });

  it('does not bind identity ownership to ordinary transport connection state', () => {
    const disconnectedOwner = { ...identity, connection: CollaborationConnection.DISCONNECTED };

    expect(isCollaborationIdentityCurrent(disconnectedOwner, identity)).toBe(true);
  });
});

describe('application retry policy', () => {
  it('uses bounded deterministic delays', () => {
    expect([0, 1, 2, 20].map(retryDelayMs)).toEqual([250, 500, 1_000, 5_000]);
  });
});

describe('user mutation guard', () => {
  it('rejects mismatched identity writes even for a composition begun before the offline deadline', () => {
    const document = new Y.Doc();
    const wiki = document.getMap('wikis');
    wiki.set('concept', 'Outgoing wiki');

    const accepted = runUserMutation(
      { editing: CollaborationEditing.BLOCKED, editBlockAt: 121_000 },
      () => wiki.set('concept', 'Mismatched identity wiki'),
      { identityMatches: false, now: 121_100, compositionStartedAt: 120_900 },
    );

    expect(accepted).toBe(false);
    expect(wiki.get('concept')).toBe('Outgoing wiki');
    document.destroy();
  });

  it('authentication rejection never grants the offline-deadline exception to a pending IME composition', () => {
    const document = new Y.Doc();
    const wiki = document.getMap('wikis');
    wiki.set('concept', 'Original wiki');
    const offline = collaborationSessionReducer(createCollaborationSession(), {
      type: 'disconnected', now: 1_000, graceMs: 120_000,
    });
    const rejected = collaborationSessionReducer(offline, { type: 'authentication_failed', now: 2_000 });

    const accepted = runUserMutation(rejected, () => wiki.set('concept', 'Rejected composition'), {
      now: 2_500, compositionStartedAt: 1_500,
    });

    expect(accepted).toBe(false);
    expect(wiki.get('concept')).toBe('Original wiki');
    document.destroy();
  });

  it('rejects mismatched identity writes before any ordinary offline deadline', () => {
    const document = new Y.Doc();

    const accepted = runUserMutation(
      createCollaborationSession(),
      () => document.getMap('wikis').set('concept', 'Wrong identity'),
      { identityMatches: false },
    );

    expect(accepted).toBe(false);
    expect(document.getMap('wikis').size).toBe(0);
    document.destroy();
  });

  it('blocks mutations at the function boundary after editing pauses', () => {
    const mutation = vi.fn();
    const accepted = runUserMutation(
      { editing: CollaborationEditing.BLOCKED, editBlockAt: 121_000 },
      mutation,
      { now: 121_000 },
    );

    expect(accepted).toBe(false);
    expect(mutation).not.toHaveBeenCalled();
  });

  it('allows only an IME composition that began before the deadline to finish', () => {
    const continuing = vi.fn();
    const fresh = vi.fn();
    const session = { editing: CollaborationEditing.BLOCKED, editBlockAt: 121_000 };

    expect(runUserMutation(session, continuing, {
      now: 121_100,
      compositionStartedAt: 120_900,
    })).toBe(true);
    expect(runUserMutation(session, fresh, {
      now: 121_100,
      compositionStartedAt: 121_050,
    })).toBe(false);
    expect(continuing).toHaveBeenCalledOnce();
    expect(fresh).not.toHaveBeenCalled();
  });
});
