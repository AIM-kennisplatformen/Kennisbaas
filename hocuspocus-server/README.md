# Hocuspocus Collaboration Server

Minimal Y.js WebSocket server for real-time collaboration in the Knowledge Graph application.

## Phase 1 Status

This is a **minimal implementation** for Phase 1:
- ✅ WebSocket-based Y.js document synchronization
- ✅ Multi-client real-time sync
- ❌ Authentication (Phase 4)
- ❌ Persistence (Phase 2)
- ❌ TypeDB integration (Phase 2)

**Note:** Data is stored in-memory only. Restarting the server will lose all data.

## Quick Start

### Local Development

```bash
# Install dependencies
npm install

# Start the server
npm start

# Or with auto-reload on changes
npm run dev
```

The server will start on `ws://localhost:1234`.

### Docker

```bash
# Build and run with Docker
docker build -t hocuspocus-server .
docker run -p 1234:1234 hocuspocus-server

# Or use docker-compose from the root directory
docker-compose up hocuspocus
```

## Testing the Collaboration

### Manual Testing

1. Start the Hocuspocus server:
   ```bash
   cd hocuspocus-server && npm start
   ```

2. Start the frontend (in another terminal):
   ```bash
   cd my-react-flow-app && npm run dev
   ```

3. Open two browser windows at `http://localhost:5173`

4. Perform actions in one window and observe sync in the other:
   - Drag a node → Position updates in other window
   - Edit entity fields → Changes appear in other window
   - Create/delete nodes → Graph updates in other window

### E2E Testing with Playwright

```bash
cd my-react-flow-app

# Run all tests
npm run test:e2e

# Run only collaboration tests
npm run test:e2e -- --grep @collaboration

# Run in headed mode (visible browser)
npm run test:e2e:headed -- --grep @collaboration
```

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `1234` | WebSocket server port |
| `NODE_ENV` | `development` | Set to `production` to reduce logging |
| `DEBUG` | `false` | Enable debug logging |
| `MEMORY_LOG_INTERVAL_MS` | `30000` | Interval for periodic `[MEMORY]` process, connection, and loaded-document metrics; set to `0` to disable periodic snapshots |
| `MEMORY_LOG_DETAIL` | `false` | Log every graph store phase; default logging keeps periodic, lifecycle, hydration, queue-pressure, and wiki-serialization snapshots |

## Architecture

```
Client A (Browser)                    Client B (Browser)
     │                                     │
     │ ws://localhost:1234                 │
     ▼                                     ▼
┌─────────────────────────────────────────────────┐
│              Hocuspocus Server                  │
│                                                 │
│  ┌─────────────────────────────────────────┐   │
│  │           Y.Doc (in-memory)             │   │
│  │                                         │   │
│  │  entitiesMap: { "1": {...}, "2": {...}} │   │
│  │  entityIdsArray: [1, 2, 3, ...]        │   │
│  │  edgesMap: { "e1": {...}, "e2": {...}} │   │
│  │  wikisMap: { "1": Y.Text, ... }        │   │
│  └─────────────────────────────────────────┘   │
└─────────────────────────────────────────────────┘
```

## Hooks for Future Phases

The server includes hooks for Phase 2+ features:

```javascript
// onLoadDocument - Phase 2: Load from TypeDB
async onLoadDocument({ documentName, document }) {
  // Will call: GET /teams/{team_slug}/ydoc
}

// onStoreDocument - Phase 2: Save to TypeDB
async onStoreDocument({ documentName, document }) {
  // Will call: PUT /teams/{team_slug}/ydoc
}
```

## Troubleshooting

### Connection Issues

If the frontend cannot connect to Hocuspocus:

1. Check the server is running on port 1234
2. Verify `VITE_HOCUSPOCUS_URL` in frontend `.env`
3. Check browser console for WebSocket errors

### Sync Not Working

1. Open browser DevTools console
2. Check for Y.js state: `window.ydoc.getMap('entities').toJSON()`
3. Verify both clients show the same data

### `Stale client state merged into knowledgebase` in the logs

Every room load hydrates the Y.Doc from TypeDB and therefore mints new Y.js ids.
A browser that kept its Y.Doc across a disconnect (auto-reconnect, token
refresh, manual reconnect) and re-syncs after the room was unloaded pushes the
previous load's items back, which doubles every entity and wiki root. The
server detects this through a duplicate concept uuid in `entityIds`, refuses to
persist the document, and closes all connections of the room with code `4205`
and reason `STALE_DOCUMENT`. The frontend recognises that reason and remounts
the room with a fresh Y.Doc, after which the room reloads cleanly from TypeDB.
The log line is expected whenever the last client of a room reconnects after a
disconnect (laptop sleep, proxy timeout, server restart); seeing it in a tight
loop for the same room is worth investigating.

### `Knowledgebase '<slug>' was not found` shortly after a deploy

TypeDB is usually still cold when the backend starts. The backend does not wait
for it: `ensure_registry()` fails, is logged as `Users registry bootstrap
deferred`, and the API serves traffic while every knowledgebase lookup returns
404. A few minutes later the registry is created lazily and a page refresh
works again.

Two things protect the data in that window. A room that cannot read its stored
graph is **not** treated as an empty room: it is never filled from the seed
files (which would otherwise be written over the real graph on the next store),
its clients are closed with `GRAPH_DATA_UNAVAILABLE`, and the frontend shows
"your graph has not been lost, try again". And a store that fails is logged
instead of rejected — Hocuspocus re-throws a rejecting store hook from inside
its own `.catch()`, which Node turns into a process-killing unhandled
rejection, so one unreachable knowledgebase would disconnect every other room.

If the message keeps appearing after TypeDB is up, the knowledgebase really is
gone from the registry and an admin has to recreate it.

### Docker Issues

```bash
# View logs
docker-compose logs -f hocuspocus

# Restart the container
docker-compose restart hocuspocus

# Rebuild after code changes
docker-compose up --build hocuspocus
```

## Next Steps (Phase 2)

1. Add FastAPI backend for TypeDB persistence
2. Implement `onLoadDocument` to fetch initial state
3. Implement `onStoreDocument` to save changes
4. Add authentication extension (Phase 4)
