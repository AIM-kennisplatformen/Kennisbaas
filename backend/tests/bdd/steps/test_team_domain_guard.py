"""The last-domain guard, driven against the real services on TypeDB.

The guard lives in the services, so fakes cannot prove it: every scenario runs
on a throwaway registry database seeded directly, not through the API. Team
assignment and the legacy migration run through the real KnowledgebaseService,
which reaches the module-level graph subset service.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Iterator
from dataclasses import replace

import pytest
from pytest_bdd import given, parsers, scenarios, then, when
from type_bridge import Database

import app.services.graph_subset as graph_subset_module
import app.services.knowledgebase as knowledgebase_module
from app.models.registry import require_schema_definition
from app.models.registry_schema import (
    AssignmentId,
    GraphSubsetFieldName,
    GraphSubsetValue,
    GraphSubsetValueId,
    GraphSubsetValueLabel,
    Knowledgebase,
    KnowledgebaseId,
    KnowledgebaseName,
    KnowledgebaseSchemaName,
    KnowledgebaseSlug,
    KnowledgebaseSubsetValue,
    Team,
    TeamId,
    TeamKnowledgebaseAssignment,
    TeamName,
    TeamSubsetAssignment,
    TeamSubsetAssignmentId,
    register_registry_schema,
)
from app.services.graph_subset import GraphSubsetError, GraphSubsetService
from app.services.knowledgebase import KnowledgebaseService
from app.services.typedb import TypeDBConfig, TypeDBService, typedb_service


scenarios("../features/team-domain-guard.feature")

TYPEDB_ADDRESS = f"{typedb_service.config.host}:{typedb_service.config.port}"
KB_ID = "kb-guard"


def _names(text: str) -> list[str]:
    """ '"A", "B" and "C"' -> ['A', 'B', 'C'] """
    return re.findall(r'"([^"]+)"', text)


@pytest.fixture
def guard(monkeypatch: pytest.MonkeyPatch) -> Iterator[dict[str, object]]:
    database_name = f"test_domain_guard_{uuid.uuid4().hex}"
    typedb_service.ensure_named_database(database_name)
    with Database(address=TYPEDB_ADDRESS, database=database_name) as db:
        register_registry_schema(db)
    service = GraphSubsetService()
    knowledgebases = KnowledgebaseService()
    for registry_service in (service, knowledgebases):
        registry_service._db_name = lambda: database_name  # type: ignore[method-assign]
        registry_service._address = lambda: TYPEDB_ADDRESS  # type: ignore[method-assign]
        registry_service._registry_ready = True
    # Graph databases the migration provisions share the registry's name as a
    # prefix, so teardown finds every database this scenario created.
    graph_prefix = f"{database_name}_"
    graph_databases = TypeDBService(TypeDBConfig(
        host=typedb_service.config.host,
        port=typedb_service.config.port,
        database_prefix=graph_prefix,
    ))
    monkeypatch.setattr(graph_subset_module, "graph_subset_service", service)
    monkeypatch.setattr(knowledgebase_module, "typedb_service", graph_databases)
    state: dict[str, object] = {
        "service": service,
        "knowledgebases": knowledgebases,
        "database": database_name,
        "teams": {},
    }
    try:
        yield state
    finally:
        try:
            graph_databases.drop_databases_with_prefix_except(graph_prefix, set())
        finally:
            graph_databases.close()
            typedb_service.drop_database(database_name)


def _open(state: dict[str, object]) -> Database:
    return Database(address=TYPEDB_ADDRESS, database=str(state["database"]))


def _service(state: dict[str, object]) -> GraphSubsetService:
    return state["service"]  # type: ignore[return-value]


def _knowledgebases(state: dict[str, object]) -> KnowledgebaseService:
    return state["knowledgebases"]  # type: ignore[return-value]


def _default_demand_domains() -> list[str]:
    return sorted(require_schema_definition("demand").default_graph_subset_values)


def _team_id(state: dict[str, object], name: str) -> str:
    return state["teams"][name]  # type: ignore[index]


def _team_id_by_name(state: dict[str, object], name: str) -> str:
    with _open(state) as db:
        team = Team.manager(db).filter(name=TeamName(name)).first()
    assert team is not None, f"no team named {name!r}"
    return team.team_id.value


def _assigned(state: dict[str, object], team: str) -> list[str]:
    return list(_service(state).team_context(KB_ID, _team_id(state, team)).assigned_values)


def _catalog(state: dict[str, object]) -> list[str]:
    return [item.value for item in _service(state).read_values(KB_ID).values]


def _attempt(state: dict[str, object], action) -> None:
    try:
        action()
        state["error"] = None
        state["failure"] = None
    except GraphSubsetError as exc:
        state["error"] = str(exc)
    except StorageInterrupted as exc:
        state["failure"] = exc
        # Later steps read and assert real storage; the fault applied only to the attempt.
        state["restore_storage"]()  # type: ignore[operator]


# ── Given ────────────────────────────────────────────────────────


@given(parsers.parse("a Demand knowledgebase with the domains {domains}"))
def demand_kb(guard: dict[str, object], domains: str) -> None:
    with _open(guard) as db:
        kb = Knowledgebase(
            kb_id=KnowledgebaseId(KB_ID),
            name=KnowledgebaseName("Guard"),
            slug=KnowledgebaseSlug("guard"),
            schema_name=KnowledgebaseSchemaName("demand"),
        )
        Knowledgebase.manager(db).put(kb)
        for value in _names(domains):
            entity = GraphSubsetValue(
                subset_value_id=GraphSubsetValueId(f"value-{uuid.uuid4().hex}"),
                field_name=GraphSubsetFieldName("domain"),
                value=GraphSubsetValueLabel(value),
            )
            GraphSubsetValue.manager(db).put(entity)
            KnowledgebaseSubsetValue.manager(db).put(
                KnowledgebaseSubsetValue(knowledgebase=kb, subset_value=entity)
            )


def _assign_team(state: dict[str, object], team: str, domains: list[str]) -> None:
    team_id = f"team-{uuid.uuid4().hex}"
    state["teams"][team] = team_id  # type: ignore[index]
    with _open(state) as db:
        kb = Knowledgebase.manager(db).filter(kb_id=KnowledgebaseId(KB_ID)).first()
        entity = Team(team_id=TeamId(team_id), name=TeamName(team))
        Team.manager(db).put(entity)
        TeamKnowledgebaseAssignment.manager(db).put(
            TeamKnowledgebaseAssignment(
                team=entity,
                knowledgebase=kb,
                assignment_id=AssignmentId(f"assignment-{uuid.uuid4().hex}"),
            )
        )
        catalog = {
            relation.subset_value.value.value: relation.subset_value
            for relation in KnowledgebaseSubsetValue.manager(db).filter(knowledgebase=kb).all()
        }
        for value in domains:
            TeamSubsetAssignment.manager(db).put(
                TeamSubsetAssignment(
                    team=entity,
                    knowledgebase=kb,
                    subset_value=catalog[value],
                    team_subset_assignment_id=TeamSubsetAssignmentId(
                        f"tsa-{uuid.uuid4().hex}"
                    ),
                )
            )


@given(parsers.parse('the team "{team}" is assigned to it with only the domain "{domain}"'))
def team_with_one(guard: dict[str, object], team: str, domain: str) -> None:
    _assign_team(guard, team, [domain])


@given(parsers.parse('the team "{team}" is assigned to it with the domains {domains}'))
def team_with_many(guard: dict[str, object], team: str, domains: str) -> None:
    _assign_team(guard, team, _names(domains))


@given(parsers.parse('the team "{team}" is assigned to it with no domain rows stored'))
def team_without_rows(guard: dict[str, object], team: str) -> None:
    _assign_team(guard, team, [])


@given(parsers.parse('the team "{team}" has the domains {domains}'))
def team_now_has(guard: dict[str, object], team: str, domains: str) -> None:
    _service(guard).replace_team_assignments(KB_ID, _team_id(guard, team), _names(domains))


@given(parsers.parse('the team "{team}" is unassigned from it'))
def team_unassigned(guard: dict[str, object], team: str) -> None:
    _knowledgebases(guard).unassign_team(KB_ID, _team_id(guard, team))


@given("the admin has removed every domain from the knowledgebase")
def every_domain_removed(guard: dict[str, object]) -> None:
    _service(guard).replace_values(KB_ID, [])
    assert _catalog(guard) == []


@given("the Demand schema offers no default domains")
def no_default_domains(monkeypatch: pytest.MonkeyPatch) -> None:
    def without_defaults(schema_name: str):
        return replace(require_schema_definition(schema_name), default_graph_subset_values=())

    monkeypatch.setattr(graph_subset_module, "require_schema_definition", without_defaults)


class StorageInterrupted(RuntimeError):
    """Stands in for a TypeDB failure or restart partway through a write."""


@given("storage fails after the first domain row is changed")
def storage_fails_midway(guard: dict[str, object], monkeypatch: pytest.MonkeyPatch) -> None:
    from type_bridge.crud.rust_manager import RustTypeDBManager

    real = {"put": RustTypeDBManager.put, "delete": RustTypeDBManager.delete}
    domain_rows = (TeamSubsetAssignment, GraphSubsetValue, KnowledgebaseSubsetValue)
    changed = {"rows": 0}

    def failing(operation: str):
        def change_then_fail(manager, instance):
            if manager.model_class in domain_rows:
                if changed["rows"] >= 1:
                    raise StorageInterrupted("TypeDB became unavailable mid-write")
                changed["rows"] += 1
            return real[operation](manager, instance)

        return change_then_fail

    for operation in real:
        monkeypatch.setattr(RustTypeDBManager, operation, failing(operation))

    def restore() -> None:
        for operation, method in real.items():
            monkeypatch.setattr(RustTypeDBManager, operation, method)

    guard["restore_storage"] = restore


# ── When ─────────────────────────────────────────────────────────


@when(parsers.parse('the admin sets the domains of "{team}" to none'))
def set_none(guard: dict[str, object], team: str) -> None:
    _attempt(guard, lambda: _service(guard).replace_team_assignments(KB_ID, _team_id(guard, team), []))


@when(parsers.parse('the admin sets the domains of "{team}" to "{domain}"'))
def set_one(guard: dict[str, object], team: str, domain: str) -> None:
    _attempt(
        guard,
        lambda: _service(guard).replace_team_assignments(KB_ID, _team_id(guard, team), [domain]),
    )


@when(parsers.parse('the admin removes the domain "{domain}" from the knowledgebase'))
def remove_domain(guard: dict[str, object], domain: str) -> None:
    remaining = [value for value in _catalog(guard) if value != domain]
    _attempt(guard, lambda: _service(guard).replace_values(KB_ID, remaining))


@when(parsers.parse('the domains of "{team}" are read twice'))
def read_twice(guard: dict[str, object], team: str) -> None:
    guard["reads"] = [_assigned(guard, team), _assigned(guard, team)]


@when(parsers.parse('the admin assigns the new team "{team}" to it'))
def assign_new_team(guard: dict[str, object], team: str) -> None:
    team_id = f"team-{uuid.uuid4().hex}"
    guard["teams"][team] = team_id  # type: ignore[index]
    with _open(guard) as db:
        Team.manager(db).put(Team(team_id=TeamId(team_id), name=TeamName(team)))
    _attempt(guard, lambda: _knowledgebases(guard).assign_team(KB_ID, team_id))


@when(parsers.parse('the legacy Demand container "{slug}" is migrated'))
def migrate_legacy(guard: dict[str, object], slug: str) -> None:
    created = _knowledgebases(guard).migrate_legacy_team_containers([(slug, "demand")])
    assert created == {"knowledgebases": 1, "teams": 1, "assignments": 1}


# ── Then ─────────────────────────────────────────────────────────


@then("the change fails")
def change_fails(guard: dict[str, object]) -> None:
    assert isinstance(guard.get("failure"), StorageInterrupted), (
        "expected the interrupted write to surface as a failure, "
        f"got error={guard.get('error')!r} failure={guard.get('failure')!r}"
    )



@then(parsers.parse("the change is refused with a message naming {names}"))
def refused(guard: dict[str, object], names: str) -> None:
    message = guard.get("error")
    assert message, "expected the change to be refused"
    for name in _names(names):
        assert name in message, f"{name!r} missing from refusal: {message!r}"


@then(parsers.parse('"{team}" has only the domain "{domain}"'))
def has_only(guard: dict[str, object], team: str, domain: str) -> None:
    assert guard.get("error") is None, f"unexpected refusal: {guard.get('error')}"
    assert _assigned(guard, team) == [domain]


@then(parsers.parse('"{team}" still has only the domain "{domain}"'))
def still_has_only(guard: dict[str, object], team: str, domain: str) -> None:
    assert _assigned(guard, team) == [domain]


@then(parsers.parse('"{team}" still has the domains {domains}'))
def still_has(guard: dict[str, object], team: str, domains: str) -> None:
    assert sorted(_assigned(guard, team)) == sorted(_names(domains))


@then(parsers.parse("the knowledgebase still has the domains {domains}"))
@then(parsers.parse("the knowledgebase has the domains {domains}"))
def catalog_is(guard: dict[str, object], domains: str) -> None:
    assert sorted(_catalog(guard)) == sorted(_names(domains))


@then(parsers.parse('both reads report no domains for "{team}"'))
def reads_empty(guard: dict[str, object], team: str) -> None:
    assert guard["reads"] == [[], []]


@then(parsers.parse('no domain rows are stored for "{team}"'))
def no_rows(guard: dict[str, object], team: str) -> None:
    with _open(guard) as db:
        kb = Knowledgebase.manager(db).filter(kb_id=KnowledgebaseId(KB_ID)).first()
        entity = Team.manager(db).filter(team_id=TeamId(_team_id(guard, team))).first()
        rows = TeamSubsetAssignment.manager(db).filter(knowledgebase=kb, team=entity).all()
    assert rows == []


@then(parsers.parse('"{team}" has every default Demand domain'))
def has_every_default(guard: dict[str, object], team: str) -> None:
    assert guard.get("error") is None, f"unexpected refusal: {guard.get('error')}"
    assert sorted(_assigned(guard, team)) == _default_demand_domains()


@then(parsers.parse('the migrated team "{slug}" has every default Demand domain'))
def migrated_has_every_default(guard: dict[str, object], slug: str) -> None:
    migrated = _knowledgebases(guard).get_kb_by_slug(slug)
    assert migrated is not None, f"no knowledgebase migrated for {slug!r}"
    assigned = _service(guard).team_context(
        migrated.kb_id, _team_id_by_name(guard, slug)
    ).assigned_values
    assert sorted(assigned) == _default_demand_domains()


@then(parsers.parse('"{team}" is not assigned to the knowledgebase'))
def not_assigned(guard: dict[str, object], team: str) -> None:
    assigned = {record.team_id for record in _knowledgebases(guard).teams_for_kb(KB_ID)}
    assert _team_id(guard, team) not in assigned
    no_rows(guard, team)
