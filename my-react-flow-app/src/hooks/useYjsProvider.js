import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { HocuspocusProvider } from '@hocuspocus/provider';
import * as Y from 'yjs';

import {
  CollaborationConnection,
  CollaborationPersistence,
  collaborationSessionReducer,
  createCollaborationSession,
  isCurrentCollaborationAttempt,
  retryDelayMs,
  selectDocumentForGeneration,
} from '../collaboration/collaborationSession';
import { decodeJwtPayload } from '../utils/authSession';

const HOCUSPOCUS_URL = import.meta.env.VITE_HOCUSPOCUS_URL || 'ws://localhost:1234';
const HOCUSPOCUS_STATUS_URL = import.meta.env.VITE_HOCUSPOCUS_STATUS_URL || 'http://localhost:1235';
const STARTUP_STATUS_TIMEOUT_MS = 10_000;
const MAX_APPLICATION_RETRIES = 8;
const CONFIRMATION_MIN_RETRY_MS = 1_100;
const OFFLINE_EDIT_GRACE_MS = Number(import.meta.env.VITE_OFFLINE_EDIT_GRACE_MS || 120_000);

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
  return url.toString();
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return window.btoa(binary);
}

function base64ToBytes(value) {
  const binary = window.atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function encodedStateVectorCovers(currentBase64, expectedBase64) {
  try {
    const current = Y.decodeStateVector(base64ToBytes(currentBase64));
    const expected = Y.decodeStateVector(base64ToBytes(expectedBase64));
    for (const [clientId, expectedClock] of expected) {
      if ((current.get(clientId) ?? 0) < expectedClock) return false;
    }
    return true;
  } catch {
    return false;
  }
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
      const kind = response.status === 401
        ? StartupErrorKind.AUTHENTICATION_FAILED
        : payload?.errorCode === 'GRAPH_LOAD_FAILED'
          ? StartupErrorKind.SAVED_GRAPH_UNAVAILABLE
          : StartupErrorKind.COLLABORATION_UNAVAILABLE;
      throw createStartupError(kind, payload?.errorCode || `HTTP_${response.status}`);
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
  const [document, setDocument] = useState(() => new Y.Doc());
  const [provider, setProvider] = useState(null);
  const [connectionState, setConnectionState] = useState(ConnectionState.DISCONNECTED);
  const [startupState, setStartupState] = useState(StartupState.CHECKING);
  const [loadState, setLoadState] = useState(null);
  const [users, setUsers] = useState([]);
  const [error, setError] = useState(null);
  const [connectionAttempt, setConnectionAttempt] = useState(0);

  const documentRef = useRef(document);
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
  const confirmationInFlightRef = useRef(false);
  const confirmationPendingRef = useRef(false);
  const confirmationTimerRef = useRef(null);
  const confirmationAttemptRef = useRef(0);
  const confirmationRetryCountRef = useRef(0);
  const confirmationAbortRef = useRef(null);
  const documentVersionRef = useRef(0);
  latestSessionRef.current = session;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    Object.defineProperty(window, 'ydoc', {
      configurable: true,
      get: () => documentRef.current,
    });
  }, []);

  const replaceDocument = useCallback((nextGeneration) => {
    const selected = selectDocumentForGeneration({
      currentDocument: documentRef.current,
      currentGeneration: generationRef.current,
      nextGeneration,
      createDocument: () => new Y.Doc(),
    });
    generationRef.current = nextGeneration;
    if (!selected.reused) {
      documentVersionRef.current = 0;
      documentRef.current = selected.document;
      setDocument(selected.document);
    }
    return selected;
  }, []);

  const destroyProvider = useCallback((target) => {
    if (!target) return;
    target.disconnect();
    target.destroy();
    if (providerRef.current === target) {
      providerRef.current = null;
      setProvider(null);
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

  const scheduleConfirmation = useCallback((delay = 0) => {
    confirmationPendingRef.current = true;
    if (confirmationInFlightRef.current || confirmationTimerRef.current !== null) return;
    confirmationTimerRef.current = window.setTimeout(() => {
      confirmationTimerRef.current = null;
      confirmationPendingRef.current = false;
      void confirmationRequestRef.current?.();
    }, delay);
  }, []);

  const requestConfirmation = useCallback(async () => {
    const context = confirmationContextRef.current;
    if (!context || confirmationInFlightRef.current || !syncedRef.current) return;
    if (
      attemptIdentityRef.current !== context.attemptIdentity
      || generationRef.current !== context.generation
      || documentRef.current !== context.document
    ) return;

    confirmationInFlightRef.current = true;
    const confirmationAttemptId = confirmationAttemptRef.current + 1;
    confirmationAttemptRef.current = confirmationAttemptId;
    const requestedDocumentVersion = documentVersionRef.current;
    const expectedStateVector = bytesToBase64(Y.encodeStateVector(context.document));
    const controller = new AbortController();
    confirmationAbortRef.current = controller;
    dispatchSession({ type: 'confirmation_started', attemptId: confirmationAttemptId });
    const isCurrent = () => (
      !controller.signal.aborted
      && attemptIdentityRef.current === context.attemptIdentity
      && generationRef.current === context.generation
      && documentRef.current === context.document
    );

    try {
      const response = await fetch(
        `${HOCUSPOCUS_STATUS_URL}/confirm-persistence/${encodeURIComponent(`kb-${teamSlug}`)}`,
        {
          method: 'POST',
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            expected_room_generation: context.generation,
            expected_state_vector: expectedStateVector,
          }),
        },
      );
      const payload = await response.json().catch(() => ({}));
      if (payload?.errorCode) {
        const requestError = new Error(payload.errorCode);
        requestError.code = payload.errorCode;
        throw requestError;
      }
      if (!response.ok) {
        const requestError = new Error(payload?.errorCode || `HTTP_${response.status}`);
        requestError.code = payload?.errorCode || `HTTP_${response.status}`;
        throw requestError;
      }
      if (!isCurrent() || typeof payload.confirmed_state_vector !== 'string') return;

      const currentStateVector = bytesToBase64(Y.encodeStateVector(context.document));
      const coversCurrent = encodedStateVectorCovers(
        payload.confirmed_state_vector,
        currentStateVector,
      );
      const confirmedDocumentVersion = coversCurrent
        ? documentVersionRef.current
        : requestedDocumentVersion;
      dispatchSession({
        type: 'confirmation_succeeded',
        attemptId: confirmationAttemptId,
        generation: context.generation,
        confirmedDocumentVersion,
        persistedAt: payload.persisted_at,
      });
      confirmationRetryCountRef.current = 0;
      if (!coversCurrent) confirmationPendingRef.current = true;
    } catch (requestError) {
      if (!isCurrent() || requestError?.name === 'AbortError') return;
      dispatchSession({ type: 'confirmation_failed', attemptId: confirmationAttemptId });
      if (confirmationRetryCountRef.current < MAX_APPLICATION_RETRIES) {
        confirmationPendingRef.current = true;
        confirmationRetryCountRef.current += 1;
      }
    } finally {
      if (confirmationAbortRef.current === controller) confirmationAbortRef.current = null;
      confirmationInFlightRef.current = false;
      if (confirmationPendingRef.current && isCurrent() && syncedRef.current) {
        scheduleConfirmation(Math.max(
          CONFIRMATION_MIN_RETRY_MS,
          retryDelayMs(confirmationRetryCountRef.current),
        ));
      }
    }
  }, [scheduleConfirmation, teamSlug, token]);
  confirmationRequestRef.current = requestConfirmation;

  useEffect(() => {
    if (session.editBlockAt === null || session.editing === 'blocked') return undefined;
    const delay = Math.max(0, session.editBlockAt - Date.now());
    const timer = window.setTimeout(() => {
      dispatchSession({ type: 'deadline', now: Date.now() });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [session.editBlockAt, session.editing]);

  useEffect(() => {
    const onDocumentUpdate = () => {
      documentVersionRef.current += 1;
      dispatchSession({ type: 'local_mutation' });
      if (syncedRef.current) scheduleConfirmation(CONFIRMATION_MIN_RETRY_MS);
    };
    document.on('update', onDocumentUpdate);
    return () => document.off('update', onDocumentUpdate);
  }, [document, scheduleConfirmation]);

  useEffect(() => {
    const abortController = new AbortController();
    const attemptIdentity = attemptIdentityRef.current + 1;
    attemptIdentityRef.current = attemptIdentity;
    let ownedProvider = null;
    let cancelled = false;
    let ownedGeneration = null;
    let lossHandled = false;
    const roomName = `kb-${teamSlug}`;

    const isCurrent = (targetProvider = ownedProvider, targetDocument = documentRef.current) => (
      !cancelled
      && providerRef.current === targetProvider
      && isCurrentCollaborationAttempt(
        {
          attemptId: attemptIdentityRef.current,
          knowledgebase: teamSlug,
          generation: generationRef.current,
          document: documentRef.current,
        },
        {
          attemptId: attemptIdentity,
          knowledgebase: teamSlug,
          generation: ownedGeneration,
          document: targetDocument,
        },
      )
    );

    const connectionLost = (event) => {
      if (!isCurrent() || lossHandled) return;
      lossHandled = true;
      ownedProvider?.disconnect();
      confirmationAbortRef.current?.abort();
      syncedRef.current = false;
      setConnectionState(ConnectionState.DISCONNECTED);
      dispatchSession({
        type: 'disconnected',
        now: Date.now(),
        graceMs: OFFLINE_EDIT_GRACE_MS,
      });
      if (!hasEverSyncedRef.current) {
        setError(mapCloseReasonToStartupError(event?.reason));
      }
      scheduleReconnect(attemptIdentity);
    };

    const start = async () => {
      if (localOnly) {
        setLoadState('local-only');
        setStartupState(StartupState.READY);
        setConnectionState(ConnectionState.SYNCED);
        dispatchSession({ type: 'synced' });
        return;
      }
      if (token && !isTokenStructurallyValid(token)) {
        setError(createStartupError(StartupErrorKind.AUTHENTICATION_FAILED, 'INVALID_TOKEN'));
        setStartupState(StartupState.ERROR);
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
      } catch {
        if (cancelled) return;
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
      if (cancelled) return;

      const previousGeneration = generationRef.current;
      const hadUnconfirmedChanges = previousGeneration !== null
        && latestSessionRef.current.persistence !== CollaborationPersistence.CONFIRMED;
      const selection = replaceDocument(startupStatus.room_generation);
      ownedGeneration = startupStatus.room_generation;
      if (!selection.reused && previousGeneration !== null) {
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
          if (!isCurrent(ownedProvider, selectedDocument)) return;
          setConnectionState(ConnectionState.CONNECTED);
          dispatchSession({ type: 'connected' });
          setError(null);
        },
        onSynced: ({ state }) => {
          if (!state || !isCurrent(ownedProvider, selectedDocument)) return;
          syncedRef.current = true;
          hasEverSyncedRef.current = true;
          retryCountRef.current = 0;
          setConnectionState(ConnectionState.SYNCED);
          setStartupState(
            startupStatus.loadState === 'missing' ? StartupState.SEEDED : StartupState.READY,
          );
          dispatchSession({ type: 'synced' });
          setError(null);
          confirmationContextRef.current = {
            attemptIdentity,
            generation: startupStatus.room_generation,
            document: selectedDocument,
          };
          scheduleConfirmation(0);
        },
        onDisconnect: ({ event }) => connectionLost(event),
        onClose: ({ event }) => connectionLost(event),
        onAuthenticationFailed: ({ reason }) => {
          if (!isCurrent(ownedProvider, selectedDocument)) return;
          if (reason === 'ROOM_GENERATION_CHANGED') {
            connectionLost({ reason });
            return;
          }
          lossHandled = true;
          ownedProvider.disconnect();
          confirmationAbortRef.current?.abort();
          setError(createStartupError(StartupErrorKind.AUTHENTICATION_FAILED, reason));
          setStartupState(StartupState.ERROR);
          setConnectionState(ConnectionState.DISCONNECTED);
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
      setProvider(ownedProvider);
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
        confirmationAbortRef.current?.abort();
        confirmationContextRef.current = null;
      }
      if (ownedProvider) destroyProvider(ownedProvider);
    };
  }, [
    connectionAttempt,
    destroyProvider,
    localOnly,
    replaceDocument,
    scheduleReconnect,
    scheduleConfirmation,
    teamSlug,
    token,
  ]);

  useEffect(() => {
    if (document !== documentRef.current) return;
    if (provider !== null && provider !== providerRef.current) return;
    exposeDebugState(providerRef.current, session, startupState, loadState, error);
  }, [document, error, loadState, provider, session, startupState]);

  useEffect(() => () => {
    if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
    if (confirmationTimerRef.current !== null) window.clearTimeout(confirmationTimerRef.current);
    confirmationAbortRef.current?.abort();
  }, []);

  const setLocalUser = useCallback((userData) => {
    providerRef.current?.awareness?.setLocalStateField('user', userData);
  }, []);

  const reconnect = useCallback(() => {
    retryCountRef.current = 0;
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setConnectionAttempt((value) => value + 1);
  }, []);

  const disconnect = useCallback(() => {
    providerRef.current?.disconnect();
    setConnectionState(ConnectionState.DISCONNECTED);
  }, []);

  return {
    ydoc: document,
    provider,
    connectionState,
    isConnected: connectionState === ConnectionState.CONNECTED
      || connectionState === ConnectionState.SYNCED,
    isSynced: connectionState === ConnectionState.SYNCED,
    isConnecting: connectionState === ConnectionState.CONNECTING,
    startupState,
    loadState,
    errorKind: error?.kind ?? null,
    isReady: startupState === StartupState.READY || startupState === StartupState.SEEDED,
    users,
    error,
    setLocalUser,
    reconnect,
    disconnect,
    serverUrl: HOCUSPOCUS_URL,
    statusUrl: HOCUSPOCUS_STATUS_URL,
    collaborationSession: session,
    roomGeneration: session.roomGeneration,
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
