from __future__ import annotations

from dataclasses import dataclass
from types import SimpleNamespace
from typing import Any

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.config import Settings
from app.routers import auth as auth_router
from app.routers import graph_v2, knowledgebases, schema
from app.services import knowledgebase as knowledgebase_module
from app.services.knowledgebase import (
    AssignedTeamRecord,
    KnowledgebaseError,
    KnowledgebaseNotFoundError,
    KnowledgebaseRecord,
)
from app.services.typedb import TypeDBConfig
from app.services.user_registry import UserRecord
from app.utils import auth as auth_utils
from app.utils import deps
from app.utils.auth import normalize_team_slug


class FakeUserRegistry:
    def __init__(self) -> None:
        self.users: dict[str, UserRecord] = {
            "admin": UserRecord("admin", "admin@example.com", "Admin", True),
            "member": UserRecord("member", "member@example.com", "Member", False),
            "outsider": UserRecord("outsider", "outsider@example.com", "Outsider", False),
        }
        self.passwords = {
            "admin@example.com": "admin-password",
            "member@example.com": "member-password",
            "outsider@example.com": "outsider-password",
        }
        self.password_hashes = {
            email: f"hashed:{password}" for email, password in self.passwords.items()
        }
        self.reset_count = 0

    def get_user_by_id(self, user_id: str) -> UserRecord | None:
        return self.users.get(user_id)

    def get_user_by_email(self, email: str) -> UserRecord | None:
        normalized = email.strip().lower()
        return next((user for user in self.users.values() if user.email == normalized), None)

    def list_users(self) -> list[UserRecord]:
        return list(self.users.values())

    def authenticate(self, email: str, password: str) -> UserRecord | None:
        user = self.get_user_by_email(email)
        if user is None or self.passwords.get(user.email) != password:
            return None
        return user

    def set_password(self, user_id: str, new_password: str) -> None:
        user = self.users[user_id]
        self.passwords[user.email] = new_password
        self.password_hashes[user.email] = f"hashed:{new_password}"

    def set_password_for_email(self, email: str, new_password: str) -> UserRecord:
        user = self.get_user_by_email(email)
        if user is None:
            raise LookupError(email)
        self.set_password(user.user_id, new_password)
        return user

    def reset_to_bootstrap_admin(self) -> None:
        admin = self.users["admin"]
        self.users = {admin.user_id: admin}
        self.reset_count += 1

    def peek_password_hash(self, email: str) -> str | None:
        return self.password_hashes.get(email.strip().lower())


class FakeTypeDBService:
    def __init__(self) -> None:
        self.config = TypeDBConfig(host="fake-typedb", port=1729, database_prefix="test_")
        self.databases: set[str] = set()
        self.graph_payloads: dict[str, dict[str, list[dict[str, Any]]]] = {}
        self.events: list[str] = []
        self.fail_database_operations = False

    def _check_available(self) -> None:
        if self.fail_database_operations:
            raise RuntimeError("fake TypeDB unavailable")

    def ensure_database(self, kb_slug: str) -> str:
        return self.ensure_named_database(self.config.database_name(kb_slug))

    def ensure_named_database(self, db_name: str) -> str:
        self._check_available()
        self.events.append(f"ensure:{db_name}")
        self.databases.add(db_name)
        self.graph_payloads.setdefault(db_name, {"concepts": [], "arrows": []})
        return db_name

    def database_exists(self, db_name: str) -> bool:
        self._check_available()
        self.events.append(f"exists:{db_name}")
        return db_name in self.databases

    def drop_database(self, db_name: str) -> None:
        self._check_available()
        self.events.append(f"drop:{db_name}")
        self.databases.discard(db_name)
        self.graph_payloads.pop(db_name, None)

    def drop_databases_with_prefix_except(
        self, database_prefix: str, excluded_names: set[str]
    ) -> None:
        self.events.append(f"drop-prefix:{database_prefix}")
        self.databases = {
            name
            for name in self.databases
            if not name.startswith(database_prefix) or name in excluded_names
        }


class FakeKnowledgebaseService:
    KNOWN_SCHEMAS = {"music", "demand", "culinary"}

    def __init__(self, typedb: FakeTypeDBService) -> None:
        self.typedb = typedb
        music = KnowledgebaseRecord("kb-music", "Music", "music", "music")
        self.knowledgebases: dict[str, KnowledgebaseRecord] = {music.kb_id: music}
        self.teams = {
            "team-a": AssignedTeamRecord("team-a", "Team A"),
            "team-b": AssignedTeamRecord("team-b", "Team B"),
        }
        self.eligible: dict[tuple[str, str], set[str]] = {
            ("member", music.kb_id): {"team-a"}
        }
        self.next_id = 1
        self.fail_provisioning = False
        self.unloaded_rooms: list[str] = []
        self.mark_stale_count = 0
        self._legacy_assignments: set[tuple[str, str]] = set()

    def mark_registry_stale(self) -> None:
        self.mark_stale_count += 1

    def list_kbs(self) -> list[KnowledgebaseRecord]:
        return list(self.knowledgebases.values())

    def get_kb(self, kb_id: str) -> KnowledgebaseRecord | None:
        return self.knowledgebases.get(kb_id)

    def get_kb_by_slug(self, slug: str) -> KnowledgebaseRecord | None:
        normalized = normalize_team_slug(slug)
        return next(
            (kb for kb in self.knowledgebases.values() if kb.slug == normalized), None
        )

    def eligible_teams_for_user_in_kb(
        self, user_id: str, kb_id: str
    ) -> list[AssignedTeamRecord]:
        return [
            self.teams[team_id]
            for team_id in sorted(self.eligible.get((user_id, kb_id), set()))
        ]

    def user_can_access_kb(self, user_id: str, kb_id: str) -> bool:
        return bool(self.eligible.get((user_id, kb_id)))

    def kbs_for_user(self, user_id: str) -> list[KnowledgebaseRecord]:
        return [
            kb
            for kb in self.knowledgebases.values()
            if self.user_can_access_kb(user_id, kb.kb_id)
        ]

    def create_kb(self, name: str, schema_name: str) -> KnowledgebaseRecord:
        clean_name = name.strip()
        clean_schema = schema_name.strip().lower()
        if not clean_name:
            raise KnowledgebaseError("Knowledgebase name is required.")
        if clean_schema not in self.KNOWN_SCHEMAS:
            raise KnowledgebaseError(f"Unknown schema '{schema_name}'.")

        base = normalize_team_slug(clean_name) or "kb"
        slug = base
        suffix = 2
        while self.get_kb_by_slug(slug) is not None or (
            self.typedb.config.database_name(slug) in self.typedb.databases
        ):
            slug = f"{base}-{suffix}"
            suffix += 1

        record = KnowledgebaseRecord(
            f"kb-{self.next_id}", clean_name, slug, clean_schema
        )
        self.next_id += 1
        self.knowledgebases[record.kb_id] = record
        try:
            if self.fail_provisioning:
                raise RuntimeError("provisioning failed")
            self.typedb.ensure_database(slug)
        except Exception as exc:
            self.knowledgebases.pop(record.kb_id, None)
            raise KnowledgebaseError(
                f"Could not provision the backing database for '{slug}': {exc}"
            ) from exc
        return record

    def rename_kb(self, kb_id: str, name: str) -> KnowledgebaseRecord:
        record = self.knowledgebases.get(kb_id)
        if record is None:
            raise KnowledgebaseNotFoundError(f"Knowledgebase '{kb_id}' was not found.")
        clean_name = name.strip()
        if not clean_name:
            raise KnowledgebaseError("Knowledgebase name is required.")
        renamed = KnowledgebaseRecord(
            record.kb_id, clean_name, record.slug, record.schema_name
        )
        self.knowledgebases[kb_id] = renamed
        return renamed

    def delete_kb(self, kb_id: str) -> None:
        record = self.knowledgebases.get(kb_id)
        if record is None:
            raise KnowledgebaseNotFoundError(f"Knowledgebase '{kb_id}' was not found.")
        self.unloaded_rooms.append(f"kb-{record.slug}")
        self.typedb.drop_database(self.typedb.config.database_name(record.slug))
        del self.knowledgebases[kb_id]

    def migrate_legacy_team_containers(
        self, legacy_teams: list[tuple[str, str]]
    ) -> dict[str, int]:
        created = {"knowledgebases": 0, "teams": 0, "assignments": 0}
        for raw_slug, raw_schema in legacy_teams:
            slug = normalize_team_slug(raw_slug)
            schema_name = raw_schema.strip().lower()
            if not slug or schema_name not in self.KNOWN_SCHEMAS:
                continue

            existing = self.get_kb_by_slug(slug)
            if existing is None:
                existing = KnowledgebaseRecord(
                    f"kb-{self.next_id}", slug, slug, schema_name
                )
                self.next_id += 1
                self.knowledgebases[existing.kb_id] = existing
                created["knowledgebases"] += 1

            team_id = f"legacy-{slug}"
            if team_id not in self.teams:
                self.teams[team_id] = AssignedTeamRecord(team_id, slug)
                created["teams"] += 1

            key = (team_id, existing.kb_id)
            if key not in self._legacy_assignments:
                self._legacy_assignments.add(key)
                created["assignments"] += 1

            self.typedb.ensure_database(slug)
        return created


class FakeGraphService:
    def __init__(self) -> None:
        self.graph = {
            "concepts": [
                {
                    "concept_uuid": "concept-1",
                    "type_name": "musician",
                    "label": "Miles Davis",
                }
            ],
            "arrows": [],
        }
        self.wikis = {"concept-1": "# Miles Davis"}
        self.events: list[str] = []
        self.has_data = True
        self.get_full_graph_calls = 0

    def get_full_graph(self) -> dict[str, list[dict[str, Any]]]:
        self.events.append("get-full-graph")
        self.get_full_graph_calls += 1
        return {
            "concepts": [dict(item) for item in self.graph["concepts"]],
            "arrows": [dict(item) for item in self.graph["arrows"]],
        }

    def upsert_full_graph(
        self,
        concepts: list[dict[str, Any]],
        arrows: list[dict[str, Any]],
    ) -> dict[str, list[dict[str, Any]]]:
        self.events.append("upsert-full-graph")
        self.graph = {
            "concepts": [dict(item) for item in concepts],
            "arrows": [dict(item) for item in arrows],
        }
        return self.get_full_graph()

    def get_wiki_content(self, concept_uuid: str) -> str | None:
        self.events.append(f"get-wiki:{concept_uuid}")
        return self.wikis.get(concept_uuid)

    def bulk_update_wiki_content(self, entries: list[dict[str, str]]) -> int:
        self.events.append("bulk-wiki")
        for entry in entries:
            self.wikis[entry["concept_uuid"]] = entry["wiki_content"]
        return len(entries)

    def has_any_concept(self) -> bool:
        self.events.append("has-any-concept")
        return self.has_data


class FakeTeamRegistry:
    def __init__(self) -> None:
        self.legacy: list[SimpleNamespace] = []

    def list_all(self) -> list[SimpleNamespace]:
        return list(self.legacy)


class FakeTeamMembershipService:
    def __init__(self) -> None:
        self.mark_stale_count = 0

    def mark_registry_stale(self) -> None:
        self.mark_stale_count += 1


class FakeGraphSubsetService:
    def team_context(self, kb_id: str, team_id: str | None) -> SimpleNamespace:
        return SimpleNamespace(
            assigned_values=(),
            to_public_dict=lambda: {
                "field_name": None,
                "values": [],
                "assigned_values": [],
            },
        )


class FakeDatabase:
    def __init__(self, *, address: str, database: str) -> None:
        self.address = address
        self.database = database

    def __enter__(self) -> FakeDatabase:
        return self

    def __exit__(self, *_: object) -> None:
        return None


@dataclass
class BackendState:
    app: FastAPI
    settings: Settings
    users: FakeUserRegistry
    knowledgebases: FakeKnowledgebaseService
    graph: FakeGraphService
    typedb: FakeTypeDBService
    team_registry: FakeTeamRegistry
    team_memberships: FakeTeamMembershipService


def create_test_app(monkeypatch: pytest.MonkeyPatch) -> BackendState:
    """Mount backend routers without importing ``app.main`` or running lifespan."""

    settings = Settings(
        jwt_secret="test-jwt-secret",
        allow_test_reset=False,
        hocuspocus_service_token="test-service-token",
        typedb_database_prefix="test_",
    )
    fake_typedb = FakeTypeDBService()
    fake_users = FakeUserRegistry()
    fake_knowledgebases = FakeKnowledgebaseService(fake_typedb)
    fake_graph = FakeGraphService()
    fake_team_registry = FakeTeamRegistry()
    fake_team_memberships = FakeTeamMembershipService()
    fake_graph_subsets = FakeGraphSubsetService()

    for module in (auth_router, auth_utils, deps, knowledgebases, knowledgebase_module):
        monkeypatch.setattr(module, "get_settings", lambda: settings)

    monkeypatch.setattr(deps, "user_registry_service", fake_users)
    monkeypatch.setattr(auth_router, "user_registry_service", fake_users)
    monkeypatch.setattr(auth_router, "knowledgebase_service", fake_knowledgebases)
    monkeypatch.setattr(auth_router, "typedb_service", fake_typedb)
    monkeypatch.setattr(auth_router, "team_membership_service", fake_team_memberships)

    monkeypatch.setattr(graph_v2, "knowledgebase_service", fake_knowledgebases)
    monkeypatch.setattr(graph_v2, "typedb_service", fake_typedb)
    monkeypatch.setattr(graph_v2, "Database", FakeDatabase)
    monkeypatch.setattr(graph_v2, "register_schema", lambda _db, _schema: None)
    monkeypatch.setattr(graph_v2, "GraphService", lambda _db, _schema: fake_graph)

    monkeypatch.setattr(knowledgebases, "knowledgebase_service", fake_knowledgebases)
    monkeypatch.setattr(knowledgebases, "typedb_service", fake_typedb)
    monkeypatch.setattr(knowledgebases, "team_registry_service", fake_team_registry)
    monkeypatch.setattr(knowledgebases, "graph_subset_service", fake_graph_subsets)

    monkeypatch.setattr(schema, "knowledgebase_service", fake_knowledgebases)
    monkeypatch.setattr(schema, "graph_subset_service", fake_graph_subsets)

    app = FastAPI()
    app.include_router(auth_router.router, prefix="/auth", tags=["auth"])
    app.include_router(
        knowledgebases.router,
        prefix="/registry/knowledgebases",
        tags=["knowledgebases"],
    )
    app.include_router(schema.router)
    app.include_router(graph_v2.router, tags=["graph-v2"])
    return BackendState(
        app=app,
        settings=settings,
        users=fake_users,
        knowledgebases=fake_knowledgebases,
        graph=fake_graph,
        typedb=fake_typedb,
        team_registry=fake_team_registry,
        team_memberships=fake_team_memberships,
    )


@pytest.fixture
def backend_state(monkeypatch: pytest.MonkeyPatch) -> BackendState:
    return create_test_app(monkeypatch)


@pytest_asyncio.fixture
async def client(backend_state: BackendState):
    async with AsyncClient(
        transport=ASGITransport(app=backend_state.app),
        base_url="http://test",
    ) as test_client:
        yield test_client
