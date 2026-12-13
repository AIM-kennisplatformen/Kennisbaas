from __future__ import annotations

import copy
import dataclasses
import json
from contextlib import contextmanager
from types import SimpleNamespace
from typing import Any

import pytest

from app.models.schemas import GRAPH_SCHEMAS
from app.services import graph_subset as graph_subset_module
from app.services.graph_subset import GraphSubsetService
from app.services.kb_schema_catalogue import (
    SchemaCatalogueError,
    builtin_revision,
    builtin_source,
    catalogue,
    catalogue_difference,
    check_catalogue,
    normalize_catalogue,
    resolve_builtin,
    revision_from_authority,
)

SCHEMAS = list(GRAPH_SCHEMAS.values())
ALL_SCHEMAS = pytest.mark.parametrize("schema", SCHEMAS, ids=[item.schema_name for item in SCHEMAS])

FIELD_KEYS = {"type", "required", "persisted_required", "multiple", "label", "options"}
TYPE_KEYS = {
    "extends",
    "roles",
    "display",
    "attributes",
    "attribute_order",
    "form_attributes",
    "subtitle_attributes",
    "needed_to_finish",
    "wiki_template",
}
TOP_KEYS = {"base_concept_attributes", "concept_types", "arrow_types", "subset_field"}


def _json(value: Any) -> Any:
    return json.loads(json.dumps(value))


# ── Catalogue contract ───────────────────────────────────────────


@ALL_SCHEMAS
def test_catalogue_covers_every_type_and_field_in_a_closed_shape(schema) -> None:
    result = catalogue(schema)
    payload = schema.to_payload()

    assert set(result) <= TOP_KEYS
    assert list(result["concept_types"]) == [item["type_name"] for item in payload["concept_types"]]
    assert list(result["arrow_types"]) == [item["type_name"] for item in payload["arrow_types"]]
    assert list(result["base_concept_attributes"]) == [
        item["name"] for item in payload["base_attributes"]
    ]
    assert ("subset_field" in result) == (schema.graph_subset_field is not None)
    for section in ("concept_types", "arrow_types"):
        for type_name, entry in result[section].items():
            assert set(entry) <= TYPE_KEYS, (type_name, set(entry) - TYPE_KEYS)
            assert list(entry["attributes"]) == entry["attribute_order"]
            for name, descriptor in entry["attributes"].items():
                assert {"type", "required"} <= set(descriptor)
                assert set(descriptor) <= FIELD_KEYS, (type_name, name)
    for descriptor in result["base_concept_attributes"].values():
        assert set(descriptor) <= FIELD_KEYS


def _keys(value: Any) -> set[str]:
    if isinstance(value, dict):
        return {str(key) for key in value} | {key for item in value.values() for key in _keys(item)}
    if isinstance(value, list):
        return {key for item in value for key in _keys(item)}
    return set()


@ALL_SCHEMAS
def test_catalogue_carries_no_icons_backgrounds_or_team_data(schema) -> None:
    result = catalogue(schema)

    assert not _keys(result) & {"icon", "bg_color", "graph_subset", "assigned_values", "team_id"}
    for entry in result["concept_types"].values():
        assert set(entry["display"]) == {"color"}
        assert entry["extends"] == "concept"


@ALL_SCHEMAS
def test_catalogue_is_json_serializable_and_independent_per_call(schema) -> None:
    first = catalogue(schema)
    assert _json(first) == first
    first["concept_types"].clear()
    assert catalogue(schema)["concept_types"]


@ALL_SCHEMAS
def test_catalogue_preserves_editor_metadata_from_the_schema(schema) -> None:
    result = catalogue(schema)

    for type_name, meta in schema.concept_meta.items():
        entry = result["concept_types"][type_name]
        assert entry["attribute_order"] == list(meta.attribute_order)
        assert entry["display"] == {"color": meta.display.color}
        assert entry.get("form_attributes") == (
            None if meta.form_attributes is None else list(meta.form_attributes)
        )
        assert entry.get("subtitle_attributes") == (
            None if meta.subtitle_attributes is None else list(meta.subtitle_attributes)
        )
        assert entry.get("needed_to_finish", []) == list(meta.needed_attributes)
        assert entry.get("wiki_template", "") == meta.wiki_template
        for name, options in meta.options.items():
            assert entry["attributes"][name]["options"] == list(options)
    for type_name, needed in schema.arrow_needed_attributes.items():
        assert result["arrow_types"][type_name]["needed_to_finish"] == list(needed)
    for entry in result["arrow_types"].values():
        assert entry["roles"] == ["source", "target"]
        assert "extends" not in entry


def test_demand_keeps_storage_requirement_separate_and_the_subset_field() -> None:
    result = catalogue(GRAPH_SCHEMAS["demand"])
    arrow = result["arrow_types"]["demand_arrow"]

    assert result["subset_field"] == "domain"
    assert arrow["attributes"]["code"] == {"type": "string", "required": False}
    assert arrow["needed_to_finish"] == ["code"]
    assert arrow["attributes"]["description"] == {
        "type": "string",
        "required": False,
        "persisted_required": True,
    }
    problem = result["concept_types"]["problem"]
    assert problem["attributes"]["domain"] == {
        "type": "string",
        "required": False,
        "multiple": True,
        "label": "Domain",
    }
    assert problem["form_attributes"] == ["code"]
    assert problem["wiki_template"].startswith("## Problem Story")
    assert problem["needed_to_finish"] == ["code", "domain"]


def test_music_options_subtitles_and_no_subset_field() -> None:
    result = catalogue(GRAPH_SCHEMAS["music"])

    assert "subset_field" not in result
    assert result["concept_types"]["band"]["attributes"]["band_status"]["options"] == [
        "active",
        "disbanded",
        "on hiatus",
    ]
    assert result["concept_types"]["song"]["subtitle_attributes"] == ["release_year", "album"]
    assert "subtitle_attributes" not in result["concept_types"]["band"]
    assert result["base_concept_attributes"]["concept_uuid"]["label"] == "UUID"


def _with_meta(schema, type_name: str, **changes: Any):
    meta = dataclasses.replace(schema.concept_meta[type_name], **changes)
    return dataclasses.replace(schema, concept_meta={**schema.concept_meta, type_name: meta})


def test_absent_and_explicitly_empty_form_attributes_differ() -> None:
    music = GRAPH_SCHEMAS["music"]
    absent = catalogue(_with_meta(music, "genre", form_attributes=None))
    empty = catalogue(_with_meta(music, "genre", form_attributes=()))

    assert "form_attributes" not in absent["concept_types"]["genre"]
    assert empty["concept_types"]["genre"]["form_attributes"] == []
    assert catalogue_difference(absent, empty) == ("/concept_types/genre/form_attributes", "unexpected")


def test_custom_schema_shares_the_projection_but_is_not_builtin() -> None:
    music = GRAPH_SCHEMAS["music"]
    custom = dataclasses.replace(
        _with_meta(music, "genre", wiki_template="## Genre", needed_attributes=()),
        schema_name="custom_music",
    )

    result = catalogue(custom)

    assert result["concept_types"]["genre"]["wiki_template"] == "## Genre"
    assert "needed_to_finish" not in result["concept_types"]["genre"]
    with pytest.raises(SchemaCatalogueError) as error:
        builtin_source(custom)
    assert error.value.code == "not_builtin"


# ── Normalization and comparison ─────────────────────────────────


@ALL_SCHEMAS
def test_catalogue_survives_a_serialization_round_trip(schema) -> None:
    check_catalogue(schema, _json(catalogue(schema)))
    assert normalize_catalogue(_json(catalogue(schema))) == catalogue(schema)


def test_default_valued_optional_keys_normalize_away() -> None:
    schema = GRAPH_SCHEMAS["demand"]
    supplied = copy.deepcopy(catalogue(schema))
    problem = supplied["concept_types"]["problem"]
    problem["attributes"]["code"]["multiple"] = False
    problem["attributes"]["code"]["persisted_required"] = False
    supplied["concept_types"]["unidentified_flying_concept"]["needed_to_finish"] = []
    supplied["concept_types"]["unidentified_flying_concept"]["wiki_template"] = ""

    check_catalogue(schema, supplied)


def test_map_order_is_irrelevant_but_list_order_is_not() -> None:
    schema = GRAPH_SCHEMAS["music"]
    supplied = catalogue(schema)
    supplied["concept_types"] = dict(reversed(list(supplied["concept_types"].items())))
    check_catalogue(schema, supplied)

    supplied["concept_types"]["band"]["attribute_order"].reverse()
    with pytest.raises(SchemaCatalogueError) as error:
        check_catalogue(schema, supplied)
    assert error.value.code == "catalogue_mismatch"
    assert error.value.path == "/concept_types/band/attribute_order/0"


@pytest.mark.parametrize(
    ("mutate", "path"),
    [
        (lambda c: c["concept_types"]["band"].update(display={"color": "#000000"}), "/concept_types/band/display/color"),
        (lambda c: c["concept_types"]["band"]["attributes"].pop("origin"), "/concept_types/band/attributes/origin"),
        (lambda c: c["concept_types"]["band"].update(icon="🎸"), "/concept_types/band/icon"),
        (lambda c: c["arrow_types"]["generic_arrow"].update(roles=["target", "source"]), "/arrow_types/generic_arrow/roles/0"),
        (lambda c: c.update(subset_field="domain"), "/subset_field"),
        (lambda c: c["concept_types"]["band"]["attributes"]["members_count"].update(required=1), "/concept_types/band/attributes/members_count/required"),
        (lambda c: c["concept_types"]["band"]["attributes"]["members_count"].update(multiple=0), "/concept_types/band/attributes/members_count/multiple"),
        (lambda c: c["concept_types"]["band"].update(form_attributes=[]), "/concept_types/band/form_attributes"),
    ],
)
def test_mismatched_catalogue_is_rejected_with_a_path(mutate, path) -> None:
    supplied = catalogue(GRAPH_SCHEMAS["music"])
    mutate(supplied)

    with pytest.raises(SchemaCatalogueError) as error:
        check_catalogue(GRAPH_SCHEMAS["music"], supplied)

    assert error.value.code == "catalogue_mismatch"
    assert error.value.path.startswith(path)


@pytest.mark.parametrize("value", [None, [], "catalogue", 3])
def test_non_mapping_catalogue_is_invalid(value) -> None:
    with pytest.raises(SchemaCatalogueError) as error:
        check_catalogue(GRAPH_SCHEMAS["music"], value)
    assert error.value.code == "invalid_catalogue"


def test_malformed_sections_are_mismatches_not_crashes() -> None:
    supplied = catalogue(GRAPH_SCHEMAS["music"])
    supplied["concept_types"] = ["musician"]

    with pytest.raises(SchemaCatalogueError) as error:
        check_catalogue(GRAPH_SCHEMAS["music"], supplied)
    assert error.value.code == "catalogue_mismatch"


# ── Built-in pins ────────────────────────────────────────────────


@ALL_SCHEMAS
def test_every_shipped_schema_round_trips_through_its_pin(schema) -> None:
    source = builtin_source(schema)

    assert source == {"kind": "builtin", "name": schema.schema_name, "revision": builtin_revision(schema)}
    assert source["revision"].startswith("sha256:") and len(source["revision"]) == 71
    assert resolve_builtin(_json(source)) is schema


def test_revisions_are_distinct_per_schema_and_independent_of_human_keys() -> None:
    revisions = {name: builtin_revision(schema) for name, schema in GRAPH_SCHEMAS.items()}
    assert len(set(revisions.values())) == len(revisions)

    renamed = dataclasses.replace(GRAPH_SCHEMAS["music"], schema_name="other", label="Other")
    assert builtin_revision(renamed) == revisions["music"]
    reordered = dataclasses.replace(
        GRAPH_SCHEMAS["music"], concept_meta=dict(reversed(list(GRAPH_SCHEMAS["music"].concept_meta.items())))
    )
    assert builtin_revision(reordered) == revisions["music"]


def test_revision_pins_editor_metadata_and_subset_defaults() -> None:
    music, demand = GRAPH_SCHEMAS["music"], GRAPH_SCHEMAS["demand"]
    band = music.concept_meta["band"]
    changed = [
        _with_meta(music, "band", display=dataclasses.replace(band.display, color="#111111")),
        _with_meta(music, "band", form_attributes=tuple(reversed(band.form_attributes or ()))),
        _with_meta(music, "band", form_attributes=()),
        _with_meta(music, "band", subtitle_attributes=("origin",)),
        _with_meta(music, "band", needed_attributes=("origin",)),
        _with_meta(music, "band", wiki_template="## Band"),
        _with_meta(music, "band", options={"band_status": ("active",)}),
        _with_meta(music, "band", attribute_order=tuple(reversed(band.attribute_order))),
    ]
    revisions = {builtin_revision(item) for item in changed}
    assert builtin_revision(music) not in revisions and len(revisions) == len(changed)

    defaults = demand.default_graph_subset_values
    for variant in (defaults[::-1], defaults[:-1], (*defaults, "Extra"), ()):
        edited = dataclasses.replace(demand, default_graph_subset_values=variant)
        assert builtin_revision(edited) != builtin_revision(demand)


def _authority(digest: str = "a") -> str:
    return json.dumps(
        {
            "authority_fingerprint": {"digest": digest * 64},
            "content": {"declared_identity": {"digest": "b" * 64}},
        }
    )


def _fingerprint(digest: str) -> str:
    return json.dumps({"digest": digest * 64})


def _history(*manifests: str, fingerprint: str = "e") -> str:
    return json.dumps(
        {
            "fingerprint": {"digest": fingerprint * 64},
            "content": {"entries": [{"manifest_digest": item * 64} for item in manifests]},
        }
    )


def test_revision_binds_authority_projection_semantics_and_migrations() -> None:
    metadata = {"catalogue": {}, "subset_defaults": []}
    base = (_authority(), _fingerprint("c"), _fingerprint("d"), _history("1", "2"), metadata)
    revision = revision_from_authority(*base)

    assert revision_from_authority(*base) == revision
    assert revision_from_authority(
        _authority().encode(), *base[1:3], _history("1", "2").encode(), metadata
    ) == revision
    variants = [
        (_authority("f"), *base[1:]),
        (base[0], _fingerprint("f"), *base[2:]),
        (*base[:2], _fingerprint("f"), *base[3:]),
        (*base[:3], _history("1", "2", "3"), metadata),
        (*base[:3], _history("2", "1"), metadata),
        (*base[:3], _history("1", "2", fingerprint="f"), metadata),
        (*base[:4], {**metadata, "subset_defaults": ["A"]}),
    ]
    assert len({revision, *(revision_from_authority(*item) for item in variants)}) == len(variants) + 1


@pytest.mark.parametrize(
    ("source", "code", "path"),
    [
        (None, "invalid_source", ""),
        ({"kind": "template", "name": "music", "revision": "x"}, "invalid_source", "/kind"),
        ({"kind": "builtin", "name": "music"}, "invalid_source", "/revision"),
        ({"kind": "builtin", "revision": "sha256:" + "0" * 64}, "invalid_source", "/name"),
        ({"kind": "builtin", "name": "music", "revision": "latest"}, "invalid_source", "/revision"),
        ({"kind": "builtin", "name": "music", "revision": "sha256:" + "0" * 64, "extra": 1}, "invalid_source", "/extra"),
        ({"kind": "builtin", "name": "nothing", "revision": "sha256:" + "0" * 64}, "unknown_builtin", "/name"),
        ({"kind": "builtin", "name": "Music", "revision": "sha256:" + "0" * 64}, "unknown_builtin", "/name"),
        ({"kind": "builtin", "name": "music", "revision": "sha256:" + "0" * 64}, "revision_mismatch", "/revision"),
    ],
)
def test_unknown_or_mismatched_pins_never_resolve(source, code, path) -> None:
    with pytest.raises(SchemaCatalogueError) as error:
        resolve_builtin(source)
    assert (error.value.code, error.value.path) == (code, path)


def test_a_pin_names_its_own_schema_not_another_installed_one() -> None:
    source = builtin_source(GRAPH_SCHEMAS["music"])
    source["name"] = "culinary"

    with pytest.raises(SchemaCatalogueError) as error:
        resolve_builtin(source)
    assert error.value.code == "revision_mismatch"


# ── Subset vocabulary initialization ─────────────────────────────


class _FakeSubsets:
    """GraphSubsetService with its registry access replaced by recorders."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch, *, initialized: bool, existing: list[Any]) -> None:
        self.kb = SimpleNamespace(
            schema_name=SimpleNamespace(value="demand"),
            subset_initialized=SimpleNamespace(value=True) if initialized else None,
        )
        self.catalog = existing
        self.events: list[tuple[str, Any]] = []
        self.service = GraphSubsetService()
        service = self.service
        monkeypatch.setattr(service, "ensure_registry", lambda: None)
        monkeypatch.setattr(service, "_open", contextmanager(lambda: (yield object())))
        monkeypatch.setattr(service, "_get_kb", lambda db, kb_id: self.kb)
        monkeypatch.setattr(service, "_catalog_entities", lambda db, kb: list(self.catalog))
        monkeypatch.setattr(
            service, "_add_values", lambda db, kb, field, values: self._add(field, values)
        )
        monkeypatch.setattr(
            service,
            "_set_catalog",
            lambda db, kb, field, values: self.events.append(("set", (field, list(values)))),
        )
        monkeypatch.setattr(service, "_mark_initialized", lambda db, kb: self._mark())
        monkeypatch.setattr(
            graph_subset_module.GraphSubsetService,
            "_initialized",
            staticmethod(lambda kb: kb.subset_initialized is not None),
        )

    def _add(self, field: str | None, values: Any) -> list[Any]:
        self.events.append(("add", (field, list(values))))
        return [SimpleNamespace(value=item) for item in values]

    def _mark(self) -> None:
        self.events.append(("mark", None))
        self.kb.subset_initialized = SimpleNamespace(value=True)


def test_explicit_empty_vocabulary_is_persisted_and_never_reseeded(monkeypatch) -> None:
    fake = _FakeSubsets(monkeypatch, initialized=False, existing=[])

    fake.service.initialize_vocabulary("kb", [])
    fake.service.initialize_defaults("kb", assign_existing_teams=False)
    fake.service.initialize_vocabulary("kb", None)

    assert fake.events == [("set", ("domain", [])), ("mark", None)]


def test_vocabulary_initialization_defaults_override_and_idempotent_retry(monkeypatch) -> None:
    defaults = list(GRAPH_SCHEMAS["demand"].default_graph_subset_values)
    fake = _FakeSubsets(monkeypatch, initialized=False, existing=[])
    fake.service.initialize_vocabulary("kb", None)
    assert fake.events == [("set", ("domain", defaults)), ("mark", None)]

    fake = _FakeSubsets(monkeypatch, initialized=False, existing=[])
    fake.service.initialize_vocabulary("kb", [" Alpha ", "alpha", "", "Beta"])
    assert fake.events == [("set", ("domain", ["Alpha", "Beta"])), ("mark", None)]

    fake.service.initialize_vocabulary("kb", ["Other"])
    assert fake.events == [("set", ("domain", ["Alpha", "Beta"])), ("mark", None)]


def test_legacy_uninitialized_empty_catalog_is_seeded_once_and_marked(monkeypatch) -> None:
    fake = _FakeSubsets(monkeypatch, initialized=False, existing=[])

    fake.service.initialize_defaults("kb")

    defaults = list(GRAPH_SCHEMAS["demand"].default_graph_subset_values)
    assert fake.events == [("add", ("domain", defaults)), ("mark", None)]
    fake.service.initialize_defaults("kb")
    assert [event for event, _ in fake.events] == ["add", "mark"]


def test_initialized_empty_catalog_is_not_reseeded_by_reads(monkeypatch) -> None:
    fake = _FakeSubsets(monkeypatch, initialized=True, existing=[])

    fake.service.initialize_defaults("kb", assign_existing_teams=False)

    assert fake.events == []


def test_read_team_context_reads_vocabulary_and_assignments_without_side_effects(monkeypatch) -> None:
    fake = _FakeSubsets(
        monkeypatch,
        initialized=False,
        existing=[SimpleNamespace(id="1", label="Zulu"), SimpleNamespace(id="2", label="alpha")],
    )
    service = fake.service
    monkeypatch.setattr(
        service, "_record",
        lambda value: graph_subset_module.SubsetValueRecord(value.id, value.label),
    )
    monkeypatch.setattr(service, "_field_name", lambda kb: "domain")
    monkeypatch.setattr(service, "_get_team", lambda db, team_id: SimpleNamespace(team_id=team_id))
    monkeypatch.setattr(
        graph_subset_module,
        "relations_with_players",
        lambda db, relation, **players: [
            SimpleNamespace(subset_value=SimpleNamespace(subset_label=SimpleNamespace(value="Zulu")))
        ],
    )
    monkeypatch.setattr(
        service, "initialize_defaults",
        lambda *args, **kwargs: pytest.fail("read_team_context must not initialize or grant"),
    )

    team = service.read_team_context("kb", "team-1")
    everyone = service.read_team_context("kb", None)

    assert [item.value for item in team.values] == ["alpha", "Zulu"]
    assert team.assigned_values == ("Zulu",)
    assert everyone.assigned_values == ("alpha", "Zulu")
    assert fake.events == []
