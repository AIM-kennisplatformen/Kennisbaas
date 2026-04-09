from __future__ import annotations

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel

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


class LoginResponse(BaseModel):
    token: str
    username: str
    team_slug: str


class VerifyRequest(BaseModel):
    token: str
    document_name: str | None = None


class VerifyResponse(BaseModel):
    username: str
    team_slug: str


def _extract_team_slug_from_document_name(document_name: str | None) -> str | None:
    if document_name is None:
        return None

    if not document_name.startswith("team-"):
        return None

    extracted_team_slug = normalize_team_slug(document_name.removeprefix("team-"))
    return extracted_team_slug or None


def validate_login_request(payload: LoginRequest) -> tuple[str, str]:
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

    return username, team_slug


@router.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest):
    username, team_slug = validate_login_request(payload)
    token = create_access_token(username=username, team_slug=team_slug)

    return LoginResponse(
        token=token,
        username=username,
        team_slug=team_slug,
    )


@router.post("/verify", response_model=VerifyResponse)
def verify(payload: VerifyRequest):
    try:
        claims = decode_access_token(payload.token)
    except TokenValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=exc.detail,
            headers={"X-Auth-Error-Code": exc.code},
        ) from exc

    document_team_slug = _extract_team_slug_from_document_name(payload.document_name)
    if payload.document_name is not None and document_team_slug != claims["team_slug"]:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Document access is not authorized for this team.",
            headers={"X-Auth-Error-Code": "TEAM_DOCUMENT_MISMATCH"},
        )

    return VerifyResponse(**claims)
