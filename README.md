# Flow Project

PoC door Robert H. voor React, Vite, Tailwind, Shadcn/ui, React Flow en TypeDB

Three branches can be of interest:
* **main** - PoC for DEMAND Kennisbaas
* **no-wiki** - Same PoC, but without the wiki-part. Possibly more useful for Kennisplatformen/Studio
* **test-backend** - Contains a python backend for testing the studio frontend

## Main Application

The primary application is located in the [`my-react-flow-app`](my-react-flow-app/) directory. This is an interactive knowledge graph visualization tool built with React Flow.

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
- `npm run lint` - Run ESLint

## Running the Full Stack with Docker Compose

The full application (TypeDB, backend, Hocuspocus, frontend) runs via Docker Compose from the repository root. The E2E test suite also uses this stack as its single source of truth.

```bash
docker compose up --build -d typedb backend hocuspocus frontend
```

### Deploying parallel branches with Dokploy

The base `docker-compose.yml` publishes no host ports. Services communicate on
their Compose network by service name, so TypeDB's protocol port `1729` is only
reachable by the backend. `docker-compose.override.yml` restores the familiar
host bindings for local development and E2E.

For a second Dokploy deployment on the same server:

1. Create a separate Compose application with a unique app name. The Compose
   project gets its own default network; do not enable Dokploy's deprecated
   **Isolated Deployment** transform.
2. In **Domains**, route unique branch domains to these container ports:
   - frontend → `5173`
   - backend API → `8000`
   - hocuspocus WebSocket → `1234`
   - hocuspocus status → `1235`
   - TypeDB HTTP endpoint → typedb `8000` (optional; used by TypeDB Studio)
3. Set the deployment-specific public URLs in **Environment**:

   ```dotenv
   FRONTEND_BASE_URL=https://<branch-frontend-domain>
   VITE_BACKEND_URL=https://<branch-api-domain>
   VITE_HOCUSPOCUS_URL=wss://<branch-collab-domain>
   VITE_HOCUSPOCUS_STATUS_URL=https://<branch-collab-status-domain>
   ```

Dokploy/Traefik terminates HTTP(S) and WebSocket traffic and forwards it to the
selected internal container port; no alternate host-port assignments are
needed. Do not publish TypeDB port `1729`. Port `8000` is TypeDB's HTTP API,
not the Studio UI itself; exposing it permits database administration through
the separate TypeDB Studio web/desktop client, so require access control.

### ⚠️ After changing frontend dependencies, you MUST recreate the node_modules volume

The `frontend` service bind-mounts the host source into the container (`./my-react-flow-app:/app`) for hot-reload, and uses a **named volume** (`frontend-node_modules`) to hold `/app/node_modules` so container-native dependencies are isolated from the host.

That named volume is **populated only once** and is **not** refreshed by `docker compose build` or `--force-recreate`. So whenever `my-react-flow-app/package.json` / `package-lock.json` changes (adding a package, upgrading a version, etc.), the running container keeps the **old** dependencies — which surfaces as a Vite 500 (`Failed to resolve import …`) and a blank app / failing E2E tests.

**The fix is to drop the volume so it repopulates from the rebuilt image:**

```bash
# Easiest: tear everything down including volumes, then bring it back up
docker compose down -v
docker compose up --build -d typedb backend hocuspocus frontend

# Or, targeted (frontend only):
docker compose rm -sf frontend
docker volume rm poc-robert-react-flow_frontend-node_modules
docker compose up --build -d frontend
```

> Note: `docker compose down -v` also removes the `typedb-data` volume, wiping persisted graph data. That is usually fine for local dev / E2E (the stack re-seeds), but use the targeted commands if you need to keep TypeDB data.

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

For local dev and E2E, `docker-compose.override.yml` already sets these (and
enables `ALLOW_TEST_RESET`). The base `docker-compose.yml` (demo/Dokploy) leaves
them at the secure defaults, so reset is never exposed in deployments.

After first boot you can sign in as the bootstrap admin, open `/admin`, and
create additional users (and grant/revoke admin). The last remaining admin
cannot be deleted or demoted.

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

**Demo / Dokploy:** `docker-compose.yml` enables SMTP through SMTP2GO at
`mail.smtp2go.com:2525` with STARTTLS. In the Compose service's **Environment**
tab, set `SMTP_USERNAME`, `SMTP_PASSWORD`, and `EMAIL_FROM`. `EMAIL_FROM` must
use an address or domain verified under SMTP2GO **Sending → Verified Senders**;
verifying a sender domain is recommended so SMTP2GO can establish SPF and DKIM
alignment. The public link base is fixed to
`https://kennisbaas.demopreview.nl`. Redeploy the Compose service after changing
these values. Credentials remain in Dokploy and must not be committed.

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
- `uv run pytest` - Run tests (after `uv sync --dev`)
- `uv lock` - Update the lock file after changing dependencies

#### TypeBridge dependency

The backend uses [TypeBridge](https://github.com/ds1sqe/type-bridge), a Pythonic ORM for TypeDB. We use our own fork ([AIM-kennisplatformen/type-bridge-fork](https://github.com/AIM-kennisplatformen/type-bridge-fork)) which contains bug fixes on top of the upstream. This is configured in [`backend/pyproject.toml`](backend/pyproject.toml) via the `[tool.uv.sources]` section, which tells `uv` to fetch `type-bridge` from our fork's `master` branch instead of PyPI.

The Rust-based `type-bridge-core` sub-dependency is **not** forked and continues to come from PyPI as a pre-compiled wheel.

**When the fork is updated**, run the following to pull in the latest changes:

```bash
cd backend
uv lock --upgrade-package type-bridge
```

This updates `uv.lock` to point to the latest commit on the fork's `master` branch. Commit the updated `uv.lock` to make the change available to the rest of the team.

### knowledge-graph/

A collection of sample knowledge graph data in markdown format. Contains wiki-style pages for fictional musicians, bands, albums, instruments, and genres. This data serves as example content for the visualization app, demonstrating how entities and relationships can be structured and displayed. The schema and example data files provide templates for creating additional knowledge graph content.


