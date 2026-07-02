from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone

from jose import JWTError, jwt
from jose.exceptions import ExpiredSignatureError

from app.config import get_settings
from app.models.registry import get_schema_definition, normalize_schema_name


ALGORITHM = "HS256"


class TokenValidationError(Exception):
    def __init__(self, detail: str, code: str = "INVALID_TOKEN") -> None:
        super().__init__(detail)
        self.detail = detail
        self.code = code


def normalize_username(value: str) -> str:
    return " ".join(value.strip().split())


def normalize_team_slug(value: str) -> str:
    slug = value.strip().lower()
    slug = re.sub(r"\s+", "-", slug)
    slug = re.sub(r"[^a-z0-9-_]", "", slug)
    slug = re.sub(r"-+", "-", slug)
    return slug.strip("-")


def create_access_token(username: str, team_slug: str, schema_name: str) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(days=settings.jwt_expiration_days)

    payload = {
        "username": username,
        "team_slug": team_slug,
        "schema_name": schema_name,
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
    }

    return jwt.encode(payload, settings.jwt_secret, algorithm=ALGORITHM)


def decode_access_token(token: str) -> dict[str, str]:
    settings = get_settings()

    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[ALGORITHM])
    except ExpiredSignatureError as exc:
        raise TokenValidationError("Session expired. Please log in again.", "TOKEN_EXPIRED") from exc
    except JWTError as exc:
        raise TokenValidationError("We could not verify your session.", "INVALID_TOKEN") from exc

    username = normalize_username(str(payload.get("username", "")))
    team_slug = normalize_team_slug(str(payload.get("team_slug", "")))
    schema_name = normalize_schema_name(str(payload.get("schema_name", "")))

    if not username:
        raise TokenValidationError("Token is missing the username claim.", "INVALID_USERNAME_CLAIM")

    if not team_slug:
        raise TokenValidationError("Token is missing the team claim.", "INVALID_TEAM_CLAIM")

    if not schema_name or get_schema_definition(schema_name) is None:
        raise TokenValidationError("Token is missing the schema claim.", "INVALID_SCHEMA_CLAIM")

    return {
        "username": username,
        "team_slug": team_slug,
        "schema_name": schema_name,
    }


# ── User identity tokens (issue #82) ─────────────────────────────
#
# These are distinct from the team/document token above. A user token carries
# the authenticated identity (issued by /auth/login after a password check) and
# is used by the admin API and the front-end account session. The team token
# continues to gate Y.js room/document access via /auth/verify.


def create_user_access_token(
    user_id: str,
    email: str,
    name: str,
    is_admin: bool,
) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(days=settings.jwt_expiration_days)

    payload = {
        "sub": user_id,
        "email": email,
        "name": name,
        "is_admin": bool(is_admin),
        "token_type": "user",
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
    }

    return jwt.encode(payload, settings.jwt_secret, algorithm=ALGORITHM)


def decode_user_access_token(token: str) -> dict[str, object]:
    settings = get_settings()

    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[ALGORITHM])
    except ExpiredSignatureError as exc:
        raise TokenValidationError("Session expired. Please log in again.", "TOKEN_EXPIRED") from exc
    except JWTError as exc:
        raise TokenValidationError("We could not verify your session.", "INVALID_TOKEN") from exc

    # A password-reset token must never be accepted as an identity/access token.
    if payload.get("token_type") not in (None, "user"):
        raise TokenValidationError("Wrong token type.", "INVALID_TOKEN")

    user_id = str(payload.get("sub", "")).strip()
    email = str(payload.get("email", "")).strip().lower()

    if not user_id:
        raise TokenValidationError("Token is missing the user id claim.", "INVALID_USER_CLAIM")

    if not email:
        raise TokenValidationError("Token is missing the email claim.", "INVALID_USER_CLAIM")

    return {
        "user_id": user_id,
        "email": email,
        "name": str(payload.get("name", "")),
        "is_admin": bool(payload.get("is_admin", False)),
    }


# ── Knowledgebase room/entry tokens (issue #44 / story 036) ──────
#
# The KB room token folds the user's identity together with the knowledgebase
# and the team they entered as, so the Y.js room gate (/auth/verify) and the
# graph API can enforce membership → KB-assignment server-side (AC-4) without a
# second lookup. It supersedes the legacy team/document token for KB rooms.

KB_TOKEN_TYPE = "kb"


def create_kb_access_token(
    *,
    user_id: str,
    email: str,
    name: str,
    is_admin: bool,
    kb_slug: str,
    schema_name: str,
    team_id: str | None,
    is_admin_context: bool = False,
) -> str:
    """Issue a KB room/entry token.

    ``team_id`` is the team the user entered as; it is ``None`` for an admin
    context (AC-10). ``is_admin_context`` records that entry was granted via the
    global-admin override rather than a real membership.
    """

    settings = get_settings()
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(days=settings.jwt_expiration_days)

    payload = {
        "sub": user_id,
        "email": email,
        "name": name,
        "is_admin": bool(is_admin),
        "token_type": KB_TOKEN_TYPE,
        "kb_slug": kb_slug,
        "schema_name": schema_name,
        "team_id": team_id,
        "is_admin_context": bool(is_admin_context),
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
    }

    return jwt.encode(payload, settings.jwt_secret, algorithm=ALGORITHM)


def decode_kb_access_token(token: str) -> dict[str, object]:
    """Decode + validate a KB room/entry token, or raise TokenValidationError."""

    settings = get_settings()

    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[ALGORITHM])
    except ExpiredSignatureError as exc:
        raise TokenValidationError("Session expired. Please log in again.", "TOKEN_EXPIRED") from exc
    except JWTError as exc:
        raise TokenValidationError("We could not verify your session.", "INVALID_TOKEN") from exc

    if payload.get("token_type") != KB_TOKEN_TYPE:
        raise TokenValidationError("Wrong token type.", "INVALID_TOKEN")

    user_id = str(payload.get("sub", "")).strip()
    kb_slug = normalize_team_slug(str(payload.get("kb_slug", "")))
    schema_name = normalize_schema_name(str(payload.get("schema_name", "")))

    if not user_id:
        raise TokenValidationError("Token is missing the user id claim.", "INVALID_USER_CLAIM")
    if not kb_slug:
        raise TokenValidationError("Token is missing the knowledgebase claim.", "INVALID_KB_CLAIM")
    if not schema_name or get_schema_definition(schema_name) is None:
        raise TokenValidationError("Token is missing the schema claim.", "INVALID_SCHEMA_CLAIM")

    team_id_raw = payload.get("team_id")
    team_id = str(team_id_raw) if team_id_raw else None

    return {
        "user_id": user_id,
        "email": str(payload.get("email", "")).strip().lower(),
        "name": str(payload.get("name", "")),
        "is_admin": bool(payload.get("is_admin", False)),
        "kb_slug": kb_slug,
        "schema_name": schema_name,
        "team_id": team_id,
        "is_admin_context": bool(payload.get("is_admin_context", False)),
    }


# ── Password-reset tokens (issue #82, AC-14 reset flow) ──────────
#
# Short-lived, single-purpose tokens used by the password-reset path for a user
# who cannot log in. The token is the verified channel: it is issued for a known
# email and must be presented to set a new password. In this POC the transport
# is "token surfacing" (the reset token is returned by the request endpoint)
# rather than email; swapping in real email delivery does not change the model.

RESET_TOKEN_TYPE = "password_reset"


def create_password_reset_token(email: str) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(minutes=settings.password_reset_token_minutes)

    payload = {
        "email": email.strip().lower(),
        "token_type": RESET_TOKEN_TYPE,
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
    }

    return jwt.encode(payload, settings.jwt_secret, algorithm=ALGORITHM)


def decode_password_reset_token(token: str) -> str:
    """Return the email a reset token authorizes, or raise TokenValidationError."""

    settings = get_settings()

    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[ALGORITHM])
    except ExpiredSignatureError as exc:
        raise TokenValidationError("Reset link expired. Request a new one.", "TOKEN_EXPIRED") from exc
    except JWTError as exc:
        raise TokenValidationError("Invalid reset token.", "INVALID_TOKEN") from exc

    if payload.get("token_type") != RESET_TOKEN_TYPE:
        raise TokenValidationError("Wrong token type.", "INVALID_TOKEN")

    email = str(payload.get("email", "")).strip().lower()
    if not email:
        raise TokenValidationError("Reset token is missing the email claim.", "INVALID_USER_CLAIM")

    return email


# ── Invite tokens (admin-provisioned accounts) ───────────────────
#
# An invite token authorizes the holder to set the initial password for a known
# email. Same single-purpose model as the reset token, with its own type so the
# two are never interchangeable, and a longer default lifetime.

INVITE_TOKEN_TYPE = "invite"


def create_invite_token(email: str) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(minutes=settings.invite_token_minutes)

    payload = {
        "email": email.strip().lower(),
        "token_type": INVITE_TOKEN_TYPE,
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
    }

    return jwt.encode(payload, settings.jwt_secret, algorithm=ALGORITHM)


def decode_invite_token(token: str) -> str:
    """Return the email an invite token authorizes, or raise TokenValidationError."""

    settings = get_settings()

    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[ALGORITHM])
    except ExpiredSignatureError as exc:
        raise TokenValidationError("Invite link expired. Ask an admin to re-invite you.", "TOKEN_EXPIRED") from exc
    except JWTError as exc:
        raise TokenValidationError("Invalid invite token.", "INVALID_TOKEN") from exc

    if payload.get("token_type") != INVITE_TOKEN_TYPE:
        raise TokenValidationError("Wrong token type.", "INVALID_TOKEN")

    email = str(payload.get("email", "")).strip().lower()
    if not email:
        raise TokenValidationError("Invite token is missing the email claim.", "INVALID_USER_CLAIM")

    return email


# ── Team-invite tokens (issue #43) ───────────────────────────────
#
# Team invite acceptance and decline are both authorized by signed tokens from
# the invite email. The invitation id remains an internal database identifier;
# knowing it is not sufficient to accept or decline an invitation.

TEAM_INVITE_TOKEN_TYPE = "team_invite"
TEAM_INVITE_DECLINE_TOKEN_TYPE = "team_invite_decline"


def _create_team_invitation_token(
    token_type: str,
    invitation_id: str,
    team_id: str,
    email: str,
) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(minutes=settings.invite_token_minutes)

    payload = {
        "invitation_id": invitation_id,
        "team_id": team_id,
        "email": email.strip().lower(),
        "token_type": token_type,
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
    }

    return jwt.encode(payload, settings.jwt_secret, algorithm=ALGORITHM)


def create_team_invite_token(invitation_id: str, team_id: str, email: str) -> str:
    return _create_team_invitation_token(
        TEAM_INVITE_TOKEN_TYPE,
        invitation_id,
        team_id,
        email,
    )


def create_team_decline_token(invitation_id: str, team_id: str, email: str) -> str:
    return _create_team_invitation_token(
        TEAM_INVITE_DECLINE_TOKEN_TYPE,
        invitation_id,
        team_id,
        email,
    )


def _decode_team_invitation_token(token: str, expected_type: str) -> dict[str, str]:
    settings = get_settings()

    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[ALGORITHM])
    except ExpiredSignatureError as exc:
        raise TokenValidationError(
            "Invitation link expired. Ask the team to re-invite you.", "TOKEN_EXPIRED"
        ) from exc
    except JWTError as exc:
        raise TokenValidationError("Invalid invitation token.", "INVALID_TOKEN") from exc

    if payload.get("token_type") != expected_type:
        raise TokenValidationError("Wrong token type.", "INVALID_TOKEN")

    invitation_id = str(payload.get("invitation_id", "")).strip()
    team_id = str(payload.get("team_id", "")).strip()
    email = str(payload.get("email", "")).strip().lower()
    if not invitation_id or not team_id or not email:
        raise TokenValidationError(
            "Invitation token is missing required claims.", "INVALID_INVITE_CLAIM"
        )

    return {"invitation_id": invitation_id, "team_id": team_id, "email": email}


def decode_team_invite_token(token: str) -> dict[str, str]:
    """Return the invitation/team/email a team-invite token authorizes."""

    return _decode_team_invitation_token(token, TEAM_INVITE_TOKEN_TYPE)


def decode_team_decline_token(token: str) -> dict[str, str]:
    """Return the invitation/team/email a team-decline token authorizes."""

    return _decode_team_invitation_token(token, TEAM_INVITE_DECLINE_TOKEN_TYPE)
