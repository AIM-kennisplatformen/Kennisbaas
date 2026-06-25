from functools import lru_cache
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    typedb_host: str = "typedb"
    typedb_port: int = 1729
    typedb_database_prefix: str = ""
    allowed_origins: str = "*"
    jwt_secret: str = "dev-secret-key"
    jwt_expiration_days: int = 7

    # ── Users registry / authentication (issue #82) ──────────────
    # Dedicated TypeDB database holding the global User records.
    registry_database_name: str = "auth_registry_kb"

    # First-admin bootstrap (AC-7). When the registry is empty on startup, an
    # admin account is created from these credentials. Document overriding them
    # via env in any real deployment.
    bootstrap_admin_email: str = "admin@example.com"
    bootstrap_admin_password: str = "change-me-admin"
    bootstrap_admin_name: str = "Bootstrap Admin"

    # Guards the test-only registry reset endpoint (POST /auth/test-reset).
    # MUST remain false in production; only the E2E stack enables it.
    allow_test_reset: bool = False

    class Config:
        env_file = ".env"


@lru_cache()
def get_settings() -> Settings:
    return Settings()
