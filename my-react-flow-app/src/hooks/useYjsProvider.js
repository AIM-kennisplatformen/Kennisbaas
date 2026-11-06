import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { HocuspocusProvider } from '@hocuspocus/provider';
import * as Y from 'yjs';

import {
  CollaborationConnection,
  collaborationSessionReducer,
  createCollaborationSession,
  isCollaborationIdentityCurrent,
  isCurrentCollaborationAttempt,
  retryDelayMs,
  selectDocumentForGeneration,
} from '../collaboration/collaborationSession';
import { decodeJwtPayload } from '../utils/authSession';
import { getChangedRecordIds, readGraphRecord } from '../yjs/graphRecords';

const HOCUSPOCUS_URL = import.meta.env.VITE_HOCUSPOCUS_URL || 'ws://localhost:1234';
const HOCUSPOCUS_STATUS_URL = import.meta.env.VITE_HOCUSPOCUS_STATUS_URL || 'http://localhost:1235';
const STARTUP_STATUS_TIMEOUT_MS = 10_000;
const MAX_APPLICATION_RETRIES = 8;
const BACKGROUND_ACCEPTANCE_DELAY_MS = 1_100;
const ACCEPTANCE_TIMEOUT_MS = 10_000;
const OFFLINE_EDIT_GRACE_MS = Number(import.meta.env.VITE_OFFLINE_EDIT_GRACE_MS || 120_000);
export const GRAPH_RECORD_FORMAT = 2;

export const ConnectionState = Object.freeze({
  DISCONNECTED: 'disconnected',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  SYNCED: 'synced',
});

export const StartupState = Object.freeze({
  CHECKING: 'checking',
  CONNECTING: 'connecting',
  READY: 'ready',
  SEEDED: 'missing-doc-and-seeded',
  ERROR: 'error',
});

export const StartupErrorKind = Object.freeze({
  COLLABORATION_UNAVAILABLE: 'collaboration-unavailable',
  SAVED_GRAPH_UNAVAILABLE: 'saved-graph-unavailable',
  AUTHENTICATION_FAILED: 'authentication-failed',
  GRAPH_FORMAT_MISMATCH: 'graph-format-mismatch',
});

function createStartupError(kind, reason = null) {
  return { kind, reason };
}

function isTokenStructurallyValid(token) {
  if (typeof token !== 'string' || token.split('.').length !== 3) return false;
  const payload = decodeJwtPayload(token);
  if (!payload || typeof payload !== 'object') return false;
  if (typeof payload.exp === 'number' && Number.isFinite(payload.exp)) {
    return payload.exp > Math.floor(Date.now() / 1000);
  }
  return true;
}

export function mapCloseReasonToStartupError(reason) {
  if (reason === 'GRAPH_FORMAT_MISMATCH') {
    return createStartupError(StartupErrorKind.GRAPH_FORMAT_MISMATCH, reason);
  }
  if (reason === 'GRAPH_DATA_UNAVAILABLE' || reason === 'GRAPH_LOAD_FAILED') {
    return createStartupError(StartupErrorKind.SAVED_GRAPH_UNAVAILABLE, reason);
  }
  if (reason === 'AUTHENTICATION_FAILED') {
    return createStartupError(StartupErrorKind.AUTHENTICATION_FAILED, reason);
  }
  return createStartupError(StartupErrorKind.COLLABORATION_UNAVAILABLE, reason);
}

export function providerUrlForGeneration(baseUrl, generation) {
  const url = new URL(baseUrl);
  url.searchParams.set('roomGeneration', generation);
  url.searchParams.set('graphRecordFormat', String(GRAPH_RECORD_FORMAT));
  return url.toString();
}


function persistableRecordsEqual(previous, next) {
  if (Object.is(previous, next)) return true;
  if (!previous || !next || typeof previous !== 'object' || typeof next !== 'object'
    || Array.isArray(previous) !== Array.isArray(next)) return false;
  const keys = Object.keys(previous).filter((key) => key !== 'has_wiki');
  const nextKeys = Object.keys(next).filter((key) => key !== 'has_wiki');
  return keys.length === nextKeys.length && keys.every((key) => (
    Object.hasOwn(next, key) && persistableRecordsEqual(previous[key], next[key])
  ));
}

async function fetchStartupStatus(roomName, token, signal) {
  const timeoutController = new AbortController();
  const relayAbort = () => timeoutController.abort();
  signal?.addEventListener('abort', relayAbort, { once: true });
  const timeoutId = window.setTimeout(() => timeoutController.abort(), STARTUP_STATUS_TIMEOUT_MS);
  try {
    const response = await fetch(
      `${HOCUSPOCUS_STATUS_URL}/startup-status/${encodeURIComponent(roomName)}`,
      {
        signal: timeoutController.signal,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
    );
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (payload?.errorCode === 'GRAPH_FORMAT_MISMATCH') {
        throw createStartupError(StartupErrorKind.GRAPH_FORMAT_MISMATCH, 'GRAPH_FORMAT_MISMATCH');
      }
      const kind = response.status === 401
        ? StartupErrorKind.AUTHENTICATION_FAILED
        : payload?.errorCode === 'GRAPH_LOAD_FAILED'
          ? StartupErrorKind.SAVED_GRAPH_UNAVAILABLE
          : StartupErrorKind.COLLABORATION_UNAVAILABLE;
      throw createStartupError(kind, payload?.errorCode || `HTTP_${response.status}`);
    }
    if (payload?.graph_record_format !== GRAPH_RECORD_FORMAT) {
      throw createStartupError(StartupErrorKind.GRAPH_FORMAT_MISMATCH, 'GRAPH_FORMAT_MISMATCH');
    }
    if (typeof payload?.room_generation !== 'string' || !payload.room_generation) {
      throw createStartupError(
        StartupErrorKind.COLLABORATION_UNAVAILABLE,
        'STARTUP_STATUS_UNAVAILABLE',
      );
    }
    return payload;
  } catch (error) {
    if (error?.kind) throw error;
    if (error?.name === 'AbortError') {
      throw createStartupError(StartupErrorKind.COLLABORATION_UNAVAILABLE, 'STATUS_TIMEOUT');
    }
    throw createStartupError(
      StartupErrorKind.COLLABORATION_UNAVAILABLE,
      error?.message || 'STARTUP_STATUS_UNAVAILABLE',
    );
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', relayAbort);
  }
}

function exposeDebugState(provider, session, startupState, loadState, error) {
  if (typeof window === 'undefined') return;
  window.Y = Y;
  window.yjsProvider = provider;
  window.yjsStartup = {
    startupState,
    loadState,
    errorKind: error?.kind ?? null,
    roomGeneration: session.roomGeneration,
    acceptedSequence: session.acceptedSequence,
    appliedSequence: session.appliedSequence,
    persistence: session.persistence,
  };
}

export function useYjsProvider({
  teamSlug = 'default',
  token = null,
  localOnly = false,
} = {}) {
  const [session, dispatchSession] = useReducer(
    collaborationSessionReducer,
    undefined,
    createCollaborationSession,
  );
  // Transport callbacks retain their render scope. Keep owned instances in
  // refs, not render-local state that can link every replaced transport/doc.
  const [documentRevision, setDocumentRevision] = useState(0);
  const [providerRevision, setProviderRevision] = useState(0);
  const [connectionState, setConnectionState] = useState(ConnectionState.DISCONNECTED);
  const [startupState, setStartupState] = useState(StartupState.CHECKING);
  const [loadState, setLoadState] = useState(null);
  const [users, setUsers] = useState([]);
  const [error, setError] = useState(null);
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const [capacityError, setCapacityError] = useState(null);
  const [documentKnowledgebase, setDocumentKnowledgebase] = useState(teamSlug);
  const [attemptOwner, setAttemptOwner] = useState(null);
  const [readyIdentity, setReadyIdentity] = useState(null);
  const requestedIdentity = { knowledgebase: teamSlug, token, localOnly };
  const requestedIdentityRef = useRef(requestedIdentity);
  requestedIdentityRef.current = requestedIdentity;
  const attemptOwnerRef = useRef(null);
  const documentKnowledgebaseRef = useRef(teamSlug);

  const documentRef = useRef(null);
  if (documentRef.current === null) documentRef.current = new Y.Doc();
  const generationRef = useRef(null);
  const providerRef = useRef(null);
  const hasEverSyncedRef = useRef(false);
  const attemptIdentityRef = useRef(0);
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef(null);
  const syncedRef = useRef(false);
  const latestSessionRef = useRef(session);
  const confirmationRequestRef = useRef(null);
  const confirmationContextRef = useRef(null);
  const acceptanceInFlightRef = useRef(null);
  const confirmationTimerRef = useRef(null);
  const statelessRequestIdRef = useRef(0);
  const pendingStatelessRef = useRef(new Map());
  const acceptedReceiptRef = useRef(null);
  const documentVersionRef = useRef(0);
  const documentObserverRef = useRef(null);
  const confirmationScheduleRef = useRef(null);
  latestSessionRef.current = session;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    Object.defineProperty(window, 'ydoc', {
      configurable: true,
      get: () => documentRef.current,
    });
  }, []);

  const observeDocument = useCallback((nextDocument) => {
    if (documentObserverRef.current?.document === nextDocument) return;
    documentObserverRef.current?.stop();
    const entities = nextDocument.getMap('entities');
    const edges = nextDocument.getMap('edges');
    const wikis = nextDocument.getMap('wikis');
    const dirtyTransactions = new WeakSet();
    const isContentTransaction = (transaction) => transaction.origin !== 'typedb:hydrate'
      && (transaction.local || syncedRef.current
        || acceptedReceiptRef.current?.document === nextDocument);
    const observeRecords = (rootMap) => {
      const snapshots = new Map([...rootMap].map(([id, record]) => [String(id), readGraphRecord(record)]));
      return (events, transaction) => {
        for (const id of getChangedRecordIds(events, rootMap)) {
          const previous = snapshots.get(id);
          const next = readGraphRecord(rootMap.get(id));
          if (next === null) snapshots.delete(id);
          else snapshots.set(id, next);
          if (isContentTransaction(transaction) && !persistableRecordsEqual(previous ?? null, next)) {
            dirtyTransactions.add(transaction);
          }
        }
      };
    };
    const observeEntities = observeRecords(entities);
    const observeEdges = observeRecords(edges);
    const observeWikiRegistry = (event) => {
      if (!isContentTransaction(event.transaction)) return;
      for (const key of event.changes.keys.keys()) {
        if (entities.has(key) && nextDocument.share.has(`wiki-root-${key}`)) {
          dirtyTransactions.add(event.transaction);
          break;
        }
      }
    };
    const afterTransaction = (transaction) => {
      if (!isContentTransaction(transaction)) return;
      let changedWiki = false;
      for (const type of transaction.changedParentTypes.keys()) {
        if (type instanceof Y.XmlElement && type.parent === null) {
          changedWiki = true;
          break;
        }
      }
      if (!dirtyTransactions.has(transaction) && !changedWiki) return;
      documentVersionRef.current += 1;
      dispatchSession({ type: 'local_mutation', documentVersion: documentVersionRef.current });
      if (syncedRef.current) confirmationScheduleRef.current?.();
    };
    entities.observeDeep(observeEntities);
    edges.observeDeep(observeEdges);
    wikis.observe(observeWikiRegistry);
    nextDocument.on('afterTransaction', afterTransaction);
    documentObserverRef.current = {
      document: nextDocument,
      stop: () => {
        entities.unobserveDeep(observeEntities);
        edges.unobserveDeep(observeEdges);
        wikis.unobserve(observeWikiRegistry);
        nextDocument.off('afterTransaction', afterTransaction);
      },
    };
  }, []);

  const replaceDocument = useCallback((nextGeneration, nextKnowledgebase) => {
    const selected = selectDocumentForGeneration({
      currentDocument: documentRef.current,
      currentKnowledgebase: documentKnowledgebaseRef.current,
      nextKnowledgebase,
      currentGeneration: generationRef.current,
      nextGeneration,
      createDocument: () => new Y.Doc(),
    });
    generationRef.current = nextGeneration;
    documentKnowledgebaseRef.current = nextKnowledgebase;
    setDocumentKnowledgebase(nextKnowledgebase);
    if (!selected.reused) {
      documentVersionRef.current = 0;
      acceptedReceiptRef.current = null;
      observeDocument(selected.document);
      documentRef.current = selected.document;
      setDocumentRevision((revision) => revision + 1);
    }
    return selected;
  }, [observeDocument]);

  const destroyProvider = useCallback((target) => {
    if (!target) return;
    target.disconnect();
    target.destroy();
    if (providerRef.current === target) {
      providerRef.current = null;
      setProviderRevision((revision) => revision + 1);
    }
  }, []);

  const scheduleReconnect = useCallback((attemptIdentity) => {
    if (retryTimerRef.current !== null || retryCountRef.current >= MAX_APPLICATION_RETRIES) return;
    const delay = retryDelayMs(retryCountRef.current);
    retryCountRef.current += 1;
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null;
      if (attemptIdentityRef.current !== attemptIdentity) return;
      setConnectionAttempt((value) => value + 1);
    }, delay);
  }, []);


  const cancelStatelessRequests = useCallback(() => {
    for (const request of pendingStatelessRef.current.values()) {
      window.clearTimeout(request.timeout);
      request.resolve(null);
    }
    pendingStatelessRef.current.clear();
    acceptanceInFlightRef.current = null;
  }, []);

  const sendStatelessRequest = useCallback((context, type) => {
    const requestId = String(++statelessRequestIdRef.current);
    const { promise, resolve } = Promise.withResolvers();
    const timeout = window.setTimeout(() => {
      pendingStatelessRef.current.delete(requestId);
      resolve({ status: 'error', errorCode: 'ACCEPTANCE_TIMEOUT' });
    }, ACCEPTANCE_TIMEOUT_MS);
    pendingStatelessRef.current.set(requestId, { context, type, resolve, timeout });
    try {
      context.provider.flushPendingUpdates();
      context.provider.sendStateless(JSON.stringify({
        type, request_id: requestId, room_generation: context.generation,
      }));
    } catch {
      window.clearTimeout(timeout);
      pendingStatelessRef.current.delete(requestId);
      resolve({ status: 'error', errorCode: 'COLLABORATION_UNAVAILABLE' });
    }
    return promise;
  }, []);

  const requestConfirmation = useCallback(function requestConfirm() {
    if (confirmationTimerRef.current !== null) {
      window.clearTimeout(confirmationTimerRef.current);
      confirmationTimerRef.current = null;
    }
    const context = confirmationContextRef.current;
    const isCurrent = () => context
      && isCollaborationIdentityCurrent(context.owner, requestedIdentityRef.current)
      && attemptIdentityRef.current === context.attemptIdentity
      && generationRef.current === context.generation
      && documentRef.current === context.document;
    if (!isCurrent()) return Promise.resolve(false);

    const revision = documentVersionRef.current;
    const cached = acceptedReceiptRef.current;
    if (cached?.document === context.document && cached.generation === context.generation
      && cached.revision === revision) return Promise.resolve(true);
    if (!syncedRef.current) return Promise.resolve(false);
    const inFlight = acceptanceInFlightRef.current;
    if (inFlight) {
      if (inFlight.revision === revision) return inFlight.promise;
      return inFlight.promise.then((accepted) => (
        accepted && isCurrent() ? requestConfirm() : false
      ));
    }

    const attemptId = ++statelessRequestIdRef.current;
    dispatchSession({ type: 'acceptance_started', attemptId });
    const promise = sendStatelessRequest(context, 'accept').then((receipt) => {
      if (!isCurrent() || !receipt) return false;
      if (receipt.status !== 'ok') {
        dispatchSession({ type: 'acceptance_failed', attemptId, errorCode: receipt.errorCode });
        return false;
      }
      acceptedReceiptRef.current = {
        document: context.document, generation: context.generation, revision, receipt,
      };
      dispatchSession({
        type: 'acceptance_succeeded', attemptId, generation: context.generation,
        acceptedDocumentVersion: revision, acceptedAt: receipt.accepted_at,
        kbId: receipt.kb_id, dataEpoch: receipt.data_epoch,
        acceptedSequence: receipt.accepted_sequence, appliedSequence: receipt.applied_sequence,
      });
      return true;
    }).finally(() => {
      if (acceptanceInFlightRef.current?.promise === promise) acceptanceInFlightRef.current = null;
    });
    acceptanceInFlightRef.current = { revision, promise };
    return promise;
  }, [sendStatelessRequest]);
  confirmationRequestRef.current = requestConfirmation;

  const scheduleConfirmation = useCallback((delay = BACKGROUND_ACCEPTANCE_DELAY_MS) => {
    if (confirmationTimerRef.current !== null) window.clearTimeout(confirmationTimerRef.current);
    confirmationTimerRef.current = window.setTimeout(() => {
      confirmationTimerRef.current = null;
      void confirmationRequestRef.current?.();
    }, delay);
  }, []);
  confirmationScheduleRef.current = scheduleConfirmation;

  const requestProjectionStatus = useCallback(async () => {
    const context = confirmationContextRef.current;
    if (!context || !syncedRef.current
      || !isCollaborationIdentityCurrent(context.owner, requestedIdentityRef.current)) return false;
    const receipt = await sendStatelessRequest(context, 'projection-status');
    if (!receipt || receipt.status !== 'ok' || confirmationContextRef.current !== context) return false;
    dispatchSession({
      type: 'projection_status', generation: context.generation,
      kbId: receipt.kb_id, dataEpoch: receipt.data_epoch,
      acceptedSequence: receipt.accepted_sequence, appliedSequence: receipt.applied_sequence,
    });
    return true;
  }, [sendStatelessRequest]);

  useEffect(() => {
    if (!syncedRef.current || session.acceptedSequence === null
      || session.appliedSequence >= session.acceptedSequence) return undefined;
    const timer = window.setInterval(() => { void requestProjectionStatus(); }, 1_000);
    return () => window.clearInterval(timer);
  }, [requestProjectionStatus, session.acceptedSequence, session.appliedSequence, session.connection]);

  useEffect(() => {
    if (session.editBlockAt === null || session.editing === 'blocked') return undefined;
    const delay = Math.max(0, session.editBlockAt - Date.now());
    const timer = window.setTimeout(() => {
      dispatchSession({ type: 'deadline', now: Date.now() });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [session.editBlockAt, session.editing]);

  useEffect(() => {
    observeDocument(documentRef.current);
    return () => {
      documentObserverRef.current?.stop();
      documentObserverRef.current = null;
    };
  }, [observeDocument]);

  useEffect(() => {
    const abortController = new AbortController();
    const owner = { knowledgebase: teamSlug, token, localOnly };
    const identityChanged = !isCollaborationIdentityCurrent(attemptOwnerRef.current, owner);
    attemptOwnerRef.current = owner;
    setAttemptOwner(owner);
    if (identityChanged) {
      setCapacityError(null);
      hasEverSyncedRef.current = false;
      syncedRef.current = false;
      setReadyIdentity(null);
      setStartupState(StartupState.CHECKING);
      setLoadState(null);
      setUsers([]);
      setError(null);
      retryCountRef.current = 0;
      cancelStatelessRequests();
      if (confirmationTimerRef.current !== null) {
        window.clearTimeout(confirmationTimerRef.current);
        confirmationTimerRef.current = null;
      }
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      dispatchSession({ type: 'identity_changed', knowledgebaseChanged: documentKnowledgebaseRef.current !== teamSlug });
    }
    const attemptIdentity = attemptIdentityRef.current + 1;
    attemptIdentityRef.current = attemptIdentity;
    let ownedProvider = null;
    let cancelled = false;
    let ownedGeneration = null;
    let lossHandled = false;
    let recoveryPending = false;
    const roomName = `kb-${teamSlug}`;

    const isCurrent = (targetProvider = ownedProvider, targetDocument = documentRef.current) => (
      !cancelled
      && providerRef.current === targetProvider
      && isCurrentCollaborationAttempt(
        {
          attemptId: attemptIdentityRef.current,
          ...requestedIdentityRef.current,
          generation: generationRef.current,
          document: documentRef.current,
        },
        {
          attemptId: attemptIdentity,
          ...owner,
          generation: ownedGeneration,
          document: targetDocument,
        },
      )
    );

    const formatMismatch = () => {
      if (cancelled || recoveryPending || attemptIdentityRef.current !== attemptIdentity
        || !isCollaborationIdentityCurrent(owner, requestedIdentityRef.current)) return;
      recoveryPending = true;
      syncedRef.current = false;
      confirmationContextRef.current = null;
      cancelStatelessRequests();
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (confirmationTimerRef.current !== null) {
        window.clearTimeout(confirmationTimerRef.current);
        confirmationTimerRef.current = null;
      }
      destroyProvider(ownedProvider);
      setReadyIdentity(null);
      setError({
        ...createStartupError(StartupErrorKind.GRAPH_FORMAT_MISMATCH, 'GRAPH_FORMAT_MISMATCH'),
        hasUnconfirmedChanges: documentKnowledgebaseRef.current === teamSlug
          && documentVersionRef.current > (acceptedReceiptRef.current?.revision ?? 0),
      });
      setStartupState(StartupState.ERROR);
      setConnectionState(ConnectionState.DISCONNECTED);
      dispatchSession({ type: 'format_mismatch' });
    };

    const authenticationFailed = (reason) => {
      if (cancelled || recoveryPending || attemptIdentityRef.current !== attemptIdentity
        || !isCollaborationIdentityCurrent(owner, requestedIdentityRef.current)) return;
      recoveryPending = true;
      ownedProvider?.disconnect();
      cancelStatelessRequests();
      confirmationContextRef.current = null;
      syncedRef.current = false;
      setReadyIdentity(null);
      setError(createStartupError(StartupErrorKind.AUTHENTICATION_FAILED, reason));
      setStartupState(StartupState.ERROR);
      setConnectionState(ConnectionState.DISCONNECTED);
      dispatchSession({ type: 'authentication_failed' });
    };

    const connectionLost = (event) => {
      if (!isCurrent() || recoveryPending) return;
      const reason = event?.reason;
      if (reason === 'GRAPH_FORMAT_MISMATCH') {
        formatMismatch();
        return;
      }
      if (reason !== 'AUTHENTICATION_SERVICE_UNAVAILABLE'
        && (reason === 'AUTHENTICATION_FAILED' || event?.code === 4401 || event?.code === 4403)) {
        authenticationFailed(reason);
        return;
      }
      const requiresPreflight = reason === 'STALE_DOCUMENT'
        || reason === 'ROOM_GENERATION_CHANGED'
        || reason === 'STARTUP_STATUS_UNAVAILABLE'
        || reason === 'AUTHENTICATION_SERVICE_UNAVAILABLE'
        || reason === 'GRAPH_DATA_UNAVAILABLE' || reason === 'GRAPH_LOAD_FAILED'
        || reason === 'GRAPH_LIMIT_EXCEEDED';
      if (!lossHandled) {
        lossHandled = true;
        cancelStatelessRequests();
        syncedRef.current = false;
        setConnectionState(ConnectionState.DISCONNECTED);
        dispatchSession({
          type: 'disconnected',
          now: Date.now(),
          graceMs: OFFLINE_EDIT_GRACE_MS,
        });
        if (!hasEverSyncedRef.current) setError(mapCloseReasonToStartupError(reason));
      }
      // Ordinary socket loss uses the provider's authenticated sync handshake.
      // A fenced/failed room must instead recheck its generation before syncing.
      if (requiresPreflight) {
        if (reason === 'GRAPH_LIMIT_EXCEEDED') {
          // The rejected CRDT update must not be replayed on reconnect, even
          // though the authoritative room generation itself has not changed.
          generationRef.current = null;
          setReadyIdentity(null);
          setCapacityError('The server rejected an addition that exceeded the 10,000-node-and-edge limit. That change was not saved.');
        }
        recoveryPending = true;
        ownedProvider.disconnect();
        scheduleReconnect(attemptIdentity);
      }
    };

    const start = async () => {
      if (localOnly) {
        replaceDocument(null, teamSlug);
        setReadyIdentity(owner);
        hasEverSyncedRef.current = true;
        setLoadState('local-only');
        setStartupState(StartupState.READY);
        setConnectionState(ConnectionState.SYNCED);
        dispatchSession({ type: 'synced' });
        return;
      }
      if (token && !isTokenStructurallyValid(token)) {
        authenticationFailed('INVALID_TOKEN');
        return;
      }

      syncedRef.current = false;
      dispatchSession({ type: 'preflight_started' });
      if (!hasEverSyncedRef.current) setStartupState(StartupState.CHECKING);
      setConnectionState(ConnectionState.CONNECTING);
      setError(null);

      let startupStatus;
      try {
        startupStatus = await fetchStartupStatus(roomName, token, abortController.signal);
      } catch (startupError) {
        if (cancelled || !isCollaborationIdentityCurrent(owner, requestedIdentityRef.current)) return;
        if (startupError.kind === StartupErrorKind.GRAPH_FORMAT_MISMATCH) {
          formatMismatch();
          return;
        }
        if (startupError.kind === StartupErrorKind.AUTHENTICATION_FAILED) {
          authenticationFailed(startupError.reason);
          return;
        }
        setError(startupError);
        if (!hasEverSyncedRef.current) setStartupState(StartupState.ERROR);
        setConnectionState(ConnectionState.DISCONNECTED);
        dispatchSession({
          type: 'disconnected',
          now: Date.now(),
          graceMs: OFFLINE_EDIT_GRACE_MS,
        });
        scheduleReconnect(attemptIdentity);
        return;
      }
      if (cancelled || !isCollaborationIdentityCurrent(owner, requestedIdentityRef.current)) return;

      const previousGeneration = generationRef.current;
      const sameKnowledgebase = documentKnowledgebaseRef.current === teamSlug;
      const hadUnconfirmedChanges = sameKnowledgebase && previousGeneration !== null
        && documentVersionRef.current > (acceptedReceiptRef.current?.revision ?? 0);
      const selection = replaceDocument(startupStatus.room_generation, teamSlug);
      ownedGeneration = startupStatus.room_generation;
      if (!selection.reused) setReadyIdentity(null);
      if (!selection.reused && previousGeneration !== null && sameKnowledgebase) {
        dispatchSession({
          type: 'generation_changed',
          generation: startupStatus.room_generation,
          hadUnconfirmedChanges,
        });
      } else {
        dispatchSession({
          type: 'preflight_succeeded',
          generation: startupStatus.room_generation,
        });
      }

      const selectedDocument = selection.document;
      setLoadState(startupStatus.loadState || null);
      if (!hasEverSyncedRef.current || !selection.reused) {
        setStartupState(StartupState.CONNECTING);
      }
      destroyProvider(providerRef.current);

      const generatedUrl = providerUrlForGeneration(
        HOCUSPOCUS_URL,
        startupStatus.room_generation,
      );
      ownedProvider = new HocuspocusProvider({
        url: generatedUrl,
        name: roomName,
        document: selectedDocument,
        token: token || undefined,
        autoConnect: false,
        sessionAwareness: false,
        flushDelay: false,
        onConnect: () => {
          if (recoveryPending || !isCurrent(ownedProvider, selectedDocument)) return;
          setConnectionState(ConnectionState.CONNECTED);
          dispatchSession({ type: 'connected' });
          setError(null);
        },
        onSynced: ({ state }) => {
          if (!state || !isCurrent(ownedProvider, selectedDocument)) return;
          if (recoveryPending) return;
          lossHandled = false;
          syncedRef.current = true;
          hasEverSyncedRef.current = true;
          setReadyIdentity(owner);
          retryCountRef.current = 0;
          setConnectionState(ConnectionState.SYNCED);
          setStartupState(
            startupStatus.loadState === 'missing' ? StartupState.SEEDED : StartupState.READY,
          );
          dispatchSession({ type: 'synced' });
          setError(null);
          confirmationContextRef.current = {
            attemptIdentity,
            owner,
            generation: startupStatus.room_generation,
            document: selectedDocument,
            provider: ownedProvider,
          };
          if (acceptedReceiptRef.current?.document !== selectedDocument
            || acceptedReceiptRef.current.revision !== documentVersionRef.current) scheduleConfirmation(0);
        },
        onStateless: ({ payload }) => {
          if (!isCurrent(ownedProvider, selectedDocument)) return;
          let receipt;
          try { receipt = JSON.parse(payload); } catch { return; }
          const request = pendingStatelessRef.current.get(receipt.request_id);
          if (!request || request.context.provider !== ownedProvider
            || receipt.room_generation !== ownedGeneration
            || receipt.type !== (request.type === 'accept' ? 'acceptance' : 'projection-status')) return;
          if (receipt.status === 'ok' && (
            typeof receipt.kb_id !== 'string' || !receipt.kb_id
            || typeof receipt.data_epoch !== 'string' || !receipt.data_epoch
            || !Number.isSafeInteger(receipt.accepted_sequence) || receipt.accepted_sequence < 0
            || !Number.isSafeInteger(receipt.applied_sequence) || receipt.applied_sequence < 0
            || receipt.applied_sequence > receipt.accepted_sequence
          )) return;
          window.clearTimeout(request.timeout);
          pendingStatelessRef.current.delete(receipt.request_id);
          request.resolve(receipt);
        },
        onDisconnect: ({ event }) => connectionLost(event),
        onClose: ({ event }) => connectionLost(event),
        onAuthenticationFailed: ({ reason }) => {
          if (!isCurrent(ownedProvider, selectedDocument)) return;
          if (reason === 'GRAPH_FORMAT_MISMATCH') {
            formatMismatch();
            return;
          }
          if (reason === 'ROOM_GENERATION_CHANGED' || reason === 'AUTHENTICATION_SERVICE_UNAVAILABLE') {
            connectionLost({ reason });
            return;
          }
          authenticationFailed(reason);
        },
        onAwarenessUpdate: ({ states }) => {
          if (!isCurrent(ownedProvider, selectedDocument)) return;
          const entries = states instanceof Map
            ? [...states.entries()]
            : (states ?? []).map((state) => [state.clientId, state]);
          setUsers(entries
            .map(([clientId, state]) => ({ clientId, ...state.user }))
            .filter((user) => user.name));
        },
      });
      providerRef.current = ownedProvider;
      setProviderRevision((revision) => revision + 1);
      exposeDebugState(
        ownedProvider,
        { ...latestSessionRef.current, roomGeneration: startupStatus.room_generation },
        StartupState.CONNECTING,
        startupStatus.loadState || null,
        null,
      );
      await ownedProvider.connect();
    };

    void start();
    return () => {
      cancelled = true;
      abortController.abort();
      if (confirmationContextRef.current?.attemptIdentity === attemptIdentity) {
        cancelStatelessRequests();
        confirmationContextRef.current = null;
      }
      if (ownedProvider) destroyProvider(ownedProvider);
    };
  }, [
    connectionAttempt,
    cancelStatelessRequests,
    destroyProvider,
    localOnly,
    replaceDocument,
    scheduleReconnect,
    scheduleConfirmation,
    teamSlug,
    token,
  ]);

  useEffect(() => {
    exposeDebugState(providerRef.current, session, startupState, loadState, error);
  }, [documentRevision, error, loadState, providerRevision, session, startupState]);

  useEffect(() => () => {
    if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
    if (confirmationTimerRef.current !== null) window.clearTimeout(confirmationTimerRef.current);
    cancelStatelessRequests();
  }, [cancelStatelessRequests]);

  const setLocalUser = useCallback((userData) => {
    providerRef.current?.awareness?.setLocalStateField('user', userData);
  }, []);

  const reconnect = useCallback(() => {
    if (error?.kind === StartupErrorKind.GRAPH_FORMAT_MISMATCH) return;
    retryCountRef.current = 0;
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setConnectionAttempt((value) => value + 1);
  }, [error?.kind]);

  const disconnect = useCallback(() => {
    providerRef.current?.disconnect();
    setConnectionState(ConnectionState.DISCONNECTED);
  }, []);

  const ownsAttempt = isCollaborationIdentityCurrent(attemptOwner, requestedIdentity);
  const readyForIdentity = isCollaborationIdentityCurrent(readyIdentity, requestedIdentity);
  const ownedConnectionState = ownsAttempt ? connectionState : ConnectionState.CONNECTING;
  const ownedStartupState = ownsAttempt ? startupState : StartupState.CHECKING;

  return {
    ydoc: documentKnowledgebase === teamSlug ? documentRef.current : null,
    provider: ownsAttempt ? providerRef.current : null,
    connectionState: ownedConnectionState,
    isConnected: ownsAttempt && (connectionState === ConnectionState.CONNECTED
      || connectionState === ConnectionState.SYNCED),
    isSynced: readyForIdentity && connectionState === ConnectionState.SYNCED,
    isConnecting: ownedConnectionState === ConnectionState.CONNECTING,
    startupState: ownedStartupState,
    loadState: ownsAttempt ? loadState : null,
    errorKind: ownsAttempt ? error?.kind ?? null : null,
    isReady: readyForIdentity && (startupState === StartupState.READY || startupState === StartupState.SEEDED),
    readyForIdentity,
    users: ownsAttempt ? users : [],
    error: ownsAttempt ? error : null,
    capacityError: ownsAttempt ? capacityError : null,
    confirmPendingChanges: requestConfirmation,
    requestProjectionStatus,
    setLocalUser,
    reconnect,
    disconnect,
    serverUrl: HOCUSPOCUS_URL,
    statusUrl: HOCUSPOCUS_STATUS_URL,
    collaborationSession: session,
    roomGeneration: documentKnowledgebase === teamSlug ? session.roomGeneration : null,
    editingState: session.editing,
    persistenceState: session.persistence,
    editBlockAt: session.editBlockAt,
  };
}

export function getYjsTypes(ydoc) {
  return {
    entitiesMap: ydoc.getMap('entities'),
    entityIdsArray: ydoc.getArray('entityIds'),
    edgesMap: ydoc.getMap('edges'),
    wikisMap: ydoc.getMap('wikis'),
  };
}
