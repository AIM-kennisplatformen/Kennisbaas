# Hocuspocus Collaboration Server

Authenticated Y.js collaboration with a durable semantic journal and an asynchronous TypeDB projection.

## Persistence contract

An edit is safe after SQLite commits its semantic batch, not after WebSocket synchronization. Clients send an ordered acceptance barrier after flushing editor work. The receipt covers that captured revision, including deletions. Clean accepted documents can navigate without another save; later edits remain unconfirmed.

TypeDB can lag behind accepted edits. The UI and receipt distinguish `accepted_sequence` from `applied_sequence`. Direct TypeDB readers can temporarily see older values. Room startup loads one consistent TypeDB graph/checkpoint and overlays the journal tail before constructing a fresh Y.Doc.

The guarantee covers HP/process crashes and container replacement with the journal volume intact. It does not cover permanent host, disk, or volume loss, unjournaled edits, or preservation of original Yjs history. See the [journal ADR](../docs/adr/0001-journal-first-collaboration-persistence.md) and the [Phase 6 evidence](../plans/evidence/demand-performance-phase6/measurements.json).

A knowledgebase holds at most 10,000 nodes and edges combined. The frontend refuses additions that do not fit, and a node created together with its edge either fits completely or is not created. The server enforces the limit authoritatively in `beforeSync`, serializing concurrent clients so they cannot both take the final slot, and closes the connection with `GRAPH_LIMIT_EXCEEDED` without applying the update. The client then reloads the current server document instead of replaying the rejected change. Edits, moves and deletions of existing records remain possible at the limit. The backend rejects an overflowing delta batch atomically with HTTP 409 `GRAPH_LIMIT_EXCEEDED`.

## Quick start

For normal development, use the [repository Compose quickstart](../README.md#running-the-full-stack-with-docker-compose).

### Run Hocuspocus on the host

Use Node.js 22.13 or newer and keep the backend and TypeDB running. From
`hocuspocus-server/`, set `HOCUSPOCUS_SERVICE_TOKEN` to the token configured on
the backend and set a positive `ROOM_IDLE_MAX_WARM_DOCUMENTS`. Set `BACKEND_URL`
if the API is not at `http://localhost:8000`. Point `JOURNAL_PATH` at a persistent
local file, or keep the default `./data/journal.sqlite`. Node's SQLite API can
emit an experimental-feature warning.

```bash
# Install dependencies
npm ci

# Start the server
npm start

# Or with auto-reload on changes
npm run dev
```

The default listeners are `ws://localhost:1234` for sync and
`http://localhost:1235` for health, startup status, and control routes. Stop the
Compose Hocuspocus service before using those same host ports.

### Journal volume in Compose

Compose mounts `collaboration-journal` at `/app/data`; `JOURNAL_PATH` is `/app/data/journal.sqlite`. Keep the directory, including WAL files, outside the container filesystem. Recreating or rebuilding HP does not replace the volume. Do not run `docker compose down -v` on a journal whose accepted edits must survive.

## Testing the Collaboration

### Manual Testing

1. Start the full stack using the [repository quickstart](../README.md#running-the-full-stack-with-docker-compose).
2. Open [http://localhost:5173](http://localhost:5173) in two tabs. Sign in
   and open the same knowledge base in both, with edit access in at least one.
3. Move a concept or edit its wiki in one tab and check that the other tab
   reflects the edit. Live sync is not a save receipt. Check the editing tab's
   save status to confirm journal acceptance.

### E2E Testing with Playwright

Run the owning crash-recovery scenario through the stack owner:

```bash
cd my-react-flow-app
npm run test:e2e -- -- e2e/features/collaboration-safety.feature \
  -g "Durably accepted graph and wiki edits survive Hocuspocus container replacement before projection" \
  --project=chromium-serial --no-deps --workers=1
```

Complete features and suites are user-owned runs. The focused scenario stops TypeDB and replaces HP, so use only the disposable test stack.

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `1234` | WebSocket server port |
| `HEALTH_PORT` | `PORT + 1` (`1235` by default) | Separate HTTP listener for `/health`, `/startup-status/*`, and service-authenticated control routes |
| `NODE_ENV` | `development` | Set to `production` to reduce logging |
| `DEBUG` | `false` | Enable debug logging |
| `MEMORY_LOG_INTERVAL_MS` | `30000` | Interval for periodic `[MEMORY]` process, connection, and loaded-document metrics; set to `0` to disable periodic snapshots |
| `MEMORY_LOG_DETAIL` | `false` | Log every graph store phase; default logging keeps periodic, lifecycle, hydration, queue-pressure, and wiki-serialization snapshots |
| `ROOM_IDLE_TTL_MS` | `600000` | Warm-room retention after the final browser disconnect |
| `ROOM_IDLE_MAX_WARM_DOCUMENTS` | required | Positive warm-room LRU capacity; production must set this after measuring heap use against the deployment memory limit |
| `ROOM_EVICTION_DRAIN_TIMEOUT_MS` | `5000` | Browser/pending-auth drain window; use the same value in HP, backend and E2E workers |
| `ROOM_STORE_SETTLE_TIMEOUT_MS` | `30000` | Each protected-operation/final-acceptance window; use the same value in HP, backend and E2E workers |
| `BACKEND_URL` | `http://localhost:8000` when run on the host | Backend graph/schema and delta endpoint origin |
| `HOCUSPOCUS_SERVICE_TOKEN` | required | Service-to-service credential; never stored in journal batches |
| `JOURNAL_PATH` | `./data/journal.sqlite` | SQLite file on a persistent local filesystem; Compose uses `/app/data/journal.sqlite` |
| `VITE_OFFLINE_EDIT_GRACE_MS` | `120000` | Frontend-only user editing grace after connection loss |

The local Compose override honors an explicit `HOCUSPOCUS_SERVICE_TOKEN` for
both backend and Hocuspocus. The test stack runner passes the same value to
the containers and Playwright workers; its token must not be replaced by a
hard-coded local credential. HTTP graph reads, flushes, room unloads and
maintenance require this shared service credential, not an account token.

### Control route for eviction

`POST /unload/kb-<slug>` is one draining eviction. It waits for closing tabs
and pending authentications, then for in-flight stateless acceptance or
projection-status requests, accepts the room's last changes and unloads it.
It answers `200` when unloaded (`unloaded: false` when already absent) and
`503 {"errorCode":"ROOM_ACTIVE_OR_UNCONFIRMED"}` when a client stays connected,
protected work does not settle, or final acceptance fails. Refusal retains the
room and direct lease; callers may retry that refusal, but must not delete an
unconfirmed room or treat an HTTP timeout as successful unload.

Let `D = ROOM_EVICTION_DRAIN_TIMEOUT_MS`, `S = ROOM_STORE_SETTLE_TIMEOUT_MS`,
`P = 30000` (the journal coordinator's existing projection-drain window), and
`M = 5000` for response/transport margin. The lifecycle budgets are:

- Ordinary unload: `U = D + S + S = 65000 ms` maximum bounded waiting.
- Forced eviction overlapping an ordinary request: `F = U + S = 95000 ms`.
  Each forced caller retains its own absolute deadline and persistence policy,
  waits for the current attempt and, if needed, retries only its captured room
  record. Maintenance's skip-persistence intent cannot suppress shutdown's final
  acceptance, and an old request never evicts a replacement generation.
- Unload HTTP deadline: `H = U + M = 70000 ms`.
- Maintenance acquire/release HTTP deadline: `A = S + P + F + M = 160000 ms`.
  This allows capture, projection drain and an overlapping forced attempt;
  release may need to wait for an interrupted acquisition before cancellation.
- E2E cleanup: `Nkb * (H + 2*A + 8000) + (Nteam + Naccount) * 8000 ms`.
  Each KB reserves both its unload and maintenance-backed DELETE; the latter
  includes acquire/release plus the existing 8 s deletion allowance. With the
  defaults that is `398000 ms` per KB plus 8 s per team/account. These are worst
  case ceilings, not sleeps; normal cleanup remains immediate. Explicit cleanup
  deadlines still fail closed when exhausted. Fixture teardown adds this computed
  resource budget rather than cutting it off at the scenario's 60 s timeout.

The JS policy lives in `src/room-registry.js`; backend `Settings` mirrors the
same environment keys. Consumers are the runtime's maintenance acquisition and
shutdown, ordinary `/unload` and sequential `/test-unload-all`, backend
`stream_maintenance` and team-room unloads, `TestWorkspaceFactory.cleanup`, and
the explicit-unload/fresh-context E2E steps. `/test-unload-all` has no in-repo
HTTP caller and runs forced evictions sequentially, so external callers must
budget `F` per loaded room. Unauthorized-unload probes need no drain allowance.

Shutdown accepts once within its remaining bound and releases every direct
lease, even if acceptance times out. It does not call `DirectConnection.disconnect`
after final acceptance: that API starts another unbounded store. A shutdown that
cannot unload a room rejects instead of silently completing. Already-started
room loads are included in shutdown. These bounds cover lifecycle waits, not
arbitrary event-loop stalls, graph-loading I/O or worker failure; maintenance
remains fenced and reports uncertain ownership when its HTTP deadline expires.

### Control route for presence

Service-authenticated `GET /presence` lists who has a room open on this
process. The response is `{ "generatedAt", "rooms": [{ "documentName",
"kbSlug", "lastChangeAt", "editors": [{ "name", "connectedAt",
"lastChangeAt" }] }] }`. Each editor is one WebSocket on one room, so one
person with two tabs appears twice. `lastChangeAt` is the last document update
received from that socket. Awareness traffic such as cursors does not count,
and server-side changes count for nobody. The list is process-local and starts
empty after a restart, like the sockets themselves. The backend's admin-only
`GET /admin/online` reads it for the editor's **Online** tab, so an admin can
see who a deploy would disconnect. An unanswered route is reported as
unknown, never as "nobody online".

## Persistence ownership

`typedb-sync.js` hydrates stable nested records and delegates logical field tracking to `graph-change-tracker.js`. A document-local semantic cache retains prior field presence and typed-scope values. Deep observers coalesce touched records per transaction; ordinary captures contain identities plus pending fields, positions contain both coordinates, and optional removals become explicit nulls. Derived `has_wiki` and hydration do not dirty persisted graph content.

Acceptance freezes values before its first wait and acknowledges only matching field/lifecycle/scope tokens. A not-yet-accepted creation carries its full initial value plus pending clears and type-replacement tombstones. Cumulative captures may repeat those values. Failed acceptance retains the pending work. Restoring a wiki registration with a surviving content root invalidates its saved checkpoint even while deletion is being accepted. Re-creating a concept whose wiki root and registry entry survive (an undone delete) marks that root dirty again and drops its pending registry clear, so the text is saved again. Seeds and final layout positions use the same coordinator as ordinary edits.

The full generated catalogue is required before room recovery, including empty rooms. Arrow descriptors expose `multi_valued` and database `persisted_required` separately from UI `required`. Invalid metadata or malformed graph arrays fail startup rather than becoming seedable emptiness. Public graph snapshots and durable batches stay flat. Schema-known null tombstones may describe a previously traversed type, including repeated or A-to-B-to-A captures; unknown names and incompatible non-null values remain errors.

`journal-coordinator.js` sends immutable batches to a worker-thread SQLite connection using WAL and `synchronous=FULL`. SQLite allocates stream sequences in the append transaction. The default bounds are 64 MiB of pending payload and 32 in-flight appends. Capacity or journal failures never return a successful durable receipt.

The coordinator projects streams independently through `POST /internal/knowledgebases/{slug}/delta`. The backend checks immutable KB ID, persistent epoch, sequence and stable batch ID, applies only affected records, and commits the graph/wiki mutations and applied checkpoint together. There are no collaboration graph-snapshot or wiki-bulk POST writers.

Once journal shutdown begins, the coordinator rejects new worker requests, lets already-started durable appends settle, and then closes the worker. A maintenance acquisition interrupted by shutdown rejects instead of waiting for a reply from a terminated worker. Persisted ownership remains inspectable after restart until the caller explicitly releases it.

Malformed delta identities and supplied arrow endpoints return HTTP 422. New
arrows require both endpoints; existing-arrow deltas may omit unchanged
endpoints. Client-side accepted/applied watermarks never regress within the same
knowledgebase and data epoch when an older acceptance receipt arrives later.

The protected `/flush/kb-{slug}` control accepts the captured revision. To await application, send `wait_for_applied: true` or an exact `checkpoint` containing `kb_id`, `data_epoch`, and `accepted_sequence`. It does not wait for later edits or room inactivity. Client acceptance uses the authenticated WebSocket, not HTTP state vectors.

Reset, deletion and schema replacement acquire service-authenticated `/maintenance/kb-{slug}/acquire` ownership. Both acquire and release require `kb_id` and a caller-generated `ownership_id`; the backend generates the ID before making the request and cancels that exact operation even if the acquire response is lost. HP fences writes, accepts loaded changes, drains pending projection, and invalidates the room generation before granting ownership. The backend releases the exact lease through `/maintenance/kb-{slug}/release` when maintenance finishes. Failure to drain blocks maintenance rather than discarding accepted work.

### Collaborative record format

Startup advertises `graph_record_format: 3`; browsers send `graphRecordFormat=3`. Authentication and the connection context enforce that value before binary synchronization, independently of the room generation. Missing/mismatching clients receive `GRAPH_FORMAT_MISMATCH`. New clients block editing and explain refresh/update requirements without an offline-grace or retry loop. Existing unconfirmed edits are not silently declared saved or migrated.

The format change requires a coordinated frontend/server/backend maintenance release. Follow the complete [cutover and abort procedure](../plans/field-grained-graph-sync.md#coordinated-maintenance-cutover). Inventory unloaded streams as well as active rooms, fence all public editing/mutations, acquire exact per-KB ownership, and drain every accepted tail before replacing matching images. Existing tabs/WebSockets survive stopping a frontend container. Keep IDs, epochs, journal versions/hashes and durable volumes unchanged. There is no mixed-format bridge or automatic migration of unaccepted offline edits.

See [ADR-0003](../docs/adr/0003-field-grained-graph-collaboration.md) for conflict units and the [implementation record](../plans/field-grained-graph-sync-implementation.md) for exercised checks and pending release gates.

### Retained Changes transport

Activity capture capability `6` is separate from live graph format `3`. Startup
advertises `activity_capture_format: 6`; browsers send `activityCaptureFormat=6`.
Hocuspocus requests backend startup with `activity_capture_format=6` and requires
that exact response capability plus durable semantic format `3` support. The
backend rejects missing or mismatched request capabilities with HTTP 409 and
`ACTIVITY_BACKEND_INCOMPATIBLE`; Hocuspocus keeps that a permanent mismatch, not
a temporary unavailable retry. Missing or incompatible support blocks editing
before synchronization. Semantic batches carry sparse graph/wiki content plus
ordered attributed `inputs` with one monotonic `capture_ordinal`. Accepted
format-1/2/3 payload bytes, hashes and replay remain unchanged. The SQLite journal
schema remains version 2.

Guarded graph commands use one authenticated `changes-command` socket frame with
`request_id`, `room_generation`, `command_id`, `command_kind`, `target_ids` and a
base64 Yjs `update`. Before mutation, the server checks admission, descriptor
shape, causal dependencies and capacity. Observed effects determine projectable
action kinds and target coverage; compatible original selections and the command
UUID are preserved. Compound graph effects can produce several action inputs
sharing that execution UUID. A processed response is not durable acceptance.
Raw wiki updates retain their Lexical binding origins.

Keep every Lexical package matched with the frontend at `0.46.0`. This is the
minimal upstream release fixing false-positive update-cascade detection during
bounded typing, not a new wiki serialization format. Direct Collab V2 sync
callbacks, including the headless serializer, forward `dirtyLeaves` between
`dirtyElements` and `normalizedNodes`. Existing saved Y.Doc and markdown
compatibility remains a release check; binding origins and journal formats are
unchanged. See [ADR-0006](../docs/adr/0006-ten-minute-wiki-activity-groups.md).

Final position batches use `move` or `layout` intent. The server preserves
`layout` only when its observed effects are exclusively positions and the
original target set is valid and compatible. Before applying the command it
captures each selected concept's atomic position and label, including stationary
members, proportional to the selection rather than the graph. These trusted
baselines survive pending-field coalescing. Pure position effects without valid
layout intent remain manual movement; unrelated effect claims are repaired from
observed fields.

Manual bulk grouping compares the original target set, independent of order and
public zero-net suppression. Private aggregate details keep member baselines and
historical labels; public targets/count/details contain only meaningful net
changes. A final layout is completed per command, not merged into manual drags
or another layout. No per-command history array, undo stack, new semantic
envelope, TypeDB/SQLite schema migration or epoch reset is introduced.

Creation/deletion uses these existing action inputs and semantic format 3.
Historical graph snapshots are captured before nested parent removal; pending
full-record recaptures and type-conversion persistence rebuilds are not new
lifecycle commands. The retained completed group keeps its captured action ID,
command UUID and original requested selection separately from its group ID and
complete displayed cascade. Before durable concept deletion, the backend reads
only captured targets' current wiki ownership in the same write transaction.
Earlier ordered wiki inputs also establish ownership written and deleted within
one pending prefix. Only wiki identities enter the deletion summary, not text or
fingerprints. Feed reads batch current target availability for the returned IDs
in their authorized KB transaction; availability does not rewrite content clocks.

A mixed wiki-binding transaction can carry graph lifecycle or property effects
under the raw `wiki-edit` command kind. Projection derives the displayed graph
category from actual effects without rewriting that kind or its action/command
IDs. Retained graph details contain only graph changes. Genuine wiki writing
also projects its own shared generic wiki group; neither public entry exposes
wiki text or fingerprints.

Wiki groups use the existing authenticated saved-content SHA changes. Successive
edits to the same KB/concept continue strictly before ten minutes since the last
actual edit, across contributors and reload/replacement. Graph work does not
split these groups. Writing interrupts only the actual writer's graph group;
shared wiki participants are excluded from graph continuation/interruption
queries. Opening, closing, focus, awareness, registration, hydration and derived
`has_wiki` do not become writing or renew its window.

Existing TypeDB group JSON holds only the starting/latest whole-content hashes
needed for net-zero suppression and revival. Public wiki details are `{}`;
targets retain the attached concept ID/title and contributors retain their own
content markers. Definitive completion removes unnecessary hash support, and
normal ninety-day cleanup physically removes expired groups/participants.
There are no visit IDs, lifecycle frames, heartbeat leases, word baselines, text
archives, new schemas or epoch resets. See [ADR-0006](../docs/adr/0006-ten-minute-wiki-activity-groups.md).

Property, type-change and direction categories are completed per command, not
merged through a new time window. One multi-field set-field input has one row;
typed replacements take precedence over direction, then ordinary properties.
Pure labels and positions keep their existing categories. Typed replacements
retain supported before/after values, including arrow typed groups from the
existing guarded binding API. Sparse tombstones and persistence reconstruction
are not new user clears or lifecycle events. Routine property capture reads only
changed ownerships; no full-record hydration or unchanged endpoint read is added.
The frontend uses existing schema/display metadata for property/type labels.
The current activity capability check prevents incompatible renderers from
receiving these categories and incompatible backends from silently dropping
them. Semantic format 3 and SQLite schema 2 remain unchanged. Accepted legacy
payloads still replay with their original bytes and hashes. Client undo
([ADR-0007](../docs/adr/0007-collaborative-undo.md)) sends its inverse as an
ordinary command and changes nothing in this capture.

Live label inputs add a field-bound `label_input_id` to ordinary guarded commands.
Authenticated `changes-label-input` frames start or commit that lifetime, or
cancel it with the existing setter's restoration update and command UUID. The
server derives actor, baseline and restoration result; clients supply none of
those historical facts. The first effective edit makes its start durable.
Restoration and cancellation are captured atomically. An accepted same-value
attempt carries an empty update and creates no content action; a refused setter
carries no update or command UUID and cannot retract accepted work. A completion
reply confirms processing, not save. Metadata-only closure must still cross a
new journal-acceptance boundary.

The browser keeps ordered raw predecessors, graph frames and label lifecycle frames in a
bounded document-owned queue. Same-account, same-generation provider replacement
replays predecessors before dependent commands. Processed replies prune only
covered predecessors; successful durable acceptance acknowledges only its
captured prefix, leaving newer input pending. Changing account or generation does
not upload the outgoing document's queue as another account's work. This does
not promise recovery of unaccepted offline history after generation replacement.

Fence and drain already-admitted writers before deploying matched frontend,
collaboration-server and backend images. Startup capability checks block new
mixed-version admission; they do not replace this release procedure. This
capability upgrade does not change the semantic input shape or require a schema
migration or epoch reset.

The service-only `POST /retention-barrier/kb-{slug}` drains a fixed accepted
journal prefix and returns its identity, sequence and fixed cleanup cutoff.
Loaded rooms freeze their pending input before waiting; unloaded rooms use only
journal metadata, without hydrating graph content. The backend waits outside
TypeDB locks, then verifies the same epoch and applied coverage before bounded
input-support cleanup. An unavailable barrier defers that supporting-state
expiry, not normal expired-feed hiding or recovery-payload retirement.

Content, retained activity and the applied checkpoint commit together in TypeDB.
Only successful projection publishes a content-free `changes-invalidated`
signal; no retained rows are broadcast under cached socket authorization.
Readers refetch through the currently authorized HTTP interface. Retained-feed
expiry is backend-owned and independent of recovery-payload retirement. Follow
[ADR-0004](../docs/adr/0004-retained-changes-projection.md) and
[ADR-0005](../docs/adr/0005-track-live-label-input-cancellation.md) for the
matched-image, schema-upgrade and human-review gates, including the separate
pre-existing live-socket revocation release blocker.


### Recovering interrupted maintenance

Maintenance has no expiry. Durable leases survive server restart; a clock-based
timeout must not reopen a stream while a backend mutation might still be running.
Caller IDs support retrying an active acquisition. Released or cancelled IDs are
retained as durable tombstones so a delayed acquisition cannot recreate a lease.
Release retries never clear a different owner's lease.

Service-authenticated `GET /maintenance` returns `{ "leases": [...] }` with
`ownership_id`, immutable `kb_id`, and `slug` for durable leases and in-flight
runtime reservations. Use it when the original caller crashed before recording
the response. The endpoint is not available with a user or knowledgebase token.

1. Inspect the inventory with the shared service credential:

   ```bash
   curl --fail-with-body \
     -H "Authorization: Bearer ${HOCUSPOCUS_SERVICE_TOKEN}" \
     "${HOCUSPOCUS_CONTROL_URL}/maintenance"
   ```

2. Identify the exact operation and verify its original backend process or job
   has stopped. Check whether its graph mutation committed or needs recovery
   before allowing new edits. Do not release an owner merely because it is old.
3. Release only the reviewed tuple, substituting its slug and IDs:

   ```bash
   curl --fail-with-body \
     -H "Authorization: Bearer ${HOCUSPOCUS_SERVICE_TOKEN}" \
     -H "Content-Type: application/json" \
     --data '{"kb_id":"<reviewed-kb-id>","ownership_id":"<reviewed-ownership-id>"}' \
     "${HOCUSPOCUS_CONTROL_URL}/maintenance/kb-<reviewed-slug>/release"
   ```

4. Confirm the tuple is absent from the inventory, then reopen the knowledgebase.
   Release waits for the original request's capture/drain/eviction to settle.
   A failed response is not proof of release: inspect the inventory. If the owner
   remains, fix the reported storage or projection problem and retry the same
   release rather than deleting journal rows, changing the ID, or introducing a
   lease timeout.



## Troubleshooting

### Connection Issues

If the frontend cannot connect to Hocuspocus:

1. Check the WebSocket listener and `VITE_HOCUSPOCUS_URL` (default port `1234`).
2. Check `VITE_HOCUSPOCUS_STATUS_URL` separately (default port `1235`). The
   browser checks room status over HTTP before it can sync over WebSocket.
3. Check the browser's network panel for failed startup or WebSocket requests.

### Sync Not Working

1. Open browser DevTools console
2. Check for Y.js state: `window.ydoc.getMap('entities').toJSON()`
3. Verify both clients show the same data

### `ROOM_GENERATION_CHANGED` during reconnect

Every successfully loaded room receives a process-local generation. Startup, WebSocket authentication, synchronous `beforeSync`, and acceptance barriers must reference that generation and the exact loaded Document. Same-generation reconnects reuse the browser's Y.Doc and accepted checkpoint. A replaced generation loads the current TypeDB projection plus the accepted journal tail before syncing.

Old binary updates are rejected before Yjs applies them to reconstructed history. Unjournaled offline edits can still be lost when the generation changes; previously accepted semantic values survive through recovery.

### Ordinary socket loss and hidden tabs

The frontend keeps its provider and same-generation document during an ordinary
socket interruption. The provider reconnects, authenticates with the current
token, and synchronizes through its normal handshake. The offline-edit deadline
and durable journal receipt remain separate from socket connectivity.

`STALE_DOCUMENT`, `ROOM_GENERATION_CHANGED`, `GRAPH_DATA_UNAVAILABLE`,
`GRAPH_LOAD_FAILED`, and the room-eviction reason `STARTUP_STATUS_UNAVAILABLE`
return to application startup preflight. A team/token change always replaces the
authenticated provider. Rejected credentials block editing rather than opening
offline grace, including rejection during startup preflight.
Authentication failure returns to a usable knowledgebase chooser. It disables
automatic single-choice re-entry until the user explicitly chooses a knowledgebase
again. A pending IME composition cannot use offline grace after credential rejection.

Verifier transport failures, backend HTTP 5xx responses, and unreadable successful
verification responses are reported as `AUTHENTICATION_SERVICE_UNAVAILABLE`, not
credential rejection. Startup answers HTTP 503 with that error code. WebSocket
authentication denies admission with the same reason, without applying queued
updates. The frontend keeps the knowledgebase entry and uses its existing bounded,
generation-aware preflight recovery. Authentication must succeed before sync can
resume. Genuine credential denials still return HTTP 401 or
`AUTHENTICATION_FAILED` and block editing. Keep this reason identical in the
server verifier, both admission routes, and the frontend recovery handlers.

The installed server checks for inbound client messages every 30 seconds. It
does not send a periodic heartbeat. In the local production-build capture, a
visible tab had no idle socket losses while a genuinely hidden tab repeatedly
received server `4408 / Connection Timeout` closes. Hidden-tab recovery reused
the provider, document and generation. This fixes provider churn, not the
background socket timeout itself. Neither timeout nor `forceSyncInterval` was
changed. See [Phase 5 evidence](../plans/evidence/demand-performance-phase5/measurements.json)
for the measured intervals, retention results and limits of this local proof.


### `Knowledgebase '<slug>' was not found` shortly after a deploy

TypeDB is usually still cold when the backend starts. The backend does not wait
for it: `ensure_registry()` fails, is logged as `Users registry bootstrap
deferred`, and the API serves traffic while every knowledgebase lookup returns
404. A few minutes later the registry is created lazily and a page refresh
works again.

An unreadable graph is not an empty graph. Startup returns `GRAPH_LOAD_FAILED` and never seeds over stored values. A failed journal append keeps a normal dirty room available for another attempt; ordinary eviction refuses to abandon unconfirmed changes. Shutdown has a bounded final acceptance attempt, so edits that were never acknowledged can still be lost. TypeDB projection failures retain their ordered journal batches and retry independently of client acceptance.

If the message keeps appearing after TypeDB is up, the knowledgebase really is
gone from the registry and an admin has to recreate it.

### Known collaboration limitations

- Journal acceptance is not TypeDB read-after-write consistency.
- Room loading, authentication and schema reads can still require an available backend/TypeDB.
- Original Yjs history is not persisted. A new generation can discard unjournaled offline edits.
- Offline editing is limited to two minutes by default.
- Closing a tab before journal acceptance can lose its unconfirmed edits.
- The journal is local and single-owner. Multi-replica HP operation and shared network-filesystem journals are not supported by this failure model.
- Applied payloads are retired only behind committed TypeDB checkpoints and recovery pins; small immutable ID/hash/ordering records remain. Monitor disk space: neither the pending-payload cap nor payload retirement guarantees an immediate physical file-size reduction. See [ADR-0002](../docs/adr/0002-retire-applied-journal-payloads.md).

### Docker Issues

```bash
# View logs
docker-compose logs -f hocuspocus

# Restart the container
docker-compose restart hocuspocus

# Rebuild after code changes
docker-compose up --build hocuspocus
```

## Backup and rollback

For a coordinated offline backup, fence acceptance and drain accepted projection, then stop HP and preserve both the matching TypeDB storage and the entire journal directory, including any WAL files. A live backup requires database-aware procedures; copying only the main SQLite file is not sufficient. A restored TypeDB checkpoint below the journal's retired watermark is rejected. Preserve ordering/deduplication metadata and every unapplied tail through container recreation.

Before rollback or database maintenance, fence acceptance and drain accepted projection through the current implementation. Keep the journal volume and run the current replay code until TypeDB has committed the corresponding checkpoints. Never roll back to TypeDB-only room loading while accepted entries remain unapplied. Permanent volume deletion is outside the durability guarantee.

For this cutover, version-1 envelopes alone do not prove rollback safety. New structural clears must be fully projected by the current implementation before returning to prior images. If drain fails, keep editing fenced and retain the runtime/journal for recovery. Restoring paired backups after editing reopens is separately approved data recovery, because it can discard later accepted work.

Backend/data-model changes and the operational cutover require Robert Holwerda's human review.
