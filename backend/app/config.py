from functools import lru_cache
from pydantic import PositiveInt
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    typedb_host: str = "typedb"
    typedb_port: int = 1729
    # TypeDB's HTTP port inside the Compose network; the TypeBridge migration
    # CLI probes it to detect the server version.
    typedb_http_port: int = 8000
    typedb_username: str = "admin"
    typedb_password: str = "password"
    typedb_database_prefix: str = ""
    allowed_origins: str = "*"
    jwt_secret: str = "dev-secret-key"
    jwt_expiration_days: int = 7

    # ── Users registry / authentication (issue #82) ──────────────
    # Dedicated TypeDB database holding the global User records.
    registry_database_name: str = "auth_registry_kb"

    # ── Collaboration server control plane (issue #44) ───────────
    # Base URL of the Hocuspocus HTTP control endpoint. The backend calls
    # ``POST {hocuspocus_control_url}/unload/<room>`` when a knowledgebase is
    # deleted so its live Y.js room is evicted alongside its TypeDB database
    # (AC-7). Defaults to the in-cluster service name used by docker-compose.
    hocuspocus_control_url: str = "http://hocuspocus:1235"
    # Shared only by the backend and Hocuspocus for internal graph/schema/wiki
    # persistence calls. Override this value in every deployed environment.
    hocuspocus_service_token: str = "dev-hocuspocus-service-token"
    # Match HP's room timeout environment keys. A normal unload can spend each
    # window once: browser drain + protected operations + final acceptance.
    room_eviction_drain_timeout_ms: PositiveInt = 5_000
    room_store_settle_timeout_ms: PositiveInt = 30_000

    @property
    def hocuspocus_unload_timeout_seconds(self) -> float:
        return (self.room_eviction_drain_timeout_ms + 2 * self.room_store_settle_timeout_ms + 5_000) / 1_000

    @property
    def hocuspocus_maintenance_timeout_seconds(self) -> float:
        # Capture + projection can precede a queued forced eviction, which may
        # itself wait for ordinary drain and then perform final acceptance.
        return self.hocuspocus_unload_timeout_seconds + 2 * self.room_store_settle_timeout_ms / 1_000 + 30

    # First-admin bootstrap (AC-7). When the registry is empty on startup, an
    # admin account is created from these credentials. Document overriding them
    # via env in any real deployment.
    bootstrap_admin_email: str = "admin@example.com"
    bootstrap_admin_password: str = "change-me-admin"
    bootstrap_admin_name: str = "Bootstrap Admin"

    # Lifetime of single-use password-reset tokens (AC-14 reset flow).
    password_reset_token_minutes: int = 30
    # Lifetime of single-use invite tokens (admin-provisioned accounts).
    invite_token_minutes: int = 60 * 24 * 7  # 7 days

    # ── Email / outbound transport ───────────────────────────────
    # Backend selection: "smtp" sends real mail (MailPit locally, SMTP2GO in
    # the demo deployment); "console" logs instead and remains the safe default
    # for tests and environments without an explicitly configured transport.
    email_backend: str = "console"
    smtp_host: str = "mailpit"
    smtp_port: int = 1025
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_use_tls: bool = False
    smtp_timeout_seconds: int = 10
    email_from: str = "Kennisbaas <no-reply@kennisbaas.local>"
    # Public base URL of the frontend, used to build links in emails. Falls back
    # to localhost for dev.
    frontend_base_url: str = "http://localhost:5173"

    # ── Published site (plans/published-site-contracts.md) ───────
    # Browser-visible API base URL (the frontend's VITE_BACKEND_URL); allowed in the published pages' CSP connect-src.
    backend_public_url: str = "http://localhost:8000"
    # Server-side URL of the frontend build's Vite manifest.
    public_site_asset_manifest_url: str = "http://frontend:5173/.vite/manifest.json"
    # manifest | vite-dev | none (HTML only, no interactive reader)
    public_site_asset_mode: str = "manifest"
    # all | pilot | off. `pilot` limits Publish to publishing_pilot_kb_ids.
    publishing_mode: str = "all"
    publishing_pilot_kb_ids: str = ""
    # A reserved or capturing attempt that outlives this is abandoned.
    publish_attempt_timeout_seconds: PositiveInt = 120

    # Guards the test-only registry reset endpoint (POST /auth/test-reset).
    # MUST remain false in production; only the E2E stack enables it.
    allow_test_reset: bool = False

    # Guards the dev-only passwordless login endpoints (GET /auth/dev-users and
    # POST /auth/dev-login) that back the "log in as user" select shown on the
    # sign-in screen during local development. MUST remain false in production;
    # only the local dev/E2E stack enables it.
    allow_dev_login: bool = False

    # ── Example workspace (demo / dev / test deployments) ────────
    # When true, startup seeds the example users, teams, knowledgebases,
    # invitations and graph subsets defined in
    # ``app.services.example_data``. Every example account shares
    # EXAMPLE_DATA_PASSWORD, so a reachable deployment with this enabled hands
    # out logins: keep it false wherever the content is real.
    seed_example_data: bool = False
    example_data_password: str = "example-user-pass"

    # The insecure default bootstrap password; used to warn loudly when a
    # deployment forgets to override it (see main.lifespan).
    DEFAULT_BOOTSTRAP_ADMIN_PASSWORD: str = "change-me-admin"

    @property
    def is_bootstrap_password_default(self) -> bool:
        return self.bootstrap_admin_password == self.DEFAULT_BOOTSTRAP_ADMIN_PASSWORD

    model_config = SettingsConfigDict(env_file=".env")


@lru_cache()
def get_settings() -> Settings:
    return Settings()
