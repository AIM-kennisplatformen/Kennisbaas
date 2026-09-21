from typing import ClassVar

from type_bridge import Card, Flag, String, TypeFlags

from app.models.graph_base import Arrow, Concept, DisplayMeta


# ── Domain-specific Attributes ───────────────────────────────────


class DomainName(String):
    """Manager-controlled DEMAND domain used to partition the graph."""


class SolutionKind(String):
    """Free-text classification of a solution (e.g. standard, framework,
    method, tool, product, platform). The source data may list several kinds;
    captured here as a single comma-separated string."""


class Code(String):
    """Stable source code for a DEMAND concept or relation."""


# ── Concrete Entity Types ────────────────────────────────────────


class Problem(Concept):
    flags = TypeFlags(name="problem")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="", color="#8F3F71", bg_color="#F3E7EF"
    )

    # Attributes shown in the detail-panel form (order matters)
    form_attributes: ClassVar[list[str]] = ["code"]
    # Fields that must be filled for the entity to count as "finished"
    needed_attributes: ClassVar[list[str]] = ["code", "domain"]
    # Markdown used to prefill the wiki page when a node of this type is
    # created. A node stays "unfinished" while its wiki content is empty or
    # still equal to this template (modulo whitespace).
    #
    # NOTE: blank lines here use a ZERO-WIDTH SPACE (\u200B), not an empty line
    # or a non-breaking space (\u00A0). Lexical's markdown importer runs each
    # line through String.trim() and drops any line that trims to ""; JS trim()
    # strips \u00A0 (and of course truly empty lines), so those produce NO
    # paragraph. \u200B is NOT stripped by trim(), so it survives as a real
    # empty paragraph node and renders as a visible blank line.
    wiki_template: ClassVar[str] = (
        "## Problem Story\n\n\u200b\n\n## Notes\n\n\u200b\n\n## References\n\n\u200b\n"
    )
    domain: list[DomainName] = Flag(Card(min=0))
    code: Code | None = None


class Solution(Concept):
    flags = TypeFlags(name="solution")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="", color="#2878A9", bg_color="#E5EEF3"
    )

    form_attributes: ClassVar[list[str]] = ["code", "solution_kind"]
    needed_attributes: ClassVar[list[str]] = ["code", "domain"]
    # See the Problem.wiki_template note above: blank lines must use a
    # zero-width space (\u200B) so Lexical preserves them as empty paragraphs.
    wiki_template: ClassVar[str] = (
        "## Solution Description\n\n\u200b\n\n## Notes\n\n\u200b\n\n## References\n\n\u200b\n"
    )

    domain: list[DomainName] = Flag(Card(min=0))
    solution_kind: SolutionKind | None = None
    code: Code | None = None


class DemandArrow(Arrow):
    """Relation carrying the stable source code from the DEMAND dataset."""

    flags = TypeFlags(name="demand_arrow")
    needed_attributes: ClassVar[list[str]] = ["code"]

    code: Code | None = None
