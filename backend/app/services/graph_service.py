from __future__ import annotations

from datetime import datetime, timezone
import logging
from typing import Any

from type_bridge.session import TransactionContext
from typedb.driver import TransactionType

from app.models.schemas import (
    FieldSpec,
    GraphSchema,
    api_field,
    attribute_field,
    require_graph_schema,
    type_label,
)


logger = logging.getLogger(__name__)

# Graph reads are bounded; TypeBridge typed queries require an explicit limit.
GRAPH_QUERY_LIMIT = 100_000

# Base concept fields settable through update payloads (API names).
BASE_CONCEPT_FIELDS = ("label", "description", "wiki_content", "position_x", "position_y", "is_unplaced")
_ARROW_UPDATE_FIELDS = ("label_forward", "label_backward", "description", "flipped_direction")


def _utc_now() -> datetime:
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


class GraphService:
    """Domain-agnostic graph CRUD service.

    Knowledgebase isolation is enforced at the database boundary. ``db``
    already points to the authorized knowledgebase database, and every model
    class comes from that knowledgebase schema's generated package.

    Identity model:
    - UUIDv7 (concept_uuid / arrow_uuid): canonical public identity
    - TypeDB iid: internal-only, never exposed
    """

    def __init__(self, db: Any, schema_name: str):
        self.db = db
        # Active connection used by all manager() calls. Defaults to the
        # Database (one transaction per operation). During upsert_full_graph
        # this is temporarily swapped to a single write TransactionContext so
        # every read/write shares ONE transaction (see upsert_full_graph).
        self._conn = db
        self.schema_name = schema_name
        self.schema: GraphSchema = require_graph_schema(schema_name)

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
        session = self.schema.concept_root.query(self._conn)
        concept = session.subtypes(self.schema.concept_root)
        return session.query(concept).rows(limit=GRAPH_QUERY_LIMIT)

    def _all_arrow_entities(self) -> list[Any]:
        """Every arrow, hydrated as its concrete generated class with its players."""

        if self._in_write_transaction():
            arrows: list[Any] = []
            for arrow_cls in self.schema.arrow_classes:
                arrows.extend(self._manager(arrow_cls).all())
            return arrows
        session = self.schema.arrow_root.query(self._conn)
        arrow = session.subtypes(self.schema.arrow_root)
        return session.query(arrow).rows(limit=GRAPH_QUERY_LIMIT)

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

        concept = self._get_concept_entity(concept_uuid)
        if concept is None:
            return False

        for arrow in self._all_arrow_entities():
            if concept_uuid in (arrow.source.concept_uuid.value, arrow.target.concept_uuid.value):
                type(arrow).manager(self._conn).delete(arrow)

        type(concept).manager(self._conn).delete(concept)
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

    def upsert_full_graph(
        self,
        concepts: list[dict[str, Any]],
        arrows: list[dict[str, Any]],
    ) -> dict[str, list[dict[str, Any]]]:
        """Full-graph reconciliation via upsert.

        Performance: the entire reconciliation (existence prefetch, creates,
        updates, and orphan deletes) runs inside a SINGLE TypeDB write
        transaction. ``self._conn`` is swapped to that transaction so every
        ``manager(self._conn)`` call in the helpers below shares it, instead of
        opening one transaction per record (the previous N+1 behaviour). The
        transaction commits on clean exit of the ``with`` block and rolls back
        on any exception, so a failed upsert never leaves a partial graph.
        """

        desired_concept_uuids = [concept["concept_uuid"] for concept in concepts]
        desired_arrow_uuids = [arrow["arrow_uuid"] for arrow in arrows]

        if len(desired_concept_uuids) != len(set(desired_concept_uuids)):
            raise ValueError("Duplicate concept_uuid values are not allowed in bulk upsert")

        if len(desired_arrow_uuids) != len(set(desired_arrow_uuids)):
            raise ValueError("Duplicate arrow_uuid values are not allowed in bulk upsert")

        desired_concept_uuid_set = set(desired_concept_uuids)
        desired_arrow_uuid_set = set(desired_arrow_uuids)

        with self.db.transaction("write") as tx:
            previous_conn = self._conn
            self._conn = tx
            try:
                self._reconcile_full_graph(
                    concepts,
                    arrows,
                    desired_concept_uuid_set,
                    desired_arrow_uuid_set,
                )
            finally:
                self._conn = previous_conn

        # Transaction has committed; read the persisted graph back in its own
        # (default per-call) transaction for the response.
        return self.get_full_graph()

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
        concept_cls, attributes_apply = self._concept_class_for(str(payload.get("type_name", "")))
        attributes = self._payload_attributes(payload) if attributes_apply else {}
        return self._build_concept_instance(concept_cls, payload, attributes)

    def _apply_concept_payload(self, concept: Any, payload: dict[str, Any]) -> None:
        self._set_fields(
            concept,
            {
                field_name: payload[field_name]
                for field_name in BASE_CONCEPT_FIELDS
                if payload.get(field_name) is not None
            },
        )
        self._set_fields(concept, self._payload_attributes(payload))
        self._touch(concept)
        self._manager(type(concept)).update(concept)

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
            self._arrow_payload_attributes(payload),
        )

    def _apply_arrow_payload(
        self,
        arrow: Any,
        payload: dict[str, Any],
        concepts_by_uuid: dict[str, Any],
    ) -> None:
        self._set_fields(
            arrow,
            {
                "label_forward": str(payload.get("label_forward", "")),
                "label_backward": str(payload.get("label_backward", "")),
                "description": str(payload.get("description", "")),
                "flipped_direction": bool(payload.get("flipped_direction", False)),
                **self._arrow_payload_attributes(payload),
            },
        )
        arrow.source = concepts_by_uuid[str(payload["source_concept_uuid"])]
        arrow.target = concepts_by_uuid[str(payload["target_concept_uuid"])]
        self._touch(arrow)
        self._manager(type(arrow)).update(arrow)

    def _reconcile_full_graph(
        self,
        concepts: list[dict[str, Any]],
        arrows: list[dict[str, Any]],
        desired_concept_uuid_set: set[str],
        desired_arrow_uuid_set: set[str],
    ) -> None:
        for arrow_payload in arrows:
            arrow_uuid = str(arrow_payload["arrow_uuid"])
            source_uuid = str(arrow_payload["source_concept_uuid"])
            target_uuid = str(arrow_payload["target_concept_uuid"])
            if source_uuid not in desired_concept_uuid_set:
                raise ValueError(
                    f"Arrow '{arrow_uuid}' references missing source concept '{source_uuid}'"
                )
            if target_uuid not in desired_concept_uuid_set:
                raise ValueError(
                    f"Arrow '{arrow_uuid}' references missing target concept '{target_uuid}'"
                )

        existing_concepts = self._all_concept_entities()
        existing_arrows = self._all_arrow_entities()
        existing_concepts_by_uuid = {
            concept.concept_uuid.value: concept for concept in existing_concepts
        }
        existing_arrows_by_uuid = {
            arrow.arrow_uuid.value: arrow for arrow in existing_arrows
        }
        concepts_by_uuid = dict(existing_concepts_by_uuid)

        new_concepts_by_class: dict[type[Any], list[Any]] = {}
        for payload in concepts:
            concept_uuid = str(payload["concept_uuid"])
            existing = existing_concepts_by_uuid.get(concept_uuid)
            if existing is not None:
                self._apply_concept_payload(existing, payload)
                continue
            concept = self._concept_from_payload(payload)
            new_concepts_by_class.setdefault(type(concept), []).append(concept)
            concepts_by_uuid[concept_uuid] = concept

        for concept_cls, instances in new_concepts_by_class.items():
            self._manager(concept_cls).put_many(instances)

        new_arrows_by_class: dict[type[Any], list[Any]] = {}
        for payload in arrows:
            arrow_uuid = str(payload["arrow_uuid"])
            existing = existing_arrows_by_uuid.get(arrow_uuid)
            if existing is not None:
                self._apply_arrow_payload(existing, payload, concepts_by_uuid)
                continue
            arrow = self._arrow_from_payload(payload, concepts_by_uuid)
            new_arrows_by_class.setdefault(type(arrow), []).append(arrow)

        for arrow_cls, instances in new_arrows_by_class.items():
            self._manager(arrow_cls).put_many(instances)

        for arrow_uuid, arrow in existing_arrows_by_uuid.items():
            if arrow_uuid not in desired_arrow_uuid_set:
                self._manager(type(arrow)).delete(arrow)

        for concept_uuid, concept in existing_concepts_by_uuid.items():
            if concept_uuid not in desired_concept_uuid_set:
                self._manager(type(concept)).delete(concept)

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

    def bulk_update_wiki_content(
        self, wikis: list[dict[str, str]]
    ) -> int:
        """Bulk update wiki_content for multiple concepts.

        Each entry must have 'concept_uuid' and 'wiki_content' keys.
        Returns the number of concepts successfully updated.
        """

        updated = 0
        for entry in wikis:
            concept_uuid = entry.get("concept_uuid", "")
            wiki_content = entry.get("wiki_content", "")
            if concept_uuid and self.update_wiki_content(concept_uuid, wiki_content):
                updated += 1
        return updated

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

