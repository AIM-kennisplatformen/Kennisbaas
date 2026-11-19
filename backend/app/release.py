"""Offline release operations. Run with the application writers fenced.

This module also runs when bind-mounted into the previous backend image. Keep
its read path on the shared registry/graph APIs; never bootstrap data here.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import NamedTemporaryFile
from typing import Any


def canonical(value: Any) -> Any:
    """Normalize unordered database results without exposing their values."""
    if hasattr(value, "runtime_values"):
        model = json.loads(type(value).__type_id__)
        if model["kind"] == "attribute":
            return canonical(value.value)
        return {"type": model["label"], "values": canonical(value.runtime_values())}
    if isinstance(value, dict):
        return {key: canonical(item) for key, item in sorted(value.items()) if item is not None}
    if isinstance(value, (list, tuple)):
        return sorted((canonical(item) for item in value), key=encoded)
    if hasattr(value, "isoformat"):
        return value.isoformat()
    if value is None or isinstance(value, (str, bool, int, float)):
        return value
    raise TypeError(f"Unsupported fingerprint value: {type(value).__name__}")


def encoded(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def fingerprint(value: Any) -> str:
    return hashlib.sha256(encoded(canonical(value)).encode()).hexdigest()


def targets(inventory: dict[str, Any]) -> list[tuple[str, str]]:
    result = [("registry", inventory["registry"])]
    identities: set[str] = set()
    databases = {inventory["registry"]}
    for kb in inventory["knowledgebases"]:
        if kb["workspace"] not in {"music", "culinary", "demand"}:
            raise ValueError("Unknown knowledgebase workspace")
        if kb["kb_id"] in identities or kb["database"] in databases:
            raise ValueError("Duplicate knowledgebase identity or database")
        identities.add(kb["kb_id"])
        databases.add(kb["database"])
        result.append((kb["workspace"], kb["database"]))
    return result


def require_databases(inventory: dict[str, Any], service: Any) -> None:
    for _, database in targets(inventory):
        for name in (database, f"{database}__tbv2_journal"):
            if not service.database_exists(name):
                raise ValueError(f"Required database is missing: {name}. No database was created.")


def inventory() -> dict[str, Any]:
    from app.config import get_settings
    from app.models.schemas import require_graph_schema
    from app.services.graph_service import GraphService
    from app.services.typedb import typedb_service
    from app.typebridge.generated import registry_models as registry

    name = get_settings().registry_database_name
    require_databases({"registry": name, "knowledgebases": []}, typedb_service)
    with typedb_service.open_database(name) as database:
        knowledgebases = registry.Knowledgebase.manager(database).all()
        # Includes users, credentials, teams, subsets and their relationships.
        records = {}
        for symbol in registry.__all__:
            model = getattr(registry, symbol)
            if (getattr(model, "__model_form__", None) == "complete"
                    and json.loads(model.__type_id__)["kind"] in {"entity", "relation"}):
                values = model.manager(database).all()
                if values:
                    records[symbol] = values
        registry_hash = fingerprint(records)
    result: dict[str, Any] = {"registry": name, "registry_fingerprint": registry_hash, "knowledgebases": []}
    for kb in sorted(knowledgebases, key=lambda item: item.kb_id.value):
        workspace = kb.schema_name.value
        schema = require_graph_schema(workspace)
        db_name = typedb_service.config.database_name(kb.slug.value)
        entry: dict[str, Any] = {"kb_id": kb.kb_id.value, "slug": kb.slug.value, "workspace": workspace, "database": db_name}
        require_databases({"registry": name, "knowledgebases": [entry]}, typedb_service)
        with typedb_service.open_database(db_name) as database:
            streams = schema.package.GraphStream.manager(database).all()
            if len(streams) != 1 or streams[0].stream_kb_id.value != kb.kb_id.value:
                raise ValueError(f"Missing or ambiguous graph checkpoint for {kb.slug.value}")
            stream = streams[0]
            entry["checkpoint"] = {
                "kb_id": stream.stream_kb_id.value, "data_epoch": stream.data_epoch.value,
                "applied_sequence": stream.applied_sequence.value,
                "applied_batch_id": stream.applied_batch_id.value if stream.applied_batch_id else None,
            }
            entry["fingerprint"] = fingerprint(GraphService(database, workspace, kb_id=kb.kb_id.value).get_full_graph())
        result["knowledgebases"].append(entry)
    targets(result)
    return result


def assert_preserved(before: dict[str, Any], after: dict[str, Any]) -> None:
    if canonical(before) != canonical(after):
        raise ValueError("Database identities, registry, graph/wiki data or checkpoints changed during release; keep maintenance enabled")


def verify_schema(workspace: str, database: str) -> None:
    from app.config import get_settings
    from app.services.schema_provisioning import WORKSPACE_ROOT
    settings = get_settings()
    # JSON strings are valid YAML scalars, including unusual configured names.
    environment = ("\nenvironments:\n  release:\n"
                   f"    database: {json.dumps(database)}\n"
                   f"    uri: {json.dumps(f'{settings.typedb_host}:{settings.typedb_port}')}\n"
                   f"    http-port: '{settings.typedb_http_port}'\n"
                   "    tls: 'false'\n    migrate: 'true'\n    credential:\n"
                   "      username: env:TYPEDB_USERNAME\n      password: env:TYPEDB_PASSWORD\n")
    temporary = None
    try:
        with NamedTemporaryFile(mode="w", prefix=".runtime-release-", suffix=".yaml", dir=WORKSPACE_ROOT, delete=False) as manifest:
            temporary = Path(manifest.name)
            manifest.write((WORKSPACE_ROOT / f"typebridge-{workspace}.yaml").read_text() + environment)
        result = subprocess.run(
            [str(Path(sys.executable).with_name("type-bridge")), "--manifest", str(temporary),
             "migration", "verify", "--environment", "release"],
            env={**os.environ, "TYPEDB_USERNAME": settings.typedb_username, "TYPEDB_PASSWORD": settings.typedb_password},
            capture_output=True, text=True, timeout=120,
        )
        if result.returncode:
            # CLI output may contain connection settings; keep it out of logs.
            raise RuntimeError(f"Migration verification failed for {workspace}/{database}; inspect this database privately")
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def run(action: str, expected: dict[str, Any] | None = None) -> dict[str, Any]:
    if action == "inventory":
        return inventory()
    if action not in {"migrate", "verify"} or expected is None:
        raise ValueError("Expected inventory, migrate or verify with an inventory on stdin")
    from app.services.typedb import typedb_service
    require_databases(expected, typedb_service)
    if action == "migrate":
        from app.services.schema_provisioning import apply_schema
        for workspace, database in targets(expected):
            apply_schema(workspace, database)
    for workspace, database in targets(expected):
        verify_schema(workspace, database)
    observed = inventory()
    assert_preserved(expected, observed)
    return observed


if __name__ == "__main__":
    try:
        operation = sys.argv[1]
        baseline = None if operation == "inventory" else json.load(sys.stdin)
        print(encoded(run(operation, baseline)))
    except Exception as error:
        # Do not print database values, credentials or subprocess command lines.
        print(f"Release database check failed: {type(error).__name__}. Keep maintenance enabled; inspect the saved baseline privately.", file=sys.stderr)
        sys.exit(1)
    finally:
        if "app.services.typedb" in sys.modules:
            sys.modules["app.services.typedb"].typedb_service.close()
