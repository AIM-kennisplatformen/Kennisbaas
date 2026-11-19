from __future__ import annotations

import logging
import secrets
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from app.services.collaboration_presence import PresenceUnavailableError, collaboration_presence
from app.services.email import EmailDeliveryError, email_service
from app.services.credential_tokens import issue_credential_token
from app.services.knowledgebase import knowledgebase_service
from app.services.user_registry import (
    DuplicateEmailError,
    LastAdminError,
    UserNotFoundError,
    UserRecord,
    user_registry_service,
)
from app.utils.auth import INVITE_TOKEN_TYPE
from app.utils.deps import require_admin


logger = logging.getLogger(__name__)

router = APIRouter()


class AdminUserResponse(BaseModel):
    user_id: str
    email: str
    name: str
    is_admin: bool


class CreateUserRequest(BaseModel):
    email: str
    name: str
    # Optional: when omitted (or when ``invite`` is true) the account is created
    # with an unusable random password and an invite email is sent so the user
    # sets their own password via the accept-invite flow.
    password: str | None = None
    is_admin: bool = False
    invite: bool = False


class UpdateUserRequest(BaseModel):
    is_admin: bool | None = None


def _to_response(record: UserRecord) -> AdminUserResponse:
    return AdminUserResponse(**record.to_public_dict())


@router.get("/users", response_model=list[AdminUserResponse])
async def list_users(_: UserRecord = Depends(require_admin)) -> list[AdminUserResponse]:
    """List all users with email + admin flag (AC-8). Never exposes hashes."""

    def _list() -> list[AdminUserResponse]:
        return [_to_response(record) for record in user_registry_service.list_users()]

    return await run_in_threadpool(_list)


@router.post("/users", response_model=AdminUserResponse, status_code=status.HTTP_201_CREATED)
async def create_user(
    payload: CreateUserRequest,
    inviter: UserRecord = Depends(require_admin),
) -> AdminUserResponse:
    """Create a user who can then log in (AC-9). Enforces unique email (AC-13).

    When ``invite`` is true (or no password is provided) the account is created
    with an unusable random password and an invite email is sent so the user
    can set their own password via the accept-invite flow.
    """

    use_invite = payload.invite or not payload.password
    # A user with no chosen password still needs a credential row; use a strong
    # random one they can never guess (replaced when they accept the invite).
    effective_password = payload.password or secrets.token_urlsafe(32)

    def _create() -> AdminUserResponse:
        try:
            record = user_registry_service.create_user(
                email=payload.email,
                password=effective_password,
                name=payload.name,
                is_admin=payload.is_admin,
            )
        except DuplicateEmailError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=str(exc),
                headers={"X-Auth-Error-Code": "DUPLICATE_EMAIL"},
            ) from exc
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc

        if use_invite:
            # Best-effort: a failed invite email must not undo a created account.
            try:
                email_service.send_invite(
                    record.email,
                    issue_credential_token(record.email, INVITE_TOKEN_TYPE),
                    inviter_name=inviter.name,
                )
            except EmailDeliveryError:
                logger.warning("Invite email delivery failed for %s", record.email, exc_info=True)

        return _to_response(record)

    return await run_in_threadpool(_create)


@router.post("/users/{user_id}/invite", status_code=status.HTTP_202_ACCEPTED)
async def resend_invite(
    user_id: str,
    inviter: UserRecord = Depends(require_admin),
) -> dict[str, bool]:
    """(Re)send an account-invite email to an existing user."""

    def _invite() -> dict[str, bool]:
        record = user_registry_service.get_user_by_id(user_id)
        if record is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"User '{user_id}' was not found.",
            )
        try:
            email_service.send_invite(
                record.email,
                issue_credential_token(record.email, INVITE_TOKEN_TYPE),
                inviter_name=inviter.name,
            )
        except EmailDeliveryError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Invite email could not be sent: {exc}",
            ) from exc
        return {"invited": True}

    return await run_in_threadpool(_invite)


@router.patch("/users/{user_id}", response_model=AdminUserResponse)
async def update_user(
    user_id: str,
    payload: UpdateUserRequest,
    _: UserRecord = Depends(require_admin),
) -> AdminUserResponse:
    """Toggle the admin flag (AC-10). Last-admin protected (AC-12)."""

    def _update() -> AdminUserResponse:
        try:
            if payload.is_admin is not None:
                record = user_registry_service.set_admin_flag(user_id, payload.is_admin)
            else:
                # No-op update; return the current state.
                record = user_registry_service.get_user_by_id(user_id)
                if record is None:
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail=f"User '{user_id}' was not found.",
                    )
        except LastAdminError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=str(exc),
                headers={"X-Auth-Error-Code": "LAST_ADMIN"},
            ) from exc
        except UserNotFoundError as exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=str(exc),
            ) from exc
        return _to_response(record)

    return await run_in_threadpool(_update)


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user(
    user_id: str,
    _: UserRecord = Depends(require_admin),
):
    """Delete a user (AC-11). Refuses to delete the last admin (AC-12)."""

    def _delete() -> None:
        try:
            user_registry_service.delete_user(user_id)
        except LastAdminError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=str(exc),
                headers={"X-Auth-Error-Code": "LAST_ADMIN"},
            ) from exc
        except UserNotFoundError as exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=str(exc),
            ) from exc

    await run_in_threadpool(_delete)


# ── Who is online ────────────────────────────────────────────────────────────


class OnlineEditorResponse(BaseModel):
    name: str
    connected_at: datetime
    last_change_at: datetime | None


class OnlineKnowledgebaseResponse(BaseModel):
    kb_slug: str
    # The registry name; None when the room's knowledgebase is no longer registered.
    name: str | None
    last_change_at: datetime | None
    editors: list[OnlineEditorResponse]


class OnlineResponse(BaseModel):
    checked_at: datetime
    knowledgebases: list[OnlineKnowledgebaseResponse]


@router.get("/online", response_model=OnlineResponse)
async def who_is_online(_: UserRecord = Depends(require_admin)) -> OnlineResponse:
    """Who has a knowledgebase open in the editor right now.

    A deploy restarts the collaboration server and disconnects these people.
    An unanswered collaboration server is a 503, never an empty list.
    """

    def _online() -> OnlineResponse:
        try:
            snapshot = collaboration_presence.fetch()
        except PresenceUnavailableError as exc:
            logger.warning("Online overview unavailable: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="The collaboration server did not answer, so it is unknown who is online.",
            ) from exc
        names = {kb.slug: kb.name for kb in knowledgebase_service.list_kbs()}
        return OnlineResponse(
            checked_at=snapshot["generatedAt"],
            knowledgebases=[
                OnlineKnowledgebaseResponse(
                    kb_slug=room["kbSlug"],
                    name=names.get(room["kbSlug"]),
                    last_change_at=room.get("lastChangeAt"),
                    editors=[
                        OnlineEditorResponse(
                            name=editor["name"],
                            connected_at=editor["connectedAt"],
                            last_change_at=editor.get("lastChangeAt"),
                        )
                        for editor in room["editors"]
                    ],
                )
                for room in snapshot["rooms"]
            ],
        )

    return await run_in_threadpool(_online)
