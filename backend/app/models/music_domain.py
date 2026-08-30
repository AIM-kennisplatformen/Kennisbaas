from typing import ClassVar

from type_bridge import AttributeFlags, String, Integer, Flag, TypeFlags, Card

from app.models.graph_base import Concept, DisplayMeta


# ── Domain-specific Attributes ───────────────────────────────────


class BirthYear(Integer):
    pass


class DeathYear(Integer):
    pass


class BirthPlace(String):
    pass


class RealName(String):
    pass


class ActiveYears(String):
    pass


class ImageUrl(String):
    pass


class FormedYear(Integer):
    pass


class DisbandedYear(Integer):
    pass


class Origin(String):
    pass


class MembersCount(Integer):
    pass


class BandStatus(String):
    """Current status of the band."""
    options = ["active", "disbanded", "on hiatus"]


class ReleaseYear(Integer):
    pass


class Duration(Integer):
    flags = AttributeFlags(name="duration_value")


class Album(String):
    pass


class Composers(String):
    pass


class LyricsExcerpt(String):
    pass


class RecordingLocation(String):
    pass


class ChartPosition(Integer):
    pass


class ParentGenre(String):
    pass


class EmergedDecade(String):
    pass


class Origins(String):
    pass


class Characteristics(String):
    pass


class PopularityPeak(String):
    pass


class InstrumentCategory(String):
    """Family/category of the instrument."""
    options = ["string", "wind", "brass", "percussion", "keyboard", "electronic"]


class OriginRegion(String):
    pass


class FirstAppeared(String):
    pass


class InstrumentRange(String):
    pass


class Difficulty(String):
    """Playing difficulty level."""
    options = ["beginner", "intermediate", "advanced", "virtuoso"]


# ── Concrete Entity Types ────────────────────────────────────────


class Musician(Concept):
    flags = TypeFlags(name="musician")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="👤", color="#4CAF50", bg_color="#E8F5E9"
    )

    # Attributes shown in the detail-panel form (order matters)
    form_attributes: ClassVar[list[str]] = [
        "birth_year", "death_year", "birth_place", "real_name", "active_years",
    ]
    # Subset that must be filled for the entity to count as "finished"
    needed_attributes: ClassVar[list[str]] = ["birth_year", "birth_place"]

    birth_year: BirthYear | None = None
    death_year: DeathYear | None = None
    birth_place: BirthPlace | None = None
    real_name: RealName | None = None
    active_years: ActiveYears | None = None
    image_url: ImageUrl | None = None


class Band(Concept):
    flags = TypeFlags(name="band")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="🎸", color="#FF5722", bg_color="#FFEBE9"
    )

    form_attributes: ClassVar[list[str]] = [
        "formed_year", "disbanded_year", "origin", "members_count", "band_status",
    ]
    needed_attributes: ClassVar[list[str]] = ["formed_year", "origin"]

    formed_year: FormedYear | None = None
    disbanded_year: DisbandedYear | None = None
    origin: Origin | None = None
    members_count: MembersCount | None = None
    band_status: BandStatus | None = None
    image_url: ImageUrl | None = None


class Song(Concept):
    flags = TypeFlags(name="song")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="🎵", color="#2196F3", bg_color="#E3F2FD"
    )

    form_attributes: ClassVar[list[str]] = [
        "release_year", "duration", "album", "composers",
        "lyrics_excerpt", "recording_location", "chart_position",
    ]
    needed_attributes: ClassVar[list[str]] = ["release_year", "album"]
    # Node-card subtitle lines, in display order. The frontend reads this only
    # through schema introspection; it does not know about song-specific fields.
    subtitle_attributes: ClassVar[list[str]] = ["release_year", "album"]

    release_year: ReleaseYear | None = None
    duration: Duration | None = None
    album: Album | None = None
    composers: Composers | None = None
    lyrics_excerpt: LyricsExcerpt | None = None
    recording_location: RecordingLocation | None = None
    chart_position: ChartPosition | None = None


class Genre(Concept):
    flags = TypeFlags(name="genre")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="🎼", color="#9C27B0", bg_color="#F3E5F5"
    )

    form_attributes: ClassVar[list[str]] = [
        "parent_genre", "emerged_decade", "origins", "characteristics", "popularity_peak",
    ]
    needed_attributes: ClassVar[list[str]] = ["parent_genre"]

    parent_genre: ParentGenre | None = None
    emerged_decade: EmergedDecade | None = None
    origins: Origins | None = None
    characteristics: Characteristics | None = None
    popularity_peak: PopularityPeak | None = None


class Instrument(Concept):
    flags = TypeFlags(name="instrument")
    display_meta: ClassVar[DisplayMeta] = DisplayMeta(
        icon="🎹", color="#FF9800", bg_color="#FFF3E0"
    )

    form_attributes: ClassVar[list[str]] = [
        "instrument_category", "origin_region", "first_appeared",
        "instrument_range", "difficulty",
    ]
    needed_attributes: ClassVar[list[str]] = ["instrument_category"]

    instrument_category: InstrumentCategory | None = None
    origin_region: OriginRegion | None = None
    first_appeared: FirstAppeared | None = None
    instrument_range: InstrumentRange | None = None
    difficulty: Difficulty | None = None
    image_url: ImageUrl | None = None
