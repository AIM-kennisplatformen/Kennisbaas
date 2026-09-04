/**
 * Y.js Provider Hook - Phase 1
 *
 * Manages the HocuspocusProvider connection and exposes:
 * - ydoc: The synchronized Y.Doc
 * - provider: The HocuspocusProvider instance
 * - connected: Connection status
 * - synced: Whether initial sync is complete
 * - users: Connected users (awareness state)
 *
 * Startup flow:
 * - Checks whether collaboration + persistence startup is healthy
 * - Connects to Hocuspocus only after startup checks pass
 * - Does not silently fall back to a local-only document on startup errors
 *
 * In Phase 4+:
 * - JWT token required for authentication
 * - Server validates token before allowing connection
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { HocuspocusProvider } from '@hocuspocus/provider';
import * as Y from 'yjs';
import { decodeJwtPayload } from '../utils/authSession';
import { createStartupTimeline } from '../utils/startupTimeline';

// Default WebSocket URL - can be overridden by environment variable
const HOCUSPOCUS_URL = import.meta.env.VITE_HOCUSPOCUS_URL || 'ws://localhost:1234';
const HOCUSPOCUS_STATUS_URL = import.meta.env.VITE_HOCUSPOCUS_STATUS_URL || 'http://localhost:1235';

/**
 * Connection state for the Y.js provider.
 */
export const ConnectionState = {
  DISCONNECTED: 'disconnected',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  SYNCED: 'synced',
};

export const StartupState = {
  CHECKING: 'checking',
  CONNECTING: 'connecting',
  READY: 'ready',
  SEEDED: 'missing-doc-and-seeded',
  ERROR: 'error',
};

export const StartupErrorKind = {
  COLLABORATION_UNAVAILABLE: 'collaboration-unavailable',
  SAVED_GRAPH_UNAVAILABLE: 'saved-graph-unavailable',
  AUTHENTICATION_FAILED: 'authentication-failed',
  DOCUMENT_RESET_LOOP: 'document-reset-loop',
};

function createStartupError(kind, reason = null) {
  return { kind, reason };
}

/**
 * Cheap, network-free check that a token at least looks like a JWT we could
 * have issued. A malformed/expired token can never authenticate, so there is
 * no point paying for the (TypeDB-backed) startup-status probe and a WebSocket
 * handshake just to have the server reject it. Failing fast here re-shows the
 * auth dialog instantly instead of after two serial round-trips.
 *
 * This is intentionally permissive about claim *values* (the server remains
 * the source of truth for signature/KB/schema validity) and only rejects
 * tokens that are structurally impossible or already past their `exp`.
 *
 * @param {string|null|undefined} token
 * @returns {boolean} true when the token is worth sending to the server.
 */
function isTokenStructurallyValid(token) {
  if (typeof token !== 'string' || token.split('.').length !== 3) {
    return false;
  }

  const payload = decodeJwtPayload(token);
  if (!payload || typeof payload !== 'object') {
    return false;
  }

  if (typeof payload.exp === 'number' && Number.isFinite(payload.exp)) {
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (payload.exp <= nowSeconds) {
      return false;
    }
  }

  return true;
}

function mapCloseReasonToStartupError(reason) {
  if (reason === 'GRAPH_DATA_UNAVAILABLE') {
    return createStartupError(StartupErrorKind.SAVED_GRAPH_UNAVAILABLE, reason);
  }

  return createStartupError(StartupErrorKind.COLLABORATION_UNAVAILABLE, reason);
}

/**
 * Close reason the Hocuspocus server sends (with code 4205, "Reset Connection")
 * when it detects that a client merged a stale Y.Doc into a freshly loaded
 * room. Mirrors STALE_DOCUMENT_CLOSE_EVENT in
 * hocuspocus-server/src/extensions/typedb-sync.js.
 *
 * The server hydrates a room from TypeDB on every load, which mints new Y.js
 * ids. A Y.Doc that survived a disconnect (auto-reconnect, token refresh,
 * manual reconnect) therefore no longer matches the room and must not be
 * reused: syncing it would double every entity and wiki root.
 */
export const STALE_DOCUMENT_CLOSE_REASON = 'STALE_DOCUMENT';

/**
 * Whether a WebSocket close event is the server asking us to drop our Y.Doc.
 * Only the reason is checked, because proxies may rewrite the close code.
 *
 * @param {{ code?: number, reason?: string } | null | undefined} event
 * @returns {boolean}
 */
export function isStaleDocumentClose(event) {
  return event?.reason === STALE_DOCUMENT_CLOSE_REASON;
}

// Per-attempt timeout for the startup-status probe. The server can be busy
// seeding/persisting a freshly-created room on first connect (graph + wiki
// projection + TypeDB persist), so this is generous and aligned with the
// surrounding Y.js connection waits rather than the old tight 4s budget.
const STARTUP_STATUS_TIMEOUT_MS = 10000;
const STARTUP_STATUS_RETRIES = 1;

async function fetchStartupStatusOnce(roomName, token) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), STARTUP_STATUS_TIMEOUT_MS);

  try {
    const response = await fetch(
      `${HOCUSPOCUS_STATUS_URL}/startup-status/${encodeURIComponent(roomName)}`,
      {
        signal: controller.signal,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
    );
    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw createStartupError(
        StartupErrorKind.SAVED_GRAPH_UNAVAILABLE,
        payload?.errorCode || `HTTP_${response.status}`,
      );
    }

    return payload;
  } catch (error) {
    if (error?.kind) {
      throw error;
    }

    if (error?.name === 'AbortError') {
      throw createStartupError(StartupErrorKind.COLLABORATION_UNAVAILABLE, 'STATUS_TIMEOUT');
    }

    throw createStartupError(
      StartupErrorKind.COLLABORATION_UNAVAILABLE,
      error?.message || 'UNKNOWN_STARTUP_ERROR',
    );
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function fetchStartupStatus(roomName, token) {
  let lastError;
  for (let attempt = 0; attempt <= STARTUP_STATUS_RETRIES; attempt += 1) {
    try {
      return await fetchStartupStatusOnce(roomName, token);
    } catch (error) {
      lastError = error;
      // Only a transient timeout is worth retrying — the server is likely busy
      // with first-connect seeding/persistence. Other errors are surfaced.
      if (error?.reason !== 'STATUS_TIMEOUT' || attempt === STARTUP_STATUS_RETRIES) {
        throw error;
      }
      console.warn(
        `[YjsProvider] startup-status timed out for ${roomName}; retrying (attempt ${attempt + 1})`,
      );
    }
  }
  throw lastError;
}

/**
 * Hook to manage Y.js provider connection.
 *
 * @param {Object} options
 * @param {string} options.teamSlug - Team identifier for the Y.js room (required for collaborative mode)
 * @param {string} options.token - JWT token for authentication (Phase 4+)
 * @param {boolean} options.localOnly - If true, skip server connection (for testing/offline)
 * @param {() => void} [options.onStaleDocument] - Called after the server closed the
 *   connection with STALE_DOCUMENT. The caller must discard this hook instance's Y.Doc
 *   (remount the owning component) so the room is re-synced into a fresh document.
 *   Without a handler the page reloads, which achieves the same.
 * @returns {Object} Provider state and controls
 */
export function useYjsProvider({
  teamSlug = 'default',
  token = null,
  localOnly = false,
  onStaleDocument = null,
} = {}) {
  // State
  const [connectionState, setConnectionState] = useState(ConnectionState.DISCONNECTED);
  const [startupState, setStartupState] = useState(StartupState.CHECKING);
  const [loadState, setLoadState] = useState(null);
  const [users, setUsers] = useState([]);
  const [error, setError] = useState(null);
  const [connectionAttempt, setConnectionAttempt] = useState(0);

  // Refs to keep stable references
  const ydocRef = useRef(null);
  const providerRef = useRef(null);
  const providersRef = useRef(new Set());
  const loadStateRef = useRef(null);
  const hasCompletedStartupRef = useRef(false);
  const onStaleDocumentRef = useRef(onStaleDocument);
  // Once per hook instance: the Y.Doc is discarded by handling this, so a second
  // reset would have nothing left to act on. The owner is expected to remount us
  // (see the onStaleDocument contract), which gives the next attempt a fresh ref.
  const staleDocumentHandledRef = useRef(false);
  onStaleDocumentRef.current = onStaleDocument;

  // Create or get the Y.Doc (stable across re-renders)
  const getYdoc = useCallback(() => {
    if (!ydocRef.current) {
      ydocRef.current = new Y.Doc();

      // Expose on window for debugging (same as ydoc.js did in Phase 0)
      if (typeof window !== 'undefined') {
        window.ydoc = ydocRef.current;
        window.Y = Y;
        window.yjsProvider = providerRef.current || null;
      }
    }
    return ydocRef.current;
  }, []);

  const destroyProvider = useCallback((provider) => {
    if (!provider) return;
    provider.destroy();
    providersRef.current.delete(provider);
    if (providerRef.current === provider) {
      providerRef.current = null;
    }
    if (typeof window !== 'undefined' && window.yjsProvider === provider) {
      window.yjsProvider = null;
    }
  }, []);

  const destroyAllProviders = useCallback((except = null) => {
    for (const provider of [...providersRef.current]) {
      if (provider !== except) {
        destroyProvider(provider);
      }
    }
  }, [destroyProvider]);

  useEffect(() => () => {
    destroyAllProviders();
  }, [destroyAllProviders]);

  // The server refused our Y.Doc (see isStaleDocumentClose). Every provider of
  // this hook shares that document, so tear them all down before the provider's
  // automatic retry can push the same stale state again, then hand over to the
  // owner to remount with a fresh document.
  const handleStaleDocument = useCallback((roomName, event) => {
    if (staleDocumentHandledRef.current) return;
    staleDocumentHandledRef.current = true;

    console.warn(
      `[YjsProvider] Server reset ${roomName}: this document no longer matches the room `
      + `(${event?.code ?? 'no code'} ${event?.reason ?? ''}). Reloading it into a fresh Y.Doc.`,
    );
    destroyAllProviders();
    setConnectionState(ConnectionState.DISCONNECTED);

    if (typeof onStaleDocumentRef.current === 'function') {
      onStaleDocumentRef.current();
    } else if (typeof window !== 'undefined') {
      window.location.reload();
    }
  }, [destroyAllProviders]);

  // Connect to Hocuspocus server
  useEffect(() => {
    let isCancelled = false;

    // Skip if local-only mode
    if (localOnly) {
      getYdoc(); // Still create the Y.Doc for local use
      setLoadState('local-only');
      setStartupState(StartupState.READY);
      setConnectionState(ConnectionState.SYNCED);
      return;
    }

    const ydoc = getYdoc();
    const roomName = `kb-${teamSlug}`;
    const logDocState = (label) => {
      const { entitiesMap, entityIdsArray, edgesMap, wikisMap } = getYjsTypes(ydoc);
      console.log(`[YjsProvider] ${label}`, {
        roomName,
        ydocClientId: ydoc.clientID,
        entityIdsLength: entityIdsArray.length,
        entitiesMapSize: entitiesMap.size,
        edgesMapSize: edgesMap.size,
        wikisMapSize: wikisMap.size,
        loadState: loadStateRef.current,
      });
    };

    hasCompletedStartupRef.current = false;
    loadStateRef.current = null;
    setUsers([]);
    setError(null);
    setLoadState(null);
    setStartupState(StartupState.CHECKING);
    setConnectionState(ConnectionState.CONNECTING);

    // Opening a knowledgebase is a probe, a handshake and an initial sync of
    // every entity and wiki root. Only the sum is visible to the user, so the
    // phases are measured here: a slow open can then be attributed to a service
    // instead of guessed at.
    const timeline = createStartupTimeline();
    const logTimeline = (outcome) => {
      const { total_ms, phases } = timeline.summary();
      console.log(`[YjsProvider] startup timeline for ${roomName}: ${outcome} in ${total_ms}ms`, {
        roomName,
        outcome,
        total_ms,
        phases,
      });
    };

    const startProvider = async () => {
      // Fail fast on a token that can never authenticate. The startup-status
      // probe is TypeDB-backed and the WebSocket handshake is a second
      // round-trip, so skipping both for a known-bad token re-shows the auth
      // dialog immediately instead of after the full reject cycle.
      if (token && !isTokenStructurallyValid(token)) {
        if (isCancelled) return;
        console.warn(`[YjsProvider] Stored token is invalid; skipping startup probe for ${roomName}`);
        destroyAllProviders();
        setError(createStartupError(StartupErrorKind.AUTHENTICATION_FAILED, 'INVALID_TOKEN'));
        setStartupState(StartupState.ERROR);
        setConnectionState(ConnectionState.DISCONNECTED);
        return;
      }

      console.log(`[YjsProvider] Checking startup state for ${roomName}`);
      logDocState('before startup check');

      let startupStatus;
      try {
        startupStatus = await fetchStartupStatus(roomName, token);
      } catch (startupError) {
        if (isCancelled) return;

        timeline.mark('startup-status');
        console.error(`[YjsProvider] Startup check failed for ${roomName}`, startupError.reason || startupError.kind);
        logTimeline(`startup-status failed (${startupError.reason || startupError.kind})`);
        destroyAllProviders();
        setError(startupError);
        setStartupState(StartupState.ERROR);
        setConnectionState(ConnectionState.DISCONNECTED);
        return;
      }

      if (isCancelled) return;

      timeline.mark('startup-status');
      loadStateRef.current = startupStatus.loadState || null;
      setLoadState(startupStatus.loadState || null);
      setStartupState(StartupState.CONNECTING);

      console.log('[YjsProvider] startup status resolved', {
        roomName,
        ydocClientId: ydoc.clientID,
        loadState: startupStatus.loadState || null,
      });

      console.log(`[YjsProvider] Connecting to ${HOCUSPOCUS_URL} room: ${roomName}`);
      logDocState('before provider creation');

      if (typeof window !== 'undefined' && !window.__yjsProviderLifecycleCounts) {
        window.__yjsProviderLifecycleCounts = { connect: 0, disconnect: 0, close: 0 };
      }

      const provider = new HocuspocusProvider({
        url: HOCUSPOCUS_URL,
        name: roomName,
        document: ydoc,
        // Pass token for Phase 4+ authentication
        token: token || undefined,

        // Connection callbacks

        onConnect: () => {
          if (typeof window !== 'undefined') {
            window.__yjsProviderLifecycleCounts.connect += 1;
          }
          if (isCancelled) return;
          timeline.mark('websocket-connected');
          console.log(`[YjsProvider] Connected to ${roomName}`);
          logDocState('onConnect');
          setConnectionState(ConnectionState.CONNECTED);
          setError(null);
        },

        onSynced: ({ state }) => {
          if (!state || isCancelled) {
            return;
          }

          const nextStartupState =
            loadStateRef.current === 'missing'
              ? StartupState.SEEDED
              : StartupState.READY;

          timeline.mark('initial-sync');
          console.log(`[YjsProvider] Synced with ${roomName}`);
          logDocState('onSynced');
          logTimeline('ready');
          console.log('[YjsProvider] layout readiness boundary', {
            roomName,
            ydocClientId: ydoc.clientID,
            loadState: loadStateRef.current,
            nextStartupState,
            shouldAutoSeedLayout: loadStateRef.current === 'missing',
          });
          // Keep the previous team-authenticated provider connected until the
          // replacement has synced. This prevents the shared room from being
          // unloaded between two tokens for the same knowledgebase.
          destroyAllProviders(provider);
          hasCompletedStartupRef.current = true;
          setConnectionState(ConnectionState.SYNCED);
          setStartupState(nextStartupState);
          setError(null);
        },

        onDisconnect: ({ event }) => {
          if (typeof window !== 'undefined') {
            window.__yjsProviderLifecycleCounts.disconnect += 1;
          }
          if (isCancelled) return;
          if (isStaleDocumentClose(event)) {
            handleStaleDocument(roomName, event);
            return;
          }

          console.log(`[YjsProvider] Disconnected from ${roomName}`, event?.reason);
          logDocState('onDisconnect');
          setConnectionState(ConnectionState.DISCONNECTED);

          if (!hasCompletedStartupRef.current) {
            const startupError = mapCloseReasonToStartupError(event?.reason);
            setError(startupError);
            setStartupState(StartupState.ERROR);
          }
        },

        onClose: ({ event }) => {
          if (typeof window !== 'undefined') {
            window.__yjsProviderLifecycleCounts.close += 1;
          }
          // Same order as onDisconnect: a close that arrives after this effect
          // was torn down belongs to a provider nobody owns any more, and acting
          // on it would charge a reset to the room that replaced us.
          if (isCancelled) return;
          if (isStaleDocumentClose(event)) {
            handleStaleDocument(roomName, event);
            return;
          }

          console.log(`[YjsProvider] Connection closed:`, event?.reason);
          logDocState('onClose');
          setConnectionState(ConnectionState.DISCONNECTED);

          if (!hasCompletedStartupRef.current) {
            timeline.mark('closed-before-sync');
            logTimeline(`closed before sync (${event?.reason || 'no reason'})`);
            const startupError = mapCloseReasonToStartupError(event?.reason);
            setError(startupError);
            setStartupState(StartupState.ERROR);
          }
        },

        onAwarenessUpdate: ({ states }) => {
          if (isCancelled) return;

          // Transform awareness states to user objects
          const userList = Array.from(states.entries())
            .map(([clientId, state]) => ({
              clientId,
              ...state.user,
            }))
            .filter((user) => user.name); // Only users with names set
          setUsers(userList);
        },

        onAuthenticationFailed: ({ reason }) => {
          if (isCancelled) return;

          console.error(`[YjsProvider] Authentication failed:`, reason);
          destroyAllProviders();
          setError(createStartupError(StartupErrorKind.AUTHENTICATION_FAILED, reason));
          setStartupState(StartupState.ERROR);
          setConnectionState(ConnectionState.DISCONNECTED);
        },

        // Retry configuration
        connect: true,
        preserveConnection: true,
        broadcast: true,
      });
      providersRef.current.add(provider);

      providerRef.current = provider;

      if (typeof window !== 'undefined') {
        window.yjsProvider = provider;
      }
    };

    startProvider();

    // A token change keeps the old connection alive until the replacement
    // reaches onSynced. Component unmount cleanup still destroys every provider.
    return () => {
      isCancelled = true;
    };
  }, [
    teamSlug,
    token,
    localOnly,
    getYdoc,
    connectionAttempt,
    destroyAllProviders,
    handleStaleDocument,
  ]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.yjsStartup = {
        startupState,
        loadState,
        errorKind: error?.kind ?? null,
      };
    }
  }, [startupState, loadState, error]);

  // Set local user awareness (name, color, etc.)
  const setLocalUser = useCallback((userData) => {
    const provider = providerRef.current;
    if (provider?.awareness) {
      provider.awareness.setLocalStateField('user', userData);
    }
  }, []);

  // Force reconnection
  const reconnect = useCallback(() => {
    const provider = providerRef.current;
    const ydoc = getYdoc();
    const { entitiesMap, entityIdsArray, edgesMap, wikisMap } = getYjsTypes(ydoc);
    console.log('[YjsProvider] reconnect() called', {
      ydocClientId: ydoc.clientID,
      entityIdsLength: entityIdsArray.length,
      entitiesMapSize: entitiesMap.size,
      edgesMapSize: edgesMap.size,
      wikisMapSize: wikisMap.size,
    });
    destroyProvider(provider);
    setError(null);
    setUsers([]);
    setConnectionAttempt((attempt) => attempt + 1);
  }, [destroyProvider, getYdoc]);

  // Disconnect
  const disconnect = useCallback(() => {
    const provider = providerRef.current;
    if (provider) {
      provider.disconnect();
      setConnectionState(ConnectionState.DISCONNECTED);
    }
  }, []);

  return {
    // The Y.Doc (always available, even if not connected)
    ydoc: getYdoc(),

    // The provider (may be null if local-only or not yet created)
    provider: providerRef.current,

    // Connection state
    connectionState,
    isConnected: connectionState === ConnectionState.CONNECTED || connectionState === ConnectionState.SYNCED,
    isSynced: connectionState === ConnectionState.SYNCED,
    isConnecting: connectionState === ConnectionState.CONNECTING,
    startupState,
    loadState,
    errorKind: error?.kind ?? null,
    isReady: startupState === StartupState.READY || startupState === StartupState.SEEDED,

    // Connected users
    users,

    // Error state
    error,

    // Controls
    setLocalUser,
    reconnect,
    disconnect,

    // Expose URL for debugging
    serverUrl: HOCUSPOCUS_URL,
    statusUrl: HOCUSPOCUS_STATUS_URL,
  };
}

/**
 * Get Y.js shared types from a Y.Doc.
 * Matches the structure from ydoc.js in Phase 0.
 */
export function getYjsTypes(ydoc) {
  return {
    entitiesMap: ydoc.getMap('entities'),
    entityIdsArray: ydoc.getArray('entityIds'),
    edgesMap: ydoc.getMap('edges'),
    wikisMap: ydoc.getMap('wikis'),
  };
}
