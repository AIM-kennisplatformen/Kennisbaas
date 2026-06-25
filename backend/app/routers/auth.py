from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel
from type_bridge import Database

from app.config import get_settings
from app.models.registry import register_schema
from app.services.team_registry import team_registry_service
from app.services.typedb import typedb_service
from app.services.user_registry import (
    UserNotFoundError,
    UserRecord,
    user_registry_service,
)
from app.utils.auth import (
    TokenValidationError,
    create_access_token,
    create_user_access_token,
    decode_access_token,
    normalize_team_slug,
    normalize_username,
)
from app.utils.deps import get_current_user


router = APIRouter()


# ── Email + password identity (issue #82) ────────────────────────


class LoginRequest(BaseModel):
    email: str
    password: str


class LoginResponse(BaseModel):
    token: str
    user_id: str
    email: str
    name: str
    is_admin: bool


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


class MeResponse(BaseModel):
    user_id: str
    email: str
    name: str
    is_admin: bool
    email_verified: bool


def _user_login_response(user: UserRecord) -> LoginResponse:
    token = create_user_access_token(
        user_id=user.user_id,
        email=user.email,
        name=user.name,
        is_admin=user.is_admin,
    )
    return LoginResponse(
        token=token,
        user_id=user.user_id,
        email=user.email,
        name=user.name,
        is_admin=user.is_admin,
    )


@router.post("/login", response_model=LoginResponse)
async def login(payload: LoginRequest) -> LoginResponse:
    """Authenticate a user with email + password (AC-1, AC-2)."""

    def _authenticate() -> LoginResponse:
        try:
            user = user_registry_service.authenticate(payload.email, payload.password)
        except Exception as exc:  # registry/TypeDB unavailable
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=f"Authentication is temporarily unavailable: {exc}",
            ) from exc

        if user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password.",
                headers={"X-Auth-Error-Code": "INVALID_CREDENTIALS"},
            )

        return _user_login_response(user)

    return await run_in_threadpool(_authenticate)


@router.get("/me", response_model=MeResponse)
def me(current_user: UserRecord = Depends(get_current_user)) -> MeResponse:
    return MeResponse(
        user_id=current_user.user_id,
        email=current_user.email,
        name=current_user.name,
        is_admin=current_user.is_admin,
        email_verified=current_user.email_verified,
    )


@router.post("/change-password")
async def change_password(
    payload: ChangePasswordRequest,
    current_user: UserRecord = Depends(get_current_user),
):
    """Change the current user's password (AC-14).

    Requires the correct current password; the new salted hash replaces the old.
    """

    if not payload.new_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A new password is required.",
        )

    def _change() -> dict[str, bool]:
        authenticated = user_registry_service.authenticate(
            current_user.email, payload.current_password
        )
        if authenticated is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Current password is incorrect.",
                headers={"X-Auth-Error-Code": "INVALID_CURRENT_PASSWORD"},
            )

        try:
            user_registry_service.set_password(current_user.user_id, payload.new_password)
        except UserNotFoundError as exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=str(exc),
            ) from exc
        return {"changed": True}

    return await run_in_threadpool(_change)


# ── Team / document login (legacy lightweight path) ──────────────
#
# The team-entry screen and the Hocuspocus collaboration server use these
# endpoints to obtain and verify a team/document token. This is the existing
# lightweight flow; issue #82 adds the email/password identity layer in front of
# it (team selection / membership is tracked separately in #44).


class TeamLoginRequest(BaseModel):
    username: str
    team_slug: str
    schema_name: str | None = None


class TeamLoginResponse(BaseModel):
    token: str
    username: str
    team_slug: str
    schema_name: str


class VerifyRequest(BaseModel):
    token: str
    document_name: str | None = None


class VerifyResponse(BaseModel):
    username: str
    team_slug: str
    schema_name: str


def _extract_team_slug_from_document_name(document_name: str | None) -> str | None:
    if document_name is None:
        return None

    if not document_name.startswith("team-"):
        return None

    extracted_team_slug = normalize_team_slug(document_name.removeprefix("team-"))
    return extracted_team_slug or None


def validate_team_login_request(payload: TeamLoginRequest) -> tuple[str, str, str | None]:
    username = normalize_username(payload.username)
    team_slug = normalize_team_slug(payload.team_slug)

    if not username:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Display name is required.",
        )

    if not team_slug:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Team is required.",
        )

    return username, team_slug, payload.schema_name


@router.post("/team-login", response_model=TeamLoginResponse)
def team_login(payload: TeamLoginRequest):
    username, team_slug, schema_name = validate_team_login_request(payload)

    try:
        team = team_registry_service.ensure_team(team_slug, schema_name)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    try:
        db_name = typedb_service.ensure_database(team.team_slug)
        address = f"{typedb_service.config.host}:{typedb_service.config.port}"
        with Database(address=address, database=db_name) as db:
            register_schema(db, team.schema_name)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"TypeDB is unavailable for team '{team.team_slug}': {exc}",
        ) from exc

    token = create_access_token(
        username=username,
        team_slug=team.team_slug,
        schema_name=team.schema_name,
    )

    return TeamLoginResponse(
        token=token,
        username=username,
        team_slug=team.team_slug,
        schema_name=team.schema_name,
    )


def _verify_token(payload: VerifyRequest) -> VerifyResponse:
    """Synchronous verification body.

    Decoding the JWT and reading the team registry (a small on-disk JSON file)
    are blocking operations, so this runs in a worker thread (see ``verify``)
    to keep the event loop free for concurrent requests.
    """

    try:
        claims = decode_access_token(payload.token)
    except TokenValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=exc.detail,
            headers={"X-Auth-Error-Code": exc.code},
        ) from exc

    try:
        team = team_registry_service.require_team(claims["team_slug"])
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
            headers={"X-Auth-Error-Code": "TEAM_NOT_FOUND"},
        ) from exc

    if team.schema_name != claims["schema_name"]:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token schema does not match the configured team schema.",
            headers={"X-Auth-Error-Code": "TEAM_SCHEMA_MISMATCH"},
        )

    document_team_slug = _extract_team_slug_from_document_name(payload.document_name)
    if payload.document_name is not None and document_team_slug != claims["team_slug"]:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Document access is not authorized for this team.",
            headers={"X-Auth-Error-Code": "TEAM_DOCUMENT_MISMATCH"},
        )

    return VerifyResponse(**claims)


@router.post("/verify", response_model=VerifyResponse)
async def verify(payload: VerifyRequest) -> VerifyResponse:
    # Run the blocking verification (JWT decode + on-disk registry read) in a
    # worker thread so it does not block the event loop. This lets the Y.js
    # startup-status graph query and the auth verification proceed without
    # head-of-line contention on a single backend process.
    return await run_in_threadpool(_verify_token, payload)


# ── Test-only registry reset (E2E) ───────────────────────────────


@router.post("/test-reset")
async def test_reset():
    """Reset the users registry to the bootstrap admin only.

    Guarded by ``Settings.allow_test_reset`` — returns 404 unless explicitly
    enabled (only the E2E stack sets ``ALLOW_TEST_RESET=true``). Never enable in
    production.
    """

    settings = get_settings()
    if not settings.allow_test_reset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    def _reset() -> dict[str, bool]:
        user_registry_service.reset_to_bootstrap_admin()
        return {"reset": True}

    return await run_in_threadpool(_reset)
