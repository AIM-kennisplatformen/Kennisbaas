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
  ACCEPTING: 'accepting',
  ACCEPTED: 'accepted',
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
    acceptanceAttemptId: null,
    lastAcceptedAt: null,
    acceptedDocumentVersion: null,
    acceptedSequence: null,
    appliedSequence: null,
    kbId: null,
    dataEpoch: null,
    acceptanceError: null,
    discardedUnconfirmedChanges: false,
    documentVersion: 0,
  };
}
export function collaborationSessionReducer(state, event) {
  switch (event.type) {
    case 'identity_changed':
      return event.knowledgebaseChanged || event.accountChanged
        ? createCollaborationSession()
        : {
          ...state,
          connection: CollaborationConnection.PREFLIGHT,
          editing: CollaborationEditing.ENABLED,
          persistence: state.acceptedDocumentVersion === state.documentVersion
            ? CollaborationPersistence.ACCEPTED
            : CollaborationPersistence.UNCONFIRMED,
          acceptanceAttemptId: null,
          disconnectedAt: null,
          editBlockAt: null,
        };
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
        persistence: state.acceptedDocumentVersion === state.documentVersion
          ? CollaborationPersistence.ACCEPTED
          : CollaborationPersistence.UNCONFIRMED,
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
        persistence: state.acceptedDocumentVersion === state.documentVersion
          ? CollaborationPersistence.ACCEPTED
          : CollaborationPersistence.UNCONFIRMED,
        acceptanceAttemptId: null,
        disconnectedAt: event.now,
        editBlockAt: event.now + event.graceMs,
      };
    }
    case 'format_mismatch':
    case 'authentication_failed':
      return {
        ...state,
        connection: CollaborationConnection.DISCONNECTED,
        editing: CollaborationEditing.BLOCKED,
        persistence: state.acceptedDocumentVersion === state.documentVersion
          ? CollaborationPersistence.ACCEPTED
          : CollaborationPersistence.UNCONFIRMED,
        acceptanceAttemptId: null,
        editBlockAt: null,
      };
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
      return {
        ...state,
        persistence: CollaborationPersistence.UNCONFIRMED,
        documentVersion: event.documentVersion ?? state.documentVersion + 1,
        acceptanceError: null,
      };
    case 'acceptance_started':
      return {
        ...state,
        persistence: CollaborationPersistence.ACCEPTING,
        acceptanceAttemptId: event.attemptId,
        acceptanceError: null,
      };
    case 'acceptance_succeeded':
      if (
        event.attemptId !== state.acceptanceAttemptId
        || event.generation !== state.roomGeneration
      ) {
        return state;
      }
      return {
        ...state,
        persistence: event.acceptedDocumentVersion === state.documentVersion
          ? CollaborationPersistence.ACCEPTED
          : CollaborationPersistence.UNCONFIRMED,
        acceptanceAttemptId: null,
        acceptedDocumentVersion: event.acceptedDocumentVersion,
        lastAcceptedAt: event.acceptedAt,
        acceptedSequence: state.kbId === event.kbId && state.dataEpoch === event.dataEpoch
          ? Math.max(state.acceptedSequence, event.acceptedSequence) : event.acceptedSequence,
        appliedSequence: state.kbId === event.kbId && state.dataEpoch === event.dataEpoch
          ? Math.max(state.appliedSequence, event.appliedSequence) : event.appliedSequence,
        kbId: event.kbId,
        dataEpoch: event.dataEpoch,
        acceptanceError: null,
      };
    case 'acceptance_failed':
      if (event.attemptId !== state.acceptanceAttemptId) return state;
      return {
        ...state,
        persistence: CollaborationPersistence.FAILED,
        acceptanceAttemptId: null,
        acceptanceError: event.errorCode,
      };
    case 'projection_status':
      if (
        event.generation !== state.roomGeneration
        || event.kbId !== state.kbId
        || event.dataEpoch !== state.dataEpoch
      ) return state;
      return {
        ...state,
        acceptedSequence: Math.max(state.acceptedSequence, event.acceptedSequence),
        appliedSequence: Math.max(state.appliedSequence, event.appliedSequence),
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
  currentKnowledgebase,
  nextKnowledgebase,
  currentGeneration,
  nextGeneration,
  createDocument,
}) {
  if (
    currentDocument
    && currentKnowledgebase === nextKnowledgebase
    && currentGeneration === nextGeneration
  ) {
    return { document: currentDocument, reused: true };
  }
  currentDocument?.destroy();
  return { document: createDocument(), reused: false };
}

export function runUserMutation(
  session,
  mutation,
  { now = Date.now(), compositionStartedAt = null, identityMatches = true } = {},
) {
  if (!identityMatches) return false;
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

export function isCollaborationIdentityCurrent(owner, requested) {
  return owner !== null
    && owner.knowledgebase === requested.knowledgebase
    && owner.token === requested.token
    && owner.localOnly === requested.localOnly;
}

/** Local document ownership only; server authentication still owns actor identity. */
export function isSameCollaborationAccount(first, second) {
  return first !== null && (first.token === second.token
    || (typeof first.accountId === 'string' && first.accountId.length > 0
      && first.accountId === second.accountId));
}

export function isCurrentCollaborationAttempt(current, callback) {
  return current.attemptId === callback.attemptId
    && isCollaborationIdentityCurrent(current, callback)
    && current.generation === callback.generation
    && current.document === callback.document;
}
