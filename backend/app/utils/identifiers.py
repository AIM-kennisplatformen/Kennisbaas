"""Identifier helpers for the users registry (issue #82).

Provides a dependency-free UUIDv7 generator. UUIDv7 (RFC 9562 §5.7) encodes a
Unix-millisecond timestamp in its most-significant bits, so freshly minted ids
sort roughly by creation time — handy for a registry that may later be paged or
ordered, while remaining a perfectly valid 128-bit UUID.
"""

from __future__ import annotations

import os
import time
import uuid


def uuid7() -> uuid.UUID:
    """Return a new UUIDv7 (time-ordered) per RFC 9562 §5.7.

    Layout (128 bits):
      - 48 bits: Unix timestamp in milliseconds
      - 4 bits:  version (0b0111 = 7)
      - 12 bits: random
      - 2 bits:  variant (0b10)
      - 62 bits: random
    """

    unix_ms = time.time_ns() // 1_000_000
    rand = int.from_bytes(os.urandom(10), "big")  # 80 random bits

    # 48-bit timestamp in the top of the 128-bit value.
    value = (unix_ms & 0xFFFF_FFFF_FFFF) << 80
    # version (7) in bits 76-79.
    value |= 0x7 << 76
    # 12 bits of randomness (rand bits 68-79 of our 80-bit pool).
    value |= ((rand >> 68) & 0xFFF) << 64
    # variant (0b10) in the two most-significant bits of the clock-seq octet.
    value |= 0x2 << 62
    # remaining 62 bits of randomness.
    value |= rand & ((1 << 62) - 1)

    return uuid.UUID(int=value)


def new_user_id() -> str:
    """Canonical string id for a ``User`` record (UUIDv7)."""

    return str(uuid7())


def new_team_id() -> str:
    """Canonical string id for a ``Team`` record (UUIDv7)."""

    return str(uuid7())


def new_membership_id() -> str:
    """Canonical string id for a ``TeamMembership`` record (UUIDv7)."""

    return str(uuid7())


def new_invitation_id() -> str:
    """Canonical string id for an ``Invitation`` record (UUIDv7)."""

    return str(uuid7())


def new_knowledgebase_id() -> str:
    """Canonical string id for a ``Knowledgebase`` record (UUIDv7)."""

    return str(uuid7())


def new_assignment_id() -> str:
    """Canonical string id for a ``TeamKnowledgebaseAssignment`` relation (UUIDv7)."""

    return str(uuid7())


def new_graph_subset_value_id() -> str:
    """Canonical string id for a ``GraphSubsetValue`` entity."""

    return str(uuid7())


def new_team_subset_assignment_id() -> str:
    """Canonical string id for a ``TeamSubsetAssignment`` relation."""

    return str(uuid7())
