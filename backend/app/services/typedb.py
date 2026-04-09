from __future__ import annotations

import socket
from dataclasses import dataclass
from typing import Optional

from typedb.driver import TypeDB, Driver, TransactionType, Credentials, DriverOptions

from app.config import get_settings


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
                DriverOptions(False),  # Disable TLS for local/Docker connections
            )
        return self._driver

    def close(self) -> None:
        if self._driver is not None:
            self._driver.close()
            self._driver = None

    def health_check(self) -> tuple[bool, Optional[str]]:
        try:
            with socket.create_connection((self.config.host, self.config.port), timeout=2):
                pass

            self._get_driver()
            return True, None
        except Exception as exc:
            self.close()
            return False, str(exc)

    def ensure_database(self, team_slug: str) -> str:
        db_name = self.config.database_name(team_slug)
        driver = self._get_driver()
        try:
            driver.databases.get(db_name)
        except Exception:
            driver.databases.create(db_name)
        return db_name


typedb_service = TypeDBService()
