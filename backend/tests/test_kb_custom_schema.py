"""Server-owned custom schema compilation: validation, isolation, restart.

These tests run the pinned TypeBridge toolchain offline (``schema check``,
``migration make``, ``schema generate``, ``migration plan``) into a temporary
workspace root. No TypeDB server is needed; connected apply/verify is proved
by the integration test at the bottom (``-m integration``).
"""

from __future__ import annotations

import copy
import re
import shutil
import subprocess
import uuid
from pathlib import Path
from typing import Any

import pytest

from app.models import schemas
from app.services import kb_custom_schema as custom
from app.services import schema_provisioning


def template(**types: dict[str, Any]) -> dict[str, Any]:
    return {
        "format": "kennisbaas.schema-template",
        "version": 1,
        "name": "Field research",
        "concept_types": types or {"observation": {"attributes": {"amount": {"type": "integer"}}}},
    }


def attribute(compiled: custom.CompiledTemplate, type_name: str, name: str) -> dict[str, Any]:
    payload = compiled.schema.to_payload()
    concept = next(item for item in payload["concept_types"] if item["type_name"] == type_name)
    return next(item for item in concept["attributes"] if item["name"] == name)


@pytest.fixture(autouse=True)
def isolated_store(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    root = tmp_path / "custom-schemas"
    monkeypatch.setenv(custom.ROOT_ENVIRONMENT_VARIABLE, str(root))
    monkeypatch.setattr(custom, "_compiled", {})
    monkeypatch.setattr(custom, "_activated", {})
    monkeypatch.setattr(custom, "_verified", set())
    monkeypatch.setattr(custom, "_loader", None)
    return root


# ── normalization ────────────────────────────────────────────────


FIELD_RESEARCH = {
    "format": "kennisbaas.schema-template",
    "version": 1,
    "name": "  Field research ",
    "arrow_type": "research_link",
    "concept_types": {
        "survey_site": {"attributes": {"domain": {"type": "string", "multiple": True}}},
        "observation": {
            "display": {"color": "#496d89"},
            "attributes": {
                "source_reference": {"type": "string", "label": "Source reference"},
                "observed_count": {"type": "integer", "label": "Observed count"},
                "keywords": {"type": "string", "multiple": True, "label": "Keywords"},
                "review_status": {"type": "string", "options": [" draft", "reviewed"]},
                "verified": {"type": "boolean", "multiple": False},
                "domain": {"type": "string", "multiple": True},
            },
            "form_attributes": ["source_reference", "observed_count", "keywords", "review_status", "verified"],
            "subtitle_attributes": ["observed_count", "review_status"],
            "needed_to_finish": ["source_reference", "domain"],
            "wiki_template": "## What was observed?\r\n\r\n## Evidence\r\n",
        },
    },
    "graph_subset": {"field": "domain", "values": ["Water", "air"]},
}


def test_normalization_is_canonical_and_idempotent() -> None:
    normalized = custom.normalize_template(FIELD_RESEARCH)
    observation = normalized["concept_types"]["observation"]

    assert normalized["name"] == "Field research"
    assert observation["display"] == {"color": "#496D89"}
    assert observation["attributes"]["keywords"] == {"type": "string", "multiple": True}  # derived label dropped
    assert observation["attributes"]["verified"] == {"type": "boolean"}  # default dropped
    assert observation["attributes"]["review_status"]["options"] == ["draft", "reviewed"]
    assert observation["wiki_template"] == "## What was observed?\n\n## Evidence\n"
    assert normalized["graph_subset"]["values"] == ["air", "Water"]
    assert custom.normalize_template(normalized) == normalized


def test_equivalent_spellings_share_one_identity_and_meaningful_changes_do_not() -> None:
    explicit = custom.normalize_template(template(a={"attributes": {"x": {"type": "string", "multiple": False}}}))
    terse = custom.normalize_template(
        {**template(a={"attributes": {"x": {"type": "string"}}}), "arrow_type": "generic_arrow"}
    )
    changed = custom.normalize_template(template(a={"attributes": {"x": {"type": "integer"}}}))
    revision = custom.current_platform_revision()

    assert custom.schema_name_for(explicit, revision) == custom.schema_name_for(terse, revision)
    assert custom.schema_name_for(explicit, revision) != custom.schema_name_for(changed, revision)
    other_platform = "sha256:" + "0" * 64
    assert custom.schema_name_for(explicit, revision) != custom.schema_name_for(explicit, other_platform)
    assert re.fullmatch(r"custom_[0-9a-f]{32}", custom.schema_name_for(explicit, revision))
    # An explicit empty form list differs from an omitted one: none shown vs all shown.
    hidden = {"attributes": {"x": {"type": "string"}}, "form_attributes": []}
    shown = {"attributes": {"x": {"type": "string"}}}
    assert custom.normalize_template(template(a=hidden)) != custom.normalize_template(template(a=shown))


def issues_of(value: dict[str, Any]) -> list[dict[str, str]]:
    with pytest.raises(custom.CustomSchemaError) as failure:
        custom.normalize_template(value)
    return failure.value.issues


def with_type(**definition: Any) -> dict[str, Any]:
    return template(observation=definition)


@pytest.mark.parametrize(
    ("value", "code", "path"),
    [
        (with_type(display={"icon": "x"}), "unknown_field", "/concept_types/observation/display/icon"),
        (with_type(label="Observation"), "unknown_field", "/concept_types/observation/label"),
        (with_type(attributes={"x": {"type": "date"}}), "invalid_value", "/concept_types/observation/attributes/x/type"),
        (with_type(attributes={"x": {"type": "string", "default": "a"}}), "unknown_field", "/concept_types/observation/attributes/x/default"),
        (with_type(attributes={"Bad": {"type": "string"}}), "invalid_identifier", "/concept_types/observation/attributes/Bad"),
        (with_type(attributes={"x": {"type": "string", "multiple": "yes"}}), "invalid_type", "/concept_types/observation/attributes/x/multiple"),
        (with_type(attributes={"label": {"type": "string"}}), "reserved_name", "/concept_types/observation/attributes/label"),
        (with_type(attributes={"description": {"type": "string"}}), "reserved_name", "/concept_types/observation/attributes/description"),
        (with_type(attributes={"match": {"type": "string"}}), "reserved_name", "/concept_types/observation/attributes/match"),
        (with_type(attributes={"activity_name": {"type": "string"}}), "reserved_name", "/concept_types/observation/attributes/activity_name"),
        (template(concept={}), "reserved_name", "/concept_types/concept"),
        (template(unidentified_flying_concept={}), "reserved_name", "/concept_types/unidentified_flying_concept"),
        (with_type(attributes={"observation": {"type": "string"}}), "duplicate_name", "/concept_types/observation/attributes/observation"),
        (
            with_type(attributes={"a": {"type": "integer", "multiple": True, "options": ["1"]}}),
            "unsupported_control",
            "/concept_types/observation/attributes/a/options",
        ),
        (
            with_type(attributes={"a": {"type": "integer", "options": ["1"]}}),
            "unsupported_control",
            "/concept_types/observation/attributes/a/options",
        ),
        (
            with_type(attributes={"a": {"type": "string", "options": ["Draft", "draft"]}}),
            "duplicate_value",
            "/concept_types/observation/attributes/a/options/1",
        ),
        (with_type(attributes={"a": {"type": "string"}}, form_attributes=["b"]), "unknown_reference", "/concept_types/observation/form_attributes/0"),
        (with_type(attributes={"a": {"type": "string"}}, subtitle_attributes=["a", "a"]), "duplicate_value", "/concept_types/observation/subtitle_attributes/1"),
        (
            with_type(attributes={"a": {"type": "string"}, "b": {"type": "string"}}, form_attributes=["a"], needed_to_finish=["b"]),
            "unsupported_control",
            "/concept_types/observation/needed_to_finish/0",
        ),
        (with_type(wiki_template="   \n"), "invalid_value", "/concept_types/observation/wiki_template"),
        (with_type(wiki_template="é" * 9000), "limit_exceeded", "/concept_types/observation/wiki_template"),
        (with_type(display={"color": "red"}), "invalid_value", "/concept_types/observation/display/color"),
        ({**template(), "arrow_type": "observation"}, "duplicate_name", "/arrow_type"),
        ({**template(), "arrow_type": "source"}, "reserved_name", "/arrow_type"),
        ({**template(), "version": True}, "unsupported_version", "/version"),
        ({**template(), "version": 2}, "unsupported_version", "/version"),
        ({**template(), "format": "kennisbaas.schema"}, "invalid_value", "/format"),
        ({**template(), "extra": 1}, "unknown_field", "/extra"),
        ({k: v for k, v in template().items() if k != "name"}, "missing_field", "/name"),
        ({**template(), "concept_types": {}}, "invalid_value", "/concept_types"),
        # Generated Python names: X owns class X and XRef, which an attribute x_ref would shadow.
        (template(x={}, y={"attributes": {"x_ref": {"type": "string"}}}), "reserved_name", "/concept_types/*/attributes/x_ref"),
        # `Page` is already exported by every generated package.
        (with_type(attributes={"page": {"type": "string"}}), "reserved_name", "/concept_types/*/attributes/page"),
    ],
)
def test_unsupported_or_ineffective_settings_are_rejected_with_paths(
    value: dict[str, Any], code: str, path: str
) -> None:
    assert {"code": code, "path": path} in [
        {"code": issue["code"], "path": issue["path"]} for issue in issues_of(value)
    ]


def test_shared_field_must_agree_on_scalar_type_across_types() -> None:
    issues = issues_of(
        template(
            observation={"attributes": {"source_reference": {"type": "string"}}},
            survey_site={"attributes": {"source_reference": {"type": "integer"}}},
        )
    )

    assert issues == [
        {
            "code": "conflicting_field_type",
            "path": "/concept_types/survey_site/attributes/source_reference/type",
            "message": "expected string because observation already declares source_reference as string",
        }
    ]
    # Labels, options and cardinality may differ per owner.
    custom.normalize_template(
        template(
            observation={"attributes": {"status": {"type": "string", "label": "State", "options": ["a"]}}},
            survey_site={"attributes": {"status": {"type": "string", "multiple": True}}},
        )
    )


def test_multi_valued_string_fields_may_offer_dropdown_choices() -> None:
    compiled = custom.compile_template(
        template(observation={"attributes": {"kinds": {"type": "string", "multiple": True, "options": ["b", " A"]}}})
    )

    descriptor = attribute(compiled, "observation", "kinds")
    assert descriptor["multi_valued"] is True and descriptor["options"] == ["b", "A"]
    assert custom.normalize_template(compiled.template) == compiled.template


@pytest.mark.parametrize(
    ("subset", "types", "path"),
    [
        ({"field": "domain", "values": ["a"]}, {"t": {"attributes": {"domain": {"type": "string"}}}}, "/concept_types/t/attributes/domain"),
        ({"field": "domain", "values": ["a"]}, {"t": {"attributes": {"domain": {"type": "integer", "multiple": True}}}}, "/concept_types/t/attributes/domain"),
        ({"field": "ghost", "values": ["a"]}, {"t": {}}, "/graph_subset/field"),
        ({"field": "domain", "values": ["a", " A "]}, {"t": {"attributes": {"domain": {"type": "string", "multiple": True}}}}, "/graph_subset/values/1"),
        ({"field": "domain", "values": []}, {"t": {"attributes": {"domain": {"type": "string", "multiple": True}}}}, "/graph_subset/values"),
        (
            {"field": "domain", "values": ["a"]},
            {"t": {"attributes": {"domain": {"type": "string", "multiple": True, "options": ["a"]}}}},
            "/concept_types/t/attributes/domain/options",
        ),
        (
            {"field": "domain", "values": ["a"]},
            {"t": {"attributes": {"domain": {"type": "string", "multiple": True}}, "form_attributes": ["domain"]}},
            "/concept_types/t/form_attributes",
        ),
    ],
)
def test_subset_field_must_use_the_domain_tag_control(subset: dict[str, Any], types: dict[str, Any], path: str) -> None:
    assert path in [issue["path"] for issue in issues_of({**template(**types), "graph_subset": subset})]


def test_reserved_labels_cover_every_shared_schema_label() -> None:
    shared = [
        path
        for directory in ("common", "generic-arrow")
        for path in (schema_provisioning.WORKSPACE_ROOT / "schema" / "graph" / directory).glob("*.yaml")
    ]
    labels = {match for path in shared for match in re.findall(r"^  ([a-z_]+):", path.read_text(), re.M)}

    assert labels
    assert {label for label in labels if not label.startswith("activity_")} <= custom._SHARED_LABELS


# ── compilation, isolation, restart ──────────────────────────────


def test_one_label_with_different_scalar_types_lives_in_isolated_packages() -> None:
    integer = custom.compile_template(template(observation={"attributes": {"amount": {"type": "integer"}}}))
    text = custom.compile_template(template(observation={"attributes": {"amount": {"type": "string", "multiple": True}}}))

    assert integer.schema_name != text.schema_name
    assert integer.schema.package is not text.schema.package
    assert integer.schema.package.Observation is not text.schema.package.Observation
    assert attribute(integer, "observation", "amount")["value_type"] == "integer"
    assert attribute(text, "observation", "amount")["value_type"] == "string"
    assert attribute(text, "observation", "amount")["multi_valued"] is True
    observation = integer.schema.concept_class("observation")
    assert integer.schema.fields(observation)["amount"].value_type == "integer"
    assert text.schema.fields(text.schema.concept_class("observation"))["amount"].multi_valued is True
    # Separate journals: each workspace names its own migration app-label and chain.
    manifests = {item.schema_name: (item.workspace() / "typebridge.yaml").read_text() for item in (integer, text)}
    for name, manifest in manifests.items():
        assert f"app-label: {name}" in manifest and f"managed-scope: {name}" in manifest
    assert integer.workspace() != text.workspace()


def test_template_maps_to_editor_metadata_and_one_arrow() -> None:
    compiled = custom.compile_template(FIELD_RESEARCH)
    payload = compiled.schema.to_payload()
    observation, site, untyped = payload["concept_types"]

    assert [item["type_name"] for item in payload["concept_types"]] == ["observation", "survey_site", "unidentified_flying_concept"]
    assert observation["display"] == {"icon": "", "color": "#496D89", "bg_color": "#E9EDF1"}
    assert site["display"] == {"icon": "", "color": "#607D8B", "bg_color": "#ECEFF1"}
    assert observation["form_attributes"] == ["source_reference", "observed_count", "keywords", "review_status", "verified"]
    assert "form_attributes" not in site and "subtitle_attributes" not in site and "needed_attributes" not in site
    assert observation["subtitle_attributes"] == ["observed_count", "review_status"]
    assert observation["needed_attributes"] == ["source_reference", "domain"]
    assert observation["wiki_template"] == "## What was observed?\n\n## Evidence\n"
    assert attribute(compiled, "observation", "review_status")["options"] == ["draft", "reviewed"]
    assert attribute(compiled, "observation", "observed_count")["label"] == "Observed count"
    assert attribute(compiled, "survey_site", "domain")["label"] == "Domain"
    assert [(item["type_name"], item["roles"]) for item in payload["arrow_types"]] == [("research_link", ["source", "target"])]
    assert untyped["attributes"] == []
    assert payload["graph_subset_field"] == "domain"
    assert compiled.schema.default_graph_subset_values == ("air", "Water")
    assert all(not item["required"] for item in observation["attributes"])
    assert compiled.schema.default_arrow_class is compiled.schema.arrow_class("research_link")


def test_default_arrow_uses_the_shared_generic_arrow_definition() -> None:
    compiled = custom.compile_template(template())
    directory = compiled.workspace() / "schema" / "graph"

    assert compiled.schema.arrow_labels == ("generic_arrow",)
    assert (directory / "generic-arrow" / "generic_arrow.yaml").read_bytes() == (
        schema_provisioning.WORKSPACE_ROOT / "schema" / "graph" / "generic-arrow" / "generic_arrow.yaml"
    ).read_bytes()
    assert "relations:" not in (directory / "custom" / "custom.yaml").read_text()


def test_restart_rebuilds_the_same_workspace_and_cache_serves_repeat_compiles(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    first = custom.compile_template(FIELD_RESEARCH)
    assert custom.compile_template(FIELD_RESEARCH) is first
    before = (first.workspace() / "definition.json").read_bytes()
    persisted = (first.template_json, first.platform_revision)

    # A restart empties the process caches; a restore may also lose the artifacts.
    monkeypatch.setattr(custom, "_compiled", {})
    monkeypatch.setattr(custom, "_verified", set())
    shutil.rmtree(first.workspace())
    restored = custom.compile_persisted(*persisted)

    assert restored is not first
    assert (restored.schema_name, restored.platform_revision) == (first.schema_name, first.platform_revision)
    assert (restored.workspace() / "definition.json").read_bytes() == before  # byte-identical chain and bindings
    assert restored.schema.to_payload() == first.schema.to_payload()


def test_repeat_compile_reuses_installed_files_and_tampered_workspace_is_rebuilt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    first = custom.compile_template(template())
    built: list[Path] = []
    real = custom._toolchain
    monkeypatch.setattr(custom, "_toolchain", lambda directory, *args: built.append(directory) or real(directory, *args))
    monkeypatch.setattr(custom, "_compiled", {})
    monkeypatch.setattr(custom, "_verified", set())

    custom.compile_template(template())
    assert built == []  # installed and intact: nothing is regenerated

    migration = next((first.workspace() / "migrations" / "v2").glob("*.typeql"))
    migration.write_text(migration.read_text() + "\n# tampered\n")
    monkeypatch.setattr(custom, "_verified", set())
    monkeypatch.setattr(custom, "_compiled", {})
    custom.compile_template(template())

    assert built  # a changed artifact is never trusted
    assert "tampered" not in migration.read_text()


def test_pinned_platform_revision_is_never_silently_upgraded(monkeypatch: pytest.MonkeyPatch) -> None:
    old = custom.compile_template(template())
    stale = old.platform_revision
    monkeypatch.setattr(custom, "current_platform_revision", lambda: "sha256:" + "f" * 64)
    monkeypatch.setattr(custom, "_compiled", {})

    # The installed older revision keeps loading as the same schema ...
    again = custom.compile_template(template(), stale)
    assert again.schema_name == old.schema_name

    # ... but a revision nobody installed is refused rather than rebuilt against the new head.
    with pytest.raises(custom.CustomSchemaUnavailableError):
        custom.compile_template(template(other={}), stale)
    with pytest.raises(custom.CustomSchemaError):
        custom.compile_template(template(), "latest")


def test_stored_template_must_already_be_normalized() -> None:
    compiled = custom.compile_template(template())
    loose = copy.deepcopy(compiled.template)
    loose["concept_types"]["observation"]["attributes"]["amount"]["multiple"] = False

    with pytest.raises(custom.CustomSchemaError, match="normalized"):
        custom.compile_persisted(custom.canonical_json(loose), compiled.platform_revision)
    with pytest.raises(custom.CustomSchemaError):
        custom.compile_persisted("{not json", compiled.platform_revision)


def test_toolchain_rejection_of_a_valid_looking_template_is_an_author_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def reject(directory: Path, *args: str) -> str:
        error = schema_provisioning.SchemaProvisioningError("failed")
        error.output = "error: invalid_contract [x] in <workspace>"
        raise error

    monkeypatch.setattr(schema_provisioning, "run_offline", lambda directory, manifest, *args: reject(directory, *args))

    with pytest.raises(custom.CustomSchemaError) as failure:
        custom.compile_template(template())
    assert failure.value.issues[0]["code"] == "unsupported_schema"
    assert list(custom.workspace_root().glob("custom_*")) == []  # no partial workspace left behind

    monkeypatch.setattr(
        schema_provisioning,
        "run_offline",
        lambda *_: (_ for _ in ()).throw(schema_provisioning.SchemaProvisioningError("typedb unreachable")),
    )
    with pytest.raises(custom.CustomSchemaBuildError):
        custom.compile_template(template())


# ── resolution is explicit, never a side effect of compiling ─────


def test_compiling_does_not_publish_a_schema_by_name() -> None:
    compiled = custom.compile_template(template())

    assert schemas.get_graph_schema(compiled.schema_name) is None
    with pytest.raises(ValueError, match="Unknown schema"):
        schemas.require_graph_schema(compiled.schema_name)
    assert compiled.schema_name not in {item["schema_name"] for item in schemas.list_schema_catalog()}

    schema = custom.activate_custom_schema(compiled)
    assert schemas.get_graph_schema(compiled.schema_name.upper()) is schema
    assert schemas.get_builtin_graph_schema(compiled.schema_name) is None

    custom.deactivate_custom_schema(compiled.schema_name)
    assert schemas.get_graph_schema(compiled.schema_name) is None


def test_loader_resolves_only_the_names_it_vouches_for_and_checks_the_stored_definition() -> None:
    compiled = custom.compile_template(template())
    other = custom.compile_template(template(other={}))
    calls: list[str] = []

    def loader(name: str) -> tuple[str, str] | None:
        calls.append(name)
        return {
            compiled.schema_name: (compiled.template_json, compiled.platform_revision),
            "custom_" + "0" * 32: (other.template_json, other.platform_revision),  # row/definition mismatch
        }.get(name)

    custom.set_custom_schema_loader(loader)

    assert schemas.get_graph_schema(compiled.schema_name) is compiled.schema
    assert schemas.get_graph_schema(compiled.schema_name) is compiled.schema
    assert calls == [compiled.schema_name]  # activated after the first vouch
    assert schemas.get_graph_schema(other.schema_name) is None  # not ready: the loader does not know it
    assert schemas.get_graph_schema("custom_" + "0" * 32) is None  # stored definition is another schema
    assert schemas.get_graph_schema("music") is schemas.GRAPH_SCHEMAS["music"]


def test_builtin_schemas_are_unchanged_by_custom_support() -> None:
    assert [item["schema_name"] for item in schemas.list_schema_catalog()] == ["music", "culinary", "demand"]
    assert schemas.get_graph_schema("custom_" + "a" * 32) is None
    problem = next(item for item in schemas.require_graph_schema("demand").to_payload()["concept_types"] if item["type_name"] == "problem")
    assert next(item for item in problem["attributes"] if item["name"] == "domain")["label"] == "Domain"


# ── provisioning ─────────────────────────────────────────────────


def test_provision_applies_then_verifies_the_isolated_workspace(monkeypatch: pytest.MonkeyPatch) -> None:
    compiled = custom.compile_template(template())
    monkeypatch.setattr(schema_provisioning, "_applied", set())
    calls: list[tuple[list[str], str]] = []

    def run(command: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
        manifest = Path(command[2])
        assert manifest.parent == compiled.workspace() and kwargs["cwd"] == compiled.workspace()
        text = manifest.read_text()
        calls.append((command[3:], text))
        return subprocess.CompletedProcess(command, 0, stdout="", stderr="")

    monkeypatch.setattr(schema_provisioning.subprocess, "run", run)
    compiled.provision("kb-fresh")
    compiled.provision("kb-fresh")

    assert [command[:2] for command, _ in calls] == [["migration", "apply"], ["migration", "verify"], ["migration", "verify"]]
    for command, text in calls:
        assert command[-2:] == ["--environment", "runtime"]
        assert "database: kb-fresh" in text and f"managed-scope: {compiled.schema_name}" in text
    assert list(compiled.workspace().glob(".runtime-*")) == []
    with pytest.raises(ValueError, match="journal"):
        compiled.provision("kb-fresh__tbv2_journal")


def test_apply_schema_requires_an_activated_custom_schema(monkeypatch: pytest.MonkeyPatch) -> None:
    compiled = custom.compile_template(template())
    monkeypatch.setattr(schema_provisioning, "_applied", set())
    monkeypatch.setattr(
        schema_provisioning.subprocess,
        "run",
        lambda command, **_: subprocess.CompletedProcess(command, 0, stdout="", stderr=""),
    )

    with pytest.raises(ValueError, match="Unknown schema"):
        schema_provisioning.apply_schema(compiled.schema_name, "kb-x")
    custom.activate_custom_schema(compiled)
    schema_provisioning.apply_schema(compiled.schema_name, "kb-x")
    with pytest.raises(ValueError, match="Unknown TypeBridge workspace"):
        schema_provisioning.apply_schema("nonsense", "kb-x")


def test_connected_commands_inherit_an_optional_lock_descriptor(monkeypatch: pytest.MonkeyPatch) -> None:
    compiled = custom.compile_template(template())
    custom.activate_custom_schema(compiled)
    monkeypatch.setattr(schema_provisioning, "_applied", set())
    seen: list[tuple[str, tuple[int, ...] | None]] = []

    def run(command: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
        seen.append((command[4], kwargs.get("pass_fds")))
        return subprocess.CompletedProcess(command, 0, stdout="", stderr="")

    monkeypatch.setattr(schema_provisioning.subprocess, "run", run)

    schema_provisioning.apply_schema("music", "kb-a", lock_fd=7)
    schema_provisioning.verify_schema("music", "kb-a", lock_fd=7)
    compiled.provision("kb-b", lock_fd=9)
    schema_provisioning.verify_schema(compiled.schema_name, "kb-b", lock_fd=9)
    schema_provisioning.apply_schema("registry", "kb-c")
    schema_provisioning.verify_schema("registry", "kb-c")

    assert seen == [
        ("apply", (7,)), ("verify", (7,)), ("apply", (9,)), ("verify", (9,)), ("verify", (9,)),
        ("apply", None), ("verify", None),
    ]
    with pytest.raises(ValueError, match="Unknown TypeBridge workspace"):
        schema_provisioning.verify_schema("nonsense", "kb-a")


@pytest.mark.integration
def test_two_revisions_with_one_label_write_and_read_in_one_process() -> None:
    """Needs TypeDB 3.12.x with the usual backend connection settings."""

    from app.services.graph_service import GraphService
    from app.services.typedb import typedb_service

    typed = {
        "integer": template(observation={"attributes": {"amount": {"type": "integer"}, "flags": {"type": "boolean", "multiple": True}}}),
        "string": template(observation={"attributes": {"amount": {"type": "string"}}}),
    }
    stored_values = {"integer": 0, "string": "zero"}
    databases: dict[str, str] = {}
    try:
        for kind, value in typed.items():
            compiled = custom.compile_template(value)
            custom.activate_custom_schema(compiled)
            databases[kind] = f"test_custom_{kind}_{uuid.uuid4().hex}"
            compiled.provision(databases[kind])
        for kind, db_name in databases.items():
            schema_name = custom.compile_template(typed[kind]).schema_name
            attributes = {"amount": stored_values[kind], **({"flags": [False, True]} if kind == "integer" else {})}
            with typedb_service.open_database(db_name) as db:
                service = GraphService(db, schema_name, kb_id=f"kb-{kind}")
                checkpoint = service.get_snapshot()["checkpoint"]
                service.apply_delta(
                    {
                        "format_version": 1, "kb_id": checkpoint["kb_id"], "data_epoch": checkpoint["data_epoch"],
                        "sequence": 1, "batch_id": f"batch-{kind}",
                        "concepts": [{
                            "concept_uuid": "c1", "type_name": "observation", "label": "One", "description": "",
                            "position_x": 0, "position_y": 0, "wiki_content": "", "attributes": attributes,
                        }],
                        "arrows": [], "wikis": [], "deleted_concepts": [], "deleted_arrows": [],
                    }
                )
        for kind, db_name in databases.items():
            schema_name = custom.compile_template(typed[kind]).schema_name
            with typedb_service.open_database(db_name) as db:
                (concept,) = GraphService(db, schema_name, kb_id=f"kb-{kind}").get_snapshot()["concepts"]
            assert concept["amount"] == stored_values[kind] and type(concept["amount"]) is type(stored_values[kind])
            if kind == "integer":
                assert sorted(concept["flags"]) == [False, True]
    finally:
        for db_name in databases.values():
            if typedb_service.database_exists(db_name):
                typedb_service.drop_database(db_name)
