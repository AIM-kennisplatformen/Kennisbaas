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
