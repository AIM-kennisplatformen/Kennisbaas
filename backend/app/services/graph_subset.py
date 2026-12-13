"""Manager-controlled graph subset catalogs and team assignments."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from threading import Lock
from typing import Any

from app.config import get_settings
from app.models.schemas import require_graph_schema
from app.services.registry_queries import relations_with_players
from app.services.schema_provisioning import apply_schema
from app.services.typedb import typedb_service
from app.typebridge.generated import registry_models as R
from app.utils.identifiers import (
    new_graph_subset_value_id,
    new_team_subset_assignment_id,
)


@dataclass(frozen=True)
class SubsetValueRecord:
    value_id: str
    value: str

    def to_public_dict(self) -> dict[str, str]:
        return {"value_id": self.value_id, "value": self.value}


@dataclass(frozen=True)
class TeamSubsetContext:
    field_name: str | None
    values: tuple[SubsetValueRecord, ...]
    assigned_values: tuple[str, ...]

    def to_public_dict(self) -> dict[str, object]:
        return {
            "field_name": self.field_name,
            "values": [item.to_public_dict() for item in self.values],
            "assigned_values": list(self.assigned_values),
        }


class GraphSubsetError(ValueError):
    pass


class GraphSubsetService:
    def __init__(self) -> None:
        self._lock = Lock()
        self._registry_ready = False

    def _db_name(self) -> str:
        return get_settings().registry_database_name

    def ensure_registry(self) -> None:
        if self._registry_ready:
            return
        with self._lock:
            if self._registry_ready:
                return
            apply_schema("registry", self._db_name())
            self._registry_ready = True

    def mark_registry_stale(self) -> None:
        self._registry_ready = False

    def _open(self) -> Any:
        return typedb_service.open_database(self._db_name())

    @staticmethod
    def _get_kb(db, kb_id: str) -> R.Knowledgebase | None:
        return R.Knowledgebase.manager(db).filter(kb_id=R.KbId(kb_id)).first()

    @staticmethod
    def _get_team(db, team_id: str) -> R.Team | None:
        return R.Team.manager(db).filter(team_id=R.TeamId(team_id)).first()

    @staticmethod
    def _field_name(kb: R.Knowledgebase) -> str | None:
        return require_graph_schema(kb.schema_name.value).graph_subset_field

    @staticmethod
    def _record(value: R.GraphSubsetValue) -> SubsetValueRecord:
        return SubsetValueRecord(
            value_id=value.subset_value_id.value,
            value=value.subset_label.value,
        )

    @staticmethod
    def _catalog_entities(db, kb: R.Knowledgebase) -> list[R.GraphSubsetValue]:
        relations = relations_with_players(db, R.KnowledgebaseSubsetValue, knowledgebase=kb)
        return [relation.subset_value for relation in relations if relation.subset_value is not None]

    def read_values(self, kb_id: str) -> TeamSubsetContext:
        """Read the configured catalog without creating defaults or assignments."""

        with self._open() as db:
            kb = self._get_kb(db, kb_id)
            if kb is None:
                raise LookupError(f"Knowledgebase '{kb_id}' was not found.")
            field_name = self._field_name(kb)
            records = sorted(
                (self._record(value) for value in self._catalog_entities(db, kb)),
                key=lambda item: item.value.casefold(),
            )
            return TeamSubsetContext(field_name, tuple(records), ())

    def list_values(self, kb_id: str) -> TeamSubsetContext:
        self.initialize_defaults(kb_id, assign_existing_teams=True)
        return self.read_values(kb_id)

    def vocabulary(self, kb_id: str) -> list[str]:
        """Every label in the knowledgebase vocabulary, not just a team's assigned ones.

        Never seeds defaults. An uninitialized legacy knowledgebase reads as empty
        until ``initialize_defaults`` (or a normal ``team_context`` read) initializes it.
        """

        return [record.value for record in self.read_values(kb_id).values]

    def replace_values(self, kb_id: str, values: list[str]) -> TeamSubsetContext:
        clean_values = self._normalize_values(values)
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                kb = self._get_kb(db, kb_id)
                if kb is None:
                    raise LookupError(f"Knowledgebase '{kb_id}' was not found.")
                field_name = self._field_name(kb)
                if field_name is None and clean_values:
                    raise GraphSubsetError("This knowledgebase schema has no subset field.")
                self._set_catalog(db, kb, field_name, clean_values)
                self._mark_initialized(db, kb)
        return self.list_values(kb_id)

    def initialize_vocabulary(self, kb_id: str, values: Sequence[str] | None = None) -> None:
        """Initialize the vocabulary once; an explicit empty list stays empty.

        ``None`` takes the schema defaults. Any list, including ``[]``, is the whole
        vocabulary. The initialized marker is persisted even when it is empty, so
        later reads never restore the defaults. Repeating the call after the marker
        is set changes nothing, which makes a resumed initialization safe.
        """

        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                kb = self._get_kb(db, kb_id)
                if kb is None:
                    raise LookupError(f"Knowledgebase '{kb_id}' was not found.")
                if self._initialized(kb):
                    return
                definition = require_graph_schema(kb.schema_name.value)
                wanted = definition.default_graph_subset_values if values is None else values
                clean_values = self._normalize_values(list(wanted))
                if definition.graph_subset_field is None and clean_values:
                    raise GraphSubsetError("This knowledgebase schema has no subset field.")
                self._set_catalog(db, kb, definition.graph_subset_field, clean_values)
                self._mark_initialized(db, kb)

    def team_context(self, kb_id: str, team_id: str | None) -> TeamSubsetContext:
        self.initialize_defaults(kb_id, assign_existing_teams=True)
        return self.read_team_context(kb_id, team_id)

    def read_team_context(self, kb_id: str, team_id: str | None) -> TeamSubsetContext:
        """Full vocabulary and a team's assigned values from one read.

        Read-only: never seeds defaults, marks initialization, or grants a team
        access. Without ``team_id`` every value counts as assigned.
        """

        self.ensure_registry()
        with self._open() as db:
            kb = self._get_kb(db, kb_id)
            if kb is None:
                raise LookupError(f"Knowledgebase '{kb_id}' was not found.")
            values = sorted(
                (self._record(value) for value in self._catalog_entities(db, kb)),
                key=lambda item: item.value.casefold(),
            )
            if not team_id:
                return TeamSubsetContext(
                    self._field_name(kb), tuple(values), tuple(item.value for item in values)
                )
            team = self._get_team(db, team_id)
            if team is None:
                raise LookupError(f"Team '{team_id}' was not found.")
            assignments = relations_with_players(
                db, R.TeamSubsetAssignment, knowledgebase=kb, team=team
            )
            assigned = sorted(
                {
                    assignment.subset_value.subset_label.value
                    for assignment in assignments
                    if assignment.subset_value is not None
                },
                key=str.casefold,
            )
            return TeamSubsetContext(self._field_name(kb), tuple(values), tuple(assigned))

    def replace_team_assignments(
        self, kb_id: str, team_id: str, values: list[str]
    ) -> TeamSubsetContext:
        clean_values = self._normalize_values(values)
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                kb = self._get_kb(db, kb_id)
                if kb is None:
                    raise LookupError(f"Knowledgebase '{kb_id}' was not found.")
                team = self._get_team(db, team_id)
                if team is None:
                    raise LookupError(f"Team '{team_id}' was not found.")
                catalog = {
                    item.subset_label.value.casefold(): item
                    for item in self._catalog_entities(db, kb)
                }
                unknown = [value for value in clean_values if value.casefold() not in catalog]
                if unknown:
                    raise GraphSubsetError(f"Unknown subset value: {unknown[0]}")

                manager = R.TeamSubsetAssignment.manager(db)
                for assignment in relations_with_players(
                    db, R.TeamSubsetAssignment, knowledgebase=kb, team=team
                ):
                    manager.delete(assignment)
                for value in clean_values:
                    manager.put(
                        R.TeamSubsetAssignment(
                            team=team,
                            knowledgebase=kb,
                            subset_value=catalog[value.casefold()],
                            team_subset_assignment_id=R.TeamSubsetAssignmentId(
                                new_team_subset_assignment_id()
                            ),
                        )
                    )
        return self.team_context(kb_id, team_id)

    def initialize_defaults(
        self,
        kb_id: str,
        *,
        assign_existing_teams: bool = False,
    ) -> None:
        """Seed a legacy knowledgebase's default catalog once and grant it to existing teams.

        A knowledgebase whose vocabulary is marked initialized is never reseeded,
        so a deliberately empty vocabulary stays empty.
        """

        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                kb = self._get_kb(db, kb_id)
                if kb is None:
                    raise LookupError(f"Knowledgebase '{kb_id}' was not found.")
                definition = require_graph_schema(kb.schema_name.value)
                defaults = self._normalize_values(
                    list(definition.default_graph_subset_values)
                )
                subset_values = self._catalog_entities(db, kb)
                if not self._initialized(kb):
                    if not defaults:
                        return
                    if not subset_values:
                        subset_values = self._add_values(
                            db, kb, definition.graph_subset_field, defaults
                        )
                    self._mark_initialized(db, kb)

                if not assign_existing_teams:
                    return

                kb_assignments = relations_with_players(
                    db, R.TeamKnowledgebaseAssignment, knowledgebase=kb
                )
                manager = R.TeamSubsetAssignment.manager(db)
                for kb_assignment in kb_assignments:
                    if kb_assignment.team is None:
                        continue
                    if relations_with_players(
                        db,
                        R.TeamSubsetAssignment,
                        knowledgebase=kb,
                        team=kb_assignment.team,
                    ):
                        continue
                    for subset_value in subset_values:
                        manager.put(
                            R.TeamSubsetAssignment(
                                team=kb_assignment.team,
                                knowledgebase=kb,
                                subset_value=subset_value,
                                team_subset_assignment_id=R.TeamSubsetAssignmentId(
                                    new_team_subset_assignment_id()
                                ),
                            )
                        )

    def assign_defaults_if_unassigned(self, kb_id: str, team_id: str) -> None:
        """Grant every catalog value when a team is first assigned to a subset KB."""

        self.initialize_defaults(kb_id)
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                kb = self._get_kb(db, kb_id)
                team = self._get_team(db, team_id)
                if kb is None:
                    raise LookupError(f"Knowledgebase '{kb_id}' was not found.")
                if team is None:
                    raise LookupError(f"Team '{team_id}' was not found.")
                manager = R.TeamSubsetAssignment.manager(db)
                if relations_with_players(db, R.TeamSubsetAssignment, knowledgebase=kb, team=team):
                    return
                for subset_value in self._catalog_entities(db, kb):
                    manager.put(
                        R.TeamSubsetAssignment(
                            team=team,
                            knowledgebase=kb,
                            subset_value=subset_value,
                            team_subset_assignment_id=R.TeamSubsetAssignmentId(
                                new_team_subset_assignment_id()
                            ),
                        )
                    )

    @staticmethod
    def _initialized(kb: R.Knowledgebase) -> bool:
        marker = kb.subset_initialized
        return marker is not None and bool(marker.value)

    @staticmethod
    def _mark_initialized(db, kb: R.Knowledgebase) -> None:
        if GraphSubsetService._initialized(kb):
            return
        kb.subset_initialized = R.SubsetInitialized(True)
        R.Knowledgebase.manager(db).update(kb)

    @staticmethod
    def _add_values(
        db, kb: R.Knowledgebase, field_name: str | None, values: Sequence[str]
    ) -> list[R.GraphSubsetValue]:
        created: list[R.GraphSubsetValue] = []
        for value in values:
            entity = R.GraphSubsetValue(
                subset_value_id=R.SubsetValueId(new_graph_subset_value_id()),
                field_name=R.FieldName(field_name or ""),
                subset_label=R.SubsetLabel(value),
            )
            R.GraphSubsetValue.manager(db).put(entity)
            R.KnowledgebaseSubsetValue.manager(db).put(
                R.KnowledgebaseSubsetValue(knowledgebase=kb, subset_value=entity)
            )
            created.append(entity)
        return created

    def _set_catalog(
        self, db, kb: R.Knowledgebase, field_name: str | None, clean_values: Sequence[str]
    ) -> None:
        """Make the catalog exactly ``clean_values``, keeping entries that already match."""

        existing = self._catalog_entities(db, kb)
        existing_by_key = {item.subset_label.value.casefold(): item for item in existing}
        desired_keys = {value.casefold() for value in clean_values}

        for item in existing:
            if item.subset_label.value.casefold() in desired_keys:
                continue
            assignments = relations_with_players(
                db, R.TeamSubsetAssignment, knowledgebase=kb, subset_value=item
            )
            for assignment in assignments:
                R.TeamSubsetAssignment.manager(db).delete(assignment)
            for relation in relations_with_players(
                db, R.KnowledgebaseSubsetValue, knowledgebase=kb, subset_value=item
            ):
                R.KnowledgebaseSubsetValue.manager(db).delete(relation)
            R.GraphSubsetValue.manager(db).delete(item)

        self._add_values(
            db,
            kb,
            field_name,
            [value for value in clean_values if value.casefold() not in existing_by_key],
        )

    @staticmethod
    def _normalize_values(values: Sequence[str]) -> list[str]:
        clean: list[str] = []
        seen: set[str] = set()
        for raw in values:
            value = str(raw or "").strip()
            key = value.casefold()
            if not value or key in seen:
                continue
            seen.add(key)
            clean.append(value)
        return clean


graph_subset_service = GraphSubsetService()