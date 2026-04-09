from __future__ import annotations

from dataclasses import dataclass
from typing import Optional
import base64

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

    def ensure_database(self, team_slug: str) -> str:
        db_name = self.config.database_name(team_slug)
        driver = self._get_driver()
        try:
            driver.databases.get(db_name)
        except Exception:
            driver.databases.create(db_name)
        return db_name

    def ensure_schema(self, team_slug: str) -> str:
        db_name = self.ensure_database(team_slug)
        self._define_schema(db_name)
        return db_name

    def get_ydoc(self, team_slug: str) -> Optional[bytes]:
        self.ensure_schema(team_slug)
        db_name = self.config.database_name(team_slug)
        driver = self._get_driver()

        slug_escaped = team_slug.replace('\\', '\\\\').replace('"', '\\"')

        with driver.transaction(db_name, TransactionType.READ) as tx:
            query = (
                f'match $d isa ydoc, has team-slug "{slug_escaped}", '
                f'has ydoc-bytes $bytes;'
            )
            answer = tx.query(query).resolve()
            for row in answer.as_concept_rows():
                bytes_concept = row.get("bytes")
                value = bytes_concept.as_attribute().get_value()
                if isinstance(value, str):
                    return base64.b64decode(value.encode("utf-8"))
        return None

    def put_ydoc(self, team_slug: str, payload: bytes) -> None:
        self.ensure_schema(team_slug)
        db_name = self.config.database_name(team_slug)
        driver = self._get_driver()

        slug_escaped = team_slug.replace('\\', '\\\\').replace('"', '\\"')
        encoded = base64.b64encode(payload).decode("utf-8")

        # Check whether the entity already exists
        exists = False
        with driver.transaction(db_name, TransactionType.READ) as rtx:
            answer = rtx.query(
                f'match $d isa ydoc, has team-slug "{slug_escaped}";'
            ).resolve()
            for _row in answer.as_concept_rows():
                exists = True
                break

        with driver.transaction(db_name, TransactionType.WRITE) as tx:
            if exists:
                # Use TypeDB 3 `update` clause — works because ydoc-bytes
                # is @card(0..1) (single-cardinality), so `update` replaces
                # the current value in-place.
                update_query = (
                    f'match $d isa ydoc, has team-slug "{slug_escaped}";\n'
                    f'update $d has ydoc-bytes "{encoded}";'
                )
                tx.query(update_query).resolve()
            else:
                insert_query = (
                    f'insert $d isa ydoc, '
                    f'has team-slug "{slug_escaped}", '
                    f'has ydoc-bytes "{encoded}";'
                )
                tx.query(insert_query).resolve()

            tx.commit()

    def _define_schema(self, db_name: str) -> None:
        """Apply the ydoc schema to an existing database."""
        driver = self._get_driver()
        schema_query = (
            "define "
            "attribute team-slug, value string; "
            "attribute ydoc-bytes, value string; "
            "entity ydoc, owns team-slug @key, owns ydoc-bytes @card(0..1);"
        )
        with driver.transaction(db_name, TransactionType.SCHEMA) as tx:
            tx.query(schema_query).resolve()
            tx.commit()


typedb_service = TypeDBService()
