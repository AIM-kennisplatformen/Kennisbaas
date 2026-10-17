from __future__ import annotations

import socket
import time
from threading import RLock
from dataclasses import dataclass
from typing import Optional

from type_bridge import Database
from typedb.driver import TypeDB, Driver, TransactionType, Credentials, DriverOptions

from app.config import get_settings
from app.services.schema_provisioning import forget_applied, journal_database_name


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

    def database_name(self, kb_slug: str) -> str:
        prefix = self.database_prefix
        # TypeDB database names must start with a letter and contain only
        # alphanumerics, underscores, and hyphens. UUIDs start with a digit and
        # contain hyphens, so normalize those database-name constraints here.
        # The `_kb` suffix also guarantees a name can never end with
        # TypeBridge's reserved `__tbv2_journal` suffix.
        sanitized = kb_slug.replace("-", "_")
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
        self._credentials = (settings.typedb_username, settings.typedb_password)
        self._driver: Optional[Driver] = None
        self._driver_lock = RLock()

    def _get_driver(self) -> Driver:
        if self._driver is None:
            address = f"{self.config.host}:{self.config.port}"
            self._driver = TypeDB.driver(
                address,
                Credentials(*self._credentials),
                _driver_options_no_tls(),  # Disable TLS for local/Docker connections
            )
        return self._driver

    def close(self) -> None:
        with self._driver_lock:
            if self._driver is not None:
                self._driver.close()
                self._driver = None

    def open_database(self, db_name: str) -> Database:
        """Return an unconnected TypeBridge ``Database`` for ``db_name``.

        Use it as a context manager (``with typedb_service.open_database(n) as
        db:``), which connects on entry and closes on exit.
        """

        settings = get_settings()
        return Database(
            address=f"{self.config.host}:{self.config.port}",
            database=db_name,
            username=self._credentials[0],
            password=self._credentials[1],
            http_port=settings.typedb_http_port,
        )

    def health_check(self) -> tuple[bool, Optional[str]]:
        """Verify TypeDB is actually responsive, not just that the port is open.

        A bare TCP connect or a cached driver instance can both report "up"
        while TypeDB is unable to serve queries (e.g. after a restart that
        leaves the cached driver stale). To avoid false positives for external
        monitors like Uptime Kuma, we perform a lightweight server round-trip
        (`databases.all()`) and drop the driver on any failure so the next
        check reconnects cleanly.
        """
        with self._driver_lock:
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

    def ensure_database(self, kb_slug: str) -> str:
        db_name = self.config.database_name(kb_slug)
        return self.ensure_named_database(db_name)

    def ensure_named_database(self, db_name: str) -> str:
        """Create ``db_name`` if it does not already exist; return its name.

        Used for knowledgebase graph databases and fixed-name databases such as
        the global account registry.
        """

        with self._driver_lock:
            databases = self._get_driver().databases
            if not databases.contains(db_name):
                databases.create(db_name)
            return db_name

    def database_exists(self, db_name: str) -> bool:
        """Return whether TypeDB currently contains ``db_name``."""

        with self._driver_lock:
            return self._get_driver().databases.contains(db_name)

    @staticmethod
    def _delete_database_handle(database) -> None:
        for attempt, delay in enumerate((0.0, 0.1, 0.25)):
            if delay:
                time.sleep(delay)
            try:
                database.delete()
                return
            except Exception as exc:
                if "[DBD2]" not in str(exc) or attempt == 2:
                    raise

    def drop_database(self, db_name: str) -> None:
        """Delete ``db_name`` and its TypeBridge migration journal.

        TypeBridge keeps ``<db_name>__tbv2_journal`` beside every database it
        migrates. A journal left behind would make a later database with the
        same name fail its migration-state check, so both go together.
        """

        with self._driver_lock:
            databases = self._get_driver().databases
            for name in (db_name, journal_database_name(db_name)):
                if databases.contains(name):
                    self._delete_database_handle(databases.get(name))
        forget_applied(db_name)

    def drop_databases_with_prefix_except(
        self, database_prefix: str, excluded_names: set[str]
    ) -> None:
        """Drop test-created databases matching ``database_prefix``.

        The journals of ``excluded_names`` are kept with them.
        Every matching database is attempted even when one cannot be deleted,
        so a single stuck database does not leave the rest behind. The
        failures are raised together once the sweep is complete.
        """

        kept = excluded_names | {journal_database_name(name) for name in excluded_names}
        failures: list[Exception] = []
        with self._driver_lock:
            driver = self._get_driver()
            for database in driver.databases.all():
                name = database.name
                if name.startswith(database_prefix) and name not in kept:
                    try:
                        self._delete_database_handle(database)
                        forget_applied(name)
                    except Exception as exc:
                        failures.append(exc)
        if failures:
            raise ExceptionGroup(
                f"Could not drop {len(failures)} database(s) with prefix {database_prefix!r}",
                failures,
            )


typedb_service = TypeDBService()
