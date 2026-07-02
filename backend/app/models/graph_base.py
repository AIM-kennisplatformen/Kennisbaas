from dataclasses import dataclass
from typing import ClassVar

from type_bridge import (
    Entity,
    Relation,
    Role,
    String,
    Integer,
    Double,
    Boolean,
    DateTime,
    Flag,
    Key,
    Unique,
    Card,
    TypeFlags,
    AttributeFlags,
)


@dataclass(frozen=True)
class DisplayMeta:
    """Visual metadata for a concept type."""

    icon: str
    color: str
    bg_color: str


# ── Shared Attributes ────────────────────────────────────────────


class Id(String):
    """UUIDv7 for portable identification and future cross-database merging.
    Generated client-side at entity creation time. Used as Y.js map key
    and as the canonical public identity across all layers."""

    pass


class Label(String):
    """Human-readable display label for a concept (node title).

    Note: the TypeDB attribute name is 'label_value' because 'label' is a
    TypeQL reserved word."""

    flags = AttributeFlags(name="label_value")


class LabelForward(String):
    """Edge label from source to target. A distinct attribute type from
    LabelBackward so the two directions are unambiguous at the DB level."""

    flags = AttributeFlags(name="label_forward_value")


class LabelBackward(String):
    """Edge label from target to source. A distinct attribute type from
    LabelForward so the two directions are unambiguous at the DB level."""

    flags = AttributeFlags(name="label_backward_value")


class Description(String):
    """Longer description text. Shared by concepts and arrows."""

    pass


class WikiContent(String):
    """Full wiki-page markdown content for a concept entity.
    Supports [[wiki-link]] syntax. May be empty for newly created entities."""

    pass


class PositionX(Double):
    """X coordinate in the graph canvas."""

    pass


class PositionY(Double):
    """Y coordinate in the graph canvas."""

    pass


class CreatedAt(DateTime):
    pass


class UpdatedAt(DateTime):
    pass


class FlippedDirection(Boolean):
    """Whether an edge visually renders its arrowhead toward the source
    and displays the inverse label.  Defaults to false."""

    pass


class IsUnplaced(Boolean):
    """Marks nodes created from the wiki editor that have not yet been
    manually positioned by any user.  Defaults to false."""

    pass


# ── Abstract Concept ─────────────────────────────────────────────


class Concept(Entity):
    """Abstract supertype for all nodes in the knowledge graph.

    Identity strategy:
    - concept_uuid (UUIDv7): the canonical public identity everywhere —
      Y.js map key, API route parameter, frontend graph key, and
      TypeDB key attribute.
    - TypeDB iid: internal-only optimization, never exposed in APIs
      or frontend code.

    The type_name is NOT stored as a persisted attribute.
    It is derived from the concrete TypeDB subtype at read time.
    """

    flags = TypeFlags(name="concept", abstract=True)

    # Markdown used to prefill a node's wiki page on creation. Concrete
    # domain types override this. Empty by default (e.g. for
    # UnidentifiedFlyingConcept). Not a persisted attribute.
    wiki_template: ClassVar[str] = ""

    concept_uuid: Id = Flag(Key)
    label: Label
    description: Description
    wiki_content: WikiContent | None = None
    position_x: PositionX
    position_y: PositionY
    is_unplaced: IsUnplaced | None = None
    created_at: CreatedAt
    updated_at: UpdatedAt


# ── Abstract Arrow ───────────────────────────────────────────────


class Arrow(Relation):
    """Abstract supertype for all edges in the knowledge graph.

    Same identity strategy as Concept: arrow_uuid (UUIDv7) is the
    canonical public identity. TypeDB iid is internal-only.
    """

    flags = TypeFlags(name="arrow", abstract=True)

    source: Role[Concept] = Role("source", Concept)
    target: Role[Concept] = Role("target", Concept)

    arrow_uuid: Id = Flag(Key)
    label_forward: LabelForward
    label_backward: LabelBackward
    description: Description
    flipped_direction: FlippedDirection | None = None
    created_at: CreatedAt
    updated_at: UpdatedAt


# ── Concrete Generic Arrow ───────────────────────────────────────


class GenericArrow(Arrow):
    """Concrete edge type for the initial implementation.
    Edge subtyping can come later."""

    flags = TypeFlags(name="generic_arrow")


# ── Unidentified Flying Concept ──────────────────────────────────


class UnidentifiedFlyingConcept(Concept):
    """Generic node for entities that have not been specialized into a
    domain-specific type yet. Part of the domain-independent layer."""

    flags = TypeFlags(name="unidentified_flying_concept")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="🛸", color="#607D8B", bg_color="#ECEFF1"
    )
