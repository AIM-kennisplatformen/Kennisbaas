"""TypeDB-backed users registry service (issue #82).

Mirrors the shape of ``team_registry`` (get / require / ensure helpers and a
module-level singleton) but persists ``User`` entities in a dedicated TypeDB
database instead of an on-disk JSON file.

Each public method opens a short-lived ``Database`` connection through the
type-bridge context manager, matching the per-operation connection pattern used
by the knowledgebase graph boundary.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from threading import Lock

from type_bridge import Database

from app.config import get_settings
from app.models.registry_schema import (
    CredentialToken,
    CredentialTokenConsumedAtEpoch,
    CredentialTokenDigest,
    CredentialTokenExpiresAtEpoch,
    CredentialTokenPurpose,
    CredentialTokenSubject,
    Invitation,
    Membership,
    IsAdmin,
    PasswordHash,
    User,
    UserEmail,
    UserId,
    UserName,
    register_registry_schema,
)
from app.services.typedb import typedb_service
from app.utils.identifiers import new_user_id
from app.utils.passwords import hash_password, verify_password


@dataclass(frozen=True)
class UserRecord:
    user_id: str
    email: str
    name: str
    is_admin: bool

    def to_public_dict(self) -> dict[str, object]:
        """Serialize WITHOUT the password hash (never exposed via the API)."""

        return {
            "user_id": self.user_id,
            "email": self.email,
            "name": self.name,
            "is_admin": self.is_admin,
        }


class DuplicateEmailError(ValueError):
    """Raised when an email collides with an existing account (AC-13)."""


class LastAdminError(ValueError):
    """Raised when an action would leave the registry with no admin (AC-12)."""


class UserNotFoundError(LookupError):
    """Raised when a user cannot be located by id or email."""


class CredentialTokenError(ValueError):
    def __init__(self, message: str, code: str) -> None:
        super().__init__(message)
        self.code = code


class CredentialTokenUsedError(CredentialTokenError):
    def __init__(self) -> None:
        super().__init__("Credential token has already been used.", "TOKEN_USED")


class CredentialTokenInvalidError(CredentialTokenError):
    def __init__(self, message: str = "Credential token is invalid.") -> None:
        super().__init__(message, "INVALID_TOKEN")


def normalize_email(value: str) -> str:
    """Lower-case + trim so uniqueness is case-insensitive (AC-13)."""

    return (value or "").strip().lower()


class UserRegistryService:
    def __init__(self) -> None:
        self._lock = Lock()
        self._registry_ready = False

    # ── Connection helper ────────────────────────────────────────

    def _address(self) -> str:
        return f"{typedb_service.config.host}:{typedb_service.config.port}"

    def _db_name(self) -> str:
        return get_settings().registry_database_name

    def ensure_registry(self) -> None:
        """Ensure the registry database exists and its schema is synced."""
        if self._registry_ready:
            return
        with self._lock:
            if self._registry_ready:
                return
            db_name = typedb_service.ensure_named_database(self._db_name())
            with Database(address=self._address(), database=db_name) as db:
                register_registry_schema(db)
            self._registry_ready = True

    # ── Serialization ────────────────────────────────────────────

    @staticmethod
    def _to_record(user: User) -> UserRecord:
        return UserRecord(
            user_id=user.user_id.value,
            email=user.email.value,
            name=user.name.value,
            is_admin=bool(user.is_admin.value),
        )

    def _open(self) -> Database:
        return Database(address=self._address(), database=self._db_name())

    @staticmethod
    def _get_by_email(db, email: str) -> User | None:
        return User.manager(db).filter(email=UserEmail(email)).first()

    @staticmethod
    def _get_by_id(db, user_id: str) -> User | None:
        return User.manager(db).filter(user_id=UserId(user_id)).first()

    @staticmethod
    def _count_admins(db) -> int:
        # Server-side reduce-count, not a full-table fetch+hydrate.
        return User.manager(db).count(is_admin=IsAdmin(True))

    # ── Reads ────────────────────────────────────────────────────

    def list_users(self) -> list[UserRecord]:
        self.ensure_registry()
        with self._open() as db:
            return [self._to_record(user) for user in User.manager(db).all()]

    def get_user_by_email(self, email: str) -> UserRecord | None:
        normalized = normalize_email(email)
        if not normalized:
            return None
        self.ensure_registry()
        with self._open() as db:
            user = self._get_by_email(db, normalized)
            return self._to_record(user) if user is not None else None

    def get_user_by_id(self, user_id: str) -> UserRecord | None:
        if not user_id:
            return None
        self.ensure_registry()
        with self._open() as db:
            user = self._get_by_id(db, user_id)
            return self._to_record(user) if user is not None else None

    def count_users(self) -> int:
        self.ensure_registry()
        with self._open() as db:
            return User.manager(db).count()

    # ── Authentication ───────────────────────────────────────────

    def authenticate(self, email: str, password: str) -> UserRecord | None:
        """Return the user record iff the credentials are valid, else None."""

        normalized = normalize_email(email)
        if not normalized or not password:
            return None
        self.ensure_registry()
        with self._open() as db:
            user = self._get_by_email(db, normalized)
            if user is None:
                return None
            if not verify_password(password, user.password_hash.value):
                return None
            return self._to_record(user)

    # ── Writes ───────────────────────────────────────────────────

    def create_user(
        self,
        email: str,
        password: str,
        name: str,
        is_admin: bool = False,
    ) -> UserRecord:
        normalized_email = normalize_email(email)
        if not normalized_email:
            raise ValueError("Email is required.")
        if not password:
            raise ValueError("Password is required.")
        if not name or not name.strip():
            raise ValueError("Name is required.")

        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                # In-process pre-check (cheap, friendly error). The TypeDB
                # @unique constraint on email is the real cross-process guard;
                # we translate any insert failure that turns out to be a
                # duplicate below so callers always get DuplicateEmailError
                # rather than a raw 500.
                if self._get_by_email(db, normalized_email) is not None:
                    raise DuplicateEmailError(
                        f"A user with email '{normalized_email}' already exists."
                    )

                user = User(
                    user_id=UserId(new_user_id()),
                    email=UserEmail(normalized_email),
                    name=UserName(name.strip()),
                    password_hash=PasswordHash(hash_password(password)),
                    is_admin=IsAdmin(bool(is_admin)),
                )
                try:
                    User.manager(db).put(user)
                except Exception as exc:  # noqa: BLE001 - inspect for dup race
                    if self._get_by_email(db, normalized_email) is not None:
                        raise DuplicateEmailError(
                            f"A user with email '{normalized_email}' already exists."
                        ) from exc
                    raise
                stored = self._get_by_email(db, normalized_email)
                if stored is None:
                    raise RuntimeError("User creation failed to persist.")
                return self._to_record(stored)

    def set_admin_flag(self, user_id: str, is_admin: bool) -> UserRecord:
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                user = self._get_by_id(db, user_id)
                if user is None:
                    raise UserNotFoundError(f"User '{user_id}' was not found.")

                # Last-admin protection: refuse to demote the final admin (AC-12).
                if not is_admin and bool(user.is_admin.value):
                    if self._count_admins(db) <= 1:
                        raise LastAdminError(
                            "Cannot remove admin rights from the last remaining admin."
                        )

                user.is_admin = IsAdmin(bool(is_admin))
                User.manager(db).update(user)
                refreshed = self._get_by_id(db, user_id)
                return self._to_record(refreshed)  # type: ignore[arg-type]

    def set_password(self, user_id: str, new_password: str) -> None:
        if not new_password:
            raise ValueError("New password is required.")
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                user = self._get_by_id(db, user_id)
                if user is None:
                    raise UserNotFoundError(f"User '{user_id}' was not found.")
                user.password_hash = PasswordHash(hash_password(new_password))
                User.manager(db).update(user)

    def set_password_for_email(self, email: str, new_password: str) -> UserRecord:
        """Reset a user's password by email (AC-14 reset flow).

        Used by the verified password-reset path. Returns the updated record so
        the caller can confirm the target without a second read.
        """

        if not new_password:
            raise ValueError("New password is required.")
        normalized = normalize_email(email)
        if not normalized:
            raise ValueError("Email is required.")
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                user = self._get_by_email(db, normalized)
                if user is None:
                    raise UserNotFoundError(f"User '{normalized}' was not found.")
                user.password_hash = PasswordHash(hash_password(new_password))
                User.manager(db).update(user)
                refreshed = self._get_by_email(db, normalized)
                return self._to_record(refreshed)  # type: ignore[arg-type]

    def store_credential_token(
        self,
        digest: str,
        subject_email: str,
        purpose: str,
        expires_at_epoch: int,
    ) -> None:
        normalized_email = normalize_email(subject_email)
        if not digest or not normalized_email or not purpose or expires_at_epoch <= 0:
            raise ValueError("Complete credential token metadata is required.")
        self.ensure_registry()
        with self._open() as db:
            CredentialToken.manager(db).put(
                CredentialToken(
                    digest=CredentialTokenDigest(digest),
                    subject_email=CredentialTokenSubject(normalized_email),
                    purpose=CredentialTokenPurpose(purpose),
                    expires_at_epoch=CredentialTokenExpiresAtEpoch(expires_at_epoch),
                )
            )

    def consume_credential_token(
        self,
        digest: str,
        subject_email: str,
        purpose: str,
        expires_at_epoch: int,
        new_password: str,
    ) -> UserRecord:
        if not new_password:
            raise ValueError("New password is required.")
        normalized_email = normalize_email(subject_email)
        now_epoch = int(time.time())
        if expires_at_epoch <= now_epoch:
            raise CredentialTokenError("Credential token has expired.", "TOKEN_EXPIRED")
        self.ensure_registry()
        for attempt in range(2):
            try:
                with self._open() as db:
                    with db.transaction("write") as tx:
                        token = CredentialToken.manager(tx).filter(
                            digest=CredentialTokenDigest(digest)
                        ).first()
                        if token is None:
                            raise CredentialTokenInvalidError()
                        if (
                            token.subject_email.value != normalized_email
                            or token.purpose.value != purpose
                            or int(token.expires_at_epoch.value) != expires_at_epoch
                        ):
                            raise CredentialTokenInvalidError()
                        if token.consumed_at_epoch is not None:
                            raise CredentialTokenUsedError()
                        user = self._get_by_email(tx, normalized_email)
                        if user is None:
                            raise UserNotFoundError(f"User '{normalized_email}' was not found.")
                        user.password_hash = PasswordHash(hash_password(new_password))
                        User.manager(tx).update(user)
                        token.consumed_at_epoch = CredentialTokenConsumedAtEpoch(now_epoch)
                        CredentialToken.manager(tx).update(token)
                        return self._to_record(user)
            except RuntimeError as exc:
                if attempt == 0 and "[STC2]" in str(exc):
                    continue
                raise
        raise RuntimeError("Credential token conflict retry did not resolve.")

    def delete_user(self, user_id: str) -> None:
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                with db.transaction("write") as tx:
                    user = self._get_by_id(tx, user_id)
                    if user is None:
                        raise UserNotFoundError(f"User '{user_id}' was not found.")
                    if bool(user.is_admin.value) and self._count_admins(tx) <= 1:
                        raise LastAdminError("Cannot delete the last remaining admin.")

                    memberships = Membership.manager(tx).all()
                    for membership in memberships:
                        member_id = getattr(
                            getattr(getattr(membership, "member", None), "user_id", None),
                            "value",
                            None,
                        )
                        if member_id == user_id:
                            Membership.manager(tx).delete(membership)

                    invitations = Invitation.manager(tx).all()
                    for invitation in invitations:
                        inviter_id = getattr(
                            getattr(invitation, "invited_by_user_id", None), "value", None
                        )
                        if inviter_id == user_id:
                            Invitation.manager(tx).delete(invitation)

                    User.manager(tx).delete(user)

    # ── Bootstrap + test reset ───────────────────────────────────

    def bootstrap_first_admin(self) -> UserRecord | None:
        """Create the first admin from env config when the registry is empty.

        Returns the created record, or None when users already exist (AC-7).
        """

        settings = get_settings()
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                if User.manager(db).count() > 0:
                    return None
                email = normalize_email(settings.bootstrap_admin_email)
                user = User(
                    user_id=UserId(new_user_id()),
                    email=UserEmail(email),
                    name=UserName(settings.bootstrap_admin_name.strip() or "Admin"),
                    password_hash=PasswordHash(
                        hash_password(settings.bootstrap_admin_password)
                    ),
                    is_admin=IsAdmin(True),
                )
                User.manager(db).put(user)
                stored = self._get_by_email(db, email)
                return self._to_record(stored) if stored is not None else None

    # Non-admin demo accounts provisioned on demand for the dev-only "log in
    # as user" select. Passwords are irrelevant (dev-login is passwordless) but
    # must be non-empty for create_user; they are never surfaced.
    DEMO_USERS: tuple[tuple[str, str], ...] = (
        ("alice@example.com", "Alice"),
        ("bob@example.com", "Bob"),
        ("carol@example.com", "Carol"),
    )

    def ensure_demo_users(self) -> None:
        """Idempotently create a handful of non-admin demo users.

        Dev-only convenience so the sign-in "log in as user" select has more
        than just the bootstrap admin to choose from. Guarded by the caller
        (``Settings.allow_dev_login``). Safe to call repeatedly — existing
        emails are skipped.
        """

        self.ensure_registry()
        for email, name in self.DEMO_USERS:
            if self.get_user_by_email(email) is not None:
                continue
            try:
                self.create_user(
                    email=email,
                    password=new_user_id(),  # random, unused (dev-login is passwordless)
                    name=name,
                    is_admin=False,
                )
            except DuplicateEmailError:
                # Lost a race with a concurrent provisioner — fine, it exists.
                continue

    def reset_to_bootstrap_admin(self) -> None:
        """Test-only: clear registry data and recreate only the admin.

        Guarded by the caller (``Settings.allow_test_reset``).
        """

        with self._lock:
            self._registry_ready = False
            last_error: Exception | None = None
            for _ in range(100):
                try:
                    typedb_service.drop_database(self._db_name())
                    last_error = None
                    break
                except Exception as exc:
                    last_error = exc
                    time.sleep(0.1)
            if last_error is not None:
                raise last_error
        self.bootstrap_first_admin()

    def peek_password_hash(self, email: str) -> str | None:
        """Test-only: return the raw stored password hash for ``email``.

        The hash is deliberately NOT exposed by any production endpoint; this
        helper exists solely so the E2E suite can assert the stored credential
        is a salted bcrypt hash (AC-3). Guarded by the caller via
        ``Settings.allow_test_reset``.
        """

        normalized = normalize_email(email)
        if not normalized:
            return None
        self.ensure_registry()
        with self._open() as db:
            user = self._get_by_email(db, normalized)
            return user.password_hash.value if user is not None else None


user_registry_service = UserRegistryService()
