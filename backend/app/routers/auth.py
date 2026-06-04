from __future__ import annotations

from fastapi import APIRouter, HTTPException, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel
from type_bridge import Database

from app.models.registry import register_schema
from app.services.team_registry import team_registry_service
from app.services.typedb import typedb_service
from app.utils.auth import (
    TokenValidationError,
    create_access_token,
    decode_access_token,
    normalize_team_slug,
    normalize_username,
)


router = APIRouter()


class LoginRequest(BaseModel):
    username: str
    team_slug: str
    schema_name: str | None = None


class LoginResponse(BaseModel):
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


def validate_login_request(payload: LoginRequest) -> tuple[str, str, str | None]:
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


@router.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest):
    username, team_slug, schema_name = validate_login_request(payload)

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

    return LoginResponse(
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
