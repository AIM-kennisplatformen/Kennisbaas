"""TypeDB-backed users registry service (issue #82).

Mirrors the shape of ``team_registry`` (get / require / ensure helpers and a
module-level singleton) but persists ``User`` entities in a dedicated TypeDB
database instead of an on-disk JSON file.

Each public method opens a short-lived ``Database`` connection through
``typedb_service.open_database``, matching the per-operation connection
pattern used by the knowledgebase graph boundary.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from threading import Lock

from type_bridge import Database

from app.config import get_settings
from app.services.registry_queries import relations_with_players
from app.services.schema_provisioning import apply_schema
from app.services.typedb import typedb_service
from app.typebridge.generated import registry_models as R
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


@dataclass(frozen=True)
class UserSpec:
    """A desired account, as declared by a provisioner (see ``ensure_users``)."""

    email: str
    name: str
    password: str
    is_admin: bool = False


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

    def _db_name(self) -> str:
        return get_settings().registry_database_name

    def ensure_registry(self) -> None:
        """Ensure the registry database exists and its schema is migrated."""
        if self._registry_ready:
            return
        with self._lock:
            if self._registry_ready:
                return
            apply_schema("registry", self._db_name())
            self._registry_ready = True

    # ── Serialization ────────────────────────────────────────────

    @staticmethod
    def _to_record(user: R.User) -> UserRecord:
        return UserRecord(
            user_id=user.user_id.value,
            email=user.email.value,
            name=user.name.value,
            is_admin=bool(user.is_admin.value),
        )

    def _open(self) -> Database:
        return typedb_service.open_database(self._db_name())

    @staticmethod
    def _get_by_email(db, email: str) -> R.User | None:
        return R.User.manager(db).filter(email=R.Email(email)).first()

    @staticmethod
    def _get_by_id(db, user_id: str) -> R.User | None:
        return R.User.manager(db).filter(user_id=R.UserId(user_id)).first()

    @staticmethod
    def _count_admins(db) -> int:
        # Server-side reduce-count, not a full-table fetch+hydrate.
        return R.User.manager(db).filter(is_admin=True).count()

    # ── Reads ────────────────────────────────────────────────────

    def list_users(self) -> list[UserRecord]:
        self.ensure_registry()
        with self._open() as db:
            return [self._to_record(user) for user in R.User.manager(db).all()]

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
            return R.User.manager(db).count()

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

                user = R.User(
                    user_id=R.UserId(new_user_id()),
                    email=R.Email(normalized_email),
                    name=R.Name(name.strip()),
                    password_hash=R.PasswordHash(hash_password(password)),
                    is_admin=R.IsAdmin(bool(is_admin)),
                )
                try:
                    R.User.manager(db).put(user)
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

                user.is_admin = R.IsAdmin(bool(is_admin))
                R.User.manager(db).update(user)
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
                user.password_hash = R.PasswordHash(hash_password(new_password))
                R.User.manager(db).update(user)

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
                user.password_hash = R.PasswordHash(hash_password(new_password))
                R.User.manager(db).update(user)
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
            R.CredentialToken.manager(db).put(
                R.CredentialToken(
                    digest=R.Digest(digest),
                    subject_email=R.SubjectEmail(normalized_email),
                    purpose=R.Purpose(purpose),
                    expires_at_epoch=R.ExpiresAtEpoch(expires_at_epoch),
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
                        token = R.CredentialToken.manager(tx).filter(
                            digest=R.Digest(digest)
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
                        user.password_hash = R.PasswordHash(hash_password(new_password))
                        R.User.manager(tx).update(user)
                        token.consumed_at_epoch = R.ConsumedAtEpoch(now_epoch)
                        R.CredentialToken.manager(tx).update(token)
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

                    memberships = R.Membership.manager(tx)
                    for membership in relations_with_players(tx, R.Membership, member=user):
                        memberships.delete(membership)

                    R.Invitation.manager(tx).filter(invited_by_user_id=user_id).delete()

                    R.User.manager(tx).delete(user)

    # ── Bootstrap + test reset ───────────────────────────────────

    def bootstrap_first_admin(self) -> UserRecord | None:
        """Create the first admin from env config when the registry is empty.

        Returns the created record, or None when users already exist (AC-7).
        """

        settings = get_settings()
        self.ensure_registry()
        with self._lock:
            with self._open() as db:
                if R.User.manager(db).count() > 0:
                    return None
                email = normalize_email(settings.bootstrap_admin_email)
                user = R.User(
                    user_id=R.UserId(new_user_id()),
                    email=R.Email(email),
                    name=R.Name(settings.bootstrap_admin_name.strip() or "Admin"),
                    password_hash=R.PasswordHash(
                        hash_password(settings.bootstrap_admin_password)
                    ),
                    is_admin=R.IsAdmin(True),
                )
                R.User.manager(db).put(user)
                stored = self._get_by_email(db, email)
                return self._to_record(stored) if stored is not None else None

    def ensure_users(self, specs: list[UserSpec]) -> list[UserRecord]:
        """Idempotently create accounts from ``specs``; return the new records.

        Existing emails are left untouched (password, name and admin flag
        included) so reconciliation never clobbers a changed account. Used by
        the example-data seeder; guarded by its caller.
        """

        self.ensure_registry()
        created: list[UserRecord] = []
        for spec in specs:
            if self.get_user_by_email(spec.email) is not None:
                continue
            try:
                created.append(
                    self.create_user(
                        email=spec.email,
                        password=spec.password,
                        name=spec.name,
                        is_admin=spec.is_admin,
                    )
                )
            except DuplicateEmailError:
                # Lost a race with a concurrent provisioner — fine, it exists.
                continue
        return created

    def reset_to_bootstrap_admin(self) -> None:
        """Test-only: clear registry data and recreate only the admin.

        Guarded by the caller (``Settings.allow_test_reset``). Dropping the
        database also drops its migration journal, so the ``ensure_registry``
        call inside ``bootstrap_first_admin`` re-applies the schema from scratch.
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
