from typing import ClassVar

from type_bridge import String, TypeFlags

from app.models.graph_base import Concept, DisplayMeta


# ── Domain-specific Attributes ───────────────────────────────────


class DomainName(String):
    """Free-text domain label. In the source DEMAND data an entity may belong
    to several domains; those are captured here as a single comma-separated
    string (the app does not yet support multi-valued attributes)."""


class SolutionKind(String):
    """Free-text classification of a solution (e.g. standard, framework,
    method, tool, product, platform). The source data may list several kinds;
    captured here as a single comma-separated string."""


# ── Concrete Entity Types ────────────────────────────────────────


class Problem(Concept):
    flags = TypeFlags(name="problem")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="", color="#5C6B8A", bg_color="#EAEDF2"
    )

    # Attributes shown in the detail-panel form (order matters)
    form_attributes: ClassVar[list[str]] = ["domain"]
    # Subset that must be filled for the entity to count as "finished"
    needed_attributes: ClassVar[list[str]] = ["domain"]
    # Markdown used to prefill the wiki page when a node of this type is
    # created. A node stays "unfinished" while its wiki content is empty or
    # still equal to this template (modulo whitespace).
    wiki_template: ClassVar[str] = "## Problem Story\n\n\n## Notes\n\n\n## References\n\n"

    domain: DomainName | None = None


class Solution(Concept):
    flags = TypeFlags(name="solution")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="", color="#8A7A8C", bg_color="#F0ECF1"
    )

    form_attributes: ClassVar[list[str]] = ["domain", "solution_kind"]
    needed_attributes: ClassVar[list[str]] = ["domain"]
    wiki_template: ClassVar[str] = (
        "## Solution Description\n\n\n## Notes\n\n\n## References\n\n"
    )

    domain: DomainName | None = None
    solution_kind: SolutionKind | None = None
