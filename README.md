# Flow Project

PoC door Robert H. voor React, Vite, Tailwind, Shadcn/ui, React Flow en TypeDB
For a tour of the system, see the [architecture guide](ARCHITECTURE.md).


Three branches can be of interest:
* **main** - PoC for DEMAND Kennisbaas
* **no-wiki** - Same PoC, but without the wiki-part. Possibly more useful for Kennisplatformen/Studio
* **test-backend** - Contains a python backend for testing the studio frontend

## Main Application

The primary application is located in the [`my-react-flow-app`](my-react-flow-app/) directory. This is an interactive knowledge graph visualization tool built with React Flow.

### Changes

Open **Changes** in the shared Todo/Changes drawer to catch up on concept and arrow creation/deletion, concept movements, label renames, saved properties, type replacements and arrow-direction flips. Entries show recorded contributors and actual supported graph values. Short values appear in the row; long values, multiple properties and lifecycle details expand inline. Ordinary renames by the same contributor on the same field group while successive edits are less than two minutes apart. Movement uses a thirty-second window.

Labels still update live as you type. Enter, Tab or click-away keeps an input; Escape restores its starting value and retracts only that input's provisional rename activity, preserving earlier committed changes and other contributors' work. A restoration that overwrites somebody else's saved value remains a newly attributed edit.

An intentional creation or deletion has one completed summary. Concept deletion includes its incident arrows and any owned wiki content, without separate housekeeping entries. Expanded details retain historical labels, stable identities and supported graph values after deletion. Unavailable targets are marked explicitly; Changes does not retain deleted wiki text or offer restoration.

One saved property or type command has one completed entry, including its changed fields and removed subtype values. An omitted field is not a clear; permitted scalar nulls and empty collections show actual clearing. Flip Direction records the saved direction flag, not a fictional endpoint swap. Persisted unplaced state is included; schema-derived colors, unfinished styling and personal selection/highlights are not separate appearance edits. This feature adds no property controls or restoration commands.

Completed selected-node drags use one atomic position batch and one expandable summary. Consecutive drags merge only for the same contributor and identical original concept set, strictly within thirty seconds. Expanded details show each meaningful net before/after movement; zero-net members do not inflate the count. Final saved layout operations have their own completed summaries and never merge with manual drags. Calculation/animation frames and hydration are not additional activity. Command identities remain separate from display groups; this adds no new layout controls; undo is separate (ADR-0007).

Wiki writing has a generic summary attached to its concept, with every actual contributor listed once. Successive saved edits to the same wiki share a group strictly less than ten minutes apart, including edits by different people. Graph work and editor/connection lifecycle do not split that wiki group; actual writing still interrupts the writer's graph grouping. Formatting, links and clearing count as writing. Complete saved-content restoration hides the group, which can revive within the same window. Wiki entries show no session status, word counts, text comparison or historical text.

Use **Contributor** and **Change type** to narrow all retained history, including your own activity and older pages. The two filters combine; **Clear filters** returns to the unfiltered newest page. Contributor choices come from recorded activity, including removed accounts, and identical names are distinguished by account ID. Filtering a shared wiki keeps the combined entry and every contributor. Filters and older reading survive closing the drawer or switching to Todo for the same knowledgebase/account; switching filters starts a fresh reading position. Choices and results follow current access, live updates and retention. Browsing or clearing filters changes no saved graph/wiki content and does not acknowledge hidden activity.

Todo titles navigate directly to their concept without an expansion chevron; Changes chevrons expand inline details.

In both Todo and Changes, an item partly covered by a tab makes room on that side when the mouse enters the nearest third of the item's width. The item stays revealed when the pointer moves onto the tab itself. The reveal and return are animated; the middle third leaves the item full width, and tabs remain opaque. The hover region stays fixed so the movement does not flicker or clip the opposite edge. Switching panels slides the outgoing panel closed beneath the incoming panel as it opens. Exiting content is inert; reduced-motion settings disable the spatial animations.

A small dot on **Changes** signals retained content contributions by other accounts, even with the drawer closed or Todo empty. Reading the latest unfiltered feed clears it through that presented snapshot. Filters and restored older positions leave hidden newer activity unseen; use **New changes** and clear filters to return to the latest unfiltered feed. Fresh contributions can mark an existing group unseen again, and a later edit of your own cannot erase another person's unseen contribution. Technical synchronization and status changes do not set the dot.

Acknowledgment stays in this browser's local storage, separated by immutable knowledgebase and signed-in account IDs. Reloading or replacing a collaboration document preserves it; another browser, another account or a new knowledgebase reusing the slug does not inherit it. No marker means retained other-account activity is unseen. Browser storage failure keeps acknowledgment only for the mounted drawer. There are no numeric unread counts, read receipts or account-wide synchronization.

Entries expire ninety days after their latest retained content edit. Changes is a catch-up feed, not an immutable audit log, revision archive or undo stack. Undo and redo are a separate history, local to each browser tab (graph and wiki separately); see [ADR-0007](docs/adr/0007-collaborative-undo.md). An undo appears in Changes as a new change by the person who did it. Read access always follows current knowledgebase authorization.

### Getting Started

To run the React Flow application:

```bash
cd my-react-flow-app
npm install
npm run dev
```

The application will start on `http://localhost:5173` (or the next available port).

### Available Commands

- `npm run dev` - Start the development server
- `npm run build` - Build for production
- `npm run preview` - Preview the production build
- `npm run lint` - ESLint check
- `npm run test:all` - Run every test lane sequentially, ending with the full E2E suite

Run `test:all` from `my-react-flow-app/`. It runs frontend unit/component tests,
Awareness lifecycle checks in ESM and CJS, provider-retention checks, Hocuspocus
tests, script tests, backend non-integration tests, backend integration tests,
then all E2E lanes. It stops at the first failure and returns that exit status.
Both integration and E2E use the existing stack owner to manage local Compose
services. Use test data: these suites mutate the local databases.
The stack owner acquires its lock before fingerprinting source files, so a
second runner rejects an active owner without scanning the source tree.

The command mirrors combined stdout and stderr to the terminal and overwrites
`my-react-flow-app/test-output.txt` on each run. It uses Bash's `pipefail` so a
failed test still produces a nonzero exit status even when `tee` succeeds.

```bash
cd my-react-flow-app
npm run test:all
```

## Running the Full Stack with Docker Compose

The full application (TypeDB, backend, Hocuspocus, frontend) runs via Docker Compose from the repository root. The E2E test suite also uses this stack as its single source of truth.

```bash
docker compose up --build -d typedb backend hocuspocus frontend
```

### Reusable server deployment

`docker-compose.yml` accepts public URLs, host bind addresses, and published
ports through environment variables. Its defaults preserve the main demo and
local development, while host ports bind to `127.0.0.1` unless
`HOST_BIND_ADDRESS` explicitly says otherwise.

For a standalone server, combine the base file with
`docker-compose.server.yml`. The server overlay requires every public URL and
credential, so Compose fails before starting containers when configuration is
incomplete. Two tracked templates cover the supported deployments:

- `.env.example`: values for the main Dokploy deployment at
  `*.kennisbaas.demopreview.nl`; copy its entries into Dokploy's Environment tab.
- `.env.test-server.example`: standalone Caddy/test-server values; copy it to
  the ignored `.env.server` file beside the Compose files.

```bash
cp .env.test-server.example .env.server
chmod 600 .env.server
editor .env.server

sudo docker compose \
  --env-file .env.server \
  -f docker-compose.yml \
  -f docker-compose.server.yml \
  config --quiet

sudo docker compose \
  --env-file .env.server \
  -f docker-compose.yml \
  -f docker-compose.server.yml \
  up --build -d
```

The explicit `-f` arguments are required: they prevent the local/E2E
`docker-compose.override.yml` from being loaded on the server. Caddy can proxy
the loopback listeners selected by `FRONTEND_HOST_PORT`, `BACKEND_HOST_PORT`,
`HOCUSPOCUS_HOST_PORT`, and `HOCUSPOCUS_STATUS_HOST_PORT`. TypeDB also binds to
loopback on `TYPEDB_HOST_PORT` and `TYPEDB_HTTP_HOST_PORT`; never expose either
port publicly.

The standalone template uses three public names. Caddy terminates TLS, proxies
the frontend and API, and serves both collaboration transports from one host by
routing `/startup-status/*` to the Hocuspocus status port:

```caddy
app.test.example.nl {
    reverse_proxy 127.0.0.1:5173
}

api.test.example.nl {
    reverse_proxy 127.0.0.1:8000
}

collab.test.example.nl {
    @status path /startup-status/*
    handle @status {
        reverse_proxy 127.0.0.1:1235
    }
    handle {
        reverse_proxy 127.0.0.1:1234
    }
}
```

Set `VITE_HOCUSPOCUS_URL=wss://collab.test.example.nl` and
`VITE_HOCUSPOCUS_STATUS_URL=https://collab.test.example.nl`. Assign different
host ports in each env file when several deployments share a host.
Set `PUBLIC_DOMAIN` to the deployment's shared domain suffix and derive the
public URLs from it in the env file. `FRONTEND_HOST` supports deployments whose
frontend has an extra label, such as `app.test.example.nl`.

### Production frontend image

The base Compose file builds the Dockerfile's `production` target. It runs
`vite build` and serves `dist` with Nginx on container port 5173. Direct routes
and refreshes fall back to `index.html`; missing `/assets/*` files return 404.
HTML uses `Cache-Control: no-cache`; fingerprinted assets use a one-year
immutable cache. Keep the reverse proxy's frontend upstream on port 5173.

Compose passes `VITE_BACKEND_URL`, `VITE_HOCUSPOCUS_URL`,
`VITE_HOCUSPOCUS_STATUS_URL`, and `VITE_OFFLINE_EDIT_GRACE_MS` as **build args**.
They are public configuration compiled into JavaScript, never secrets.
Changing container environment variables does not rewrite a built bundle.
After changing endpoints, rebuild and recreate the frontend using the same
env file and explicit deployment overlays:

```bash
docker compose --env-file .env.server \
  -f docker-compose.yml -f docker-compose.server.yml up --build -d frontend
```

Dokploy must rebuild the Compose frontend image after changes in its Environment
tab. Deployment no longer uses Vite's host allowlist or development server.
The local override selects the `development` target, supplies runtime Vite
environment values, and keeps source bind mounts, dependency volume, and HMR.
`vite preview` remains a local preview command, not a production server.

### Help pages and PDF

The public manual starts at `/help/basics`. Sections and individual topics have
stable addresses, for example `/help/advanced/copy-paste#copy-image`; no account
or knowledgebase is required. The in-app manual opens its current topic or
search in a separate tab.

Both views download `/help/kennisbaas-manual.pdf`. The Vite plugin in
`my-react-flow-app/build/help-pdf.mjs` generates it from the shared manual,
keyboard shortcuts, release notes and SVG figures: on each download in
development, and as a static asset during `npm run build`. No browser binary or
backend service is needed to generate it. Rebuild the dev frontend container
after changing the generator or its dependencies; manual and figure content
remain under the existing source bind mount.

### After changing frontend dependencies, rebuild the frontend

The `frontend` service bind-mounts only `src/`, `public/`, `index.html` and `vite.config.js` for hot-reload; `/app/node_modules` comes from the image. After changing `my-react-flow-app/package.json` / `package-lock.json` (or adding another top-level config file), rebuild:

```bash
docker compose up --build -d frontend
```

A skipped rebuild shows up as a Vite 500 (`Failed to resolve import …`) and a blank app / failing E2E tests.

> Note: `docker compose down -v` removes the `typedb-data` volume, wiping persisted graph data. That is usually fine for local dev / E2E (the stack re-seeds on boot).

## Authentication & the users registry

Users authenticate with **email + password**. Accounts live in a dedicated
TypeDB **users registry** database (`auth_registry_kb`); passwords are stored as
salted **bcrypt** hashes, never plaintext. A user marked **admin** has
application-wide rights and can manage all accounts from the `/admin` screen.

The login flow is two-stage: a real email/password sign-in establishes the user
identity (stored as a JWT in `localStorage`), then the existing team-entry screen
selects a team/knowledge base.

### First-admin bootstrap

On startup, when the users registry is **empty**, the backend creates the first
admin account from environment variables. Configure these on the `backend`
service (defaults shown):

| Env var | Default | Purpose |
| --- | --- | --- |
| `BOOTSTRAP_ADMIN_EMAIL` | `admin@example.com` | First admin's email |
| `BOOTSTRAP_ADMIN_PASSWORD` | `change-me-admin` | First admin's password — **override in any real deployment** |
| `BOOTSTRAP_ADMIN_NAME` | `Bootstrap Admin` | First admin's display name |
| `REGISTRY_DATABASE_NAME` | `auth_registry_kb` | TypeDB database holding `User` records |
| `ALLOW_TEST_RESET` | `false` | When `true`, exposes `POST /auth/test-reset` (E2E only — never enable in production) |

For local dev and E2E, `docker-compose.override.yml` supplies explicit development
credentials and enables `ALLOW_TEST_RESET`. Reusable servers use the fail-closed
server overlay and leave test-only endpoints disabled.

After first boot you can sign in as the bootstrap admin, open `/admin`, and
create additional users (and grant/revoke admin). The last remaining admin
cannot be deleted or demoted.

### Example workspace (demo / dev / test deployments)

`SEED_EXAMPLE_DATA=true` makes startup seed an example registry that exercises
**every relation** in the registry schema, so the knowledgebase chooser, team
switcher, subset controls and invitation lists all have realistic data. It is
defined declaratively in
[`backend/app/services/example_data.py`](backend/app/services/example_data.py)
and is fully idempotent (users by email, teams by name, knowledgebases by name,
invitations by team+email+status), so repeated boots only write what is missing
and never touch accounts or knowledgebases you created yourself.

| Env var | Default | Purpose |
| --- | --- | --- |
| `SEED_EXAMPLE_DATA` | `false` | Seed the example workspace on startup |
| `EXAMPLE_DATA_PASSWORD` | `example-user-pass` | Shared password for **every** example account |

What it creates:

- **11 accounts** — a second admin (`nadia@example.com`), eight members, and
  `noel@example.com`, who belongs to nothing so the empty-chooser state is
  reachable. All share `EXAMPLE_DATA_PASSWORD`.
- **7 teams** — single-owner, co-owned (`Culinary Editors`), one-person
  (`Quality Circle`), members spanning several teams, and `Onboarding Buddies`
  with no knowledgebase at all.
- **8 knowledgebases** — one per domain schema, with zero (`Archive Vault`,
  admin-context only), one, two and three assigned teams, plus
  `Shared Library` reachable through two different teams.
- **Invitations in every status** — pending (to an existing account *and* to an
  email with no account, covering the optional `invitee` role both ways),
  accepted, declined, revoked and expired.
- **Graph subsets** — the DEMAND default catalog with overlapping team slices,
  a KB-specific custom catalog (`Data Governance Pilot`) with two overlapping
  and one fully disjoint slice, and a KB where one team keeps the whole
  catalog while another sees a single value (`Demand Sandbox`).

Because every example account shares one password, **keep this off wherever the
content is real**: `docker-compose.override.yml` enables it for local dev and
E2E, and a test server opts in through its env file. The main demo template
(`.env.example`) ships it disabled.

### Email (invites & password resets)

Account invites and password resets are delivered through a small pluggable
email module (`backend/app/services/email.py`). The backend is selected by
`EMAIL_BACKEND`:

| Env var | Default | Purpose |
| --- | --- | --- |
| `EMAIL_BACKEND` | `console` | `console` logs the message (tests/no-SMTP); `smtp` sends via SMTP |
| `SMTP_HOST` / `SMTP_PORT` | `mailpit` / `1025` | SMTP server (MailPit in dev) |
| `SMTP_USERNAME` / `SMTP_PASSWORD` / `SMTP_USE_TLS` | empty / empty / `false` | SMTP auth + TLS |
| `EMAIL_FROM` | `Kennisbaas <no-reply@kennisbaas.local>` | From header |
| `FRONTEND_BASE_URL` | `http://localhost:5173` | Base URL for links in emails |

**Local dev / E2E:** `docker-compose.override.yml` runs a **MailPit** container
(SMTP `:1025`, web UI + REST API on `:8025`) and replaces the demo SMTP2GO
settings with MailPit. Open <http://localhost:8025> to inspect sent mail.

**Server deployments:** `docker-compose.yml` enables SMTP through SMTP2GO at
`mail.smtp2go.com:2525` with STARTTLS. Supply `SMTP_USERNAME`, `SMTP_PASSWORD`,
and `EMAIL_FROM` through the deployment environment. `EMAIL_FROM` must use an
address or domain verified under SMTP2GO **Sending → Verified Senders**;
verifying a sender domain is recommended so SMTP2GO can establish SPF and DKIM
alignment. `FRONTEND_BASE_URL` controls links in invitations and password-reset
messages. The fail-closed `docker-compose.server.yml` overlay requires all of
these values; credentials must not be committed.

**Frontend screens:** the flow is clickable in the browser — the login screen
has a **“Forgot your password?”** link → `/forgot-password` (request a reset),
and the emailed link opens `/reset-password?token=…`. Invited accounts land on
`/accept-invite?token=…` to set their initial password. In dev the
`/forgot-password` screen also surfaces the reset link directly (since
`ALLOW_TEST_RESET` is on) so you can test without opening MailPit.

### Auth API summary

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `POST /auth/login` | — | Email + password → user identity JWT |
| `GET /auth/me` | Bearer | Current user profile |
| `POST /auth/change-password` | Bearer | Change own password (requires current password) |
| `POST /auth/request-password-reset` | — | Begin reset for a locked-out user; emails a single-use reset link (token also surfaced in the response only when `ALLOW_TEST_RESET` is on) |
| `POST /auth/reset-password` | reset token | Set a new password using a single-use reset token |
| `POST /auth/accept-invite` | invite token | Activate an invited account by setting its initial password |
| `POST /auth/team-login` | — | Team-entry token (used by the team screen + Hocuspocus) |
| `POST /auth/verify` | — | Verify a team/document token (Hocuspocus authorization) |
| `GET/POST /admin/users`, `PATCH/DELETE /admin/users/{id}` | Bearer (admin) | User registry CRUD |
| `POST /admin/users/{id}/invite` | Bearer (admin) | (Re)send an account-invite email |

Admin user creation (`POST /admin/users`) accepts `"invite": true` (or an
omitted password) to provision an account with a random password and email an
invite instead of setting a password directly.

Unhandled TypeBridge connection-probe and schema-provisioning failures, including
migration CLI timeouts, return JSON HTTP 503 without exposing database details;
the exception is logged on the server. They do not expire the user's session.
CORS wraps the entire application, including its error handler, so allowed origins
can read error responses, including unexpected HTTP 500s. The origin allowlist is
unchanged.

## Project Structure

### my-react-flow-app/

The main React Flow application featuring an interactive graph visualization interface. Built with modern web technologies including React 19, Vite, Tailwind CSS, and Shadcn/ui components. The app visualizes knowledge graphs with custom nodes, supports markdown editing, and includes animated layouts using Cytoscape algorithms. It can load wiki-style data and render it as an interactive network graph.

### backend/

A FastAPI backend providing REST APIs for the knowledge graph. Built with Python 3.13+ and uses TypeDB for graph storage.

#### Prerequisites
- Python 3.13+
- [uv](https://docs.astral.sh/uv/) package manager

#### Getting Started

```bash
cd backend

# Install dependencies (creates .venv automatically)
uv sync

# Run the development server
uv run uvicorn app.main:app --reload
```

The API will be available at `http://localhost:8000`.

#### Available Commands

- `uv sync` - Install/update dependencies from lock file
- `uv sync --dev` - Install with dev dependencies (pytest, etc.)
- `uv run uvicorn app.main:app --reload` - Run development server
- `uv run pytest` - Run non-integration tests (after `uv sync --dev`)
- `uv lock` - Update the lock file after changing dependencies

On Linux with a uv-managed Python, `uv run pytest` can fail while importing
`conftest.py` with `ImportError: libpython3.13.so.1.0: cannot open shared
object file`. The native extension in the Linux `typedb-driver` wheels links
against `libpython3.13.so.1.0` but does not record where to find it, and uv's
standalone interpreters do not put that library on the loader path. Run
`node scripts/run-backend-pytest.mjs [pytest arguments]` from the repository
root instead: it prepends the interpreter's `LIBDIR` to `LD_LIBRARY_PATH` and
then runs `uv run pytest`. `npm run test:all` and the `api-integration` runner
do this automatically.

Run backend integration tests from the repository root with
`node scripts/run-test-stack.mjs api-integration`. The runner provisions the
required services and selects tests marked `integration`, including real credential
storage, knowledgebase lifecycle/catalogs and token revocation, relation-role
inheritance, legacy graph-field persistence, and the three real-TypeDB
`has_any_concept()` checks. Those contracts use production services with isolated
scenario-owned databases. Ordinary pytest deselects them; an unavailable database
fails the integration run instead of skipping the checks.

Cross-service document flush and persistence contracts are owned by Playwright's
`graph-typedb-storage.feature` and `persistence-api.feature` under
`my-react-flow-app/e2e/features/`. Run those through `npm run test:e2e`; they are
not duplicated by backend BDD features.

#### TypeDB data

TypeDB 3.12.3 stores its databases at `/var/lib/typedb/data`; Compose mounts
`typedb-data` there so database files survive container replacement alongside
the collaboration journal. The former `/opt/typedb-server-linux-arm64/server/data`
mount did not cover the image's active database directory. Before recreating an
older deployment, use `docker inspect` to identify the existing TypeDB container
and its mounts, then stop TypeDB without removing or recreating that container.
Copy `/var/lib/typedb/data` from the stopped container's writable layer into a
separate backup, then populate the correctly mounted `typedb-data` volume from
that backup. Do not copy the old mis-mounted volume as the database source.
Verify the restored databases before deleting the old container or backup. Keep
the collaboration journal intact; do not use `docker compose down -v` for this
migration.

TypeDB keeps RocksDB files open for every database; a local stack measured 965
open descriptors with 28 databases and 707 with 18. Every knowledgebase, the
registry, and any TypeBridge `__tbv2_journal` companion counts as a database.
Docker's default soft limit of 1024 therefore runs out at about 30 databases:
TypeDB fails with `Too many open files`, knowledgebase provisioning returns 422,
and registry reads return 503. Compose raises the `typedb` service's open-file
limit (`ulimits.nofile`) to 65536. To check the limit and current usage of a
running stack:

```bash
docker compose exec typedb sh -c 'grep "open files" /proc/1/limits; ls /proc/1/fd | wc -l'
```

#### Backups

For a standalone Compose installation, use the paired backup below. The
TypeDB-only job is retained for legacy archives and is not a substitute for
the paired backup.

##### Standalone paired backup

`scripts/backup`, `scripts/restore`, `scripts/release`, and `scripts/compose`
each take a Compose project and default to `/srv/kennisbaas/.env`.
Override the env file with a shell assignment, for example
`ENV_FILE=./recovery.env ./scripts/backup kennisbaas-recovery`.
They use `docker-compose.yml`, `docker-compose.server.yml`, and
`docker-compose.full-backup.yml`.
Set `FULL_BACKUP_COMPOSE_OVERLAY` in the shell to an optional extra Compose YAML
file for deployment-specific image tags, ports or existing volume names. It is
loaded last, not used as the backup destination. Env files, overlays and local
archives may use relative paths, resolved from your current directory. Use the
same configuration for deployment and backup. The backup requires one backend,
one Hocuspocus, and one TypeDB on the same Docker host. Live backups run in the
regular backend process. A separate HTTP listener accepts `POST /backup`,
published only at `127.0.0.1:8001` on the Docker host. It is not registered on
the public API and must not be routed through the public reverse proxy.
Browser-origin requests are rejected. The listener is enabled by the standalone
backup overlay.

The backend briefly rejects application requests and collaboration updates on
both new and existing WebSocket connections, and defers background
Changes-retention sweeps. It drains any running retention sweep and accepted
collaboration edits, closes the projection write gate, then exports TypeDB and
snapshots SQLite using the [SQLite backup API](https://sqlite.org/backup.html).
Application traffic resumes before compression and upload. The HTTP response
waits for upload and checksum readback, then returns `{"archive": "<name>"}`.
Disconnecting the HTTP client does not cancel the backend's backup.

The archive includes the registry, knowledgebases, TypeBridge migration
journals (`__tbv2_journal`), and Hocuspocus `journal.sqlite`. Its manifest
records the release, exact TypeDB server version, database names, stream
identities, batch IDs and sequences, and SHA-256 checksums. Readback compares
the archive SHA-256 before publication and again before pruning. Retention
applies only to `kennisbaas-full-*.tar.gz`: 30 days plus the first archive in
each of the last 12 calendar months, including the current month, in UTC.

Backups may use explicitly configured external data volumes inherited from an
earlier deployment. The wrapper uses the configured volume names without
inspecting their mounts, ownership labels, images or other containers.
Use fresh, empty volumes for restore. The wrapper refuses a restore while the
selected project's backend or Hocuspocus is running, paused or restarting.

On the Docker host, create `/srv/kennisbaas/.env` with mode `0600`, the server
settings and the following additions. Use the exact deployed release ID and a
password-protected WebDAV share in a dedicated folder. The share must allow
read, create, and MOVE; pruning also needs delete permission. An upload-only
share does not work, even with retention disabled. Single-quote values with
literal `$` in Compose env files. Do not print the env file, rendered Compose
configuration, or share URL.

```dotenv
FULL_BACKUP_RELEASE=<deployed-revision-or-immutable-release-id>
RESEARCH_DRIVE_URL='<private HTTPS WebDAV URL>'
RESEARCH_DRIVE_USER=anonymous
RESEARCH_DRIVE_PASSWORD='<share password>'
RESEARCH_DRIVE_FOLDER=
BACKUP_RETENTION_DAYS=30
BACKUP_MONTHLY_KEEP=12
```

Manual run, from the release directory. The Docker host needs Python 3, curl and
the Docker Compose plugin. Use the same project and configuration for all
operations. The backend holds the WebDAV credentials and mounts the live
collaboration journal read-only. Restore and emergency fence release still use
the backend image in a one-off container.

```bash
./scripts/compose kennisbaas build backend hocuspocus frontend
./scripts/compose kennisbaas up -d --wait typedb backend hocuspocus frontend
./scripts/backup kennisbaas
```

Or trigger the running backend directly from the server:

```bash
curl --fail --request POST http://127.0.0.1:8001/backup
```

`BACKUP_HOST_PORT` overrides the published backup port; `PORT_PREFIX=2` makes
the default `28001`. `scripts/backup` discovers the running project's port.
Private overlays replacing the backend's port list must retain this mapping,
bound to `127.0.0.1`, never a public address. Containers on the same trusted
Docker network can reach the container port; this is host-loopback publication,
not isolation from other containers on that network.

Use `scripts/compose PROJECT` for standalone deploys and migrations,
including one-shot database jobs, so they select the same production files and
overlay. The scripts have no host lock or Docker preflight checks. Run backup, restore
and deployment commands one at a time; do not allow other writers against the
selected data volumes. Standard Compose environment-variable precedence applies:
exported shell variables can override values in the selected env file.
For upgrades, pause any backup timer and wait for an active backup to finish.
Take a paired backup, keep writers quiesced per
[the migration runbook](MIGRATING.md#applying-migrations), and resume scheduling
only after verification. Standalone and legacy jobs must not overlap.

Install the [systemd service and timer](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html)
after checking the project name and paths in `deploy/systemd/`. The timer runs
daily at 03:00 UTC and catches up a missed run after downtime:

```bash
sudo install -m 0644 deploy/systemd/kennisbaas-full-backup.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start kennisbaas-full-backup.service
sudo systemctl enable --now kennisbaas-full-backup.timer
systemctl list-timers kennisbaas-full-backup.timer
sudo journalctl -u kennisbaas-full-backup.service -n 100
```

##### Restoring a pair

Use a **new project with fresh TypeDB and collaboration-journal volumes**, a
separate private server env file with non-conflicting ports, and the exact
release, TypeDB version, registry name and database prefix in the backup.
Disable example seeding. Leave the backend and Hocuspocus stopped. Use the
same release's scripts and point their WebDAV config at the backup folder:

```bash
export ENV_FILE=./recovery.env
./scripts/compose kennisbaas-recovery build backend hocuspocus frontend
./scripts/compose kennisbaas-recovery up -d --wait typedb
./scripts/restore kennisbaas-recovery --from-drive latest
# Instead, use the exact full-backup name or a local archive:
# ./scripts/restore kennisbaas-recovery --from-drive kennisbaas-full-<stamp>-<id>.tar.gz
# ./scripts/restore kennisbaas-recovery ./backups/kennisbaas-full-<stamp>-<id>.tar.gz
# Only after a successful, verified restore:
./scripts/compose kennisbaas-recovery up -d --wait backend hocuspocus frontend
unset ENV_FILE
```

Restore verifies the archive before importing, refuses any existing TypeDB
database or journal files, and compares the imported TypeDB checkpoints with
SQLite before installing the journal. It does not start application writers.
Sign in, read an existing wiki, and save a new collaborative edit before
switching traffic. Registry state also rolls back: review the restored accounts
and access grants. The private deployment env and TypeDB server settings are
not in the backup; retain them separately.

##### Recovering from a failed job

- Drain timeout, an active migration lease, a lost fence, or checkpoint
  disagreement means no new archive. Check Hocuspocus projection and TypeDB
  health. Do not delete either journal or bypass the fence to force a backup.
- The job normally releases its own collaboration fence even on failure.
  Disconnecting curl or stopping the systemd client does not cancel the backup
  running in the backend. Check the backend logs for completion or failure
  before retrying or releasing ownership:

  ```bash
  ./scripts/compose kennisbaas logs --tail 100 backend
  ```

  If a failed operation left its fence behind, use the exact `owner=` UUID from
  those logs: `./scripts/release kennisbaas <owner-uuid>`. Do not release another
  operation's ownership or release a fence while its backup is still running.
  Fix the original failure, then run `./scripts/backup kennisbaas` again.
- If upload, MOVE, or readback fails, the run does not prune older backups.
  A `.uploading` file is temporary, not a backup. This staging suffix avoids
  SURF's special handling of `.part` paths. On an ambiguous server failure,
  inspect only that run's object and retry the job. If retention alone fails, the log
  says the new archive was verified; older objects may have been only partly
  pruned.
- A failed import or post-import verification may leave data in the recovery
  project. Leave its writers stopped and retry in another fresh project with
  fresh volumes. Do not continue with a partially restored pair.

To rehearse on two disposable Compose projects with a local WebDAV server,
run `node scripts/prove-full-backup.mjs`. This does not contact Research
Drive. It holds back a real accepted edit, runs backup and restore, and
checks sign-in, wiki reads and collaboration after restore.

##### Legacy TypeDB-only backup


The `backup` Compose service exports every TypeDB database with TypeDB's own
export and uploads one archive to SURF Research Drive over WebDAV. The export
covers the registry (users, teams), every knowledgebase, and each
`__tbv2_journal` companion. Each archive,
`kennisbaas-typedb-<UTC timestamp>.tar.gz`, holds per database the schema as
TypeQL (`<db>.schema.typeql`), the data as `<db>.data.typedb`, and a
`manifest.json` with SHA-256 checksums and the TypeDB server version. The
Hocuspocus collaboration journal is not included; see "Restoring" below for
what that means.

Every archive is a full, self-contained export; there are no incremental
archives. Retention keeps the archives of the last 30 days. It also keeps the
first archive of each of the last 12 calendar months (UTC). Damage noticed
after a month still has a good version to go back to: about 42 archives in
all.

The service idles. A Dokploy schedule runs the export. In the Dokploy app:

1. In **Environment**, set the Research Drive credentials. Use a
   password-protected public link to a dedicated folder, with upload, edit
   and delete permissions. Delete permission is needed to prune old archives.
   Its password then opens only that folder. Put the password in single
   quotes: Compose expands `$` in unquoted or double-quoted values, so
   `p$ss` would silently become `p`.

   ```
   RESEARCH_DRIVE_URL=https://han.data.surf.nl/public.php/dav/files/<share token>/
   RESEARCH_DRIVE_USER=anonymous
   RESEARCH_DRIVE_PASSWORD='<share password>'
   # Empty: the root of the share.
   RESEARCH_DRIVE_FOLDER=
   # 0 keeps everything, for upload-only shares.
   BACKUP_RETENTION_DAYS=30
   # First archive of each of the last 12 months.
   BACKUP_MONTHLY_KEEP=12
   ```

   An account WebDAV password also works, with
   `RESEARCH_DRIVE_URL=https://han.data.surf.nl/remote.php/webdav/` and the
   user name shown when you create the password. It opens the whole account,
   so prefer the share.
2. In **Schedules**, add a compose job: service `backup`, cron `0 3 * * *`
   (03:00 in the server's time zone), command
   `uv run --no-sync python -m app.backup.typedb_backup`. Run it once by hand
   and check its log and the share.

A run retries a failed upload once and checks the stored size before deleting
anything. Old archives are deleted only after that check. Exit codes:

| Code | Meaning |
| --- | --- |
| 0 | Archive stored; expired archives removed |
| 1 | Nothing stored, nothing deleted: export, upload or size check failed, or TypeDB returned no databases |
| 2 | Configuration missing or invalid |
| 3 | Archive stored, but removing old archives failed |

Watch the schedule's log. An expired share link, a full quota or a deleted
schedule shows up only there.

The share's delete permission also lets a compromised host delete the
archives. Keep the Nextcloud trash and file versions of the share owner
enabled; they are the fallback. A restore's `latest` ignores archive names
dated in the future, so a planted file cannot become the newest backup.

Test locally against a separate folder, never the production one. A test
archive in the production folder becomes `latest` and can be kept for a
year as a month's first archive. Put the variables above in the repository's
`.env` with `RESEARCH_DRIVE_FOLDER=local-test`, then:

```bash
docker compose up -d --build typedb backup
docker compose exec backup uv run --no-sync python -m app.backup.typedb_backup                  # upload
docker compose exec backup uv run --no-sync python -m app.backup.typedb_backup --output-dir /tmp/out   # local only
```

##### Legacy TypeDB-only restore

`app.backup.typedb_restore` imports an archive's databases into TypeDB. It
verifies every checksum first, refuses to overwrite an existing database, and
always restores a knowledgebase together with its `__tbv2_journal`. If an
import fails halfway, it names the databases it already imported, so you can
delete them before trying again.

**Restore only into a TypeDB whose collaboration journal is empty**, such as a
new or wiped server. The Hocuspocus journal (`collaboration-journal` volume)
keeps sequence checkpoints per knowledgebase. A knowledgebase restored from an
older archive is behind a journal that kept running. Hocuspocus then rejects
the room ("TypeDB snapshot predates the retired journal checkpoint") and
projection stalls. Restoring a single knowledgebase into a running deployment
therefore needs a data-epoch rotation for that knowledgebase first. That is
not automated; plan it with Robert. See
[hocuspocus-server/README.md](hocuspocus-server/README.md#backup-and-rollback).

A restore also brings back the registry as it was. Users, team memberships
and access removed after the archive return, and later ones disappear.

On a new server, start only `typedb` and `backup`. The backend creates the
registry on startup, after which the restore would refuse to overwrite it:

```bash
docker compose up -d typedb backup
docker compose exec backup uv run --no-sync python -m app.backup.typedb_restore --from-drive latest --list
docker compose exec backup uv run --no-sync python -m app.backup.typedb_restore --from-drive latest
docker compose up -d
```

`--database music_kb` restores one knowledgebase. A local archive works too:
copy it into the container and pass its path instead of `--from-drive`.
Compare the manifest's `typedb_server` with the running TypeDB version before
importing.

On the Dokploy host, do not run `docker compose` in the app's code directory.
That addresses a different Compose project and starts a second, empty TypeDB.
Pause Autodeploy, stop the app's `backend` and `hocuspocus` containers, and
run the restore in the app's own backup container:

```bash
docker ps --filter label=com.docker.compose.service=backup --format '{{.Names}}'
docker exec <backup container> uv run --no-sync python -m app.backup.typedb_restore --from-drive latest --list
```

Backend settings use Pydantic's `SettingsConfigDict` to load `.env`; environment
variables override file values, and constructor arguments override both. The
backend BDD runner uses `pytest-bdd` 9.0.0 with `gherkin-official` 42.0.1 locked
in `backend/uv.lock`, which fixes the parser's Python 3.13 positional-`maxsplit`
deprecation. Run `uv sync --dev --frozen` in `backend/` after pulling dependency
changes; do not patch packages inside `.venv` or suppress the warnings.

HTTP validation handlers use `HTTP_422_UNPROCESSABLE_CONTENT`, the current
Starlette constant name. The deprecated `HTTP_422_UNPROCESSABLE_ENTITY` alias
is not used; numeric HTTP 422 responses and their error details are unchanged.

Graph timestamps are generated with `datetime.now(timezone.utc)` and stored as
timezone-naive UTC values to match the existing TypeDB datetime convention.
Timezone information is removed only after selecting or converting to UTC.

Knowledgebase provisioning and deletion take locks in the same order: maintenance
ownership (for an existing graph DB), registry mutex, then graph-stream mutex.
Creation and schema migration release the registry mutex before waiting for
ownership. Provisioning rereads the immutable KB ID under the registry mutex
before creating or changing its database, so a concurrent deletion or same-slug
replacement cannot be resurrected. A database that provisioning created itself
is dropped again if provisioning fails; an existing one never is. See the
[maintenance recovery procedure](hocuspocus-server/README.md#recovering-interrupted-maintenance)
for interrupted operations.

#### TypeBridge and the schema

See [MIGRATING.md](MIGRATING.md) for schema changes, migration authoring, verification,
and deployment to existing databases. It also covers backfills, destructive
approvals, and paired database/journal backups.

Graph snapshots use UUID-keyset pages within one read transaction so concepts,
arrows, and their checkpoint share a consistent view without exceeding a single
large query's hydration budget. Registry role-player lookups constrain matches
in the database before hydrating them, including keyless relations and lookups
inside write transactions.

For room eviction, maintenance, shutdown, and their caller deadlines, see the
[collaboration lifecycle contract](hocuspocus-server/README.md#control-route-for-eviction).

### knowledge-graph/

A collection of sample knowledge graph data in markdown format. Contains wiki-style pages for fictional musicians, bands, albums, instruments, and genres. This data serves as example content for the visualization app, demonstrating how entities and relationships can be structured and displayed. The schema and example data files provide templates for creating additional knowledge graph content.

#### Seed graph positions

Seed JSON may omit useful positions or contain the legacy all-`0,0` placeholder. To enrich a seed file with the same client-side layout the app uses, run:

```bash
node scripts/enrich-seed-positions.mjs knowledge-graph/music-seed-data.json
```

The script checks whether `position.x`/`position.y` are already useful. If not, it rebuilds/recreates the local Compose stack, opens a fresh knowledgebase with Playwright, waits for the React Flow auto-layout to finish, and writes the resulting coordinates back into the seed file. Use `--check-only` to validate without starting Compose, `--dry-run` to exercise layout without writing, and `--schema <music|culinary|demand>` when enriching a seed file outside `knowledge-graph/`.

Layout input is staged in a temporary file and mounted read-only into Hocuspocus
through a temporary Compose override. The tracked canonical seed is never
overwritten to stage input, including when enriching a custom file. Only a
successful, non-dry-run result writes the requested output file. Normal cleanup
restores Hocuspocus's ordinary Compose configuration before removing the temporary
mount source.

If the script is killed, its temporary directory or mount may remain, but staging
does not change the canonical seed. After confirming the script has stopped,
recreate Hocuspocus with the normal configuration
(`docker compose up -d --force-recreate hocuspocus`) before removing that run's
temporary directory. Do not restore an old canonical seed over another process's
edits.
