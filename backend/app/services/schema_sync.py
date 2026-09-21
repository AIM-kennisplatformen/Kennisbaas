"""Keep every knowledgebase database in step with the model in code.

A knowledgebase database gets its TypeDB schema when it is created
(``register_schema``). Nothing re-ran that for databases that already existed,
so a deploy that adds a type to a model left every existing database one step
behind: the new backend queried a type the old database did not know, every
graph read failed, and the editor sat in a reconnect loop until somebody fixed
the schema by hand (21 Sep 2026, ``demand_arrow``).

This module closes that gap twice over:

* ``sync_all_knowledgebases`` runs at backend startup and re-registers the
  schema of every database that misses a model type. TypeDB 3 treats an
  identical ``define`` as a no-op, so this only adds what is new and never
  touches data. Renames and removals are not covered; those need an explicit
  migration and a human.
* ``report`` feeds ``GET /health/schema`` so a monitor sees the drift before a
  user does.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field

from type_bridge import Database
from type_bridge.migration.utils import type_exists

from app.models.registry import register_schema, require_schema_definition
from app.services.knowledgebase import knowledgebase_service
from app.services.typedb import typedb_service

logger = logging.getLogger(__name__)


def model_type_names(schema_name: str) -> list[str]:
    """TypeDB type labels every database of ``schema_name`` must define."""

    definition = require_schema_definition(schema_name)
    names = [cls.flags.name for cls in (*definition.concept_types, *definition.arrow_types)]
    return [name for name in names if name]


@dataclass
class SchemaStatus:
    slug: str
    schema_name: str
    missing_types: list[str] = field(default_factory=list)
    error: str | None = None

    def to_dict(self) -> dict[str, object]:
        payload: dict[str, object] = {
            "slug": self.slug,
            "schema_name": self.schema_name,
            "missing_types": list(self.missing_types),
        }
        if self.error is not None:
            payload["error"] = self.error
        return payload


class SchemaSyncService:
    def __init__(self, *, knowledgebases=knowledgebase_service, typedb=typedb_service) -> None:
        self._knowledgebases = knowledgebases
        self._typedb = typedb

    # ── Inspection ───────────────────────────────────────────────

    def _address(self) -> str:
        return f"{self._typedb.config.host}:{self._typedb.config.port}"

    def _provisioned(self):
        """(record, db_name) for every knowledgebase whose database exists.

        A knowledgebase without a database is provisioned, schema included, the
        first time it is opened; there is nothing to sync yet.
        """

        for kb in self._knowledgebases.list_kbs():
            db_name = self._typedb.config.database_name(kb.slug)
            if self._typedb.database_exists(db_name):
                yield kb, db_name

    def _missing_types(self, db, schema_name: str) -> list[str]:
        return [name for name in model_type_names(schema_name) if not type_exists(db, name)]

    def report(self) -> list[SchemaStatus]:
        """Which model types each provisioned database still lacks."""

        statuses: list[SchemaStatus] = []
        for kb, db_name in self._provisioned():
            status = SchemaStatus(slug=kb.slug, schema_name=kb.schema_name)
            try:
                with Database(address=self._address(), database=db_name) as db:
                    status.missing_types = self._missing_types(db, kb.schema_name)
            except Exception as exc:  # noqa: BLE001 - one bad database must not hide the others
                status.error = str(exc)
            statuses.append(status)
        return statuses

    # ── Repair ───────────────────────────────────────────────────

    def sync_all_knowledgebases(self) -> list[SchemaStatus]:
        """Re-register the schema of every database that lags behind the model.

        Returns one status per database that needed work (or failed), with the
        types it was missing beforehand. Databases already in step are skipped
        so startup does not open a schema write transaction per knowledgebase.
        """

        synced: list[SchemaStatus] = []
        for kb, db_name in self._provisioned():
            status = SchemaStatus(slug=kb.slug, schema_name=kb.schema_name)
            try:
                with Database(address=self._address(), database=db_name) as db:
                    status.missing_types = self._missing_types(db, kb.schema_name)
                    if not status.missing_types:
                        continue
                    logger.info(
                        "Knowledgebase '%s' misses model types %s; syncing its schema.",
                        kb.slug,
                        status.missing_types,
                    )
                    register_schema(db, kb.schema_name)
            except Exception as exc:  # noqa: BLE001 - keep going, the health check will show it
                status.error = str(exc)
                logger.warning(
                    "Schema sync of knowledgebase '%s' failed; GET /health/schema will report it.",
                    kb.slug,
                    exc_info=True,
                )
            synced.append(status)
        return synced


schema_sync_service = SchemaSyncService()
