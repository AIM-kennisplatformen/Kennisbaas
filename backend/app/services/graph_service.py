from __future__ import annotations

from datetime import datetime, timezone
import logging
from typing import Any, get_args, get_origin
import types
from contextlib import contextmanager
from threading import Lock, RLock
from time import perf_counter
from uuid import uuid4

from type_bridge import SchemaManager
from type_bridge.crud.formatting import format_value

from app.models.graph_stream import (
    AppliedBatchId, AppliedSequence, DataEpoch, GraphAppliedBatch, GraphStream,
    StreamKnowledgebaseId,
)

from app.models.graph_base import (
    Arrow,
    Concept,
    CreatedAt,
    Description,
    FlippedDirection,
    Id,
    IsUnplaced,
    Label,
    LabelBackward,
    LabelForward,
    PositionX,
    PositionY,
    UnidentifiedFlyingConcept,
    UpdatedAt,
    WikiContent,
)
from app.models.registry import (
    get_all_arrow_classes,
    get_arrow_class_by_name,
    get_all_concept_classes,
    get_concept_class_by_name,
    require_schema_definition,
)


logger = logging.getLogger(__name__)
_stream_locks_guard = Lock()
_stream_locks: dict[str, RLock] = {}
_stream_schema_ready: set[str] = set()


def graph_stream_lock(kb_id: str) -> RLock:
    with _stream_locks_guard:
        lock = _stream_locks.get(kb_id)
        if lock is None:
            lock = RLock()
            _stream_locks[kb_id] = lock
        return lock


class GraphStreamConflict(ValueError):
    def __init__(self, error_code: str):
        self.error_code = error_code
        super().__init__(error_code)


BASE_CONCEPT_FIELDS = {
    "label": Label,
    "description": Description,
    "wiki_content": WikiContent,
    "position_x": PositionX,
    "position_y": PositionY,
    "is_unplaced": IsUnplaced,
}


def _utc_now() -> datetime:
    """Return UTC without tzinfo, matching the graph's TypeDB datetime values."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _normalize_datetime_for_typedb(value: datetime | str | None) -> datetime | None:
    if value is None:
        return None

    if isinstance(value, str):
        normalized = value.strip()
        if normalized.endswith("Z"):
            normalized = f"{normalized[:-1]}+00:00"
        value = datetime.fromisoformat(normalized)

    if not isinstance(value, datetime):
        raise TypeError(f"Unsupported datetime value: {value!r}")

    if value.tzinfo is not None:
        return value.astimezone(timezone.utc).replace(tzinfo=None)

    return value.replace(tzinfo=None)


def _unwrap_optional(field_type: Any) -> tuple[Any, bool]:
    origin = get_origin(field_type)
    if origin in (types.UnionType, getattr(__import__("typing"), "Union", None)):
        args = [arg for arg in get_args(field_type) if arg is not type(None)]
        if len(args) == 1:
            return args[0], True
    return field_type, False


def _get_attribute_info(cls: type[Any], field_name: str) -> tuple[type[Any], bool] | None:
    """Resolve a TypeBridge attribute wrapper and whether the field is a list."""

    for klass in cls.__mro__:
        annotations = getattr(klass, "__annotations__", {})
        if field_name not in annotations:
            continue

        resolved_type, _ = _unwrap_optional(annotations[field_name])
        origin = get_origin(resolved_type)
        if origin is list:
            item_types = get_args(resolved_type)
            if item_types and isinstance(item_types[0], type):
                return item_types[0], True
        if isinstance(resolved_type, type):
            return resolved_type, False

    return None


def _concept_to_response(concept: Concept) -> dict[str, Any]:
    """Convert TypeBridge entity to API response dict."""

    result = concept.to_dict()
    result["type_name"] = type(concept).flags.name
    # Ensure new boolean fields default to false for backward compatibility
    if result.get("is_unplaced") is None:
        result["is_unplaced"] = False
    return result


def _relation_to_dict(relation: Arrow) -> dict[str, Any]:
    """Serialize a TypeBridge Relation to a primitive dict.

    Relation does not have to_dict() like Entity, so we replicate
    the same logic: iterate owned attributes and unwrap values.
    """
    attrs = type(relation).get_all_attributes()
    result: dict[str, Any] = {}
    for field_name, attr_info in attrs.items():
        raw = getattr(relation, field_name, None)
        if raw is None:
            result[field_name] = None
        elif hasattr(raw, "value"):
            result[field_name] = raw.value
        elif isinstance(raw, list):
            result[field_name] = [getattr(item, "value", item) for item in raw]
        else:
            result[field_name] = raw
    return result


def _arrow_to_response(arrow: Arrow) -> dict[str, Any]:
    """Convert TypeBridge relation to API response dict."""

    result = _relation_to_dict(arrow)
    result["type_name"] = type(arrow).flags.name
    result["source_concept_uuid"] = (
        arrow.source.concept_uuid.value if hasattr(arrow.source, "concept_uuid") else str(arrow.source)
    )
    result["target_concept_uuid"] = (
        arrow.target.concept_uuid.value if hasattr(arrow.target, "concept_uuid") else str(arrow.target)
    )
    # Ensure new boolean fields default to false for backward compatibility
    if result.get("flipped_direction") is None:
        result["flipped_direction"] = False
    return result


class GraphService:
    """Domain-agnostic graph CRUD service.

    Knowledgebase isolation is enforced at the database boundary. ``db``
    already points to the authorized knowledgebase database.

    Identity model:
    - UUIDv7 (concept_uuid / arrow_uuid): canonical public identity
    - TypeDB iid: internal-only, never exposed
    """

    def __init__(self, db: Any, schema_name: str, kb_id: str | None = None):
        self.db = db
        self._conn = db
        self.schema_name = schema_name
        self.kb_id = kb_id
        self._stream_ready = False

    @contextmanager
    def _transaction(self, mode: str):
        with self.db.transaction(mode) as tx:
            previous_conn = self._conn
            self._conn = tx
            try:
                yield tx
            finally:
                self._conn = previous_conn

    def _stream_lock(self):
        return graph_stream_lock(self.kb_id or self.db.database_name)

    def ensure_stream(self) -> None:
        """Add metadata to legacy databases once, without replacing graph schema."""
        if not self.kb_id:
            raise ValueError("Immutable knowledgebase identity is required")
        if self._stream_ready:
            return
        with self._stream_lock():
            schema_identity = f"{self.db.database_name}:{self.kb_id}"
            if schema_identity not in _stream_schema_ready:
                if "entity graph_stream" not in self.db.get_schema():
                    schema = SchemaManager(self.db)
                    schema.register(GraphStream, GraphAppliedBatch)
                    schema.sync_schema(skip_if_exists=True)
                _stream_schema_ready.add(schema_identity)
            with self._transaction("read"):
                streams = self._manager(GraphStream).all()
                if streams:
                    if len(streams) != 1 or streams[0].kb_id.value != self.kb_id:
                        raise GraphStreamConflict("KB_ID_MISMATCH")
                    self._stream_ready = True
                    return
            with self._transaction("write"):
                self._manager(GraphStream).insert(GraphStream(
                    kb_id=StreamKnowledgebaseId(self.kb_id), data_epoch=DataEpoch(str(uuid4())),
                    applied_sequence=AppliedSequence(0),
                ))
            self._stream_ready = True

    def _stream(self) -> GraphStream:
        stream = self._manager(GraphStream).filter(kb_id=StreamKnowledgebaseId(self.kb_id)).first()
        if stream is None:
            raise GraphStreamConflict("STREAM_NOT_INITIALIZED")
        return stream

    @staticmethod
    def _checkpoint(stream: GraphStream) -> dict[str, Any]:
        return {
            "kb_id": stream.kb_id.value, "data_epoch": stream.data_epoch.value,
            "applied_sequence": stream.applied_sequence.value,
            "applied_batch_id": stream.applied_batch_id.value if stream.applied_batch_id else None,
        }

    def get_snapshot(self) -> dict[str, Any]:
        self.ensure_stream()
        with self._transaction("read"):
            graph = self.get_full_graph()
            graph["checkpoint"] = self._checkpoint(self._stream())
            return graph

    def advance_epoch(self) -> None:
        """Called only under HP maintenance ownership after accepted work drains."""
        self.ensure_stream()
        with self._stream_lock(), self._transaction("write"):
            stream = self._stream()
            self._replace_attributes(stream, {"data_epoch": str(uuid4()), "applied_sequence": 0, "applied_batch_id": None})

    def apply_delta(self, batch: dict[str, Any]) -> dict[str, Any]:
        started = perf_counter()
        if batch.get("format_version") != 1:
            raise ValueError("Unsupported delta format version")
        if batch.get("kb_id") != self.kb_id:
            raise GraphStreamConflict("KB_ID_MISMATCH")
        sequence = batch.get("sequence")
        if not isinstance(sequence, int) or isinstance(sequence, bool) or sequence < 1:
            raise ValueError("Delta sequence must be a positive integer")
        if not isinstance(batch.get("batch_id"), str) or not batch["batch_id"]:
            raise ValueError("Delta batch_id is required")
        for field, identity in (("concepts", "concept_uuid"), ("arrows", "arrow_uuid"), ("wikis", "concept_uuid")):
            ids = [record[identity] for record in batch.get(field, [])]
            if len(ids) != len(set(ids)):
                raise ValueError(f"Duplicate {identity} values in {field}")
        if {record["concept_uuid"] for record in batch.get("concepts", [])} & set(batch.get("deleted_concepts", [])):
            raise ValueError("A concept cannot be changed and deleted in one batch")
        if {record["arrow_uuid"] for record in batch.get("arrows", [])} & set(batch.get("deleted_arrows", [])):
            raise ValueError("An arrow cannot be changed and deleted in one batch")
        self.ensure_stream()
        with self._stream_lock():
            mutation_started = perf_counter()
            with self._transaction("write"):
                stream = self._stream()
                if batch["data_epoch"] != stream.data_epoch.value:
                    raise GraphStreamConflict("DATA_EPOCH_MISMATCH")
                applied = self._manager(GraphAppliedBatch).filter(batch_id=AppliedBatchId(batch["batch_id"])).first()
                if applied is not None:
                    if applied.data_epoch.value != batch["data_epoch"] or applied.sequence.value != sequence:
                        raise GraphStreamConflict("BATCH_ID_CONFLICT")
                else:
                    if sequence != stream.applied_sequence.value + 1:
                        raise GraphStreamConflict("SEQUENCE_GAP" if sequence > stream.applied_sequence.value else "SEQUENCE_CONFLICT")
                    for arrow_uuid in batch.get("deleted_arrows", []):
                        self.delete_arrow(arrow_uuid)
                    concepts_by_uuid: dict[str, Concept] = {}
                    new_concepts: dict[type[Concept], list[Concept]] = {}
                    wiki_values = {entry["concept_uuid"]: entry["wiki_content"] for entry in batch.get("wikis", [])}
                    concept_payloads = batch.get("concepts", [])
                    existing_concepts = self._existing_ids("concept", [payload["concept_uuid"] for payload in concept_payloads]) if len(concept_payloads) > 1 else None
                    for payload in concept_payloads:
                        identity = payload["concept_uuid"]
                        existing = self._get_concept_entity(identity) if existing_concepts is None or identity in existing_concepts else None
                        if existing is None:
                            if identity in wiki_values:
                                payload = {**payload, "wiki_content": wiki_values.pop(identity)}
                            concept = self._build_concept_instance(payload)
                            new_concepts.setdefault(type(concept), []).append(concept)
                        else:
                            concept = self._update_delta_concept(payload, existing)
                        concepts_by_uuid[identity] = concept
                    for concept_cls, concepts in new_concepts.items():
                        self._manager(concept_cls).insert_many(concepts)
                    new_arrows: dict[type[Arrow], list[Arrow]] = {}
                    arrow_payloads = batch.get("arrows", [])
                    existing_arrows = self._existing_ids("arrow", [payload["arrow_uuid"] for payload in arrow_payloads]) if len(arrow_payloads) > 1 else None
                    for payload in arrow_payloads:
                        self._upsert_delta_arrow(payload, concepts_by_uuid, new_arrows, existing_arrows)
                    for arrow_cls, arrows in new_arrows.items():
                        self._manager(arrow_cls).insert_many(arrows)
                    for identity, wiki_content in wiki_values.items():
                        concept = concepts_by_uuid.get(identity)
                        if concept is None:
                            concept = self._get_concept_entity(identity)
                        if concept is None:
                            raise LookupError(f"Wiki concept '{identity}' was not found")
                        self._replace_attributes(concept, {"wiki_content": wiki_content}, touch=True)
                    for concept_uuid in batch.get("deleted_concepts", []):
                        self.delete_concept(concept_uuid)
                    self._replace_attributes(stream, {"applied_sequence": sequence, "applied_batch_id": batch["batch_id"]})
                    self._manager(GraphAppliedBatch).insert(GraphAppliedBatch(
                        batch_id=AppliedBatchId(batch["batch_id"]), data_epoch=DataEpoch(batch["data_epoch"]), sequence=AppliedSequence(sequence),
                    ))
                checkpoint = self._checkpoint(stream)
                commit_started = perf_counter()
            finished = perf_counter()
        return {"checkpoint": checkpoint, "timings": {
            "affected_records_ms": (commit_started - mutation_started) * 1000,
            "commit_ms": (finished - commit_started) * 1000,
            "total_ms": (finished - started) * 1000,
        }}

    def _replace_attributes(self, instance: Any, values: dict[str, Any], *, touch: bool = False) -> bool:
        replacements: dict[str, Any] = {}
        for field, value in values.items():
            info = _get_attribute_info(type(instance), field)
            if info is None:
                raise ValueError(f"Unknown attribute '{field}' for type '{type(instance).flags.name}'")
            wrapper, multi = info
            if wrapper in {CreatedAt, UpdatedAt}:
                value = _normalize_datetime_for_typedb(value)
            wrapped = [wrapper(item) for item in (value if isinstance(value, list) else ([] if value is None else [value]))] if multi else (None if value is None else wrapper(value))
            current = getattr(instance, field, None)
            equal = set(current or []) == set(wrapped) if multi else current == wrapped
            if not equal:
                replacements[field] = wrapped
        if not replacements:
            return False
        if touch:
            replacements["updated_at"] = UpdatedAt(_utc_now())
        key_field = next(name for name, info in type(instance).get_all_attributes().items() if info.flags.is_key)
        key = getattr(instance, key_field)
        match = f"$record isa {type(instance).flags.name}, has {type(key).get_attribute_name()} {format_value(key)};"
        delete_matches: list[str] = []
        deletions: list[str] = []
        insertions: list[str] = []
        for index, (field, wrapped) in enumerate(replacements.items()):
            attribute = _get_attribute_info(type(instance), field)[0].get_attribute_name()
            current = getattr(instance, field, None)
            if current is not None and current != []:
                delete_matches.append(f"$record has {attribute} $old_{index};")
                deletions.append(f"has $old_{index} of $record;")
            items = wrapped if isinstance(wrapped, list) else ([] if wrapped is None else [wrapped])
            insertions.extend(f"has {attribute} {format_value(item)}" for item in items)
        if deletions:
            self._conn.execute(f"match {match} {' '.join(delete_matches)} delete {' '.join(deletions)}")
        if insertions:
            self._conn.execute(f"match {match} insert $record {', '.join(insertions)};")
        for field, wrapped in replacements.items():
            setattr(instance, field, wrapped)
        return True

    def _existing_ids(self, type_name: str, identities: list[str]) -> set[str]:
        attribute = Id.get_attribute_name()
        alternatives = " or ".join(
            f"{{ $record has {attribute} {format_value(Id(identity))}; }}" for identity in identities
        )
        rows = self._conn.execute(
            f"match $record isa {type_name}; {alternatives}; "
            f'fetch {{"identity": $record.{attribute}}};'
        )
        return {row["identity"] for row in rows}

    def _connected_arrows(self, concept: Concept) -> list[Arrow]:
        identity_attribute = Id.get_attribute_name()
        rows = self._conn.execute(
            f"match $concept isa concept, has {identity_attribute} {format_value(concept.concept_uuid)}; "
            "$incident isa arrow; "
            "{ $incident links (source: $concept); } or { $incident links (target: $concept); }; "
            f'fetch {{"arrow_uuid": $incident.{identity_attribute}}};'
        )
        arrows = []
        for arrow_uuid in {row["arrow_uuid"] for row in rows}:
            arrow = self._get_arrow_entity(arrow_uuid)
            if arrow is not None:
                arrows.append(arrow)
        return arrows

    def _update_delta_concept(self, payload: dict[str, Any], existing: Concept) -> Concept:
        type_name = payload.get("type_name", type(existing).flags.name)
        concept_cls = get_concept_class_by_name(type_name, self.schema_name)
        if concept_cls is None:
            raise ValueError(f"Concept type '{type_name}' is not allowed for schema '{self.schema_name}'")
        fields = {key: value for key, value in payload.items() if key in BASE_CONCEPT_FIELDS}
        fields.update(self._payload_attributes(payload))
        if concept_cls is type(existing):
            self._replace_attributes(existing, fields, touch=True)
            return existing
        old = _concept_to_response(existing)
        allowed = concept_cls.get_all_attributes()
        merged = {key: value for key, value in old.items() if key in allowed}
        merged.update(fields)
        merged["type_name"] = type_name
        merged["updated_at"] = _utc_now()
        connected = self._connected_arrows(existing)
        arrow_payloads = [_arrow_to_response(arrow) for arrow in connected]
        for arrow in connected:
            self._manager(type(arrow)).delete(arrow)
        self._manager(type(existing)).delete(existing)
        replacement = self._build_concept_instance(merged)
        self._manager(concept_cls).insert(replacement)
        for arrow in arrow_payloads:
            self._upsert_delta_arrow(arrow)
        return replacement

    def _upsert_delta_arrow(
        self,
        payload: dict[str, Any],
        concepts_by_uuid: dict[str, Concept] | None = None,
        new_arrows: dict[type[Arrow], list[Arrow]] | None = None,
        existing_ids: set[str] | None = None,
    ) -> None:
        identity = payload["arrow_uuid"]
        existing = self._get_arrow_entity(identity) if existing_ids is None or identity in existing_ids else None
        merged = _arrow_to_response(existing) if existing else {}
        merged.update(payload)
        for field in ("source_concept_uuid", "target_concept_uuid"):
            if not isinstance(merged.get(field), str) or not merged[field].strip():
                raise ValueError(f"{field} must be a nonempty string")
        endpoints = {}
        for role in ("source", "target"):
            identity = merged[f"{role}_concept_uuid"]
            endpoint = concepts_by_uuid.get(identity) if concepts_by_uuid is not None else None
            if endpoint is None:
                endpoint = self._get_concept_entity(identity)
            if endpoint is None:
                raise LookupError(f"Arrow references missing {role} concept '{identity}'")
            endpoints[identity] = endpoint
            if concepts_by_uuid is not None:
                concepts_by_uuid[identity] = endpoint
        arrow_cls = get_arrow_class_by_name(merged.get("type_name", get_all_arrow_classes(self.schema_name)[0].flags.name), self.schema_name)
        if arrow_cls is None:
            raise ValueError(f"Invalid arrow type '{merged.get('type_name')}'")
        if existing is None or arrow_cls is not type(existing):
            if existing:
                self._manager(type(existing)).delete(existing)
                allowed = arrow_cls.get_all_attributes()
                merged = {key: value for key, value in merged.items() if key in allowed or key in {"type_name", "source_concept_uuid", "target_concept_uuid", "attributes"}}
                merged["updated_at"] = _utc_now()
            replacement = self._build_arrow_instance(merged, endpoints)
            if existing is None and new_arrows is not None:
                new_arrows.setdefault(type(replacement), []).append(replacement)
            else:
                self._manager(type(replacement)).insert(replacement)
            return
        changed_roles = []
        for role in ("source", "target"):
            identity = merged[f"{role}_concept_uuid"]
            if self._extract_concept_uuid(getattr(existing, role)) != identity:
                changed_roles.append(role)
                literal = format_value(Id(existing.arrow_uuid.value))
                self._conn.execute(f"match $arrow isa arrow, has {Id.get_attribute_name()} {literal}, links ({role}: $old); delete links ({role}: $old) of $arrow;")
                self._conn.execute(f"match $arrow isa arrow, has {Id.get_attribute_name()} {literal}; $player isa concept, has {Id.get_attribute_name()} {format_value(Id(identity))}; insert $arrow links ({role}: $player);")
                existing.__dict__[role] = endpoints[identity]
        fields = {key: value for key, value in payload.items() if key in {"label_forward", "label_backward", "description", "flipped_direction"}}
        fields.update(self._arrow_payload_attributes(payload))
        if changed_roles:
            fields["updated_at"] = _utc_now()
        self._replace_attributes(existing, fields, touch=True)

    def _has(self, model_cls: type[Any], attribute: type[Any]) -> list[Any]:
        return model_cls.has(self._conn, attribute)

    def _manager(self, model_cls: type[Any]) -> Any:
        return model_cls.manager(self._conn)

    def _all_concept_entities(self) -> list[Concept]:
        """Hydrate concepts once per concrete class; polymorphic hydration corrupts updates."""

        concepts: list[Concept] = []
        for concept_cls in get_all_concept_classes(self.schema_name):
            concepts.extend(self._manager(concept_cls).all())
        return concepts

    def _all_arrow_entities(self) -> list[Arrow]:
        """Hydrate arrows once per proven concrete relation class."""

        arrows: list[Arrow] = []
        for arrow_cls in get_all_arrow_classes(self.schema_name):
            arrows.extend(self._manager(arrow_cls).all())
        return arrows

    def create_concept(
        self,
        type_name: str,
        concept_uuid: str,
        label: str,
        description: str,
        position_x: float,
        position_y: float,
        attributes: dict[str, Any] | None,
        created_at: datetime | str | None = None,
        updated_at: datetime | str | None = None,
        wiki_content: str | None = None,
        is_unplaced: bool = False,
    ) -> dict[str, Any]:
        """Create a concept using the appropriate concrete TypeBridge class.

        If a concept with the same concept_uuid already exists, it is updated
        instead of inserted, preventing duplicate-key violations.
        """

        concept_cls = get_concept_class_by_name(type_name, self.schema_name)
        extra_attributes = dict(attributes or {})
        if concept_cls is None:
            if type_name and type_name != UnidentifiedFlyingConcept.flags.name:
                raise ValueError(
                    f"Concept type '{type_name}' is not allowed for schema '{self.schema_name}'"
                )
            concept_cls = UnidentifiedFlyingConcept
            extra_attributes = {}

        existing = self._get_concept_entity(concept_uuid)

        if existing is not None:
            # Concept already exists – delegate to update to avoid duplicate key
            updates: dict[str, Any] = {
                    "label": label,
                    "description": description,
                    "position_x": position_x,
                    "position_y": position_y,
                    "is_unplaced": is_unplaced,
                }
            if wiki_content is not None:
                updates["wiki_content"] = wiki_content
            if extra_attributes:
                updates["attributes"] = extra_attributes
            result = self.update_concept(concept_uuid, updates)
            assert result is not None, f"update_concept returned None for existing concept {concept_uuid}"
            return result

        now = _utc_now()
        created_at_value = _normalize_datetime_for_typedb(created_at) or now
        updated_at_value = _normalize_datetime_for_typedb(updated_at) or now

        kwargs: dict[str, Any] = {
            "concept_uuid": Id(concept_uuid),
            "label": Label(label),
            "description": Description(description),
            "position_x": PositionX(position_x),
            "position_y": PositionY(position_y),
            "is_unplaced": IsUnplaced(bool(is_unplaced)),
            "created_at": CreatedAt(created_at_value),
            "updated_at": UpdatedAt(updated_at_value),
        }
        if wiki_content is not None:
            kwargs["wiki_content"] = WikiContent(wiki_content)
        kwargs.update(self._wrap_attribute_values(concept_cls, extra_attributes))

        concept = concept_cls(**kwargs)
        concept_cls.manager(self._conn).put(concept)

        stored = self._get_concept_entity(concept_uuid)
        return self._normalize_subset_response(_concept_to_response(stored or concept))

    def get_all_concepts(self) -> list[dict[str, Any]]:
        """Polymorphic query: fetch all Concept subtypes."""

        logger.info("GraphService.get_all_concepts: concept read requested")
        concepts = [
            self._normalize_subset_response(_concept_to_response(concept))
            for concept in self._all_concept_entities()
        ]
        logger.info("GraphService.get_all_concepts: returning %d concepts", len(concepts))
        return concepts

    def has_any_concept(self) -> bool:
        """Cheap existence check: does this graph have at least one concept?

        Unlike ``get_all_concepts()``/``get_full_graph()``, this issues a
        single polymorphic TypeQL count query (``match $x isa concept;
        reduce $count = count($x);``) with no attribute fetching, so it stays
        cheap regardless of graph size. Used by the startup-status probe that
        Hocuspocus polls before every connect — it must not deserialize the
        full graph (see ``get_internal_kb_startup_status``).
        """

        return Concept.manager(self._conn).count() > 0

    def _normalize_subset_response(self, concept: dict[str, Any]) -> dict[str, Any]:
        """Return the subset field as a list, including legacy scalar data."""

        field_name = require_schema_definition(self.schema_name).graph_subset_field
        if not field_name:
            return concept
        value = concept.get(field_name)
        if isinstance(value, list):
            concept[field_name] = value
        elif isinstance(value, str):
            concept[field_name] = [part.strip() for part in value.split(",") if part.strip()]
        elif value is None:
            concept[field_name] = []
        else:
            concept[field_name] = [value]
        return concept

    def get_concept_by_uuid(self, concept_uuid: str) -> dict[str, Any] | None:
        """Lookup by UUID key."""

        concept = self._get_concept_entity(concept_uuid)
        if concept is None:
            return None
        return self._normalize_subset_response(_concept_to_response(concept))

    def update_concept(self, concept_uuid: str, updates: dict[str, Any]) -> dict[str, Any] | None:
        """Update arbitrary fields on a concept, looked up by UUID."""

        concept = self._get_concept_entity(concept_uuid)
        if concept is None:
            return None

        base_updates: dict[str, Any] = {}
        attribute_updates: dict[str, Any] = {}

        for field_name, value in updates.items():
            if field_name == "attributes":
                if value:
                    attribute_updates.update(value)
                continue

            if value is None:
                continue

            if field_name in BASE_CONCEPT_FIELDS:
                base_updates[field_name] = value
            else:
                attribute_updates[field_name] = value

        for field_name, value in base_updates.items():
            wrapper_cls = BASE_CONCEPT_FIELDS[field_name]
            setattr(concept, field_name, wrapper_cls(value))

        for field_name, value in attribute_updates.items():
            attribute_info = _get_attribute_info(type(concept), field_name)
            if attribute_info is None:
                raise ValueError(
                    f"Unknown attribute '{field_name}' for concept type '{type(concept).flags.name}'"
                )
            wrapper_cls, is_multi_valued = attribute_info
            if wrapper_cls in {CreatedAt, UpdatedAt}:
                value = _normalize_datetime_for_typedb(value)
            if is_multi_valued:
                values = value if isinstance(value, list) else ([] if value is None else [value])
                setattr(concept, field_name, [wrapper_cls(item) for item in values])
            else:
                setattr(concept, field_name, None if value is None else wrapper_cls(value))

        concept.updated_at = UpdatedAt(_utc_now())
        type(concept).manager(self._conn).update(concept)

        stored = self._get_concept_entity(concept_uuid)
        return self._normalize_subset_response(_concept_to_response(stored or concept))

    def delete_concept(self, concept_uuid: str) -> bool:
        """Delete a concept by UUID and cascade-delete connected arrows."""

        if self._conn is self.db:
            with self._transaction("write"):
                return self.delete_concept(concept_uuid)

        concept = self._get_concept_entity(concept_uuid)
        if concept is None:
            return False

        for arrow in self._connected_arrows(concept):
            self._manager(type(arrow)).delete(arrow)

        self._manager(type(concept)).delete(concept)
        return True

    def create_arrow(
        self,
        arrow_uuid: str,
        source_concept_uuid: str,
        target_concept_uuid: str,
        label_forward: str,
        label_backward: str,
        description: str,
        created_at: datetime | str | None = None,
        updated_at: datetime | str | None = None,
        flipped_direction: bool = False,
    ) -> dict[str, Any]:
        """Create the schema's default arrow relation between two concepts.

        If an arrow with the same arrow_uuid already exists, it is updated
        instead of inserted, preventing duplicate-key violations.
        """

        logger.info(
            "GraphService.create_arrow: requested arrow_uuid=%s source_concept_uuid=%s target_concept_uuid=%s",
            arrow_uuid,
            source_concept_uuid,
            target_concept_uuid,
        )

        source = self._get_concept_entity(source_concept_uuid)
        if source is None:
            raise LookupError(f"Source concept '{source_concept_uuid}' was not found")

        target = self._get_concept_entity(target_concept_uuid)
        if target is None:
            raise LookupError(f"Target concept '{target_concept_uuid}' was not found")

        existing = self._get_arrow_entity(arrow_uuid)

        if existing is not None:
            # Arrow already exists – delegate to update to avoid duplicate key
            result = self.update_arrow(arrow_uuid, {
                "source_concept_uuid": source_concept_uuid,
                "target_concept_uuid": target_concept_uuid,
                "label_forward": label_forward,
                "label_backward": label_backward,
                "description": description,
                "flipped_direction": flipped_direction,
            })
            assert result is not None, f"update_arrow returned None for existing arrow {arrow_uuid}"
            return result

        now = _utc_now()
        created_at_value = _normalize_datetime_for_typedb(created_at) or now
        updated_at_value = _normalize_datetime_for_typedb(updated_at) or now

        arrow_cls = get_all_arrow_classes(self.schema_name)[0]
        arrow = arrow_cls(
            arrow_uuid=Id(arrow_uuid),
            source=source,
            target=target,
            label_forward=LabelForward(label_forward),
            label_backward=LabelBackward(label_backward),
            description=Description(description),
            flipped_direction=FlippedDirection(bool(flipped_direction)),
            created_at=CreatedAt(created_at_value),
            updated_at=UpdatedAt(updated_at_value),
        )
        # Pydantic's BaseModel.__init__ stores Role kwargs in
        # __pydantic_extra__ instead of calling the Role descriptor,
        # so to_ast() / build_insert() cannot find the role players in
        # __dict__.  Write directly to bypass Pydantic's __setattr__.
        arrow.__dict__["source"] = source
        arrow.__dict__["target"] = target

        try:
            arrow_cls.manager(self._conn).put(arrow)
        except Exception:
            logger.exception(
                "GraphService.create_arrow: TypeBridge put failed for arrow_uuid=%s source_concept_uuid=%s target_concept_uuid=%s",
                arrow_uuid,
                source_concept_uuid,
                target_concept_uuid,
            )
            raise

        logger.info(
            "GraphService.create_arrow: TypeBridge put succeeded for arrow_uuid=%s",
            arrow_uuid,
        )

        stored = self._get_arrow_entity(arrow_uuid)
        logger.info(
            "GraphService.create_arrow: readback %s for arrow_uuid=%s",
            "succeeded" if stored is not None else "did not find stored arrow",
            arrow_uuid,
        )
        return _arrow_to_response(stored or arrow)

    def get_all_arrows(self) -> list[dict[str, Any]]:
        """Return all arrows with source/target concept_uuids."""

        logger.info("GraphService.get_all_arrows: arrow read requested")
        arrows = [_arrow_to_response(arrow) for arrow in self._all_arrow_entities()]
        logger.info("GraphService.get_all_arrows: returning %d arrows", len(arrows))
        return arrows

    def update_arrow(
        self,
        arrow_uuid: str,
        updates: dict[str, Any],
    ) -> dict[str, Any] | None:
        """Update fields on an existing arrow, looked up by UUID."""

        arrow = self._get_arrow_entity(arrow_uuid)
        if arrow is None:
            return None

        field_map: dict[str, type] = {
            "label_forward": LabelForward,
            "label_backward": LabelBackward,
            "description": Description,
            "flipped_direction": FlippedDirection,
        }

        for field_name, value in updates.items():
            if value is None:
                continue
            wrapper_cls = field_map.get(field_name)
            if wrapper_cls is not None:
                setattr(arrow, field_name, wrapper_cls(value))

        # Update source/target if changed
        new_source_uuid = updates.get("source_concept_uuid")
        if new_source_uuid is not None:
            source = self._get_concept_entity(str(new_source_uuid))
            if source is None:
                raise LookupError(f"Source concept '{new_source_uuid}' was not found")
            arrow.source = source

        new_target_uuid = updates.get("target_concept_uuid")
        if new_target_uuid is not None:
            target = self._get_concept_entity(str(new_target_uuid))
            if target is None:
                raise LookupError(f"Target concept '{new_target_uuid}' was not found")
            arrow.target = target

        arrow.updated_at = UpdatedAt(_utc_now())
        type(arrow).manager(self._conn).update(arrow)

        stored = self._get_arrow_entity(arrow_uuid)
        return _arrow_to_response(stored or arrow)

    def delete_arrow(self, arrow_uuid: str) -> bool:
        """Delete an arrow by UUID."""

        arrow = self._get_arrow_entity(arrow_uuid)
        if arrow is None:
            return False

        type(arrow).manager(self._conn).delete(arrow)
        return True

    def get_full_graph(self) -> dict[str, list[dict[str, Any]]]:
        """Return full graph as concepts and arrows."""

        if self._conn is self.db:
            with self._transaction("read"):
                return self.get_full_graph()

        logger.info("GraphService.get_full_graph: full graph read requested")
        concepts = self.get_all_concepts()
        logger.info(
            "GraphService.get_full_graph: concept phase completed with %d concepts; starting arrow phase",
            len(concepts),
        )
        arrows = self.get_all_arrows()
        logger.info(
            "GraphService.get_full_graph: arrow phase completed with %d arrows",
            len(arrows),
        )
        return {
            "concepts": concepts,
            "arrows": arrows,
        }


    @staticmethod
    def _payload_attributes(payload: dict[str, Any]) -> dict[str, Any]:
        attributes = dict(payload.get("attributes") or {})
        reserved = {
            "concept_uuid",
            "type_name",
            "label",
            "description",
            "wiki_content",
            "position_x",
            "position_y",
            "is_unplaced",
            "attributes",
            "created_at",
            "updated_at",
            "iid",
            "has_wiki",
        }
        attributes.update(
            (field_name, value)
            for field_name, value in payload.items()
            if field_name not in reserved
        )
        return attributes

    @staticmethod
    def _arrow_payload_attributes(payload: dict[str, Any]) -> dict[str, Any]:
        attributes = dict(payload.get("attributes") or {})
        reserved = {
            "arrow_uuid",
            "type_name",
            "source_concept_uuid",
            "target_concept_uuid",
            "label_forward",
            "label_backward",
            "description",
            "flipped_direction",
            "attributes",
            "created_at",
            "updated_at",
            "iid",
        }
        attributes.update(
            (field_name, value)
            for field_name, value in payload.items()
            if field_name not in reserved
        )
        return attributes

    def _build_concept_instance(self, payload: dict[str, Any]) -> Concept:
        type_name = str(payload.get("type_name", ""))
        concept_cls = get_concept_class_by_name(type_name, self.schema_name)
        attributes = self._payload_attributes(payload)
        if concept_cls is None:
            if type_name and type_name != UnidentifiedFlyingConcept.flags.name:
                raise ValueError(
                    f"Concept type '{type_name}' is not allowed for schema '{self.schema_name}'"
                )
            concept_cls = UnidentifiedFlyingConcept
            attributes = {}

        now = _utc_now()
        kwargs: dict[str, Any] = {
            "concept_uuid": Id(str(payload["concept_uuid"])),
            "label": Label(str(payload.get("label", ""))),
            "description": Description(str(payload.get("description", ""))),
            "position_x": PositionX(float(payload.get("position_x", 0.0))),
            "position_y": PositionY(float(payload.get("position_y", 0.0))),
            "is_unplaced": IsUnplaced(bool(payload.get("is_unplaced", False))),
            "created_at": CreatedAt(
                _normalize_datetime_for_typedb(payload.get("created_at")) or now
            ),
            "updated_at": UpdatedAt(
                _normalize_datetime_for_typedb(payload.get("updated_at")) or now
            ),
        }
        if payload.get("wiki_content") is not None:
            kwargs["wiki_content"] = WikiContent(str(payload["wiki_content"]))
        kwargs.update(self._wrap_attribute_values(concept_cls, attributes))
        return concept_cls(**kwargs)


    def _build_arrow_instance(
        self,
        payload: dict[str, Any],
        concepts_by_uuid: dict[str, Concept],
    ) -> Arrow:
        source = concepts_by_uuid[str(payload["source_concept_uuid"])]
        target = concepts_by_uuid[str(payload["target_concept_uuid"])]
        type_name = str(payload.get("type_name", ""))
        arrow_cls = (
            get_arrow_class_by_name(type_name, self.schema_name) if type_name else None
        )
        if arrow_cls is None:
            if type_name:
                raise ValueError(
                    f"Arrow type '{type_name}' is not allowed for schema '{self.schema_name}'"
                )
            arrow_cls = get_all_arrow_classes(self.schema_name)[0]

        now = _utc_now()
        kwargs: dict[str, Any] = {
            "arrow_uuid": Id(str(payload["arrow_uuid"])),
            "source": source,
            "target": target,
            "label_forward": LabelForward(str(payload.get("label_forward", ""))),
            "label_backward": LabelBackward(str(payload.get("label_backward", ""))),
            "description": Description(str(payload.get("description", ""))),
            "flipped_direction": FlippedDirection(
                bool(payload.get("flipped_direction", False))
            ),
            "created_at": CreatedAt(
                _normalize_datetime_for_typedb(payload.get("created_at")) or now
            ),
            "updated_at": UpdatedAt(
                _normalize_datetime_for_typedb(payload.get("updated_at")) or now
            ),
        }
        kwargs.update(
            self._wrap_attribute_values(
                arrow_cls,
                self._arrow_payload_attributes(payload),
            )
        )
        arrow = arrow_cls(**kwargs)
        arrow.__dict__["source"] = source
        arrow.__dict__["target"] = target
        return arrow

    # ── Wiki Content CRUD ────────────────────────────────────────

    def get_wiki_content(self, concept_uuid: str) -> str | None:
        """Get wiki_content for a concept. Returns None if concept not found."""

        concept = self._get_concept_entity(concept_uuid)
        if concept is None:
            return None
        wiki = getattr(concept, "wiki_content", None)
        if wiki is None:
            return ""
        return getattr(wiki, "value", "") or ""

    def update_wiki_content(self, concept_uuid: str, wiki_content: str) -> bool:
        """Update wiki_content on a concept. Returns False if concept not found."""

        concept = self._get_concept_entity(concept_uuid)
        if concept is None:
            return False

        concept.wiki_content = WikiContent(wiki_content)
        concept.updated_at = UpdatedAt(_utc_now())
        type(concept).manager(self._conn).update(concept)
        return True


    # ── Private Helpers ──────────────────────────────────────────

    def _wrap_attribute_values(
        self,
        model_cls: type[Any],
        attributes: dict[str, Any],
    ) -> dict[str, Any]:
        wrapped: dict[str, Any] = {}
        for field_name, value in attributes.items():
            attribute_info = _get_attribute_info(model_cls, field_name)
            if attribute_info is None:
                raise ValueError(
                    f"Unknown attribute '{field_name}' for type '{model_cls.flags.name}'"
                )
            wrapper_cls, is_multi_valued = attribute_info
            if is_multi_valued:
                values = value if isinstance(value, list) else ([] if value is None else [value])
                wrapped[field_name] = [wrapper_cls(item) for item in values]
            else:
                wrapped[field_name] = None if value is None else wrapper_cls(value)
        return wrapped

    def _get_concept_entity(self, concept_uuid: str) -> Concept | None:
        for concept_cls in get_all_concept_classes(self.schema_name):
            concept = concept_cls.manager(self._conn).filter(concept_uuid=Id(concept_uuid)).first()
            if concept is not None:
                return concept
        return None

    def _get_arrow_entity(self, arrow_uuid: str) -> Arrow | None:
        for arrow_cls in get_all_arrow_classes(self.schema_name):
            arrow_type_name = getattr(arrow_cls.flags, "name", arrow_cls.__name__)
            logger.debug(
                "GraphService._get_arrow_entity: querying arrow class=%s for arrow_uuid=%s",
                arrow_type_name,
                arrow_uuid,
            )
            try:
                arrow = arrow_cls.manager(self._conn).filter(arrow_uuid=Id(arrow_uuid)).first()
            except Exception:
                logger.exception(
                    "GraphService._get_arrow_entity: filter().first() failed for arrow class=%s arrow_uuid=%s",
                    arrow_type_name,
                    arrow_uuid,
                )
                raise
            if arrow is not None:
                logger.debug(
                    "GraphService._get_arrow_entity: found arrow in class=%s for arrow_uuid=%s",
                    arrow_type_name,
                    arrow_uuid,
                )
                return arrow

        logger.debug(
            "GraphService._get_arrow_entity: no arrow found for arrow_uuid=%s",
            arrow_uuid,
        )
        return None

    def _extract_concept_uuid(self, concept: Any) -> str | None:
        concept_uuid = getattr(concept, "concept_uuid", None)
        return getattr(concept_uuid, "value", None)

    def _extract_arrow_identifier(self, arrow: Arrow) -> str:
        arrow_uuid = getattr(getattr(arrow, "arrow_uuid", None), "value", None)
        if arrow_uuid:
            return arrow_uuid

        iid = getattr(arrow, "_iid", None)
        if iid:
            return str(iid)

        source_uuid = self._extract_concept_uuid(getattr(arrow, "source", None)) or ""
        target_uuid = self._extract_concept_uuid(getattr(arrow, "target", None)) or ""
        return f"{type(arrow).flags.name}:{source_uuid}:{target_uuid}"
