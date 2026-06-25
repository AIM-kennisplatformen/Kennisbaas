"""Password hashing utilities for the users registry (issue #82).

Passwords are stored as salted bcrypt hashes — never plaintext (AC-3). bcrypt
embeds a per-password random salt inside the hash string, so no separate salt
column is required.
"""

from __future__ import annotations

import bcrypt


# bcrypt has a 72-byte input limit; longer inputs are silently truncated by the
# algorithm. We hash the raw UTF-8 bytes and let bcrypt handle the truncation,
# which is the conventional behaviour.
_DEFAULT_ROUNDS = 12


def hash_password(plaintext: str) -> str:
    """Return a salted bcrypt hash for ``plaintext``.

    The returned value is the full bcrypt modular-crypt string (algorithm,
    cost, salt, and digest) and is safe to persist as the credential.
    """

    if not isinstance(plaintext, str) or plaintext == "":
        raise ValueError("Password must be a non-empty string.")

    salt = bcrypt.gensalt(rounds=_DEFAULT_ROUNDS)
    digest = bcrypt.hashpw(plaintext.encode("utf-8"), salt)
    return digest.decode("utf-8")


def verify_password(plaintext: str, password_hash: str) -> bool:
    """Return True iff ``plaintext`` matches the stored ``password_hash``."""

    if not plaintext or not password_hash:
        return False

    try:
        return bcrypt.checkpw(
            plaintext.encode("utf-8"),
            password_hash.encode("utf-8"),
        )
    except (ValueError, TypeError):
        # A malformed stored hash must never authenticate a user.
        return False
