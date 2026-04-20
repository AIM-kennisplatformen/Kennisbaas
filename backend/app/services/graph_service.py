from __future__ import annotations

from datetime import datetime, timezone
import logging
from typing import Any, get_args, get_origin
import types

from app.models.graph_base import (
    Arrow,
    ArrowDescription,
    ArrowLabelBackward,
    ArrowLabelForward,
    ArrowUuid,
    Concept,
    ConceptDescription,
    ConceptLabel,
    ConceptUuid,
    ConceptWikiContent,
    CreatedAt,
    FlippedDirection,
    GenericArrow,
    IsUnplaced,
    PositionX,
    PositionY,
    UnidentifiedFlyingConcept,
    UpdatedAt,
)
from app.models.registry import (
    get_all_arrow_classes,
    get_all_concept_classes,
    get_arrow_class_by_name,
    get_concept_class_by_name,
)


logger = logging.getLogger(__name__)


BASE_CONCEPT_FIELDS = {
    "label": ConceptLabel,
    "description": ConceptDescription,
    "wiki_content": ConceptWikiContent,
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


def _get_attribute_class(cls: type[Any], field_name: str) -> type[Any] | None:
    """Resolve a TypeBridge attribute wrapper class for a field name."""

    for klass in cls.__mro__:
        annotations = getattr(klass, "__annotations__", {})
        if field_name not in annotations:
            continue

        resolved_type, _ = _unwrap_optional(annotations[field_name])
        if isinstance(resolved_type, type):
            return resolved_type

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

    Team isolation is at the DATABASE level: each team has its own TypeDB
    database. The db parameter already points to the correct team database.

    Identity model:
    - UUIDv7 (concept_uuid / arrow_uuid): canonical public identity
    - TypeDB iid: internal-only, never exposed
    """

    def __init__(self, db: Any, schema_name: str):
        self.db = db
        self.schema_name = schema_name

    def _all_concept_entities(self) -> list[Concept]:
        logger.info("GraphService._all_concept_entities: loading concepts via TypeBridge managers")
        concepts: list[Concept] = []
        for concept_cls in get_all_concept_classes(self.schema_name):
            concept_type_name = getattr(concept_cls.flags, "name", concept_cls.__name__)
            logger.debug(
                "GraphService._all_concept_entities: querying concept class=%s via manager.all()",
                concept_type_name,
            )
            try:
                concept_batch = concept_cls.manager(self.db).all()
            except Exception:
                logger.exception(
                    "GraphService._all_concept_entities: manager.all() failed for concept class=%s",
                    concept_type_name,
                )
                raise

            logger.info(
                "GraphService._all_concept_entities: loaded %d concepts for concept class=%s",
                len(concept_batch),
                concept_type_name,
            )
            concepts.extend(concept_batch)

        logger.info(
            "GraphService._all_concept_entities: total concepts loaded=%d",
            len(concepts),
        )
        return concepts

    def _all_arrow_entities(self) -> list[Arrow]:
        logger.info("GraphService._all_arrow_entities: loading arrows via TypeBridge managers")
        arrows: list[Arrow] = []
        for arrow_cls in get_all_arrow_classes(self.schema_name):
            arrow_type_name = getattr(arrow_cls.flags, "name", arrow_cls.__name__)
            logger.debug(
                "GraphService._all_arrow_entities: querying arrow class=%s via manager.all()",
                arrow_type_name,
            )
            try:
                arrow_batch = arrow_cls.manager(self.db).all()
            except Exception:
                logger.exception(
                    "GraphService._all_arrow_entities: manager.all() failed for arrow class=%s",
                    arrow_type_name,
                )
                raise

            logger.info(
                "GraphService._all_arrow_entities: loaded %d arrows for arrow class=%s",
                len(arrow_batch),
                arrow_type_name,
            )
            arrows.extend(arrow_batch)

        logger.info(
            "GraphService._all_arrow_entities: total arrows loaded=%d",
            len(arrows),
        )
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
            "concept_uuid": ConceptUuid(concept_uuid),
            "label": ConceptLabel(label),
            "description": ConceptDescription(description),
            "position_x": PositionX(position_x),
            "position_y": PositionY(position_y),
            "is_unplaced": IsUnplaced(bool(is_unplaced)),
            "created_at": CreatedAt(created_at_value),
            "updated_at": UpdatedAt(updated_at_value),
        }
        if wiki_content is not None:
            kwargs["wiki_content"] = ConceptWikiContent(wiki_content)
        kwargs.update(self._wrap_attribute_values(concept_cls, extra_attributes))

        concept = concept_cls(**kwargs)
        concept_cls.manager(self.db).put(concept)

        stored = self._get_concept_entity(concept_uuid)
        return _concept_to_response(stored or concept)

    def get_all_concepts(self) -> list[dict[str, Any]]:
        """Polymorphic query: fetch all Concept subtypes."""

        logger.info("GraphService.get_all_concepts: concept read requested")
        concepts = [_concept_to_response(concept) for concept in self._all_concept_entities()]
        logger.info("GraphService.get_all_concepts: returning %d concepts", len(concepts))
        return concepts

    def get_concept_by_uuid(self, concept_uuid: str) -> dict[str, Any] | None:
        """Lookup by UUID key."""

        concept = self._get_concept_entity(concept_uuid)
        if concept is None:
            return None
        return _concept_to_response(concept)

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
            wrapper_cls = _get_attribute_class(type(concept), field_name)
            if wrapper_cls is None:
                raise ValueError(
                    f"Unknown attribute '{field_name}' for concept type '{type(concept).flags.name}'"
                )
            if wrapper_cls in {CreatedAt, UpdatedAt}:
                value = _normalize_datetime_for_typedb(value)
            setattr(concept, field_name, None if value is None else wrapper_cls(value))

        concept.updated_at = UpdatedAt(_utc_now())
        type(concept).manager(self.db).update(concept)

        stored = self._get_concept_entity(concept_uuid)
        return _concept_to_response(stored or concept)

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
            type(arrow).manager(self.db).delete(arrow)

        type(concept).manager(self.db).delete(concept)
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
        type_name: str | None = None,
        attributes: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Create an arrow relation between two concepts.

        The concrete Arrow subclass is resolved via ``type_name``; when no
        explicit type is provided the default ``GenericArrow`` is used.
        ``attributes`` carries any subtype-specific extra attributes (e.g.
        ``problem_is_source`` on a ``ProblemSolutionArrow``).

        If an arrow with the same arrow_uuid already exists, it is updated
        instead of inserted, preventing duplicate-key violations.
        """

        logger.info(
            "GraphService.create_arrow: requested arrow_uuid=%s source_concept_uuid=%s target_concept_uuid=%s type_name=%s",
            arrow_uuid,
            source_concept_uuid,
            target_concept_uuid,
            type_name,
        )

        arrow_cls = None
        extra_attributes = dict(attributes or {})
        if type_name and type_name != GenericArrow.flags.name:
            arrow_cls = get_arrow_class_by_name(type_name, self.schema_name)
            if arrow_cls is None:
                logger.warning(
                    "GraphService.create_arrow: arrow type '%s' is not registered for schema '%s'; falling back to GenericArrow",
                    type_name,
                    self.schema_name,
                )
        if arrow_cls is None:
            arrow_cls = GenericArrow
            extra_attributes = {}

        source = self._get_concept_entity(source_concept_uuid)
        if source is None:
            raise LookupError(f"Source concept '{source_concept_uuid}' was not found")

        target = self._get_concept_entity(target_concept_uuid)
        if target is None:
            raise LookupError(f"Target concept '{target_concept_uuid}' was not found")

        existing = self._get_arrow_entity(arrow_uuid)

        if existing is not None:
            # Arrow already exists – delegate to update to avoid duplicate key
            updates: dict[str, Any] = {
                "source_concept_uuid": source_concept_uuid,
                "target_concept_uuid": target_concept_uuid,
                "label_forward": label_forward,
                "label_backward": label_backward,
                "description": description,
                "flipped_direction": flipped_direction,
            }
            if extra_attributes:
                updates["attributes"] = extra_attributes
            result = self.update_arrow(arrow_uuid, updates)
            assert result is not None, f"update_arrow returned None for existing arrow {arrow_uuid}"
            return result

        now = _utc_now()
        created_at_value = _normalize_datetime_for_typedb(created_at) or now
        updated_at_value = _normalize_datetime_for_typedb(updated_at) or now

        kwargs: dict[str, Any] = {
            "arrow_uuid": ArrowUuid(arrow_uuid),
            "source": source,
            "target": target,
            "label_forward": ArrowLabelForward(label_forward),
            "label_backward": ArrowLabelBackward(label_backward),
            "description": ArrowDescription(description),
            "flipped_direction": FlippedDirection(bool(flipped_direction)),
            "created_at": CreatedAt(created_at_value),
            "updated_at": UpdatedAt(updated_at_value),
        }
        kwargs.update(self._wrap_arrow_attribute_values(arrow_cls, extra_attributes))

        arrow = arrow_cls(**kwargs)
        # Pydantic's BaseModel.__init__ stores Role kwargs in
        # __pydantic_extra__ instead of calling the Role descriptor,
        # so to_ast() / build_insert() cannot find the role players in
        # __dict__.  Write directly to bypass Pydantic's __setattr__.
        arrow.__dict__["source"] = source
        arrow.__dict__["target"] = target

        try:
            arrow_cls.manager(self.db).put(arrow)
        except Exception:
            logger.exception(
                "GraphService.create_arrow: TypeBridge put failed for arrow_uuid=%s type_name=%s",
                arrow_uuid,
                type_name,
            )
            raise

        logger.info(
            "GraphService.create_arrow: TypeBridge put succeeded for arrow_uuid=%s type_name=%s",
            arrow_uuid,
            arrow_cls.flags.name,
        )

        stored = self._get_arrow_entity(arrow_uuid)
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
        """Update fields on an existing arrow, looked up by UUID.

        ``updates`` may contain base fields (label_forward, description, ...)
        plus an optional ``attributes`` dict with subtype-specific fields.
        """

        arrow = self._get_arrow_entity(arrow_uuid)
        if arrow is None:
            return None

        field_map: dict[str, type] = {
            "label_forward": ArrowLabelForward,
            "label_backward": ArrowLabelBackward,
            "description": ArrowDescription,
            "flipped_direction": FlippedDirection,
        }

        attribute_updates: dict[str, Any] = {}

        for field_name, value in updates.items():
            if field_name == "attributes":
                if value:
                    attribute_updates.update(value)
                continue
            if value is None:
                continue
            wrapper_cls = field_map.get(field_name)
            if wrapper_cls is not None:
                setattr(arrow, field_name, wrapper_cls(value))

        for field_name, value in attribute_updates.items():
            wrapper_cls = _get_attribute_class(type(arrow), field_name)
            if wrapper_cls is None:
                # Unknown attribute: skip silently for forward-compatibility
                # with older payloads; schema violations are caught on create.
                continue
            setattr(arrow, field_name, None if value is None else wrapper_cls(value))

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
        type(arrow).manager(self.db).update(arrow)

        stored = self._get_arrow_entity(arrow_uuid)
        return _arrow_to_response(stored or arrow)

    def delete_arrow(self, arrow_uuid: str) -> bool:
        """Delete an arrow by UUID."""

        arrow = self._get_arrow_entity(arrow_uuid)
        if arrow is None:
            return False

        type(arrow).manager(self.db).delete(arrow)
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
        """Full-graph reconciliation via upsert."""

        desired_concept_uuids = [concept["concept_uuid"] for concept in concepts]
        desired_arrow_uuids = [arrow["arrow_uuid"] for arrow in arrows]

        if len(desired_concept_uuids) != len(set(desired_concept_uuids)):
            raise ValueError("Duplicate concept_uuid values are not allowed in bulk upsert")

        if len(desired_arrow_uuids) != len(set(desired_arrow_uuids)):
            raise ValueError("Duplicate arrow_uuid values are not allowed in bulk upsert")

        desired_concept_uuid_set = set(desired_concept_uuids)
        desired_arrow_uuid_set = set(desired_arrow_uuids)

        for concept_payload in concepts:
            concept_uuid = str(concept_payload["concept_uuid"])
            attributes = dict(concept_payload.get("attributes") or {})
            wiki_content = concept_payload.get("wiki_content")
            for field_name, value in concept_payload.items():
                if field_name in {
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
                }:
                    continue
                attributes[field_name] = value

            existing_concept = self._get_concept_entity(concept_uuid)
            if existing_concept is not None:
                # Update existing concept
                updates: dict[str, Any] = {
                    "label": concept_payload.get("label"),
                    "description": concept_payload.get("description"),
                    "position_x": concept_payload.get("position_x"),
                    "position_y": concept_payload.get("position_y"),
                    "is_unplaced": concept_payload.get("is_unplaced"),
                }
                if wiki_content is not None:
                    updates["wiki_content"] = wiki_content
                if attributes:
                    updates["attributes"] = attributes
                self.update_concept(concept_uuid, updates)
            else:
                # Create new concept
                self.create_concept(
                    type_name=str(concept_payload.get("type_name", "")),
                    concept_uuid=concept_uuid,
                    label=str(concept_payload.get("label", "")),
                    description=str(concept_payload.get("description", "")),
                    position_x=float(concept_payload.get("position_x", 0.0)),
                    position_y=float(concept_payload.get("position_y", 0.0)),
                    attributes=attributes,
                    created_at=concept_payload.get("created_at"),
                    updated_at=concept_payload.get("updated_at"),
                    wiki_content=wiki_content,
                    is_unplaced=bool(concept_payload.get("is_unplaced", False)),
                )

        for arrow_payload in arrows:
            arrow_uuid = str(arrow_payload["arrow_uuid"])
            source_uuid = str(arrow_payload["source_concept_uuid"])
            target_uuid = str(arrow_payload["target_concept_uuid"])

            if source_uuid not in desired_concept_uuid_set:
                raise ValueError(
                    f"Arrow '{arrow_payload['arrow_uuid']}' references missing source concept '{source_uuid}'"
                )

            if target_uuid not in desired_concept_uuid_set:
                raise ValueError(
                    f"Arrow '{arrow_payload['arrow_uuid']}' references missing target concept '{target_uuid}'"
                )

            type_name = arrow_payload.get("type_name")

            # Collect subtype-specific extra attributes.  Everything that is
            # not a standard base field (and not a non-persisted presentation
            # flag like `arrow_type` / `link_kind`) flows through as an
            # attribute on the concrete Arrow subtype.
            extra_arrow_attributes: dict[str, Any] = {}
            for field_name, value in arrow_payload.items():
                if field_name in {
                    "arrow_uuid",
                    "type_name",
                    "source_concept_uuid",
                    "target_concept_uuid",
                    "label_forward",
                    "label_backward",
                    "description",
                    "flipped_direction",
                    "created_at",
                    "updated_at",
                    "iid",
                }:
                    continue
                extra_arrow_attributes[field_name] = value

            existing_arrow = self._get_arrow_entity(arrow_uuid)
            if existing_arrow is not None:
                # Update existing arrow
                update_payload: dict[str, Any] = {
                    "source_concept_uuid": source_uuid,
                    "target_concept_uuid": target_uuid,
                    "label_forward": arrow_payload.get("label_forward", ""),
                    "label_backward": arrow_payload.get("label_backward", ""),
                    "description": arrow_payload.get("description", ""),
                    "flipped_direction": arrow_payload.get("flipped_direction", False),
                }
                if extra_arrow_attributes:
                    update_payload["attributes"] = extra_arrow_attributes
                self.update_arrow(arrow_uuid, update_payload)
            else:
                # Create new arrow
                self.create_arrow(
                    arrow_uuid=arrow_uuid,
                    source_concept_uuid=source_uuid,
                    target_concept_uuid=target_uuid,
                    label_forward=str(arrow_payload.get("label_forward", "")),
                    label_backward=str(arrow_payload.get("label_backward", "")),
                    description=str(arrow_payload.get("description", "")),
                    created_at=arrow_payload.get("created_at"),
                    updated_at=arrow_payload.get("updated_at"),
                    flipped_direction=bool(arrow_payload.get("flipped_direction", False)),
                    type_name=type_name,
                    attributes=extra_arrow_attributes or None,
                )

        for arrow in self._all_arrow_entities():
            if arrow.arrow_uuid.value not in desired_arrow_uuid_set:
                type(arrow).manager(self.db).delete(arrow)

        for concept in self._all_concept_entities():
            if concept.concept_uuid.value not in desired_concept_uuid_set:
                self.delete_concept(concept.concept_uuid.value)

        return self.get_full_graph()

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

        concept.wiki_content = ConceptWikiContent(wiki_content)
        concept.updated_at = UpdatedAt(_utc_now())
        type(concept).manager(self.db).update(concept)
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
        concept_cls: type[Concept],
        attributes: dict[str, Any],
    ) -> dict[str, Any]:
        wrapped: dict[str, Any] = {}
        for field_name, value in attributes.items():
            wrapper_cls = _get_attribute_class(concept_cls, field_name)
            if wrapper_cls is None:
                raise ValueError(
                    f"Unknown attribute '{field_name}' for concept type '{concept_cls.flags.name}'"
                )
            wrapped[field_name] = None if value is None else wrapper_cls(value)
        return wrapped

    def _wrap_arrow_attribute_values(
        self,
        arrow_cls: type[Arrow],
        attributes: dict[str, Any],
    ) -> dict[str, Any]:
        """Wrap subtype-specific arrow attributes in their TypeBridge classes.

        Unknown attribute names are skipped rather than raising to keep the
        upsert path forgiving for legacy/mixed payloads.
        """

        wrapped: dict[str, Any] = {}
        for field_name, value in attributes.items():
            wrapper_cls = _get_attribute_class(arrow_cls, field_name)
            if wrapper_cls is None:
                continue
            wrapped[field_name] = None if value is None else wrapper_cls(value)
        return wrapped

    def _get_concept_entity(self, concept_uuid: str) -> Concept | None:
        for concept_cls in get_all_concept_classes(self.schema_name):
            concept = concept_cls.manager(self.db).filter(concept_uuid=ConceptUuid(concept_uuid)).first()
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
                arrow = arrow_cls.manager(self.db).filter(arrow_uuid=ArrowUuid(arrow_uuid)).first()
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
