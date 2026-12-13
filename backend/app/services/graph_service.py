from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from contextlib import contextmanager
import logging
from threading import Lock, RLock
from time import perf_counter
from typing import Any
from uuid import uuid4

from type_bridge.crud.formatting import format_value

from type_bridge.session import TransactionContext
from typedb.driver import TransactionType

from app.models.changes import CapturedAction, GraphAction, GraphRecordChange, parse_activity_inputs
from app.services.changes import ChangesService
from app.models.schemas import (
    FieldSpec,
    GraphSchema,
    api_field,
    attribute_field,
    require_graph_schema,
    type_label,
)


logger = logging.getLogger(__name__)
_stream_locks_guard = Lock()
_stream_locks: dict[str, RLock] = {}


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


MAX_GRAPH_RECORDS = 10_000
# Rows per snapshot query. TypeBridge charges every row up to offset + limit
# against fixed per-query budgets (about 65,536 hydrated attribute values), so
# reads continue after the last key instead of reading 10,000 rows at once.
GRAPH_PAGE_SIZE = 1_000


class GraphCapacityExceeded(ValueError):
    def __init__(self):
        super().__init__("GRAPH_LIMIT_EXCEEDED: A knowledgebase can contain at most 10,000 nodes and edges combined.")

# Base concept fields settable through update payloads (API names).
BASE_CONCEPT_FIELDS = ("label", "description", "wiki_content", "position_x", "position_y", "is_unplaced")
_ARROW_UPDATE_FIELDS = ("label_forward", "label_backward", "description", "flipped_direction")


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


def _unwrap(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, tuple):
        return [item.value for item in value]
    return value.value


def _model_to_dict(model: Any) -> dict[str, Any]:
    """Owned attributes of a generated model, keyed by API field name."""

    return {
        api_field(name): _unwrap(value)
        for name, value in model.runtime_values().items()
        if name not in {"source", "target"}
    }


def _concept_to_response(concept: Any) -> dict[str, Any]:
    """Convert a generated concept model to an API response dict."""

    result = _model_to_dict(concept)
    result["type_name"] = type_label(type(concept))
    if result.get("is_unplaced") is None:
        result["is_unplaced"] = False
    return result


def _arrow_to_response(arrow: Any) -> dict[str, Any]:
    """Convert a generated arrow model to an API response dict."""

    result = _model_to_dict(arrow)
    result["type_name"] = type_label(type(arrow))
    result["source_concept_uuid"] = arrow.source.concept_uuid.value
    result["target_concept_uuid"] = arrow.target.concept_uuid.value
    if result.get("flipped_direction") is None:
        result["flipped_direction"] = False
    return result


def _wrap(spec: FieldSpec, value: Any) -> Any:
    if spec.multi_valued:
        values = value if isinstance(value, (list, tuple)) else ([] if value is None else [value])
        return tuple(spec.wrapper(item) for item in values)
    if value is None:
        return None
    if spec.value_type == "datetime":
        value = _normalize_datetime_for_typedb(value)
    elif spec.value_type == "double":
        value = float(value)
    elif spec.value_type == "integer":
        value = int(value)
    elif spec.value_type == "boolean":
        value = bool(value)
    elif spec.value_type == "string":
        value = str(value)
    return spec.wrapper(value)


# Key attribute of each model kind, in lookup order: graph_stream also owns
# applied_batch_id, which is only a key on graph_applied_batch.
_KEY_FIELDS = ("concept_uuid", "arrow_uuid", "stream_kb_id", "applied_batch_id")


def _same_value(spec: FieldSpec, current: Any, wrapped: Any) -> bool:
    if spec.multi_valued:
        return {item.value for item in current or ()} == {item.value for item in wrapped}
    return _unwrap(current) == _unwrap(wrapped)


@dataclass
class _DeltaRecord:
    """Only the ownerships requested by one ordinary delta."""

    model_cls: type[Any]
    values: dict[str, Any]


class GraphService:
    """Domain-agnostic graph CRUD service.

    Knowledgebase isolation is enforced at the database boundary. ``db``
    already points to the authorized knowledgebase database, and every model
    class comes from that knowledgebase schema's generated package.

    Identity model:
    - UUIDv7 (concept_uuid / arrow_uuid): canonical public identity
    - TypeDB iid: internal-only, never exposed
    """

    def __init__(self, db: Any, schema_name: str, kb_id: str | None = None):
        self.db = db
        # Active connection used by all manager() calls. Defaults to the
        # Database (one transaction per operation). _transaction() swaps it to
        # one TransactionContext so a delta or snapshot shares ONE transaction.
        self._conn = db
        self.schema_name = schema_name
        self.schema: GraphSchema = require_graph_schema(schema_name)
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

    # ── Collaboration stream ─────────────────────────────────────

    def ensure_stream(self) -> None:
        """Create this database's stream record once.

        ``graph_stream`` and ``graph_applied_batch`` are part of every graph
        workspace's schema, so only the record itself can be missing.
        """
        if not self.kb_id:
            raise ValueError("Immutable knowledgebase identity is required")
        if self._stream_ready:
            return
        stream_cls = self.schema.package.GraphStream
        with self._stream_lock():
            with self._transaction("read"):
                streams = self._manager(stream_cls).all()
                if streams:
                    if len(streams) != 1 or streams[0].stream_kb_id.value != self.kb_id:
                        raise GraphStreamConflict("KB_ID_MISMATCH")
                    self._stream_ready = True
                    return
            with self._transaction("write"):
                self._manager(stream_cls).insert(stream_cls(**self._wrap_values(stream_cls, {
                    "stream_kb_id": self.kb_id,
                    "data_epoch": str(uuid4()),
                    "applied_sequence": 0,
                })))
            self._stream_ready = True

    def _stream(self) -> Any:
        stream = self._manager(self.schema.package.GraphStream).filter(stream_kb_id=self.kb_id).first()
        if stream is None:
            raise GraphStreamConflict("STREAM_NOT_INITIALIZED")
        return stream

    @staticmethod
    def _checkpoint(stream: Any) -> dict[str, Any]:
        return {
            "kb_id": stream.stream_kb_id.value, "data_epoch": stream.data_epoch.value,
            "applied_sequence": stream.applied_sequence.value,
            "applied_batch_id": stream.applied_batch_id.value if stream.applied_batch_id else None,
        }

    def get_snapshot(self) -> dict[str, Any]:
        self.ensure_stream()
        with self._transaction("read"):
            graph = self.get_full_graph()
            graph["checkpoint"] = self._checkpoint(self._stream())
            return graph

    def get_checkpoint(self) -> dict[str, Any]:
        """Read the one stream checkpoint without scanning the graph.

        Read-only: a database whose stream was never initialized raises
        ``GraphStreamConflict("STREAM_NOT_INITIALIZED")`` instead of creating it.
        """
        with self._transaction("read"):
            return self._checkpoint(self._stream())

    def advance_epoch(self) -> None:
        """Called only under HP maintenance ownership after accepted work drains."""
        self.ensure_stream()
        with self._stream_lock(), self._transaction("write"):
            stream = self._stream()
            self._replace_attributes(stream, {"data_epoch": str(uuid4()), "applied_sequence": 0, "applied_batch_id": None})

    def apply_delta(self, batch: dict[str, Any]) -> dict[str, Any]:
        started = perf_counter()
        if batch.get("format_version") not in (1, 2, 3):
            raise ValueError("Unsupported delta format version")
        if batch["format_version"] == 1 and "actions" in batch:
            raise ValueError("Legacy deltas cannot contain activity actions")
        if batch["format_version"] == 2 and not isinstance(batch.get("actions"), list):
            raise ValueError("Semantic deltas require an ordered actions array")
        if batch["format_version"] < 3 and "inputs" in batch:
            raise ValueError("Ordered activity inputs require semantic format 3")
        if batch["format_version"] == 3 and ("actions" in batch or not isinstance(batch.get("inputs"), list)):
            raise ValueError("Semantic format 3 requires inputs instead of actions")
        actions = [CapturedAction.model_validate(action) for action in batch.get("actions", [])]
        inputs = parse_activity_inputs(batch["inputs"]) if batch["format_version"] == 3 else []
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
        applied_cls = self.schema.package.GraphAppliedBatch
        activity = ChangesService(self.db, self.schema_name, self.kb_id) if batch["format_version"] in (2, 3) else None
        activity_revision = None
        with self._stream_lock():
            mutation_started = perf_counter()
            with self._transaction("write") as tx:
                stream = self._stream()
                if batch["data_epoch"] != stream.data_epoch.value:
                    raise GraphStreamConflict("DATA_EPOCH_MISMATCH")
                applied = self._manager(applied_cls).filter(applied_batch_id=batch["batch_id"]).first()
                if applied is not None:
                    if applied.data_epoch.value != batch["data_epoch"] or applied.applied_sequence.value != sequence:
                        raise GraphStreamConflict("BATCH_ID_CONFLICT")
                else:
                    if sequence != stream.applied_sequence.value + 1:
                        raise GraphStreamConflict("SEQUENCE_GAP" if sequence > stream.applied_sequence.value else "SEQUENCE_CONFLICT")
                    for arrow_uuid in batch.get("deleted_arrows", []):
                        self.delete_arrow(arrow_uuid)
                    concepts_by_uuid: dict[str, Any] = {}
                    new_concepts: dict[type[Any], list[Any]] = {}
                    wiki_values = {entry["concept_uuid"]: entry["wiki_content"] for entry in batch.get("wikis", [])}
                    concept_payloads = batch.get("concepts", [])
                    existing_concepts = self._record_classes("concept", "concept_uuid", [payload["concept_uuid"] for payload in concept_payloads])
                    for payload in concept_payloads:
                        identity = payload["concept_uuid"]
                        existing_cls = existing_concepts.get(identity)
                        if existing_cls is None:
                            if identity in wiki_values:
                                payload = {**payload, "wiki_content": wiki_values.pop(identity)}
                            concept = self._concept_from_payload(payload)
                            new_concepts.setdefault(type(concept), []).append(concept)
                        else:
                            concept = self._update_delta_concept(payload, existing_cls)
                        if not isinstance(concept, _DeltaRecord):
                            concepts_by_uuid[identity] = concept
                    for concept_cls, concepts in new_concepts.items():
                        self._manager(concept_cls).insert_many(concepts)
                    new_arrows: dict[type[Any], list[Any]] = {}
                    arrow_payloads = batch.get("arrows", [])
                    existing_arrows = self._record_classes("arrow", "arrow_uuid", [payload["arrow_uuid"] for payload in arrow_payloads])
                    for payload in arrow_payloads:
                        self._upsert_delta_arrow(payload, concepts_by_uuid, new_arrows, existing_arrows)
                    for arrow_cls, arrows in new_arrows.items():
                        self._manager(arrow_cls).insert_many(arrows)
                    for identity, wiki_content in wiki_values.items():
                        concept = concepts_by_uuid.get(identity)
                        if concept is None:
                            concept_cls = existing_concepts.get(identity)
                            if concept_cls is None:
                                concept_cls = self._record_classes("concept", "concept_uuid", [identity]).get(identity)
                            if concept_cls is None:
                                raise LookupError(f"Wiki concept '{identity}' was not found")
                            concept = self._read_delta_record(concept_cls, "concept_uuid", identity, {"wiki_content": wiki_content})
                        self._replace_attributes(concept, {"wiki_content": wiki_content}, touch=True)
                    # Capture only actual lifecycle wiki ownership while the
                    # concept still exists, after this batch's current wiki writes.
                    # Technical rebuild/deletion arrays cannot invent an action.
                    deleted_wiki_ids = activity.existing_target_ids(tx, "wiki", {
                        change.object_id for action in [*actions, *inputs] if isinstance(action, GraphAction)
                        for change in action.changes
                        if isinstance(change, GraphRecordChange) and change.object_kind == "concept"
                        and change.before is not None and change.after is None
                    }) if activity is not None else set()
                    for concept_uuid in batch.get("deleted_concepts", []):
                        self.delete_concept(concept_uuid)
                    if new_concepts or new_arrows:
                        count = self._conn.execute(
                            "match { $record isa concept; } or { $record isa arrow; }; reduce $count = count;"
                        )[0]["count"]["value"]
                        if count > MAX_GRAPH_RECORDS:
                            raise GraphCapacityExceeded()
                    if activity is not None:
                        if batch["format_version"] == 3:
                            activity_revision = activity.project_inputs(tx, inputs, deleted_wiki_ids=deleted_wiki_ids)
                        elif actions:
                            activity_revision = activity.project(tx, actions, deleted_wiki_ids=deleted_wiki_ids)
                    self._replace_attributes(stream, {"applied_sequence": sequence, "applied_batch_id": batch["batch_id"]})
                    self._manager(applied_cls).insert(applied_cls(**self._wrap_values(applied_cls, {
                        "applied_batch_id": batch["batch_id"],
                        "data_epoch": batch["data_epoch"],
                        "applied_sequence": sequence,
                    })))
                checkpoint = self._checkpoint(stream)
                if activity is not None and activity_revision is None:
                    activity_revision = activity.revision(tx)
                commit_started = perf_counter()
            finished = perf_counter()
        return {**({"activity_revision": activity_revision} if activity_revision is not None else {}), "checkpoint": checkpoint, "timings": {
            "affected_records_ms": (commit_started - mutation_started) * 1000,
            "commit_ms": (finished - commit_started) * 1000,
            "total_ms": (finished - started) * 1000,
        }}

    def _replace_attributes(self, instance: Any, values: dict[str, Any], *, touch: bool = False) -> bool:
        """Rewrite only the changed attributes of ``instance`` in the open transaction."""

        model_cls = instance.model_cls if isinstance(instance, _DeltaRecord) else type(instance)
        fields = self.schema.fields(model_cls)
        replacements: dict[str, tuple[FieldSpec, Any]] = {}
        for api_name, value in values.items():
            spec = fields.get(attribute_field(api_name))
            if spec is None:
                raise ValueError(f"Unknown attribute '{api_name}' for type '{type_label(model_cls)}'")
            wrapped = _wrap(spec, value)
            current = instance.values.get(spec.name) if isinstance(instance, _DeltaRecord) else getattr(instance, spec.name, None)
            if not _same_value(spec, current, wrapped):
                replacements[spec.name] = (spec, wrapped)
        if not replacements:
            return False
        if touch:
            spec = fields["updated_at"]
            replacements[spec.name] = (spec, _wrap(spec, _utc_now()))
        key_field = next(name for name in _KEY_FIELDS if name in fields)
        key_value = instance.values[key_field] if isinstance(instance, _DeltaRecord) else getattr(instance, key_field)
        match = (
            f"$record isa {type_label(model_cls)}, "
            f"has {key_field} {format_value(key_value)};"
        )
        delete_matches: list[str] = []
        deletions: list[str] = []
        insertions: list[str] = []
        for index, (name, (spec, wrapped)) in enumerate(replacements.items()):
            current = instance.values.get(name) if isinstance(instance, _DeltaRecord) else getattr(instance, name, None)
            # Required ownerships exist by schema, so updated_at need not be read by a patch.
            if spec.required or (current is not None and current != ()):
                delete_matches.append(f"$record has {name} $old_{index};")
                deletions.append(f"has $old_{index} of $record;")
            items = wrapped if spec.multi_valued else ([] if wrapped is None else [wrapped])
            insertions.extend(f"has {name} {format_value(item)}" for item in items)
        if deletions:
            self._conn.execute(f"match {match} {' '.join(delete_matches)} delete {' '.join(deletions)}")
        if insertions:
            self._conn.execute(f"match {match} insert $record {', '.join(insertions)};")
        for name, (_spec, wrapped) in replacements.items():
            if isinstance(instance, _DeltaRecord):
                instance.values[name] = wrapped
            else:
                setattr(instance, name, wrapped)
        return True

    def _record_classes(self, root_label: str, key_field: str, identities: list[str]) -> dict[str, type[Any]]:
        if not identities:
            return {}
        alternatives = " or ".join(
            f"{{ $record has {key_field} {format_value(identity)}; }}" for identity in identities
        )
        rows = self._conn.execute(
            f"match $record isa! $record_type; $record_type sub {root_label}; {alternatives}; "
            f'fetch {{"identity": $record.{key_field}, "type_name": label($record_type)}};'
        )
        resolve = self.schema.concept_class if root_label == "concept" else self.schema.arrow_class
        result = {}
        for row in rows:
            model_cls = resolve(row["type_name"])
            if model_cls is None:
                raise ValueError(f"Invalid stored {root_label} type '{row['type_name']}'")
            result[row["identity"]] = model_cls
        return result

    def _read_delta_record(self, model_cls: type[Any], key_field: str, identity: str, values: dict[str, Any]) -> _DeltaRecord:
        specs = self.schema.fields(model_cls)
        names: set[str] = set()
        for api_name in values:
            name = attribute_field(api_name)
            spec = specs.get(name)
            if spec is None:
                raise ValueError(f"Unknown attribute '{api_name}' for type '{type_label(model_cls)}'")
            names.add(name)
        current = {key_field: specs[key_field].wrapper(identity)}
        if not names:
            return _DeltaRecord(model_cls, current)
        projection = ", ".join(f'"{name}": [$record.{name}]' for name in sorted(names))
        rows = self._conn.execute(
            f"match $record isa {type_label(model_cls)}, has {key_field} {format_value(identity)}; "
            f"fetch {{{projection}}};"
        )
        if not rows:
            raise LookupError(f"Record '{identity}' was not found")
        for name, stored in rows[0].items():
            spec = specs[name]
            current[name] = _wrap(spec, stored if spec.multi_valued else (stored[0] if stored else None))
        return _DeltaRecord(model_cls, current)

    def _target_fields(self, target_cls: type[Any], values: dict[str, Any]) -> dict[str, Any]:
        """Ignore only schema-known null tombstones from replaced typed scopes."""
        target_fields = self.schema.fields(target_cls)
        known_fields = (
            self.schema.concept_attribute_names
            if target_cls in self.schema.concept_classes else self.schema.arrow_attribute_names
        )
        result = {}
        for api_name, value in values.items():
            name = attribute_field(api_name)
            if name in target_fields:
                result[api_name] = value
            elif name not in known_fields or value is not None:
                raise ValueError(f"Unknown attribute '{api_name}' for type '{type_label(target_cls)}'")
        return result

    def _connected_arrows(self, concept: Any) -> list[Any]:
        rows = self._conn.execute(
            f"match $concept isa concept, has concept_uuid {format_value(concept.concept_uuid)}; "
            "$incident isa arrow; "
            "{ $incident links (source: $concept); } or { $incident links (target: $concept); }; "
            'fetch {"arrow_uuid": $incident.arrow_uuid};'
        )
        arrows = []
        for arrow_uuid in {row["arrow_uuid"] for row in rows}:
            arrow = self._get_arrow_entity(arrow_uuid)
            if arrow is not None:
                arrows.append(arrow)
        return arrows

    def _update_delta_concept(self, payload: dict[str, Any], existing_cls: type[Any]) -> Any:
        type_name = payload.get("type_name", type_label(existing_cls))
        concept_cls = self.schema.concept_class(type_name)
        if concept_cls is None:
            raise ValueError(f"Concept type '{type_name}' is not allowed for schema '{self.schema_name}'")
        fields = {key: value for key, value in payload.items() if key in BASE_CONCEPT_FIELDS}
        fields.update(self._payload_attributes(payload))
        fields = self._target_fields(concept_cls, fields)
        if concept_cls is existing_cls:
            existing = self._read_delta_record(existing_cls, "concept_uuid", payload["concept_uuid"], fields)
            self._replace_attributes(existing, fields, touch=True)
            return existing
        existing = self._get_concept_entity(payload["concept_uuid"])
        old = _concept_to_response(existing)
        allowed = {api_field(name) for name in self.schema.fields(concept_cls)}
        merged = {key: value for key, value in old.items() if key in allowed}
        merged.update(fields)
        merged["type_name"] = type_name
        merged["updated_at"] = _utc_now()
        replacement = self._concept_from_payload(merged)
        connected = self._connected_arrows(existing)
        arrow_payloads = [_arrow_to_response(arrow) for arrow in connected]
        for arrow in connected:
            self._manager(type(arrow)).delete(arrow)
        self._manager(existing_cls).delete(existing)
        self._manager(concept_cls).insert(replacement)
        for arrow in arrow_payloads:
            self._upsert_delta_arrow(arrow)
        return replacement

    def _upsert_delta_arrow(
        self,
        payload: dict[str, Any],
        concepts_by_uuid: dict[str, Any] | None = None,
        new_arrows: dict[type[Any], list[Any]] | None = None,
        existing_classes: dict[str, type[Any]] | None = None,
    ) -> None:
        identity = payload["arrow_uuid"]
        if existing_classes is None:
            existing_classes = self._record_classes("arrow", "arrow_uuid", [identity])
        existing_cls = existing_classes.get(identity)
        type_name = payload.get("type_name") or type_label(existing_cls or self.schema.default_arrow_class)
        arrow_cls = self.schema.arrow_class(type_name)
        if arrow_cls is None:
            raise ValueError(f"Invalid arrow type '{type_name}'")
        fields = {key: value for key, value in payload.items() if key in _ARROW_UPDATE_FIELDS}
        fields.update(self._arrow_payload_attributes(payload))
        fields = self._target_fields(arrow_cls, fields)
        if existing_cls is None or arrow_cls is not existing_cls:
            existing = self._get_arrow_entity(identity) if existing_cls is not None else None
            merged = _arrow_to_response(existing) if existing is not None else {}
            if existing_cls is not None:
                allowed = {api_field(name) for name in self.schema.fields(arrow_cls)}
                merged = {key: value for key, value in merged.items() if key in allowed or key in {"source_concept_uuid", "target_concept_uuid"}}
                merged["updated_at"] = _utc_now()
            merged.update(fields)
            for field in ("arrow_uuid", "created_at", "source_concept_uuid", "target_concept_uuid"):
                if field in payload:
                    merged[field] = payload[field]
            if existing_cls is None and "updated_at" in payload:
                merged["updated_at"] = payload["updated_at"]
            endpoints = {}
            for role in ("source", "target"):
                concept_uuid = merged.get(f"{role}_concept_uuid")
                if not isinstance(concept_uuid, str) or not concept_uuid.strip():
                    raise ValueError(f"{role}_concept_uuid must be a nonempty string")
                endpoint = concepts_by_uuid.get(concept_uuid) if concepts_by_uuid is not None else None
                if endpoint is None:
                    endpoint = self._get_concept_entity(concept_uuid)
                if endpoint is None:
                    raise LookupError(f"Arrow references missing {role} concept '{concept_uuid}'")
                endpoints[role] = endpoint
                if concepts_by_uuid is not None:
                    concepts_by_uuid[concept_uuid] = endpoint
            replacement = self._build_arrow(arrow_cls, merged, endpoints["source"], endpoints["target"], self._arrow_payload_attributes(merged))
            if existing is not None:
                self._manager(existing_cls).delete(existing)
            if existing_cls is None and new_arrows is not None:
                new_arrows.setdefault(type(replacement), []).append(replacement)
            else:
                self._manager(arrow_cls).insert(replacement)
            return
        existing = self._read_delta_record(existing_cls, "arrow_uuid", identity, fields)
        changed_roles = False
        arrow_literal = format_value(identity)
        for role in ("source", "target"):
            field = f"{role}_concept_uuid"
            if field not in payload:
                continue
            concept_uuid = payload[field]
            if not isinstance(concept_uuid, str) or not concept_uuid.strip():
                raise ValueError(f"{field} must be a nonempty string")
            current = self._conn.execute(
                f"match $arrow isa arrow, has arrow_uuid {arrow_literal}, links ({role}: $player); "
                'fetch {"identity": $player.concept_uuid};'
            )
            if current and current[0]["identity"] == concept_uuid:
                continue
            if concept_uuid not in self._record_classes("concept", "concept_uuid", [concept_uuid]):
                raise LookupError(f"Arrow references missing {role} concept '{concept_uuid}'")
            self._conn.execute(
                f"match $arrow isa arrow, has arrow_uuid {arrow_literal}, links ({role}: $old); "
                f"delete links ({role}: $old) of $arrow;"
            )
            self._conn.execute(
                f"match $arrow isa arrow, has arrow_uuid {arrow_literal}; "
                f"$player isa concept, has concept_uuid {format_value(concept_uuid)}; "
                f"insert $arrow links ({role}: $player);"
            )
            changed_roles = True
        if changed_roles:
            fields["updated_at"] = _utc_now()
        self._replace_attributes(existing, fields, touch=True)

    def _manager(self, model_cls: type[Any]) -> Any:
        return model_cls.manager(self._conn)

    def _in_write_transaction(self) -> bool:
        # TypeBridge typed queries run on a Database or a read transaction only.
        return isinstance(self._conn, TransactionContext) and self._conn.tx_type != TransactionType.READ

    def _all_concept_entities(self) -> list[Any]:
        """Every concept, hydrated as its concrete generated class."""

        if self._in_write_transaction():
            concepts: list[Any] = []
            for concept_cls in self.schema.concept_classes:
                concepts.extend(self._manager(concept_cls).all())
            return concepts
        return self._all_by_key(self.schema.concept_root, "concept_uuid")

    def _all_arrow_entities(self) -> list[Any]:
        """Every arrow, hydrated as its concrete generated class with its players."""

        if self._in_write_transaction():
            arrows: list[Any] = []
            for arrow_cls in self.schema.arrow_classes:
                arrows.extend(self._manager(arrow_cls).all())
            return arrows
        return self._all_by_key(self.schema.arrow_root, "arrow_uuid")

    def _all_by_key(self, root: type[Any], key: str) -> list[Any]:
        """Every instance of ``root``'s subtypes, read in key-ordered pages."""

        if self._conn is self.db:
            # Pages must share one snapshot so concurrent writes cannot shift rows.
            with self._transaction("read"):
                return self._all_by_key(root, key)
        results: list[Any] = []
        while True:
            session = root.query(self._conn)
            record = session.subtypes(root)
            key_field = record.field(getattr(root, key))
            query = session.query(record)
            if results:
                query = query.where(key_field.gt(getattr(results[-1], key)))
            rows = query.rows(limit=GRAPH_PAGE_SIZE, order_by=[key_field.asc()])
            results.extend(rows)
            # Past the capacity the caller rejects the read; stop scanning.
            if len(rows) < GRAPH_PAGE_SIZE or len(results) > MAX_GRAPH_RECORDS:
                return results

    def _concept_class_for(self, type_name: str) -> tuple[type[Any], bool]:
        """Concrete class for ``type_name`` and whether its attributes apply."""

        concept_cls = self.schema.concept_class(type_name)
        if concept_cls is not None:
            return concept_cls, True
        unidentified = self.schema.unidentified_concept_class
        if type_name and type_name != type_label(unidentified):
            raise ValueError(
                f"Concept type '{type_name}' is not allowed for schema '{self.schema_name}'"
            )
        return unidentified, False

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
        """Create a concept using the appropriate concrete generated class.

        If a concept with the same concept_uuid already exists, it is updated
        instead of inserted, preventing duplicate-key violations.
        """

        concept_cls, attributes_apply = self._concept_class_for(type_name)
        extra_attributes = dict(attributes or {}) if attributes_apply else {}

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

        concept = self._build_concept_instance(
            concept_cls,
            {
                "concept_uuid": concept_uuid,
                "label": label,
                "description": description,
                "position_x": position_x,
                "position_y": position_y,
                "is_unplaced": is_unplaced,
                "created_at": created_at,
                "updated_at": updated_at,
                "wiki_content": wiki_content,
            },
            extra_attributes,
        )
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
        single polymorphic existence query with no attribute fetching, so it
        stays cheap regardless of graph size. Used by the startup-status probe
        that Hocuspocus polls before every connect — it must not deserialize
        the full graph (see ``get_internal_kb_startup_status``).
        """

        session = self.schema.concept_root.query(self._conn)
        concept = session.subtypes(self.schema.concept_root)
        return session.query(concept).exists_by(concept)

    def _normalize_subset_response(self, concept: dict[str, Any]) -> dict[str, Any]:
        """Return the subset field as a list."""

        field_name = self.schema.graph_subset_field
        if not field_name:
            return concept
        value = concept.get(field_name)
        concept[field_name] = list(value) if isinstance(value, (list, tuple)) else []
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

        self._set_fields(concept, base_updates)
        self._set_fields(concept, attribute_updates)
        self._touch(concept)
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

        arrow_cls = self.schema.default_arrow_class
        arrow = self._build_arrow(
            arrow_cls,
            {
                "arrow_uuid": arrow_uuid,
                "label_forward": label_forward,
                "label_backward": label_backward,
                "description": description,
                "flipped_direction": flipped_direction,
                "created_at": created_at,
                "updated_at": updated_at,
            },
            source,
            target,
            {},
        )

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

        self._set_fields(
            arrow,
            {
                field_name: value
                for field_name, value in updates.items()
                if field_name in _ARROW_UPDATE_FIELDS and value is not None
            },
        )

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

        self._touch(arrow)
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
        if len(concepts) + len(arrows) > MAX_GRAPH_RECORDS:
            raise GraphCapacityExceeded()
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

    def _build_concept_instance(
        self,
        concept_cls: type[Any],
        base: dict[str, Any],
        attributes: dict[str, Any],
    ) -> Any:
        now = _utc_now()
        values: dict[str, Any] = {
            "concept_uuid": str(base["concept_uuid"]),
            "label": str(base.get("label") or ""),
            "description": str(base.get("description") or ""),
            "position_x": base.get("position_x") or 0.0,
            "position_y": base.get("position_y") or 0.0,
            "is_unplaced": bool(base.get("is_unplaced", False)),
            "created_at": _normalize_datetime_for_typedb(base.get("created_at")) or now,
            "updated_at": _normalize_datetime_for_typedb(base.get("updated_at")) or now,
        }
        if base.get("wiki_content") is not None:
            values["wiki_content"] = str(base["wiki_content"])
        return concept_cls(**self._wrap_values(concept_cls, {**values, **attributes}))

    def _concept_from_payload(self, payload: dict[str, Any]) -> Any:
        concept_cls, _ = self._concept_class_for(str(payload.get("type_name", "")))
        attributes = self._target_fields(concept_cls, self._payload_attributes(payload))
        return self._build_concept_instance(concept_cls, payload, attributes)

    def _build_arrow(
        self,
        arrow_cls: type[Any],
        base: dict[str, Any],
        source: Any,
        target: Any,
        attributes: dict[str, Any],
    ) -> Any:
        now = _utc_now()
        values: dict[str, Any] = {
            "arrow_uuid": str(base["arrow_uuid"]),
            "label_forward": str(base.get("label_forward") or ""),
            "label_backward": str(base.get("label_backward") or ""),
            "description": str(base.get("description") or ""),
            "flipped_direction": bool(base.get("flipped_direction", False)),
            "created_at": _normalize_datetime_for_typedb(base.get("created_at")) or now,
            "updated_at": _normalize_datetime_for_typedb(base.get("updated_at")) or now,
        }
        return arrow_cls(
            source=source,
            target=target,
            **self._wrap_values(arrow_cls, {**values, **attributes}),
        )

    def _arrow_from_payload(self, payload: dict[str, Any], concepts_by_uuid: dict[str, Any]) -> Any:
        type_name = str(payload.get("type_name", ""))
        arrow_cls = self.schema.arrow_class(type_name) if type_name else None
        if arrow_cls is None:
            if type_name:
                raise ValueError(
                    f"Arrow type '{type_name}' is not allowed for schema '{self.schema_name}'"
                )
            arrow_cls = self.schema.default_arrow_class
        return self._build_arrow(
            arrow_cls,
            payload,
            concepts_by_uuid[str(payload["source_concept_uuid"])],
            concepts_by_uuid[str(payload["target_concept_uuid"])],
            self._target_fields(arrow_cls, self._arrow_payload_attributes(payload)),
        )

    # ── Wiki Content CRUD ────────────────────────────────────────

    def get_wiki_content(self, concept_uuid: str) -> str | None:
        """Get wiki_content for a concept. Returns None if concept not found."""

        concept = self._get_concept_entity(concept_uuid)
        if concept is None:
            return None
        wiki = concept.wiki_content
        return "" if wiki is None else wiki.value or ""

    def update_wiki_content(self, concept_uuid: str, wiki_content: str) -> bool:
        """Update wiki_content on a concept. Returns False if concept not found."""

        concept = self._get_concept_entity(concept_uuid)
        if concept is None:
            return False

        self._set_fields(concept, {"wiki_content": wiki_content})
        self._touch(concept)
        type(concept).manager(self._conn).update(concept)
        return True

    # ── Private Helpers ──────────────────────────────────────────

    def _wrap_values(self, model_cls: type[Any], values: dict[str, Any]) -> dict[str, Any]:
        """Wrap API-named values into ``model_cls``'s generated attribute classes."""

        fields = self.schema.fields(model_cls)
        wrapped: dict[str, Any] = {}
        for api_name, value in values.items():
            spec = fields.get(attribute_field(api_name))
            if spec is None:
                raise ValueError(
                    f"Unknown attribute '{api_name}' for type '{type_label(model_cls)}'"
                )
            wrapped[spec.name] = _wrap(spec, value)
        return wrapped

    def _set_fields(self, model: Any, values: dict[str, Any]) -> None:
        model_cls = type(model)
        fields = self.schema.fields(model_cls)
        for api_name, value in values.items():
            spec = fields.get(attribute_field(api_name))
            if spec is None:
                raise ValueError(
                    f"Unknown attribute '{api_name}' for concept type '{type_label(model_cls)}'"
                )
            setattr(model, spec.name, _wrap(spec, value))

    def _touch(self, model: Any) -> None:
        self._set_fields(model, {"updated_at": _utc_now()})

    def _get_concept_entity(self, concept_uuid: str) -> Any | None:
        if self._in_write_transaction():
            for concept_cls in self.schema.concept_classes:
                concept = self._manager(concept_cls).filter(concept_uuid=concept_uuid).first()
                if concept is not None:
                    return concept
            return None
        root = self.schema.concept_root
        session = root.query(self._conn)
        concept = session.subtypes(root)
        return session.query(concept).where(
            concept.field(root.concept_uuid).eq(self._uuid(root, "concept_uuid", concept_uuid))
        ).first()

    def _get_arrow_entity(self, arrow_uuid: str) -> Any | None:
        if self._in_write_transaction():
            for arrow_cls in self.schema.arrow_classes:
                arrow = self._manager(arrow_cls).filter(arrow_uuid=arrow_uuid).first()
                if arrow is not None:
                    return arrow
            return None
        root = self.schema.arrow_root
        session = root.query(self._conn)
        arrow = session.subtypes(root)
        return session.query(arrow).where(
            arrow.field(root.arrow_uuid).eq(self._uuid(root, "arrow_uuid", arrow_uuid))
        ).first()

    def _uuid(self, model_cls: type[Any], field_name: str, value: str) -> Any:
        return self.schema.fields(model_cls)[field_name].wrapper(value)

