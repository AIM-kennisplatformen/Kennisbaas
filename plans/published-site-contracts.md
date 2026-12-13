# Published site: shared interface contracts

Companion to the [specification](published-site-spec.md) and the
[implementation plan](published-site-implementation.md). Every implementation
unit codes against the interfaces below. Change one only together with every
unit that consumes it.

## Address model (revised 2026-12-12: paths, not subdomains)

One origin serves both apps: `frontend_base_url` (production `https://kennisbaas.demopreview.nl`,
local `http://localhost:<frontend host port>`). The URL key is always the **public slug**.

| Browser path | Served by | Meaning |
| --- | --- | --- |
| `/` | editor SPA | Signed in: knowledge base chooser. Not signed in: directory of published sites + **Sign in**. |
| `/login`, `/forgot-password`, `/reset-password`, `/accept-invite`, `/accept-invitation`, `/decline-invitation`, `/admin`, `/teams`, `/knowledgebases`, `/help/*` | editor SPA | Unchanged. |
| `/<public-slug>/editor` | editor SPA | Editor for that knowledge base (requires sign-in). |
| `/<public-slug>/editor/concepts/<uuid>` | editor SPA | Editor focused on a concept (replaces `/kb/<slug>/node/<uuid>`). |
| `/kb/<editor-slug>`, `/kb/<editor-slug>/node/<uuid>` | editor SPA | Legacy: resolve and `replace`-navigate to the new editor URL. |
| `/public/<editor-slug>` | editor SPA | Legacy: full-page redirect to the published site. |
| `/<public-slug>` | backend | Published homepage (canonical, no trailing slash). `/<public-slug>/` → `308` to `/<public-slug>`. |
| `/<public-slug>/concepts/<uuid>` | backend | Published concept page. |
| `/<public-slug>/api/*` | backend | Reader JSON. |
| `/<public-slug>/sitemap.xml` | backend | Per-site sitemap. |
| `/<public-slug>/<anything else>` | backend | 404 HTML. |
| `/robots.txt`, `/sitemap.xml` | backend | Root robots and sitemap index. |
| `/assets/*`, `/fonts/*`, files with an extension, `/.vite/manifest.json`, Vite dev internals | frontend web server | Static. |

The frontend web server (Nginx in production and the E2E production overlay, the Vite dev server
locally) is the only router. It forwards backend paths to the backend with the prefix `/published`
prepended: browser `/<slug>/concepts/<uuid>` → backend `/published/<slug>/concepts/<uuid>`; browser
`/robots.txt` → backend `/published/robots.txt`. Links the backend renders always use browser paths
(never `/published/...`). Caddy keeps one host block for `kennisbaas.demopreview.nl` that forwards
everything to the frontend. No wildcard DNS or certificate.

Order of the routing rules (first match wins): exact `/` → SPA; `/<seg>/editor` and
`/<seg>/editor/*` → SPA; reserved top-level names (below) with any suffix → SPA/static; `/assets/`,
`/fonts/`, `/.vite/` → static; a path whose first segment matches `^[a-z0-9][a-z0-9-]*$` and is not
reserved → backend; `/robots.txt`, `/sitemap.xml` → backend; everything else → existing static/SPA
fallback.

## Settings (`backend/app/config.py`)

| Setting | Meaning |
| --- | --- |
| `frontend_base_url` (existing) | Browser origin of the editor **and** every published site. Public URL = `frontend_base_url + "/" + public_slug`. |
| `backend_public_url` | Browser-visible API base URL (the frontend's `VITE_BACKEND_URL`). Used only for the published pages' CSP `connect-src`. Default `http://localhost:8000`. |
| `public_site_asset_manifest_url` | Server-side URL of the frontend build's Vite manifest (`/.vite/manifest.json`). |
| `public_site_asset_mode` | `manifest` (production build), `vite-dev` (Vite dev server), `none` (server HTML only). Assets are always same-origin paths (`/assets/...`, `/@vite/client`, `/src/published/main.jsx`). |
| `publishing_mode` | `all`, `pilot` (only `publishing_pilot_kb_ids`, comma-separated kb_ids), `off`. |
| `publish_attempt_timeout_seconds` | A reserved/capturing/building attempt older than this is abandoned (default 120). |

Removed: `public_site_domain`, `public_site_url_template`, `public_site_assets_url`.

## Registry schema (`schema/registry/registry.yaml`, migration `registry/0002_add-published-site`, already added)

- `public_address` — `public_slug` (key), `kb_id` (unique), `is_retired`. Never deleted.
- `publication_state` — one per live kb (`kb_id` key): `publication_generation`, `metadata_version`,
  optional `active_snapshot_id`, `last_published_at_epoch`, `last_published_by_user_id`,
  `last_published_by_name`, and the current/last attempt: `attempt_id`, `attempt_status`,
  `attempt_error_code`, `attempt_user_id`, `attempt_user_name`, `attempt_started_at_epoch`,
  `attempt_expires_at_epoch`, `attempt_generation`, `attempt_metadata_version`, `attempt_snapshot_id`.
- `published_snapshot` — `snapshot_id` (key), `kb_id`, `snapshot_status` (`staging|ready|retired`),
  `snapshot_manifest` (canonical JSON), `content_digest`, `created_at_epoch`.
- `published_record` — `record_id` (key, `<snapshot_id>:<kind>:<uuid>`), `snapshot_id`, `record_kind`
  (`concept|relationship`), `record_uuid`, `record_payload` (canonical JSON), `record_order`.

The old `knowledgebase.is_published` attribute stays in the schema but is never read or written.

Attempt statuses: `reserved → capturing → building → succeeded | failed | cancelled`.

## Public slug rules (`app/services/publication.py`)

- Label regex `^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`, ASCII, ≤ 63 octets (kept; it is also a safe
  path segment).
- Derive from name: NFKD → ASCII, lowercase, runs of non-`[a-z0-9]` → `-`, trim `-`, truncate the
  base to 56 characters (room for `-NNNNNN`), empty → `site`. Collisions and reserved labels get
  `-2`, `-3`, … in order.
- Reserved labels (`RESERVED_PUBLIC_LABELS`): `api collab collab-status www assets static fonts admin mail
  status kennisbaas app editor public published help docs login logout forgot-password reset-password
  accept-invite accept-invitation decline-invitation teams knowledgebases kb src node-modules sitemap robots`.
  The frontend web server's reserved-name rule uses the same list.
- Backfill (registry ensure, stable order by `kb_id`): prefer the existing editor slug when it is a
  valid, unreserved, unused label; otherwise derive from the name.
- Allocation is enforced by the `public_slug` key, retrying the next suffix on conflict.
- Deletion sets `is_retired=true`; the label is never reassigned.

## Full access

`PublicationService.has_full_access(user, kb) -> bool`: active admin → true. Otherwise the user must be
eligible for the kb through at least one team (`knowledgebase_service.eligible_teams_for_user_in_kb`).
If the kb's schema has no `graph_subset_field`: eligible → true. If it has one: the subset catalog must
be non-empty and the union of `team_subset_assignment` values over the user's eligible teams for this kb
must contain every catalog value (case-insensitive).

## Editor API (`app/routers/publication.py`, mounted at `/registry/knowledgebases`)

All require `get_current_user`. Errors use `detail={"errorCode": CODE, "message": text}`.

| Route | Behaviour |
| --- | --- |
| `GET /{kb_id}/publication` | `PublicationStatus`. Needs kb access (admin or eligible). |
| `POST /{kb_id}/publication/attempts` `{"confirm_public": bool}` | Reserve an attempt. 403 `FULL_ACCESS_REQUIRED`, 403 `PUBLISHING_DISABLED`, 409 `PUBLISH_IN_PROGRESS` (unexpired live attempt), 409 `CONFIRMATION_REQUIRED` (site currently unpublished and `confirm_public` false). 201 `{"attempt_id", "publication": PublicationStatus}`. |
| `POST /{kb_id}/publication/attempts/{attempt_id}/fail` `{"error_code": str}` | The publisher reports a failed barrier. Only the attempt owner; idempotent; 204. |
| `DELETE /{kb_id}/publication` | Admin takedown (403 `ADMIN_REQUIRED`). Clears the active pointer, bumps `publication_generation`, cancels any live attempt, retires snapshots. Idempotent. 200 `PublicationStatus`. |
| `GET /by-public-slug/{public_slug}/editor-access?concept_uuid=` | `{"can_open": bool, "editor_path": str \| null}`. `editor_path` is `/<public_slug>/editor/concepts/<uuid>` when the concept exists in the live kb and the user may read it, else `/<public_slug>/editor`. `can_open` false (not 403) when the account lacks access. 404 for unknown/retired slugs. CORS: the existing editor allowlist (the published pages share the editor origin). |
| `GET /resolve?public_slug=…` or `GET /resolve?slug=…` (exactly one) | `KnowledgebaseResponse` for the live kb behind a public slug or an editor slug. 404 `NOT_FOUND` unknown/retired/deleted; 403 `KB_ACCESS_DENIED` when the user may not access it (admin or eligible team). Used by the editor routes. |

`KnowledgebaseResponse` (every knowledgebase response in `app/routers/knowledgebases.py`, including
list and create) gains `"public_slug": str | null` (null only if no address exists yet).

Anonymous directory (API host, no auth, `Cache-Control: no-store`), in `app/routers/published_site.py`:
`GET /published-sites` → `{"sites": [{"public_slug", "title", "url", "last_published_at"}]}`: only sites with
an active snapshot, `title` from the active snapshot's manifest, `url` = public URL, sorted by
`title.casefold()` then slug. Backed by `PublicationService.list_published_sites() -> list[dict]`.

The old `PUT /{kb_id}/publication` is removed.

```json
PublicationStatus = {
  "kb_id": "…", "public_slug": "data-quality", "public_url": "https://kennisbaas.demopreview.nl/data-quality",
  "state": "unpublished" | "published",
  "can_publish": true, "can_take_down": false, "requires_confirmation": true,
  "publishing_enabled": true,
  "last_published_at": "2026-12-11T10:00:00Z" | null, "last_published_by": "Ada" | null,
  "attempt": null | {"attempt_id": "…", "status": "reserved|capturing|building|succeeded|failed|cancelled",
                      "started_at": "…", "user_name": "…", "error_code": null | "…"},
  "has_unpublished_changes": true | false | null
}
```

`has_unpublished_changes` is `null` when the site is unpublished or the comparison cannot run. It is
`false` only when the live TypeDB checkpoint and `metadata_version` equal the active snapshot's, or the
live content digest equals the snapshot's `content_digest`.

## Collaboration barrier

Browser → Hocuspocus stateless frame on the authenticated room connection, sent after
`provider.flushPendingUpdates()`:

```json
{"type": "publish-capture", "request_id": "17", "room_generation": "…", "attempt_id": "<uuid>"}
```

Hocuspocus, in `onStateless`, without yielding before the capture:
1. validates as for `accept` (auth kb, writable, generation, capacity);
2. installs `journal.holdProjection(kb_id, data_epoch)` (pump applies nothing new until the limit is set,
   then applies through the limit only), and calls `acceptRevision(...)` synchronously;
3. on the receipt sets `hold.limit(accepted_sequence)`, waits for `waitForApplied(... accepted_sequence)`;
4. calls `backendClient.capturePublication(slug, attempt_id, {user_id, checkpoint: {kb_id, data_epoch, applied_sequence: accepted_sequence}})`;
5. releases the hold in `finally` (success, error, timeout, shutdown, backup/maintenance), and replies

```json
{"type": "publish-capture-result", "request_id": "17", "room_generation": "…", "attempt_id": "…",
 "status": "ok" | "error", "errorCode": "…"}
```

Holds are bounded (default 30 s), refused while backup or maintenance ownership is active.

Backend internal route (service token, `require_hocuspocus_service`):
`POST /internal/knowledgebases/{kb_slug}/publication/attempts/{attempt_id}/capture`
`{"user_id": str, "checkpoint": {"kb_id", "data_epoch", "applied_sequence"}}`. It verifies the attempt
(status `reserved`, unexpired, owner = `user_id`, current generation, kb matches), rechecks full access,
marks it `capturing`, reads `GraphService.get_snapshot()` plus name and subset catalog, and requires the
read checkpoint to equal the request exactly (409 `CHECKPOINT_MISMATCH` otherwise; the attempt fails).
It responds `200 {"status": "captured"}` once the data is detached, then builds, stages and activates in a
background thread (`building → succeeded | failed`). Activation rechecks attempt id, generation,
`metadata_version` (409-equivalent failure `METADATA_CHANGED`), and full access.

## Snapshot format (`app/services/published_snapshot.py`, pure functions)

```python
build_snapshot(*, snapshot_id, kb_id, public_slug, title, schema_payload, subset_catalog,
               graph, checkpoint, captured_at) -> BuiltSnapshot
live_content_digest(*, title, schema_payload, subset_catalog, graph) -> str
render_markdown(markdown: str, resolve_wiki_link: Callable[[str], str | None]) -> str  # sanitized HTML
```

`graph` is the `{concepts, arrows}` dict from `GraphService`. `schema_payload` is
`GraphSchema.to_payload()`. `BuiltSnapshot` has `manifest`, `concepts`, `relationships`,
`content_digest`. The digest covers title, grouping, concepts and relationships; it excludes positions,
timestamps, snapshot ids and capture time, so equal content gives equal digests.

Manifest:

```json
{"format": 1, "snapshot_id": "…", "kb_id": "…", "public_slug": "…", "title": "…", "schema_name": "…",
 "captured_at": "ISO-8601", "checkpoint": {"kb_id", "data_epoch", "applied_sequence"},
 "grouping": {"mode": "subset" | "type", "field_name": "domain" | null,
              "groups": [{"key": "g-…", "label": "Data Quality", "count": 12}]},
 "totals": {"concepts": 0, "relationships": 0},
 "types": {"problem": {"label": "Problem", "color": "#…", "bg_color": "#…", "icon": "…"}},
 "content_digest": "sha256:…"}
```

Groups: subset mode lists catalog values in catalog order, then `{"key": "no-subset", "label": "No subset"}`
only when some concept has no catalog value. Type mode lists concept types present. Group keys are
stable, URL-safe and unique. Counts are concepts per group; a concept counts in each of its groups but
once in `totals`.

Concept record payload:

```json
{"uuid": "…", "type_name": "problem", "type_label": "Problem", "label": "…",
 "label_is_fallback": false, "description": "…", "groups": ["g-…"],
 "fields": [{"name": "code", "label": "Code", "value": "P-1" | ["a", "b"]}],
 "wiki_html": "<p>…</p>", "has_article": true, "search_text": "lowercased label description fields wiki-text"}
```

Missing label → `"label": "Untitled concept", "label_is_fallback": true`. `fields` lists every
schema-defined attribute of the type in `attribute_order` (subset field included), with nulls omitted.
Wiki links `[[Target]]`/`[[Text|Target]]` resolve by case-insensitive concept label to
`<a href="/<public_slug>/concepts/<uuid>">` (the public slug never changes, so storing it is safe);
unresolved links render as plain text. Only `http`, `https`, `mailto` and that internal form survive;
all other markup is escaped.

Relationship record payload:

```json
{"uuid": "…", "type_name": "…", "source_uuid": "…", "target_uuid": "…", "label_forward": "…",
 "label_backward": "…", "flipped_direction": false, "description": "…", "fields": [...]}
```

Relationships whose endpoints are missing from the snapshot make `build_snapshot` raise
`SnapshotIntegrityError`. Limits: at most 10,000 concepts plus relationships and 64 MiB of payload,
else `SnapshotTooLargeError`.

## Publication storage read API (`PublicationService`, consumed by the reader server)

```python
resolve_site(public_slug) -> SiteResolution
# SiteResolution(kind="unknown")                               → 404
# SiteResolution(kind="under_construction", title=current_name) → named page, noindex
# SiteResolution(kind="published", title=…, snapshot_id=…)      → content
load_snapshot(snapshot_id) -> LoadedSnapshot  # manifest, concepts[], relationships[] (ordered)
is_active(public_slug, snapshot_id) -> bool
```

`resolve_site` runs one registry read transaction. `load_snapshot` raises `LookupError` for missing or
non-ready snapshots. The reader may cache `LoadedSnapshot` by `snapshot_id` only after `resolve_site`
or `is_active` confirmed it active for the request.

## Published-site routes (`app/routers/published_site.py`, mounted on the main app)

Backend paths (the frontend web server adds the `/published` prefix; see Address model). No host
dispatch: `PublishedSiteHostMiddleware` is removed. Only the path's slug selects a site; no header or
query parameter can select another.

| Backend path | Response |
| --- | --- |
| `GET /published/{slug}` | Published: HTML homepage with title, groups, concept links. Under construction: HTML with the current name, `<meta name="robots" content="noindex">` and `X-Robots-Tag: noindex`. Unknown, retired or reserved slug: 404 HTML. |
| `GET /published/{slug}/` | `308` to `/<slug>` (browser path). |
| `GET /published/{slug}/concepts/{uuid}` | Published concept: HTML with title, fields, `wiki_html`, links to neighbours, `<link rel="canonical" href="<frontend_base_url>/<slug>/concepts/<uuid>">`. Missing concept: 404 HTML linking home. Unpublished: 404. |
| `GET /published/{slug}/sitemap.xml` | Homepage + every concept URL of the active snapshot; 404 when not published. |
| `GET /published/robots.txt` | `User-agent: *`, `Disallow: /*/editor`, `Sitemap: <frontend_base_url>/sitemap.xml`. Under construction pages stay crawlable so their `noindex` is seen. |
| `GET /published/sitemap.xml` | Sitemap index: one `<sitemap><loc><frontend_base_url>/<slug>/sitemap.xml</loc></sitemap>` per published site. |
| `GET /published/{slug}/api/overview` | `{"snapshot_id", "title", "grouping", "totals", "types", "small": bool, "concepts": [ConceptSummary] \| null, "group_links": [{"from", "to", "count"}]}`. `small` means totals.concepts ≤ 150; then `concepts` lists all. `group_links` pairs are unordered (`from` earlier in manifest order). |
| `GET /published/{slug}/api/groups/{key}?offset=0&limit=60` | `{"snapshot_id", "group", "total", "offset", "limit", "concepts": [ConceptSummary], "outside_links": [{"group", "count"}]}`. `limit` ≤ 200, stable order by label then uuid. |
| `GET /published/{slug}/api/concepts/{uuid}` | `{"snapshot_id", "concept": full payload minus search_text, "relationships": [{"uuid", "type_name", "direction": "outgoing"\|"incoming", "label", "other": ConceptSummary}]}` |
| `GET /published/{slug}/api/search?q=&limit=20` | `{"snapshot_id", "query", "results": [{"concept": ConceptSummary, "snippet": "plain text"}]}`, one result per concept, whole snapshot. |
| `GET /published/{slug}/{anything else}` | 404 HTML. |

`ConceptSummary = {"uuid", "label", "type_name", "groups", "has_article"}`. `label` uses the fallback.

JSON reads send header `X-Published-Snapshot: <snapshot_id>` when the browser has one. A mismatch with
the active snapshot answers `409 {"error": "SNAPSHOT_CHANGED", "snapshot_id": active}`; unpublished answers
`404 {"error": "UNPUBLISHED"}`; unknown concept `404 {"error": "NOT_FOUND"}`; datastore failure `503`.
Every HTML, JSON and text response sends `Cache-Control: no-store`. Strings in HTML are escaped; only
`wiki_html` (already sanitized) is inserted raw.

### Security headers on every published-site response

`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`,
`X-Frame-Options: DENY`, and in `manifest`/`none` modes:

```
Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline';
  img-src 'self' data: https:; font-src 'self'; connect-src 'self' <backend_public_url origin>;
  base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'
```

The HTML contains no inline executable script (the config block is `type="application/json"`). In
`vite-dev` mode the policy additionally allows `'unsafe-inline'` scripts and `ws:`/`wss:` connections for
Vite's client and React refresh preamble; that mode is development only.

### HTML embedding of the reader

```html
<script type="application/json" id="published-config">{"snapshot_id": "…", "title": "…",
  "public_slug": "…", "base_path": "/<public-slug>", "focus_concept_uuid": "…" | null,
  "api_base_url": "<backend_public_url>"}</script>
<main id="published-fallback">…server-rendered readable content…</main>
<div id="published-root"></div>
```

Plus, per `public_site_asset_mode`, the `published.html` entry's JS/CSS from the Vite manifest at
same-origin `/assets/...`, or `/@vite/client` + `/src/published/main.jsx` (with the React refresh
preamble), or nothing. A manifest fetch failure still serves the readable HTML without scripts.

## Frontend entries (`my-react-flow-app`)

- `published.html` → `src/published/main.jsx`: reads `#published-config`, mounts into `#published-root`,
  hides `#published-fallback` once interactive. Snapshot reads go only to `<base_path>/api/*`
  (same origin, `credentials: 'omit'`). Navigation uses `<base_path>/concepts/<uuid>` and `<base_path>`.
  Article link interception matches `a[href^="<base_path>/concepts/"]`.
- **Open in editor** (no bridge): if `getStoredUserToken()` (from `src/utils/authSession.js`, the only
  editor module the reader may import) returns a token, the reader calls
  `GET <api_base_url>/registry/knowledgebases/by-public-slug/<public_slug>/editor-access?concept_uuid=…`
  with `Authorization: Bearer <token>`. It shows the link (same-origin `editor_path`) only on
  `can_open: true`; any error, 401 or missing token → no link. Revalidates on window focus and on
  concept navigation. The token is never put in a URL, message, or log.
- `published-bridge.html`, `src/published-bridge/*` and their tests are deleted.
- `vite.config.js` builds `index.html` and `published.html` with `build.manifest: true`, and its dev
  server proxies backend paths per the Address model (target from env `PUBLISHED_SITE_PROXY_TARGET`,
  default `http://localhost:8000`, rewriting to the `/published` prefix).

## Legacy redirects

- `/public/<editor-slug>` (anonymous): the SPA calls backend `GET /legacy-public/{editor_slug}` →
  `200 {"public_url"}` and does `window.location.replace(public_url)`; 404 → plain "This page no longer
  exists". The endpoint stays as is.
- `/kb/<editor-slug>[/node/<uuid>]` (signed in): the SPA calls `GET /registry/knowledgebases/resolve?slug=…`
  and `replace`-navigates to `/<public_slug>/editor[/concepts/<uuid>]`; 404/403 → `/`.
- `/cloud.html` answers 404.

## Local stack wiring

With `PORT_PREFIX=2`, the frontend host port is `25173`, the backend `28000`. Published sites are
`http://localhost:25173/<public-slug>` and the editor `http://localhost:25173/<public-slug>/editor`.
Compose passes the backend `FRONTEND_BASE_URL=http://localhost:${FRONTEND_HOST_PORT}`,
`BACKEND_PUBLIC_URL` = the frontend's `VITE_BACKEND_URL`, and the asset mode (`vite-dev` with the
override, `manifest` with the E2E production overlay). The dev frontend container gets
`PUBLISHED_SITE_PROXY_TARGET=http://backend:8000`; the production Nginx image proxies to
`PUBLISHED_SITE_UPSTREAM` (default `http://backend:8000`, via the official image's
`/etc/nginx/templates/*.template` envsubst, with Docker's resolver so Nginx starts before the backend).
