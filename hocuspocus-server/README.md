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
| `ROOM_IDLE_TTL_MS` | `600000` | Warm-room retention after the final browser disconnect |
| `ROOM_IDLE_MAX_WARM_DOCUMENTS` | required | Positive warm-room LRU capacity; production must set this after measuring heap use against the deployment memory limit |
| `VITE_OFFLINE_EDIT_GRACE_MS` | `120000` | Frontend-only user editing grace after connection loss |
| `ALLOW_TEST_RESET` | `false` | Enables the test-only `POST /test-reset/kb-<slug>` control route. Only the local/E2E stack sets it; never enable it in a deployment |

### Control routes for eviction

Both need the service bearer token (`HOCUSPOCUS_SERVICE_TOKEN`).

| Route | Behaviour |
|-------|-----------|
| `POST /unload/kb-<slug>` | One draining eviction. It waits up to 5 s for tabs that are closing to disconnect and for in-flight `/confirm-persistence` calls to finish, then saves a final snapshot and unloads the room. `200` when unloaded (or not loaded); `409 {"errorCode":"ROOM_ACTIVE"}` when a client stays connected, so callers should not retry in a loop; `500` only for real failures. |
| `POST /test-reset/kb-<slug>` | Test-only (`ALLOW_TEST_RESET=true`). Discards that one room without saving it and empties the knowledgebase's stored graph. The next open reseeds it like a new knowledgebase. Other rooms are untouched, so parallel E2E workers can each reset their own knowledgebase. |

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

### `ROOM_GENERATION_CHANGED` during reconnect

Every successfully loaded room receives a process-local generation. Startup,
WebSocket authentication, synchronous `beforeSync`, and persistence confirmation
must all reference that generation and the exact loaded Hocuspocus `Document`.
A browser reconnecting to the retained room reuses its `Y.Doc`; a browser whose
generation was evicted destroys that document and loads the current TypeDB
projection before it can sync an update.

This is preventive: an update from an old generation is rejected before Y.js
applies it. There is no stale-state merge or recovery copy.

### `Knowledgebase '<slug>' was not found` shortly after a deploy

TypeDB is usually still cold when the backend starts. The backend does not wait
for it: `ensure_registry()` fails, is logged as `Users registry bootstrap
deferred`, and the API serves traffic while every knowledgebase lookup returns
404. A few minutes later the registry is created lazily and a page refresh
works again.

Two things protect the data in that window. A room that cannot read its stored
graph is **not** treated as an empty room: startup returns `GRAPH_LOAD_FAILED`,
the room receives no generation, and seed data is not written over the stored
projection. A failed normal store still rejects into Hocuspocus v4's store
runner, which keeps the dirty document loaded for another attempt. Deliberate
TTL, capacity, explicit, or shutdown eviction still completes after a bounded
final persistence attempt; if that attempt fails, unconfirmed in-memory changes
may be lost.

If the message keeps appearing after TypeDB is up, the knowledgebase really is
gone from the registry and an admin has to recreate it.

### Known collaboration limitations

- TypeDB stores the application projection, not complete Y.js history.
- A generation change discards disconnected local edits.
- Offline editing is limited to two minutes by default.
- Closing the tab before server confirmation may lose changes.
- Failed final persistence followed by eviction may lose in-memory changes.
- Room generations are process-local.
- Multi-replica operation requires startup, WebSocket, and confirmation requests
  for a room to stay routed to the same Hocuspocus process.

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
