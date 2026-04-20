from typing import ClassVar

from type_bridge import Boolean, String, TypeFlags

from app.models.graph_base import Arrow, Concept, DisplayMeta


# ── Domain-specific Attributes ───────────────────────────────────


class Story(String):
    """First-person 'As a ... I have the problem that ...' narrative."""

    pass


class UrlPrimary(String):
    """Primary reference URL. Multi-valued source fields are joined with \n."""

    pass


class UrlSource(String):
    """Supporting URLs. Multi-valued source fields are joined with \n."""

    pass


class Notes(String):
    pass


class Domains(String):
    """Comma-separated list of domain tags (e.g. 'Responsible Data,DataOps').
    Stored as a single string because TypeBridge currently has no first-class
    multi-valued attribute support; the frontend splits on ','."""

    pass


class SolutionKind(String):
    """Comma-separated list of solution kind tags (standard, generic_category,
    approach, platform, product, repository)."""

    pass


# ── Arrow attribute ──────────────────────────────────────────────


class ProblemIsSource(Boolean):
    """For a ProblemSolutionArrow:
      - true  -> TQL p-s-link (problem sits above solution)
      - false -> TQL s-p-link (solution sits above problem)

    The arrow always renders top-down visually; this flag only records which
    role-type occupies the source slot."""

    pass


# ── Concrete Entity Types ────────────────────────────────────────


class Problem(Concept):
    flags = TypeFlags(name="problem")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="❗", color="#D32F2F", bg_color="#FFEBEE"
    )

    form_attributes: ClassVar[list[str]] = [
        "story",
        "domains",
        "url_primary",
        "url_source",
        "notes",
    ]
    needed_attributes: ClassVar[list[str]] = ["story"]

    story: Story | None = None
    domains: Domains | None = None
    url_primary: UrlPrimary | None = None
    url_source: UrlSource | None = None
    notes: Notes | None = None


class Solution(Concept):
    flags = TypeFlags(name="solution")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="💡", color="#1976D2", bg_color="#E3F2FD"
    )

    form_attributes: ClassVar[list[str]] = [
        "story",
        "domains",
        "solution_kind",
        "url_primary",
        "url_source",
        "notes",
    ]
    needed_attributes: ClassVar[list[str]] = ["story"]

    story: Story | None = None
    domains: Domains | None = None
    solution_kind: SolutionKind | None = None
    url_primary: UrlPrimary | None = None
    url_source: UrlSource | None = None
    notes: Notes | None = None


# ── Concrete Arrow Types ─────────────────────────────────────────


class ProblemSolutionArrow(Arrow):
    """Arrow connecting a Problem and a Solution (either direction).

    Carries `problem_is_source` so the frontend can distinguish between
    the TQL `p-s-link` and `s-p-link` link kinds without having to
    re-inspect source/target concept types.
    """

    flags = TypeFlags(name="problem_solution_arrow")

    problem_is_source: ProblemIsSource | None = None


class PeerArrow(Arrow):
    """Arrow connecting two concepts of the same kind (problem-problem or
    solution-solution). The kind can always be derived from the type of the
    source/target concepts, so no extra attribute is needed."""

    flags = TypeFlags(name="peer_arrow")
