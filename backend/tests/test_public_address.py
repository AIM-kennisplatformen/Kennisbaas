"""Public address (published site URL path segment) rules.

Pure rules from plans/published-site-contracts.md "Public slug rules": a label
derived from a knowledge base name is always a valid path segment, leaves room
for a collision suffix, and never collides with an application route.
"""

from __future__ import annotations

from itertools import islice

import pytest

from app.config import Settings
from app.services.publication import (
    RESERVED_PUBLIC_LABELS,
    PublicationService,
    candidate_public_slugs,
    derive_public_slug_base,
    is_valid_public_slug,
    pick_public_slug,
    preferred_existing_slug,
)


def test_a_plain_name_becomes_a_lowercase_hyphenated_label() -> None:
    assert derive_public_slug_base("Data Quality") == "data-quality"


def test_accents_fall_back_to_their_ascii_letters() -> None:
    assert derive_public_slug_base("Données Qualité café") == "donnees-qualite-cafe"


@pytest.mark.parametrize("name", ["", "   ", "日本語", "---", "!!! ???", "🙂"])
def test_a_name_without_usable_characters_gets_the_neutral_label(name: str) -> None:
    assert derive_public_slug_base(name) == "site"


def test_runs_of_punctuation_collapse_and_edges_are_trimmed() -> None:
    assert derive_public_slug_base("  --Hello,,,   World!!  ") == "hello-world"


def test_a_long_name_is_cut_to_leave_room_for_a_collision_suffix() -> None:
    base = derive_public_slug_base("a" * 200)
    assert base == "a" * 56
    assert len(candidate_public_slugs(base).__next__()) <= 63
    last_suffixed = next(islice(candidate_public_slugs(base), 999_998, None))
    assert last_suffixed == f"{'a' * 56}-999999"
    assert is_valid_public_slug(last_suffixed)


def test_truncation_never_leaves_a_trailing_hyphen() -> None:
    name = "a" * 55 + " " + "b" * 20
    base = derive_public_slug_base(name)
    assert base == "a" * 55
    assert is_valid_public_slug(base)


def test_collisions_and_reserved_labels_take_numeric_suffixes_in_order() -> None:
    assert list(islice(candidate_public_slugs("data"), 3)) == ["data", "data-2", "data-3"]
    assert pick_public_slug("data", taken={"data", "data-2"}) == "data-3"
    assert pick_public_slug("api", taken=set()) == "api-2"
    for label in ("login", "kb", "editor", "published", "fonts"):
        assert pick_public_slug(label, taken=set()) == f"{label}-2"
    assert pick_public_slug("collab-status", taken={"collab-status-2"}) == "collab-status-3"


@pytest.mark.parametrize("label", sorted(RESERVED_PUBLIC_LABELS))
def test_every_service_label_is_reserved(label: str) -> None:
    assert pick_public_slug(label, taken=set()) != label


def test_every_application_route_name_is_reserved() -> None:
    assert set(
        "api collab collab-status www assets static fonts admin mail status kennisbaas app editor public published "
        "help docs login logout forgot-password reset-password accept-invite accept-invitation "
        "decline-invitation teams knowledgebases kb src node-modules sitemap robots".split()
    ) == set(RESERVED_PUBLIC_LABELS)


@pytest.mark.parametrize("base_url", ["https://kennisbaas.demopreview.nl", "https://kennisbaas.demopreview.nl/"])
def test_the_public_url_is_the_frontend_origin_plus_the_slug(monkeypatch: pytest.MonkeyPatch, base_url: str) -> None:
    monkeypatch.setattr("app.services.publication.get_settings", lambda: Settings(frontend_base_url=base_url))
    assert PublicationService.public_url("data-quality") == "https://kennisbaas.demopreview.nl/data-quality"


@pytest.mark.parametrize("label", ["a", "a1", "data-quality", "0-day", "a" * 63])
def test_valid_labels(label: str) -> None:
    assert is_valid_public_slug(label)


@pytest.mark.parametrize("label", ["", "-a", "a-", "A", "a_b", "a.b", "a" * 64, "é", "a b"])
def test_invalid_labels(label: str) -> None:
    assert not is_valid_public_slug(label)


def test_backfill_keeps_a_familiar_editor_slug_when_it_is_usable() -> None:
    assert preferred_existing_slug("music", taken=set()) == "music"


@pytest.mark.parametrize(
    ("editor_slug", "taken"),
    [("api", set()), ("music", {"music"}), ("my_kb", set()), ("-x", set()), ("x" * 64, set())],
)
def test_backfill_ignores_an_editor_slug_that_is_reserved_used_or_not_a_label(
    editor_slug: str, taken: set[str]
) -> None:
    assert preferred_existing_slug(editor_slug, taken=taken) is None
