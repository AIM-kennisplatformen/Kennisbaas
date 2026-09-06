import { describe, expect, it, vi } from 'vitest';

import {
  CollaborationConnection,
  CollaborationEditing,
  CollaborationPersistence,
  collaborationSessionReducer,
  createCollaborationSession,
  isCurrentCollaborationAttempt,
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

  it('accepts persistence confirmation only for the current generation and attempt', () => {
    let state = collaborationSessionReducer(createCollaborationSession(), {
      type: 'preflight_succeeded',
      generation: 'generation-one',
    });
    state = collaborationSessionReducer(state, { type: 'confirmation_started', attemptId: 7 });
    const obsolete = collaborationSessionReducer(state, {
      type: 'confirmation_succeeded',
      attemptId: 6,
      generation: 'generation-one',
      confirmedDocumentVersion: 0,
      persistedAt: '2026-09-06T12:00:00.000Z',
    });
    const confirmed = collaborationSessionReducer(state, {
      type: 'confirmation_succeeded',
      attemptId: 7,
      generation: 'generation-one',
      confirmedDocumentVersion: 0,
      persistedAt: '2026-09-06T12:00:00.000Z',
    });

    expect(obsolete).toBe(state);
    expect(confirmed.persistence).toBe(CollaborationPersistence.CONFIRMED);
    expect(confirmed.lastDurablyConfirmedAt).toBe('2026-09-06T12:00:00.000Z');
  });

  it('keeps persistence unconfirmed when the document changes during confirmation', () => {
    let state = collaborationSessionReducer(createCollaborationSession(), {
      type: 'preflight_succeeded',
      generation: 'generation-one',
    });
    state = collaborationSessionReducer(state, { type: 'local_mutation' });
    state = collaborationSessionReducer(state, { type: 'confirmation_started', attemptId: 9 });
    state = collaborationSessionReducer(state, { type: 'local_mutation' });
    const result = collaborationSessionReducer(state, {
      type: 'confirmation_succeeded',
      attemptId: 9,
      generation: 'generation-one',
      confirmedDocumentVersion: 1,
      persistedAt: '2026-09-06T12:00:00.000Z',
    });

    expect(result.persistence).toBe(CollaborationPersistence.UNCONFIRMED);
    expect(result.confirmationAttemptId).toBeNull();
    expect(result.lastDurablyConfirmedAt).toBeNull();
  });
});

describe('generation-bound browser documents', () => {
  it('reuses the Y.Doc only for the same generation', () => {
    const currentDocument = { destroy: vi.fn() };
    const createDocument = vi.fn(() => ({ destroy: vi.fn() }));

    const result = selectDocumentForGeneration({
      currentDocument,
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
      currentGeneration: 'generation-one',
      nextGeneration: 'generation-two',
      createDocument,
    });

    expect(result).toEqual({ document: replacement, reused: false });
    expect(order).toEqual(['destroy', 'create']);
  });

  it('rejects callbacks from obsolete attempts, documents, generations, and knowledgebases', () => {
    const document = {};
    const current = {
      attemptId: 4,
      knowledgebase: 'music',
      generation: 'generation-four',
      document,
    };

    expect(isCurrentCollaborationAttempt(current, { ...current })).toBe(true);
    expect(isCurrentCollaborationAttempt(current, { ...current, attemptId: 3 })).toBe(false);
    expect(isCurrentCollaborationAttempt(current, { ...current, knowledgebase: 'other' })).toBe(false);
    expect(isCurrentCollaborationAttempt(current, { ...current, generation: 'old' })).toBe(false);
    expect(isCurrentCollaborationAttempt(current, { ...current, document: {} })).toBe(false);
  });
});

describe('application retry policy', () => {
  it('uses bounded deterministic delays', () => {
    expect([0, 1, 2, 20].map(retryDelayMs)).toEqual([250, 500, 1_000, 5_000]);
  });
});

describe('user mutation guard', () => {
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
