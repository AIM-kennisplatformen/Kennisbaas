from __future__ import annotations

import socket
from dataclasses import dataclass
from typing import Optional

from typedb.driver import TypeDB, Driver, TransactionType, Credentials, DriverOptions

from app.config import get_settings


def _driver_options_no_tls() -> DriverOptions:
    """Construct DriverOptions with TLS disabled, across driver protocol bands.

    The band-8 driver (TypeDB 3.11.x) requires a ``DriverTlsConfig``
    (``DriverOptions(DriverTlsConfig.disabled())``), whereas the band-7 driver
    (3.8/3.10) took a positional boolean (``DriverOptions(False)``). Prefer the
    band-8 form and fall back to the band-7 form so this code works regardless
    of which driver line is installed.
    """
    try:
        from typedb.driver import DriverTlsConfig  # type: ignore[attr-defined]

        return DriverOptions(DriverTlsConfig.disabled())
    except (ImportError, TypeError):
        return DriverOptions(False)


@dataclass
class TypeDBConfig:
    host: str
    port: int
    database_prefix: str = ""

    def database_name(self, team_slug: str) -> str:
        prefix = self.database_prefix
        # TypeDB database names must start with a letter and contain only
        # alphanumerics, underscores, and hyphens.  UUIDs start with a digit
        # and contain hyphens — sanitize both issues.
        sanitized = team_slug.replace("-", "_")
        # Ensure the name starts with a letter
        if sanitized and not sanitized[0].isalpha():
            sanitized = f"t{sanitized}"
        base = f"{sanitized}_kb"
        return f"{prefix}{base}" if prefix else base


class TypeDBService:
    def __init__(self, config: Optional[TypeDBConfig] = None) -> None:
        settings = get_settings()
        self.config = config or TypeDBConfig(
            host=settings.typedb_host,
            port=settings.typedb_port,
            database_prefix=settings.typedb_database_prefix,
        )
        self._driver: Optional[Driver] = None

    def _get_driver(self) -> Driver:
        if self._driver is None:
            address = f"{self.config.host}:{self.config.port}"
            self._driver = TypeDB.driver(
                address,
                Credentials("admin", "password"),
                _driver_options_no_tls(),  # Disable TLS for local/Docker connections
            )
        return self._driver

    def close(self) -> None:
        if self._driver is not None:
            self._driver.close()
            self._driver = None

    def health_check(self) -> tuple[bool, Optional[str]]:
        """Verify TypeDB is actually responsive, not just that the port is open.

        A bare TCP connect or a cached driver instance can both report "up"
        while TypeDB is unable to serve queries (e.g. after a restart that
        leaves the cached driver stale). To avoid false positives for external
        monitors like Uptime Kuma, we perform a lightweight server round-trip
        (`databases.all()`) and drop the driver on any failure so the next
        check reconnects cleanly.
        """
        try:
            # Fast pre-check: short timeout so the endpoint fails quickly when
            # TypeDB is fully down instead of hanging on driver setup.
            with socket.create_connection((self.config.host, self.config.port), timeout=2):
                pass

            driver = self._get_driver()

            if not driver.is_open():
                raise RuntimeError("TypeDB driver connection is not open")

            # Lightweight read action that forces a real request/response with
            # the server. Confirms TypeDB is reachable at the DB layer.
            driver.databases.all()

            return True, None
        except Exception as exc:
            # Discard the possibly-stale driver so a recovered server is picked
            # up on the next health check.
            self.close()
            return False, str(exc)

    def ensure_database(self, team_slug: str) -> str:
        db_name = self.config.database_name(team_slug)
        return self.ensure_named_database(db_name)

    def ensure_named_database(self, db_name: str) -> str:
        """Create ``db_name`` if it does not already exist; return its name.

        Used both for per-team graph databases (via ``ensure_database``) and
        for fixed-name databases such as the global users registry.
        """

        driver = self._get_driver()
        try:
            driver.databases.get(db_name)
        except Exception:
            driver.databases.create(db_name)
        return db_name

    def database_exists(self, db_name: str) -> bool:
        """Return whether TypeDB currently contains ``db_name``."""

        return self._get_driver().databases.contains(db_name)

    def drop_database(self, db_name: str) -> None:
        """Delete ``db_name`` if it exists. Used by the test-only reset path."""

        driver = self._get_driver()
        try:
            database = driver.databases.get(db_name)
        except Exception:
            return
        database.delete()

    def drop_databases_with_prefix_except(
        self, database_prefix: str, excluded_names: set[str]
    ) -> None:
        """Drop test-created databases matching ``database_prefix``."""

        driver = self._get_driver()
        for database in driver.databases.all():
            name = database.name
            if name.startswith(database_prefix) and name not in excluded_names:
                database.delete()


typedb_service = TypeDBService()
