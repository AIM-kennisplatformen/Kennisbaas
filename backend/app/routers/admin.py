from __future__ import annotations

import logging
import secrets

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from app.services.email import EmailDeliveryError, email_service
from app.services.user_registry import (
    DuplicateEmailError,
    LastAdminError,
    UserNotFoundError,
    UserRecord,
    user_registry_service,
)
from app.services.team_membership import team_membership_service
from app.utils.auth import create_invite_token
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
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=str(exc),
            ) from exc

        if use_invite:
            # Best-effort: a failed invite email must not undo a created account.
            try:
                email_service.send_invite(
                    record.email,
                    create_invite_token(record.email),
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
                create_invite_token(record.email),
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
            team_membership_service.remove_user_relations(user_id)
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
