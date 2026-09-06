"""Manager-controlled graph subset catalogs and team assignments."""

from __future__ import annotations

from dataclasses import dataclass
from threading import Lock

from type_bridge import Database

from app.config import get_settings
from app.models.registry import require_schema_definition
from app.models.registry_schema import (
    GraphSubsetFieldName,
    GraphSubsetValue,
    GraphSubsetValueId,
    GraphSubsetValueLabel,
    Knowledgebase,
    KnowledgebaseId,
    KnowledgebaseSubsetValue,
    Team,
    TeamId,
    TeamKnowledgebaseAssignment,
    TeamSubsetAssignment,
    TeamSubsetAssignmentId,
    register_registry_schema,
)
from app.services.typedb import typedb_service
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

    def _address(self) -> str:
        return f"{typedb_service.config.host}:{typedb_service.config.port}"

    def _db_name(self) -> str:
        return get_settings().registry_database_name

    def ensure_registry(self) -> None:
        if self._registry_ready:
            return
        with self._lock:
            if self._registry_ready:
                return
            db_name = typedb_service.ensure_named_database(self._db_name())
            with Database(address=self._address(), database=db_name) as db:
                register_registry_schema(db)
            self._registry_ready = True

    def mark_registry_stale(self) -> None:
        self._registry_ready = False

    def _open(self) -> Database:
        return Database(address=self._address(), database=self._db_name())

    @staticmethod
    def _get_kb(db, kb_id: str) -> Knowledgebase | None:
        return Knowledgebase.manager(db).filter(kb_id=KnowledgebaseId(kb_id)).first()

    @staticmethod
    def _get_team(db, team_id: str) -> Team | None:
        return Team.manager(db).filter(team_id=TeamId(team_id)).first()

    @staticmethod
    def _field_name(kb: Knowledgebase) -> str | None:
        definition = require_schema_definition(kb.schema_name.value)
        return definition.graph_subset_field

    @staticmethod
    def _record(value: GraphSubsetValue) -> SubsetValueRecord:
        return SubsetValueRecord(
            value_id=value.subset_value_id.value,
            value=value.value.value,
        )

    @staticmethod
    def _catalog_entities(db, kb: Knowledgebase) -> list[GraphSubsetValue]:
        relations = KnowledgebaseSubsetValue.manager(db).filter(knowledgebase=kb).all()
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

                existing = self._catalog_entities(db, kb)
                existing_by_key = {item.value.value.casefold(): item for item in existing}
                desired_keys = {value.casefold() for value in clean_values}

                for item in existing:
                    if item.value.value.casefold() in desired_keys:
                        continue
                    assignments = TeamSubsetAssignment.manager(db).filter(
                        knowledgebase=kb, subset_value=item
                    ).all()
                    for assignment in assignments:
                        TeamSubsetAssignment.manager(db).delete(assignment)
                    relation = KnowledgebaseSubsetValue.manager(db).filter(
                        knowledgebase=kb, subset_value=item
                    ).first()
                    if relation is not None:
                        KnowledgebaseSubsetValue.manager(db).delete(relation)
                    GraphSubsetValue.manager(db).delete(item)

                for value in clean_values:
                    if value.casefold() in existing_by_key:
                        continue
                    entity = GraphSubsetValue(
                        subset_value_id=GraphSubsetValueId(new_graph_subset_value_id()),
                        field_name=GraphSubsetFieldName(field_name or ""),
                        value=GraphSubsetValueLabel(value),
                    )
                    GraphSubsetValue.manager(db).put(entity)
                    KnowledgebaseSubsetValue.manager(db).put(
                        KnowledgebaseSubsetValue(knowledgebase=kb, subset_value=entity)
                    )
        return self.list_values(kb_id)

    def team_context(self, kb_id: str, team_id: str | None) -> TeamSubsetContext:
        self.initialize_defaults(kb_id, assign_existing_teams=True)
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
            assignments = TeamSubsetAssignment.manager(db).filter(
                knowledgebase=kb, team=team
            ).all()
            assigned = sorted(
                {
                    assignment.subset_value.value.value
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
                    item.value.value.casefold(): item for item in self._catalog_entities(db, kb)
                }
                unknown = [value for value in clean_values if value.casefold() not in catalog]
                if unknown:
                    raise GraphSubsetError(f"Unknown subset value: {unknown[0]}")

                manager = TeamSubsetAssignment.manager(db)
                for assignment in manager.filter(knowledgebase=kb, team=team).all():
                    manager.delete(assignment)
                for value in clean_values:
                    manager.put(
                        TeamSubsetAssignment(
                            team=team,
                            knowledgebase=kb,
                            subset_value=catalog[value.casefold()],
                            team_subset_assignment_id=TeamSubsetAssignmentId(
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
        """Create a schema's default subset catalog once and grant it to existing teams."""

        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                kb = self._get_kb(db, kb_id)
                if kb is None:
                    raise LookupError(f"Knowledgebase '{kb_id}' was not found.")
                definition = require_schema_definition(kb.schema_name.value)
                defaults = self._normalize_values(
                    list(definition.default_graph_subset_values)
                )
                existing_subset_values = self._catalog_entities(db, kb)
                if not defaults:
                    return

                subset_values = existing_subset_values
                if not subset_values:
                    subset_values = []
                    for value in defaults:
                        entity = GraphSubsetValue(
                            subset_value_id=GraphSubsetValueId(new_graph_subset_value_id()),
                            field_name=GraphSubsetFieldName(definition.graph_subset_field or ""),
                            value=GraphSubsetValueLabel(value),
                        )
                        GraphSubsetValue.manager(db).put(entity)
                        KnowledgebaseSubsetValue.manager(db).put(
                            KnowledgebaseSubsetValue(knowledgebase=kb, subset_value=entity)
                        )
                        subset_values.append(entity)

                if not assign_existing_teams:
                    return

                kb_assignments = TeamKnowledgebaseAssignment.manager(db).filter(
                    knowledgebase=kb
                ).all()
                manager = TeamSubsetAssignment.manager(db)
                for kb_assignment in kb_assignments:
                    if kb_assignment.team is None:
                        continue
                    if manager.filter(
                        knowledgebase=kb,
                        team=kb_assignment.team,
                    ).all():
                        continue
                    for subset_value in subset_values:
                        manager.put(
                            TeamSubsetAssignment(
                                team=kb_assignment.team,
                                knowledgebase=kb,
                                subset_value=subset_value,
                                team_subset_assignment_id=TeamSubsetAssignmentId(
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
                manager = TeamSubsetAssignment.manager(db)
                if manager.filter(knowledgebase=kb, team=team).all():
                    return
                for subset_value in self._catalog_entities(db, kb):
                    manager.put(
                        TeamSubsetAssignment(
                            team=team,
                            knowledgebase=kb,
                            subset_value=subset_value,
                            team_subset_assignment_id=TeamSubsetAssignmentId(
                                new_team_subset_assignment_id()
                            ),
                        )
                    )

    @staticmethod
    def _normalize_values(values: list[str]) -> list[str]:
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