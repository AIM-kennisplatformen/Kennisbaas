from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from threading import Lock

from app.models.registry import get_schema_definition, normalize_schema_name
from app.utils.auth import normalize_team_slug


@dataclass(frozen=True)
class TeamSchemaRecord:
    team_slug: str
    schema_name: str


class TeamRegistryService:
    def __init__(self, storage_path: Path | None = None) -> None:
        self.storage_path = (
            storage_path
            or Path(__file__).resolve().parents[2] / "data" / "team_schemas.json"
        )
        self._lock = Lock()

    def get_team(self, team_slug: str) -> TeamSchemaRecord | None:
        normalized_team_slug = normalize_team_slug(team_slug)
        if not normalized_team_slug:
            return None

        registry = self._read_registry()
        entry = registry.get(normalized_team_slug)
        if entry is None:
            return None

        return TeamSchemaRecord(
            team_slug=normalized_team_slug,
            schema_name=entry["schema_name"],
        )

    def require_team(self, team_slug: str) -> TeamSchemaRecord:
        team = self.get_team(team_slug)
        if team is None:
            normalized_team_slug = normalize_team_slug(team_slug) or team_slug
            raise LookupError(f"Team '{normalized_team_slug}' was not found")
        return team

    def list_all(self) -> list[TeamSchemaRecord]:
        """All legacy team containers registered in the JSON file.

        Used by the #44 migration (AC-9) to enumerate the old ``team == DB/room``
        containers so each can become a knowledgebase. Malformed entries (not a
        mapping, or missing ``schema_name``) are skipped rather than raising, so
        one bad record cannot break the whole migration.
        """

        registry = self._read_registry()
        records: list[TeamSchemaRecord] = []
        for slug, entry in sorted(registry.items()):
            if not isinstance(entry, dict):
                continue
            schema_name = entry.get("schema_name")
            if not schema_name:
                continue
            records.append(TeamSchemaRecord(team_slug=slug, schema_name=schema_name))
        return records

    def ensure_team(self, team_slug: str, schema_name: str | None) -> TeamSchemaRecord:
        normalized_team_slug = normalize_team_slug(team_slug)
        if not normalized_team_slug:
            raise ValueError("Team is required.")

        normalized_schema_name = normalize_schema_name(schema_name)
        if normalized_schema_name is not None and get_schema_definition(normalized_schema_name) is None:
            raise ValueError(f"Unknown schema '{schema_name}'.")

        with self._lock:
            registry = self._read_registry()
            existing = registry.get(normalized_team_slug)
            if existing is not None:
                existing_schema_name = existing["schema_name"]
                if (
                    normalized_schema_name is not None
                    and normalized_schema_name != existing_schema_name
                ):
                    raise ValueError(
                        f"Team '{normalized_team_slug}' already uses schema '{existing_schema_name}'."
                    )

                return TeamSchemaRecord(
                    team_slug=normalized_team_slug,
                    schema_name=existing_schema_name,
                )

            if normalized_schema_name is None:
                raise ValueError(
                    "Schema selection is required when creating a new team."
                )

            registry[normalized_team_slug] = {"schema_name": normalized_schema_name}
            self._write_registry(registry)

            return TeamSchemaRecord(
                team_slug=normalized_team_slug,
                schema_name=normalized_schema_name,
            )

    def _read_registry(self) -> dict[str, dict[str, str]]:
        if not self.storage_path.exists():
            return {}

        raw_payload = json.loads(self.storage_path.read_text(encoding="utf-8") or "{}")
        if not isinstance(raw_payload, dict):
            raise ValueError("Team schema registry must contain a JSON object.")

        registry: dict[str, dict[str, str]] = {}
        for raw_team_slug, raw_entry in raw_payload.items():
            if not isinstance(raw_team_slug, str) or not isinstance(raw_entry, dict):
                continue

            normalized_team_slug = normalize_team_slug(raw_team_slug)
            normalized_schema_name = normalize_schema_name(raw_entry.get("schema_name"))
            if not normalized_team_slug or normalized_schema_name is None:
                continue
            if get_schema_definition(normalized_schema_name) is None:
                continue

            registry[normalized_team_slug] = {"schema_name": normalized_schema_name}

        return registry

    def _write_registry(self, registry: dict[str, dict[str, str]]) -> None:
        self.storage_path.parent.mkdir(parents=True, exist_ok=True)
        self.storage_path.write_text(
            json.dumps(registry, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )


team_registry_service = TeamRegistryService()
