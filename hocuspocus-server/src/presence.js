// Who has which room open right now, for the admin "Online" overview.
//
// A connection is one WebSocket on one room (a socket can multiplex several
// rooms). Process-local on purpose: it describes this server's live sockets
// and is empty again after a restart, exactly like the sockets themselves.

const UNKNOWN_USER = 'Unknown user';

function iso(milliseconds) {
  return milliseconds === null ? null : new Date(milliseconds).toISOString();
}

function key(socketId, documentName) {
  return `${socketId}\u0000${documentName}`;
}

export function createPresenceTracker({ now = () => Date.now() } = {}) {
  const connections = new Map();

  return {
    connected(socketId, { documentName, name }) {
      connections.set(key(socketId, documentName), {
        documentName,
        name: typeof name === 'string' && name.trim() ? name.trim() : UNKNOWN_USER,
        connectedAt: now(),
        lastChangeAt: null,
      });
    },

    disconnected(socketId, documentName) {
      connections.delete(key(socketId, documentName));
    },

    // Server-side changes (seeding, recovery) have no socket and count as nobody's edit.
    changed(socketId, documentName) {
      const connection = socketId ? connections.get(key(socketId, documentName)) : undefined;
      if (connection) connection.lastChangeAt = now();
    },

    snapshot() {
      const rooms = new Map();
      for (const connection of connections.values()) {
        const room = rooms.get(connection.documentName)
          ?? { documentName: connection.documentName, lastChangeAt: null, editors: [] };
        room.editors.push(connection);
        if (connection.lastChangeAt !== null) {
          room.lastChangeAt = Math.max(room.lastChangeAt ?? 0, connection.lastChangeAt);
        }
        rooms.set(connection.documentName, room);
      }
      return {
        generatedAt: iso(now()),
        rooms: [...rooms.values()]
          .sort((left, right) => left.documentName.localeCompare(right.documentName))
          .map((room) => ({
            documentName: room.documentName,
            lastChangeAt: iso(room.lastChangeAt),
            editors: room.editors
              .sort((left, right) => left.connectedAt - right.connectedAt)
              .map((editor) => ({
                name: editor.name,
                connectedAt: iso(editor.connectedAt),
                lastChangeAt: iso(editor.lastChangeAt),
              })),
          })),
      };
    },
  };
}
