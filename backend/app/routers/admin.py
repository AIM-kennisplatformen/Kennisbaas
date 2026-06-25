from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from app.services.user_registry import (
    DuplicateEmailError,
    LastAdminError,
    UserNotFoundError,
    UserRecord,
    user_registry_service,
)
from app.utils.deps import require_admin


router = APIRouter()


class AdminUserResponse(BaseModel):
    user_id: str
    email: str
    name: str
    is_admin: bool
    email_verified: bool


class CreateUserRequest(BaseModel):
    email: str
    name: str
    password: str
    is_admin: bool = False
    email_verified: bool = False


class UpdateUserRequest(BaseModel):
    is_admin: bool | None = None
    email_verified: bool | None = None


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
    _: UserRecord = Depends(require_admin),
) -> AdminUserResponse:
    """Create a user who can then log in (AC-9). Enforces unique email (AC-13)."""

    def _create() -> AdminUserResponse:
        try:
            record = user_registry_service.create_user(
                email=payload.email,
                password=payload.password,
                name=payload.name,
                is_admin=payload.is_admin,
                email_verified=payload.email_verified,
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
        return _to_response(record)

    return await run_in_threadpool(_create)


@router.patch("/users/{user_id}", response_model=AdminUserResponse)
async def update_user(
    user_id: str,
    payload: UpdateUserRequest,
    _: UserRecord = Depends(require_admin),
) -> AdminUserResponse:
    """Toggle admin / email-verified flags (AC-10). Last-admin protected (AC-12)."""

    def _update() -> AdminUserResponse:
        record: UserRecord | None = None
        try:
            if payload.is_admin is not None:
                record = user_registry_service.set_admin_flag(user_id, payload.is_admin)
            if payload.email_verified is not None:
                record = user_registry_service.set_email_verified(
                    user_id, payload.email_verified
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

        if record is None:
            # No-op update; return the current state.
            current = user_registry_service.get_user_by_id(user_id)
            if current is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"User '{user_id}' was not found.",
                )
            record = current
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
