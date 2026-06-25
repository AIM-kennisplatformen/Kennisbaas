"""TypeDB model for the global users registry (issue #82).

A single dedicated TypeDB database (see ``Settings.registry_database_name``)
holds ``User`` records. ``User`` is a plain entity with no relations, which
keeps it clear of the abstract-relation inherited-role write path that the
graph schema relies on a forked type-bridge for.

Identity: ``user_id`` (UUIDv7, key). ``email`` is unique and stored already
normalized (lower-cased, trimmed) so uniqueness is enforced case-insensitively
by the TypeDB ``@unique`` constraint (AC-13).
"""

from __future__ import annotations

from type_bridge import (
    Boolean,
    Entity,
    Flag,
    Key,
    SchemaManager,
    String,
    TypeFlags,
    Unique,
)


# ── Attributes ───────────────────────────────────────────────────


class UserId(String):
    """UUIDv7 canonical identity for a user account."""


class UserEmail(String):
    """Normalized (lower-cased, trimmed) email address. Unique."""


class UserName(String):
    """Human-readable display name."""


class PasswordHash(String):
    """Salted bcrypt hash of the user's password. Never plaintext."""


class IsAdmin(Boolean):
    """Application-wide super-admin flag."""


class EmailVerified(Boolean):
    """Whether the user's email has completed verification (AC-15)."""


# ── Entity ───────────────────────────────────────────────────────


class User(Entity):
    """A user account in the global registry."""

    flags = TypeFlags(name="user")

    user_id: UserId = Flag(Key)
    email: UserEmail = Flag(Unique)
    name: UserName
    password_hash: PasswordHash
    is_admin: IsAdmin = IsAdmin(False)
    email_verified: EmailVerified = EmailVerified(False)


def register_auth_schema(db) -> SchemaManager:
    """Register and sync the users-registry schema (idempotent)."""

    schema = SchemaManager(db)
    schema.register(User)
    schema.sync_schema(skip_if_exists=True)
    return schema
