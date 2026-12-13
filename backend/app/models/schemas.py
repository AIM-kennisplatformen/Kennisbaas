"""Graph schema catalogue: generated TypeBridge packages plus app metadata.

Each graph schema (``music``, ``culinary``, ``demand``) is a Split-YAML
workspace under ``app/typebridge`` whose generated package supplies the model
classes. Everything TypeDB owns — types, fields, value types, cardinality,
inheritance — is read from the package's verified projection. This module adds
only what TypeDB does not know about: display metadata, form ordering,
"finished" rules, wiki templates, enum-like options and graph-subset defaults.

It is also the one place that pairs a schema name with its package: a
knowledgebase database must only ever be read or written through the package
of its own schema, because TypeBridge does not check that pairing itself.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from functools import cached_property
from types import ModuleType
from typing import Any

from app.typebridge.generated import (
    culinary_models,
    demand_models,
    music_models,
)

# Base fields every concept owns, in schema-API order.
BASE_CONCEPT_FIELDS = ("concept_uuid", "label", "description", "position_x", "position_y")
BASE_ATTRIBUTE_LABELS = {"concept_uuid": "UUID"}

# Attribute labels owned by the abstract Concept / Arrow types that never
# appear in a type's schema-API attribute list.
_CONCEPT_INTERNAL_FIELDS = frozenset(
    {
        "concept_uuid",
        "label_value",
        "description",
        "wiki_content",
        "position_x",
        "position_y",
        "is_unplaced",
        "created_at",
        "updated_at",
    }
)
_ARROW_INTERNAL_FIELDS = frozenset({"arrow_uuid", "created_at", "updated_at"})
_OPTIONAL_ARROW_API_FIELDS = frozenset({"description"})
# Arrow attributes in schema-API order; subtype attributes follow sorted.
_ARROW_BASE_ORDER = ("label_forward", "label_backward", "description", "flipped_direction")

# API field name -> TypeDB attribute label, for the two labels that are
# TypeQL keywords. Applies to every schema.
_API_TO_ATTRIBUTE = {"label": "label_value", "duration": "duration_value"}
_ATTRIBUTE_TO_API = {attribute: api for api, attribute in _API_TO_ATTRIBUTE.items()}

_VALUE_TYPES = {
    "string": "string",
    "long": "integer",
    "double": "double",
    "boolean": "boolean",
    "datetime": "datetime",
}


def api_field(attribute: str) -> str:
    """Public API/Y.js field name for a TypeDB attribute label."""

    return _ATTRIBUTE_TO_API.get(attribute, attribute)


def attribute_field(api_name: str) -> str:
    """Generated-model field (TypeDB attribute label) for an API field name."""

    return _API_TO_ATTRIBUTE.get(api_name, api_name)


def field_label(api_name: str) -> str:
    return BASE_ATTRIBUTE_LABELS.get(api_name, api_name.replace("_", " ").title())


def type_label(model_cls: type[Any]) -> str:
    """TypeDB type label of a generated model class."""

    return json.loads(model_cls.__type_id__)["label"]


@dataclass(frozen=True)
class DisplayMeta:
    icon: str
    color: str
    bg_color: str

    def to_dict(self) -> dict[str, str]:
        return {"icon": self.icon, "color": self.color, "bg_color": self.bg_color}


@dataclass(frozen=True)
class ConceptTypeMeta:
    display: DisplayMeta
    # Every domain attribute of the type, in schema-API order. TypeBridge
    # projections sort fields alphabetically, so the order the editor shows
    # lives here. Must name exactly the type's own owned attributes.
    attribute_order: tuple[str, ...] = ()
    # Attributes shown in the detail-panel form, in order.
    form_attributes: tuple[str, ...] | None = None
    # Attributes that must be filled for the node to count as "finished".
    needed_attributes: tuple[str, ...] = ()
    # Ordered node-card subtitle lines.
    subtitle_attributes: tuple[str, ...] | None = None
    # Markdown prefilled into a new node's wiki page.
    wiki_template: str = ""
    # Enum-like options offered by the editor (not enforced by TypeDB).
    options: dict[str, tuple[str, ...]] = field(default_factory=dict)
    # Per-field editor labels that differ from the derived title-case name.
    labels: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class FieldSpec:
    """One owned attribute of a generated model, as the service needs it."""

    name: str  # generated-model field / TypeDB attribute label
    wrapper: type[Any]  # generated attribute class
    value_type: str  # API value type
    required: bool
    multi_valued: bool


@dataclass(frozen=True)
class GraphSchema:
    schema_name: str
    label: str
    description: str
    package: ModuleType
    concept_meta: dict[str, ConceptTypeMeta]
    arrow_labels: tuple[str, ...]
    arrow_needed_attributes: dict[str, tuple[str, ...]] = field(default_factory=dict)
    graph_subset_field: str | None = None
    default_graph_subset_values: tuple[str, ...] = ()

    # ── model classes ────────────────────────────────────────────

    @property
    def concept_root(self) -> type[Any]:
        return self.package.Concept

    @property
    def arrow_root(self) -> type[Any]:
        return self.package.Arrow

    @cached_property
    def _classes_by_label(self) -> dict[str, type[Any]]:
        classes: dict[str, type[Any]] = {}
        for name in self.package.__all__:
            candidate = getattr(self.package, name)
            if isinstance(candidate, type) and getattr(candidate, "__model_form__", None) == "complete":
                type_id = json.loads(candidate.__type_id__)
                if type_id["kind"] in {"entity", "relation"}:
                    classes[type_id["label"]] = candidate
        return classes

    @cached_property
    def concept_classes(self) -> tuple[type[Any], ...]:
        return tuple(self._classes_by_label[label] for label in self.concept_meta)

    @cached_property
    def arrow_classes(self) -> tuple[type[Any], ...]:
        return tuple(self._classes_by_label[label] for label in self.arrow_labels)

    @property
    def default_arrow_class(self) -> type[Any]:
        return self.arrow_classes[0]

    @property
    def unidentified_concept_class(self) -> type[Any]:
        return self._classes_by_label["unidentified_flying_concept"]

    def concept_class(self, type_name: str) -> type[Any] | None:
        cls = self._classes_by_label.get(type_name)
        return cls if cls in self.concept_classes else None

    def arrow_class(self, type_name: str) -> type[Any] | None:
        cls = self._classes_by_label.get(type_name)
        return cls if cls in self.arrow_classes else None

    # ── fields ───────────────────────────────────────────────────

    def fields(self, model_cls: type[Any]) -> dict[str, FieldSpec]:
        return _fields(self.package, model_cls)

    @cached_property
    def concept_attribute_names(self) -> frozenset[str]:
        return frozenset(name for cls in self.concept_classes for name in self.fields(cls))

    @cached_property
    def arrow_attribute_names(self) -> frozenset[str]:
        return frozenset(name for cls in self.arrow_classes for name in self.fields(cls))

    # ── schema API payload ───────────────────────────────────────

    def to_payload(self) -> dict[str, Any]:
        concept_fields = self.fields(self.concept_root)
        return {
            "schema_name": self.schema_name,
            "graph_subset_field": self.graph_subset_field,
            "concept_types": [self._concept_payload(cls) for cls in self.concept_classes],
            "arrow_types": [self._arrow_payload(cls) for cls in self.arrow_classes],
            "base_attributes": [
                {
                    "name": name,
                    "value_type": concept_fields[attribute_field(name)].value_type,
                    "required": concept_fields[attribute_field(name)].required,
                    "label": field_label(name),
                }
                for name in BASE_CONCEPT_FIELDS
            ],
        }

    def _concept_payload(self, cls: type[Any]) -> dict[str, Any]:
        type_name = type_label(cls)
        meta = self.concept_meta[type_name]
        specs = {
            api_field(spec.name): spec
            for spec in self.fields(cls).values()
            if spec.name not in _CONCEPT_INTERNAL_FIELDS
        }
        if set(specs) != set(meta.attribute_order):
            raise ValueError(
                f"{self.schema_name}.{type_name}: attribute_order {sorted(meta.attribute_order)} "
                f"does not match the schema's attributes {sorted(specs)}"
            )
        attributes = []
        for name in meta.attribute_order:
            spec = specs[name]
            descriptor: dict[str, Any] = {
                "name": name,
                "value_type": spec.value_type,
                "required": spec.required,
                "multi_valued": spec.multi_valued,
                "label": meta.labels.get(name) or field_label(name),
            }
            if name in meta.options:
                descriptor["options"] = list(meta.options[name])
            attributes.append(descriptor)
        result: dict[str, Any] = {
            "type_name": type_name,
            "parent": "concept",
            "display": meta.display.to_dict(),
            "attributes": attributes,
        }
        if meta.form_attributes is not None:
            result["form_attributes"] = list(meta.form_attributes)
        if meta.needed_attributes:
            result["needed_attributes"] = list(meta.needed_attributes)
        if meta.subtitle_attributes is not None:
            result["subtitle_attributes"] = list(meta.subtitle_attributes)
        result["wiki_template"] = meta.wiki_template
        return result

    def _arrow_payload(self, cls: type[Any]) -> dict[str, Any]:
        type_name = type_label(cls)
        specs = {
            api_field(spec.name): spec
            for spec in self.fields(cls).values()
            if spec.name not in _ARROW_INTERNAL_FIELDS
        }
        order = [*_ARROW_BASE_ORDER, *sorted(set(specs) - set(_ARROW_BASE_ORDER))]
        attributes = [
            {
                "name": name,
                "value_type": specs[name].value_type,
                "required": False if name in _OPTIONAL_ARROW_API_FIELDS else specs[name].required,
                "persisted_required": specs[name].required,
                "multi_valued": specs[name].multi_valued,
            }
            for name in order
        ]
        result: dict[str, Any] = {
            "type_name": type_name,
            "roles": ["source", "target"],
            "attributes": attributes,
        }
        needed = self.arrow_needed_attributes.get(type_name)
        if needed:
            result["needed_attributes"] = list(needed)
        return result


_FIELD_CACHE: dict[type[Any], dict[str, FieldSpec]] = {}


def _fields(package: ModuleType, model_cls: type[Any]) -> dict[str, FieldSpec]:
    cached = _FIELD_CACHE.get(model_cls)
    if cached is not None:
        return cached
    specs: dict[str, FieldSpec] = {}
    for fact in model_cls.__projection__["complete_read"]["fields"]:
        name = fact["token"]["attribute"]
        wrapper = _attribute_class(package, name)
        multiplicity = fact["multiplicity"]
        specs[name] = FieldSpec(
            name=name,
            wrapper=wrapper,
            value_type=_VALUE_TYPES[wrapper.__projection__["declaration"]["value_type"]],
            required=bool(multiplicity["required"]),
            multi_valued=multiplicity["container"] != "scalar",
        )
    _FIELD_CACHE[model_cls] = specs
    return specs


def _attribute_class(package: ModuleType, attribute: str) -> type[Any]:
    candidate = getattr(package, "".join(part.title() for part in attribute.split("_")), None)
    if candidate is not None and json.loads(candidate.__type_id__) == {
        "kind": "attribute",
        "label": attribute,
    }:
        return candidate
    raise LookupError(f"No generated attribute class for {attribute!r} in {package.__name__}")


# ── Metadata ─────────────────────────────────────────────────────

_UFO = ConceptTypeMeta(display=DisplayMeta(icon="🛸", color="#607D8B", bg_color="#ECEFF1"))

_MUSIC = {
    "musician": ConceptTypeMeta(
        display=DisplayMeta(icon="👤", color="#4CAF50", bg_color="#E8F5E9"),
        attribute_order=(
            "birth_year",
            "death_year",
            "birth_place",
            "real_name",
            "active_years",
            "image_url",
        ),
        form_attributes=("birth_year", "death_year", "birth_place", "real_name", "active_years"),
        needed_attributes=("birth_year", "birth_place"),
    ),
    "band": ConceptTypeMeta(
        display=DisplayMeta(icon="🎸", color="#FF5722", bg_color="#FFEBE9"),
        attribute_order=(
            "formed_year",
            "disbanded_year",
            "origin",
            "members_count",
            "band_status",
            "image_url",
        ),
        form_attributes=("formed_year", "disbanded_year", "origin", "members_count", "band_status"),
        needed_attributes=("formed_year", "origin"),
        options={"band_status": ("active", "disbanded", "on hiatus")},
    ),
    "song": ConceptTypeMeta(
        display=DisplayMeta(icon="🎵", color="#2196F3", bg_color="#E3F2FD"),
        attribute_order=(
            "release_year",
            "duration",
            "album",
            "composers",
            "lyrics_excerpt",
            "recording_location",
            "chart_position",
        ),
        form_attributes=(
            "release_year",
            "duration",
            "album",
            "composers",
            "lyrics_excerpt",
            "recording_location",
            "chart_position",
        ),
        needed_attributes=("release_year", "album"),
        subtitle_attributes=("release_year", "album"),
    ),
    "genre": ConceptTypeMeta(
        display=DisplayMeta(icon="🎼", color="#9C27B0", bg_color="#F3E5F5"),
        attribute_order=(
            "parent_genre",
            "emerged_decade",
            "origins",
            "characteristics",
            "popularity_peak",
        ),
        form_attributes=("parent_genre", "emerged_decade", "origins", "characteristics", "popularity_peak"),
        needed_attributes=("parent_genre",),
    ),
    "instrument": ConceptTypeMeta(
        display=DisplayMeta(icon="🎹", color="#FF9800", bg_color="#FFF3E0"),
        attribute_order=(
            "instrument_category",
            "origin_region",
            "first_appeared",
            "instrument_range",
            "difficulty",
            "image_url",
        ),
        form_attributes=(
            "instrument_category",
            "origin_region",
            "first_appeared",
            "instrument_range",
            "difficulty",
        ),
        needed_attributes=("instrument_category",),
        options={
            "instrument_category": ("string", "wind", "brass", "percussion", "keyboard", "electronic"),
            "difficulty": ("beginner", "intermediate", "advanced", "virtuoso"),
        },
    ),
    "unidentified_flying_concept": _UFO,
}

_CULINARY_DIFFICULTY = ("beginner", "intermediate", "advanced", "expert")
_CULINARY = {
    "chef": ConceptTypeMeta(
        display=DisplayMeta(icon="🧑‍🍳", color="#B5705A", bg_color="#FAF0EB"),
        attribute_order=(
            "birth_year",
            "birth_place",
            "specialty",
            "active_years",
            "signature_style",
            "awards",
            "image_url",
        ),
        form_attributes=("birth_year", "birth_place", "specialty", "active_years", "signature_style", "awards"),
        needed_attributes=("birth_year", "birth_place"),
    ),
    "restaurant": ConceptTypeMeta(
        display=DisplayMeta(icon="🍽️", color="#6889A0", bg_color="#EEF3F7"),
        attribute_order=(
            "opened_year",
            "location",
            "status",
            "seating_capacity",
            "price_range",
            "service_style",
            "image_url",
        ),
        form_attributes=("opened_year", "location", "status", "seating_capacity", "price_range", "service_style"),
        needed_attributes=("opened_year", "location"),
        options={
            "status": ("open", "closed", "renovating", "seasonal"),
            "price_range": ("$", "$$", "$$$", "$$$$"),
        },
    ),
    "cuisine": ConceptTypeMeta(
        display=DisplayMeta(icon="🌍", color="#6D9972", bg_color="#EFF5F0"),
        attribute_order=(
            "parent_cuisine",
            "origin_region",
            "emerged_period",
            "core_ingredients",
            "hallmark_dishes",
            "flavor_profile",
        ),
        form_attributes=(
            "parent_cuisine",
            "origin_region",
            "emerged_period",
            "core_ingredients",
            "hallmark_dishes",
            "flavor_profile",
        ),
        needed_attributes=("origin_region", "emerged_period"),
    ),
    "technique": ConceptTypeMeta(
        display=DisplayMeta(icon="🔪", color="#907AA8", bg_color="#F3EFF7"),
        attribute_order=(
            "category",
            "difficulty",
            "typical_duration",
            "equipment_needed",
            "best_for",
            "origin_context",
        ),
        form_attributes=(
            "category",
            "difficulty",
            "typical_duration",
            "equipment_needed",
            "best_for",
            "origin_context",
        ),
        needed_attributes=("category",),
        options={"difficulty": _CULINARY_DIFFICULTY},
    ),
    "dish": ConceptTypeMeta(
        display=DisplayMeta(icon="🍲", color="#C0874E", bg_color="#FBF3EB"),
        attribute_order=(
            "introduced_year",
            "course",
            "main_ingredients",
            "serving_temperature",
            "preparation_time",
            "difficulty",
            "image_url",
        ),
        form_attributes=(
            "introduced_year",
            "course",
            "main_ingredients",
            "serving_temperature",
            "preparation_time",
            "difficulty",
        ),
        needed_attributes=("introduced_year",),
        options={"difficulty": _CULINARY_DIFFICULTY},
    ),
    "unidentified_flying_concept": _UFO,
}

# Blank lines in wiki templates use a ZERO-WIDTH SPACE (\u200b): Lexical's
# markdown importer trims every line and drops lines that trim to "", and JS
# trim() also strips \u00a0. \u200b survives as a visible empty paragraph.
_DEMAND = {
    "problem": ConceptTypeMeta(
        display=DisplayMeta(icon="", color="#8F3F71", bg_color="#F3E7EF"),
        attribute_order=("domain", "code"),
        form_attributes=("code",),
        needed_attributes=("code", "domain"),
        wiki_template="## Problem Story\n\n\u200b\n\n## Notes\n\n\u200b\n\n## References\n\n\u200b\n",
    ),
    "solution": ConceptTypeMeta(
        display=DisplayMeta(icon="", color="#2878A9", bg_color="#E5EEF3"),
        attribute_order=("domain", "solution_kind", "code"),
        form_attributes=("code", "solution_kind"),
        needed_attributes=("code", "domain"),
        wiki_template="## Solution Description\n\n\u200b\n\n## Notes\n\n\u200b\n\n## References\n\n\u200b\n",
    ),
    "unidentified_flying_concept": _UFO,
}

GRAPH_SCHEMAS: dict[str, GraphSchema] = {
    "music": GraphSchema(
        schema_name="music",
        label="Music",
        description="Musicians, bands, songs, genres, and instruments.",
        package=music_models,
        concept_meta=_MUSIC,
        arrow_labels=("generic_arrow",),
    ),
    "culinary": GraphSchema(
        schema_name="culinary",
        label="Culinary",
        description="Chefs, restaurants, dishes, cuisines, and techniques.",
        package=culinary_models,
        concept_meta=_CULINARY,
        arrow_labels=("generic_arrow",),
    ),
    "demand": GraphSchema(
        schema_name="demand",
        label="DEMAND",
        description="Problem/solution knowledge graph for the DEMAND data-competence domains.",
        package=demand_models,
        concept_meta=_DEMAND,
        arrow_labels=("demand_arrow",),
        arrow_needed_attributes={"demand_arrow": ("code",)},
        graph_subset_field="domain",
        default_graph_subset_values=(
            "AI Engineering",
            "Cross-cutting",
            "Data Governance",
            "Data Quality",
            "Data Semantics Description",
            "Data Spaces",
            "DataOps",
            "Responsible Data",
        ),
    ),
}

# Fail at import, not on the first schema-API request, when the metadata above
# no longer matches the generated schema (e.g. an attribute was added to a
# Split-YAML fragment without updating ``attribute_order``).
for _schema in GRAPH_SCHEMAS.values():
    _schema.to_payload()
del _schema


def normalize_schema_name(schema_name: str | None) -> str | None:
    if schema_name is None:
        return None
    normalized = schema_name.strip().lower()
    return normalized or None


# Schema names of server-compiled custom knowledgebase schemas start with this
# prefix. They are never listed in the catalogue and resolve only through
# ``app.services.kb_custom_schema`` activation (see ``resolve_custom_schema``).
CUSTOM_SCHEMA_PREFIX = "custom_"


def is_custom_schema_name(schema_name: str | None) -> bool:
    normalized = normalize_schema_name(schema_name)
    return normalized is not None and normalized.startswith(CUSTOM_SCHEMA_PREFIX)


def get_builtin_graph_schema(schema_name: str | None) -> GraphSchema | None:
    """Shipped schemas only: safe for unauthenticated catalogue endpoints."""

    normalized = normalize_schema_name(schema_name)
    if normalized is None:
        return None
    return GRAPH_SCHEMAS.get(normalized)


def require_builtin_graph_schema(schema_name: str) -> GraphSchema:
    schema = get_builtin_graph_schema(schema_name)
    if schema is None:
        raise ValueError(f"Unknown schema '{schema_name}'")
    return schema


def get_graph_schema(schema_name: str | None) -> GraphSchema | None:
    """Built-in schema, or an activated custom schema; ``None`` when unknown.

    A custom schema resolves only after the trusted server path activated it
    (provisioning worker) or the registered loader vouched for its ready
    knowledgebase. Compiling a template never makes it resolvable here.
    """

    normalized = normalize_schema_name(schema_name)
    if normalized is None:
        return None
    builtin = GRAPH_SCHEMAS.get(normalized)
    if builtin is not None or not normalized.startswith(CUSTOM_SCHEMA_PREFIX):
        return builtin
    from app.services.kb_custom_schema import resolve_custom_schema

    return resolve_custom_schema(normalized)


def require_graph_schema(schema_name: str) -> GraphSchema:
    schema = get_graph_schema(schema_name)
    if schema is None:
        raise ValueError(f"Unknown schema '{schema_name}'")
    return schema


def list_schema_catalog() -> list[dict[str, str]]:
    return [
        {"schema_name": schema.schema_name, "label": schema.label, "description": schema.description}
        for schema in GRAPH_SCHEMAS.values()
    ]
