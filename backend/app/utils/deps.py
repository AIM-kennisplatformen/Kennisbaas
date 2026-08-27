"""FastAPI auth dependencies for the users registry (issue #82).

``get_current_user`` decodes the Bearer user token and confirms the account
still exists in the registry. ``require_admin`` additionally enforces the
application-wide admin flag (AC-16). Both raise 401/403 as appropriate.
"""

from __future__ import annotations

import secrets

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import get_settings
from app.services.user_registry import UserRecord, user_registry_service
from app.utils.auth import TokenValidationError, decode_user_access_token


# auto_error=False so we can return a JSON 401 with our own error-code header
# rather than FastAPI's default terse response.
_bearer_scheme = HTTPBearer(auto_error=False)
_service_bearer_scheme = HTTPBearer(auto_error=False)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> UserRecord:
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication is required.",
            headers={"WWW-Authenticate": "Bearer", "X-Auth-Error-Code": "MISSING_TOKEN"},
        )

    try:
        claims = decode_user_access_token(credentials.credentials)
    except TokenValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=exc.detail,
            headers={"WWW-Authenticate": "Bearer", "X-Auth-Error-Code": exc.code},
        ) from exc

    user = user_registry_service.get_user_by_id(str(claims["user_id"]))
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Your account no longer exists.",
            headers={"WWW-Authenticate": "Bearer", "X-Auth-Error-Code": "USER_NOT_FOUND"},
        )

    return user


def require_admin(current_user: UserRecord = Depends(get_current_user)) -> UserRecord:
    if not current_user.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator access is required.",
            headers={"X-Auth-Error-Code": "ADMIN_REQUIRED"},
        )
    return current_user


def require_hocuspocus_service(
    credentials: HTTPAuthorizationCredentials | None = Depends(_service_bearer_scheme),
) -> None:
    """Authorize Hocuspocus-only persistence endpoints."""

    expected = get_settings().hocuspocus_service_token
    supplied = credentials.credentials if credentials is not None else ""
    if not supplied or not secrets.compare_digest(supplied, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Service authentication is required.",
            headers={"WWW-Authenticate": "Bearer"},
        )
