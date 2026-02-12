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
 * In Phase 1:
 * - No authentication (token is optional)
 * - Room name derived from teamSlug
 * - Falls back to local Y.Doc if server unavailable
 *
 * In Phase 4+:
 * - JWT token required for authentication
 * - Server validates token before allowing connection
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { HocuspocusProvider } from '@hocuspocus/provider';
import * as Y from 'yjs';

// Default WebSocket URL - can be overridden by environment variable
const HOCUSPOCUS_URL = import.meta.env.VITE_HOCUSPOCUS_URL || 'ws://localhost:1234';

/**
 * Connection state for the Y.js provider.
 */
export const ConnectionState = {
  DISCONNECTED: 'disconnected',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  SYNCED: 'synced',
};

/**
 * Hook to manage Y.js provider connection.
 *
 * @param {Object} options
 * @param {string} options.teamSlug - Team identifier for the Y.js room (required for collaborative mode)
 * @param {string} options.token - JWT token for authentication (Phase 4+)
 * @param {boolean} options.localOnly - If true, skip server connection (for testing/offline)
 * @returns {Object} Provider state and controls
 */
export function useYjsProvider({
  teamSlug = 'default',
  token = null,
  localOnly = false,
} = {}) {
  // State
  const [connectionState, setConnectionState] = useState(ConnectionState.DISCONNECTED);
  const [users, setUsers] = useState([]);
  const [error, setError] = useState(null);

  // Refs to keep stable references
  const ydocRef = useRef(null);
  const providerRef = useRef(null);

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

  // Connect to Hocuspocus server
  useEffect(() => {
    // Skip if local-only mode
    if (localOnly) {
      getYdoc(); // Still create the Y.Doc for local use
      setConnectionState(ConnectionState.SYNCED);
      return;
    }

    const ydoc = getYdoc();
    const roomName = `team-${teamSlug}`;

    console.log(`[YjsProvider] Connecting to ${HOCUSPOCUS_URL} room: ${roomName}`);
    setConnectionState(ConnectionState.CONNECTING);

    const provider = new HocuspocusProvider({
      url: HOCUSPOCUS_URL,
      name: roomName,
      document: ydoc,
      // Pass token for Phase 4+ authentication
      token: token || undefined,

      // Connection callbacks
      onConnect: () => {
        console.log(`[YjsProvider] Connected to ${roomName}`);
        setConnectionState(ConnectionState.CONNECTED);
        setError(null);
      },

      onSynced: ({ state }) => {
        if (state) {
          console.log(`[YjsProvider] Synced with ${roomName}`);
          setConnectionState(ConnectionState.SYNCED);
        }
      },

      onDisconnect: ({ event }) => {
        console.log(`[YjsProvider] Disconnected from ${roomName}`, event?.reason);
        setConnectionState(ConnectionState.DISCONNECTED);
      },

      onClose: ({ event }) => {
        console.log(`[YjsProvider] Connection closed:`, event?.reason);
        setConnectionState(ConnectionState.DISCONNECTED);
      },

      onAwarenessUpdate: ({ states }) => {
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
        console.error(`[YjsProvider] Authentication failed:`, reason);
        setError(new Error(`Authentication failed: ${reason}`));
        setConnectionState(ConnectionState.DISCONNECTED);
      },

      // Retry configuration
      connect: true,
      preserveConnection: true,
      broadcast: true,
    });

    providerRef.current = provider;

    if (typeof window !== 'undefined') {
      window.yjsProvider = provider;
    }

    // Cleanup on unmount or when teamSlug changes
    return () => {
      console.log(`[YjsProvider] Destroying provider for ${roomName}`);
      provider.destroy();
      providerRef.current = null;
    };
  }, [teamSlug, token, localOnly, getYdoc]);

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
    if (provider) {
      setConnectionState(ConnectionState.CONNECTING);
      provider.connect();
    }
  }, []);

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
