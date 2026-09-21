from __future__ import annotations

from datetime import datetime, timezone
import logging
from typing import Any, get_args, get_origin
import types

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


BASE_CONCEPT_FIELDS = {
    "label": Label,
    "description": Description,
    "wiki_content": WikiContent,
    "position_x": PositionX,
    "position_y": PositionY,
    "is_unplaced": IsUnplaced,
}


def _utc_now() -> datetime:
    return datetime.utcnow()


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

    def __init__(self, db: Any, schema_name: str):
        self.db = db
        # Active connection used by all manager() calls. Defaults to the
        # Database (one transaction per operation). During upsert_full_graph
        # this is temporarily swapped to a single write TransactionContext so
        # every read/write shares ONE transaction (see upsert_full_graph).
        self._conn = db
        self.schema_name = schema_name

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

        concept = self._get_concept_entity(concept_uuid)
        if concept is None:
            return False

        seen_arrow_ids: set[str] = set()
        connected_arrows: list[Arrow] = []
        for arrow in self._all_arrow_entities():
            source_uuid = self._extract_concept_uuid(getattr(arrow, "source", None))
            target_uuid = self._extract_concept_uuid(getattr(arrow, "target", None))

            if source_uuid != concept_uuid and target_uuid != concept_uuid:
                continue

            arrow_id = self._extract_arrow_identifier(arrow)
            if arrow_id in seen_arrow_ids:
                continue

            seen_arrow_ids.add(arrow_id)
            connected_arrows.append(arrow)

        for arrow in connected_arrows:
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

    def _apply_concept_payload(
        self, concept: Concept, payload: dict[str, Any]
    ) -> None:
        for field_name, wrapper_cls in BASE_CONCEPT_FIELDS.items():
            if field_name == "wiki_content" and payload.get(field_name) is None:
                continue
            value = payload.get(field_name)
            if value is not None:
                setattr(concept, field_name, wrapper_cls(value))

        attributes = self._payload_attributes(payload)
        for field_name, wrapped in self._wrap_attribute_values(type(concept), attributes).items():
            setattr(concept, field_name, wrapped)
        concept.updated_at = UpdatedAt(_utc_now())
        self._manager(type(concept)).update(concept)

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

    def _apply_arrow_payload(
        self,
        arrow: Arrow,
        payload: dict[str, Any],
        concepts_by_uuid: dict[str, Concept],
    ) -> None:
        arrow.label_forward = LabelForward(str(payload.get("label_forward", "")))
        arrow.label_backward = LabelBackward(str(payload.get("label_backward", "")))
        arrow.description = Description(str(payload.get("description", "")))
        arrow.flipped_direction = FlippedDirection(
            bool(payload.get("flipped_direction", False))
        )
        arrow.source = concepts_by_uuid[str(payload["source_concept_uuid"])]
        arrow.target = concepts_by_uuid[str(payload["target_concept_uuid"])]
        attributes = self._arrow_payload_attributes(payload)
        for field_name, wrapped in self._wrap_attribute_values(
            type(arrow), attributes
        ).items():
            setattr(arrow, field_name, wrapped)
        arrow.updated_at = UpdatedAt(_utc_now())
        manager = self._manager(type(arrow))
        manager.delete(arrow)
        manager.put(arrow)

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

        new_concepts_by_class: dict[type[Concept], list[Concept]] = {}
        for payload in concepts:
            concept_uuid = str(payload["concept_uuid"])
            existing = existing_concepts_by_uuid.get(concept_uuid)
            if existing is not None:
                self._apply_concept_payload(existing, payload)
                continue
            concept = self._build_concept_instance(payload)
            new_concepts_by_class.setdefault(type(concept), []).append(concept)
            concepts_by_uuid[concept_uuid] = concept

        for concept_cls, instances in new_concepts_by_class.items():
            self._manager(concept_cls).put_many(instances)

        new_arrows_by_class: dict[type[Arrow], list[Arrow]] = {}
        for payload in arrows:
            arrow_uuid = str(payload["arrow_uuid"])
            existing = existing_arrows_by_uuid.get(arrow_uuid)
            if existing is not None:
                self._apply_arrow_payload(existing, payload, concepts_by_uuid)
                continue
            arrow = self._build_arrow_instance(payload, concepts_by_uuid)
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
