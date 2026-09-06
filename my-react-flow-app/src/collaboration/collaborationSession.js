export const CollaborationConnection = Object.freeze({
  PREFLIGHT: 'preflight',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  DISCONNECTED: 'disconnected',
});

export const CollaborationEditing = Object.freeze({
  ENABLED: 'enabled',
  GRACE: 'grace',
  BLOCKED: 'blocked',
});

export const CollaborationPersistence = Object.freeze({
  UNCONFIRMED: 'unconfirmed',
  CONFIRMING: 'confirming',
  CONFIRMED: 'confirmed',
  FAILED: 'failed',
});

export function createCollaborationSession() {
  return {
    connection: CollaborationConnection.PREFLIGHT,
    editing: CollaborationEditing.ENABLED,
    persistence: CollaborationPersistence.UNCONFIRMED,
    roomGeneration: null,
    disconnectedAt: null,
    editBlockAt: null,
    confirmationAttemptId: null,
    lastDurablyConfirmedAt: null,
    discardedUnconfirmedChanges: false,
    documentVersion: 0,
  };
}
export function collaborationSessionReducer(state, event) {
  switch (event.type) {
    case 'preflight_started':
      return state.connection === CollaborationConnection.DISCONNECTED
        ? state
        : { ...state, connection: CollaborationConnection.PREFLIGHT };
    case 'preflight_succeeded':
      return {
        ...state,
        connection: state.connection === CollaborationConnection.DISCONNECTED
          ? CollaborationConnection.DISCONNECTED
          : CollaborationConnection.CONNECTING,
        roomGeneration: event.generation,
      };
    case 'connected':
      return { ...state, connection: CollaborationConnection.CONNECTED };
    case 'synced':
      return {
        ...state,
        connection: CollaborationConnection.CONNECTED,
        editing: CollaborationEditing.ENABLED,
        persistence: CollaborationPersistence.UNCONFIRMED,
        disconnectedAt: null,
        editBlockAt: null,
      };
    case 'disconnected': {
      if (state.connection === CollaborationConnection.DISCONNECTED && state.disconnectedAt !== null) {
        return state;
      }
      return {
        ...state,
        connection: CollaborationConnection.DISCONNECTED,
        editing: CollaborationEditing.GRACE,
        persistence: CollaborationPersistence.UNCONFIRMED,
        disconnectedAt: event.now,
        editBlockAt: event.now + event.graceMs,
      };
    }
    case 'deadline':
      if (
        state.connection !== CollaborationConnection.DISCONNECTED
        || state.editBlockAt === null
        || event.now < state.editBlockAt
        || state.editing === CollaborationEditing.BLOCKED
      ) {
        return state;
      }
      return { ...state, editing: CollaborationEditing.BLOCKED };
    case 'local_mutation':
      if (state.editing === CollaborationEditing.BLOCKED) return state;
      return {
        ...state,
        persistence: CollaborationPersistence.UNCONFIRMED,
        documentVersion: state.documentVersion + 1,
      };
    case 'confirmation_started':
      return {
        ...state,
        persistence: CollaborationPersistence.CONFIRMING,
        confirmationAttemptId: event.attemptId,
      };
    case 'confirmation_succeeded':
      if (
        event.attemptId !== state.confirmationAttemptId
        || event.generation !== state.roomGeneration
      ) {
        return state;
      }
      if ((event.confirmedDocumentVersion ?? state.documentVersion) < state.documentVersion) {
        return {
          ...state,
          persistence: CollaborationPersistence.UNCONFIRMED,
          confirmationAttemptId: null,
        };
      }
      return {
        ...state,
        persistence: CollaborationPersistence.CONFIRMED,
        confirmationAttemptId: null,
        lastDurablyConfirmedAt: event.persistedAt,
      };
    case 'confirmation_failed':
      if (event.attemptId !== state.confirmationAttemptId) return state;
      return {
        ...state,
        persistence: CollaborationPersistence.FAILED,
        confirmationAttemptId: null,
      };
    case 'generation_changed':
      return {
        ...createCollaborationSession(),
        connection: CollaborationConnection.CONNECTING,
        roomGeneration: event.generation,
        discardedUnconfirmedChanges: Boolean(event.hadUnconfirmedChanges),
      };
    default:
      return state;
  }
}

export function offlineRemainingMs(state, currentTime) {
  if (state.editBlockAt === null) return 0;
  return Math.max(0, state.editBlockAt - currentTime);
}

export function retryDelayMs(attempt) {
  return Math.min(5_000, 250 * (2 ** Math.max(0, attempt)));
}

export function selectDocumentForGeneration({
  currentDocument,
  currentGeneration,
  nextGeneration,
  createDocument,
}) {
  if (currentDocument && currentGeneration === nextGeneration) {
    return { document: currentDocument, reused: true };
  }
  currentDocument?.destroy();
  return { document: createDocument(), reused: false };
}

export function runUserMutation(
  session,
  mutation,
  { now = Date.now(), compositionStartedAt = null } = {},
) {
  const continuingComposition = Number.isFinite(compositionStartedAt)
    && Number.isFinite(session.editBlockAt)
    && compositionStartedAt < session.editBlockAt
    && now >= session.editBlockAt;
  if (session.editing === CollaborationEditing.BLOCKED && !continuingComposition) {
    return false;
  }
  mutation();
  return true;
}

export function isCurrentCollaborationAttempt(current, callback) {
  return current.attemptId === callback.attemptId
    && current.knowledgebase === callback.knowledgebase
    && current.generation === callback.generation
    && current.document === callback.document;
}
