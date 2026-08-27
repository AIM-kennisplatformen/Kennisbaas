"""Teams / membership / invitation API (issue #43).

Mounted at ``/registry/teams`` — a *different* prefix from the legacy slug-based
``/teams/{slug}/...`` graph/document path (which belongs to #44) so the two
never collide. Every endpoint requires an authenticated user (issue #82 token);
team-owner rights and the global admin flag gate the privileged operations.

Permission model:
  * Any logged-in user can create a team and becomes its owner (AC-1).
  * Members and owners (and admins) can view membership and invite (AC-3/4/7).
  * Owners (and admins) can rename and delete their team (AC-2/9).
  * Owners can promote members to owner / transfer ownership (AC-8).
  * Admins can add/remove members and reassign owners on ANY team (AC-10).
Per the story's explicit non-goal there is no zero-owner guard.
"""

from __future__ import annotations

import logging
import time

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from app.config import get_settings
from app.services.email import EmailDeliveryError, email_service
from app.services.knowledgebase import knowledgebase_service
from app.services.team_membership import (
    InvitationNotActionableError,
    InvitationNotFoundError,
    InvitationRecord,
    MemberRecord,
    MembershipError,
    PermissionDeniedError,
    TeamNotFoundError,
    TeamRecord,
    team_membership_service,
)
from app.services.user_registry import (
    DuplicateEmailError,
    UserRecord,
    normalize_email,
    user_registry_service,
)
from app.utils.auth import (
    TokenValidationError,
    create_team_decline_token,
    create_team_invite_token,
    decode_team_decline_token,
    decode_team_invite_token,
)
from app.utils.deps import get_current_user


logger = logging.getLogger(__name__)

router = APIRouter()


# ── Schemas ──────────────────────────────────────────────────────


class TeamResponse(BaseModel):
    team_id: str
    name: str


class MemberResponse(BaseModel):
    user_id: str
    is_owner: bool
    # Enriched from the user registry so the UI can show a human-readable
    # identity instead of a raw UUID. These can be ``None`` if the underlying
    # account was deleted but the membership row still lingers.
    email: str | None = None
    name: str | None = None


class InvitationResponse(BaseModel):
    invitation_id: str
    team_id: str
    email: str
    status: str
    invited_by_user_id: str
    expires_at_epoch: int


class CreateTeamRequest(BaseModel):
    name: str


class RenameTeamRequest(BaseModel):
    name: str


class InviteRequest(BaseModel):
    email: str


class SetOwnerRequest(BaseModel):
    user_id: str
    # When omitted, defaults to promoting to owner (the common case / AC-8).
    is_owner: bool = True


class AddMemberRequest(BaseModel):
    user_id: str
    is_owner: bool = False


class AcceptInvitationRequest(BaseModel):
    token: str
    # Required only when the invitee has no account yet (AC-5); ignored when an
    # account already exists.
    new_password: str | None = None


class DeclineInvitationRequest(BaseModel):
    token: str


class InvitationPreviewResponse(BaseModel):
    team_name: str
    email: str
    inviter_name: str | None = None
    expires_at_epoch: int
    account_exists: bool


def _team_response(record: TeamRecord) -> TeamResponse:
    return TeamResponse(**record.to_public_dict())


def _member_response(record: MemberRecord) -> MemberResponse:
    """Build a member response, enriching it with the user's email/name.

    Runs inside the worker thread (called from the threadpool-wrapped handlers),
    so the synchronous registry lookup is safe here. A missing/deleted account
    leaves ``email``/``name`` as ``None`` rather than failing the whole list.
    """

    user = user_registry_service.get_user_by_id(record.user_id)
    return MemberResponse(
        user_id=record.user_id,
        is_owner=record.is_owner,
        email=user.email if user is not None else None,
        name=user.name if user is not None else None,
    )


def _invitation_response(record: InvitationRecord) -> InvitationResponse:
    return InvitationResponse(**record.to_public_dict())


@router.post("/invitations/inspect", response_model=InvitationPreviewResponse)
async def inspect_invitation(payload: DeclineInvitationRequest) -> InvitationPreviewResponse:
    """Inspect a signed invite without changing invitation or membership state."""

    try:
        claims = decode_team_invite_token(payload.token)
    except TokenValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=exc.detail,
            headers={"X-Auth-Error-Code": exc.code},
        ) from exc

    def _inspect() -> InvitationPreviewResponse:
        invitation = team_membership_service.get_invitation(claims["invitation_id"])
        team = team_membership_service.get_team(claims["team_id"])
        if invitation is None or team is None or invitation.status != "pending":
            raise HTTPException(status_code=status.HTTP_410_GONE, detail="Invitation is no longer available.")
        if invitation.email != claims["email"] or invitation.team_id != claims["team_id"]:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid invitation token.")
        inviter = user_registry_service.get_user_by_id(invitation.invited_by_user_id)
        return InvitationPreviewResponse(
            team_name=team.name,
            email=invitation.email,
            inviter_name=inviter.name if inviter else None,
            expires_at_epoch=invitation.expires_at_epoch,
            account_exists=user_registry_service.get_user_by_email(invitation.email) is not None,
        )

    return await run_in_threadpool(_inspect)


def _require_admin(actor: UserRecord) -> None:
    if not actor.is_admin:
        raise PermissionDeniedError("Administrator access is required.")


def _map_service_error(exc: Exception) -> HTTPException:
    if isinstance(exc, TeamNotFoundError | InvitationNotFoundError):
        return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))
    if isinstance(exc, PermissionDeniedError):
        return HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
            headers={"X-Auth-Error-Code": "FORBIDDEN"},
        )
    if isinstance(exc, InvitationNotActionableError):
        return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    if isinstance(exc, (MembershipError, ValueError)):
        return HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        )
    raise exc


# ── Team CRUD ────────────────────────────────────────────────────


@router.get("", response_model=list[TeamResponse])
async def list_teams(actor: UserRecord = Depends(get_current_user)) -> list[TeamResponse]:
    """List teams. Admins see all; everyone else sees only their own (AC-3)."""

    def _list() -> list[TeamResponse]:
        records = (
            team_membership_service.list_teams()
            if actor.is_admin
            else team_membership_service.list_teams_for_user(actor.user_id)
        )
        return [_team_response(r) for r in records]

    return await run_in_threadpool(_list)


@router.post("", response_model=TeamResponse, status_code=status.HTTP_201_CREATED)
async def create_team(
    payload: CreateTeamRequest,
    actor: UserRecord = Depends(get_current_user),
) -> TeamResponse:
    """Create a team; the creator becomes its owner (AC-1, AC-2)."""

    def _create() -> TeamResponse:
        try:
            record = team_membership_service.create_team(payload.name, actor.user_id)
        except ValueError as exc:
            raise _map_service_error(exc) from exc
        return _team_response(record)

    return await run_in_threadpool(_create)


@router.get("/{team_id}", response_model=TeamResponse)
async def get_team(
    team_id: str,
    actor: UserRecord = Depends(get_current_user),
) -> TeamResponse:
    def _get() -> TeamResponse:
        try:
            record = team_membership_service.get_team_authorized(
                team_id, actor.user_id, actor.is_admin
            )
        except Exception as exc:  # noqa: BLE001
            raise _map_service_error(exc) from exc
        return _team_response(record)

    return await run_in_threadpool(_get)


@router.patch("/{team_id}", response_model=TeamResponse)
async def rename_team(
    team_id: str,
    payload: RenameTeamRequest,
    actor: UserRecord = Depends(get_current_user),
) -> TeamResponse:
    """Rename a team (owner or admin) (AC-2)."""

    def _rename() -> TeamResponse:
        try:
            record = team_membership_service.rename_team_authorized(
                team_id, payload.name, actor.user_id, actor.is_admin
            )
        except Exception as exc:  # noqa: BLE001 - mapped to HTTP below
            raise _map_service_error(exc) from exc
        return _team_response(record)

    return await run_in_threadpool(_rename)


@router.delete("/{team_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_team(
    team_id: str,
    actor: UserRecord = Depends(get_current_user),
):
    """Delete a team and cascade its memberships/invitations (owner/admin) (AC-9)."""

    def _delete() -> None:
        try:
            team_membership_service.delete_team_authorized(
                team_id, actor.user_id, actor.is_admin
            )
        except Exception as exc:  # noqa: BLE001
            raise _map_service_error(exc) from exc

    await run_in_threadpool(_delete)


# ── Membership / ownership ───────────────────────────────────────


@router.get("/{team_id}/members", response_model=list[MemberResponse])
async def list_members(
    team_id: str,
    actor: UserRecord = Depends(get_current_user),
) -> list[MemberResponse]:
    """View a team's members and which are owners (AC-3)."""

    def _list() -> list[MemberResponse]:
        try:
            records = team_membership_service.list_members_authorized(
                team_id, actor.user_id, actor.is_admin
            )
        except Exception as exc:  # noqa: BLE001
            raise _map_service_error(exc) from exc
        return [_member_response(r) for r in records]

    return await run_in_threadpool(_list)


@router.post("/{team_id}/members", response_model=MemberResponse, status_code=status.HTTP_201_CREATED)
async def add_member(
    team_id: str,
    payload: AddMemberRequest,
    actor: UserRecord = Depends(get_current_user),
) -> MemberResponse:
    """Admin-only: directly add a user to any team (AC-10)."""

    def _add() -> MemberResponse:
        try:
            _require_admin(actor)
            record = team_membership_service.add_member(
                team_id, payload.user_id, is_owner=payload.is_owner
            )
        except Exception as exc:  # noqa: BLE001
            raise _map_service_error(exc) from exc
        return _member_response(record)

    return await run_in_threadpool(_add)


@router.delete("/{team_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_member(
    team_id: str,
    user_id: str,
    actor: UserRecord = Depends(get_current_user),
):
    """Remove a member. Admins may remove anyone; owners may remove others (AC-10)."""

    def _remove() -> None:
        try:
            team_membership_service.remove_member_authorized(
                team_id, user_id, actor.user_id, actor.is_admin
            )
        except Exception as exc:  # noqa: BLE001
            raise _map_service_error(exc) from exc

    await run_in_threadpool(_remove)
    await run_in_threadpool(knowledgebase_service.unload_kb_rooms_for_team, team_id)


@router.post("/{team_id}/owners", response_model=MemberResponse)
async def set_owner(
    team_id: str,
    payload: SetOwnerRequest,
    actor: UserRecord = Depends(get_current_user),
) -> MemberResponse:
    """Promote/transfer ownership (owner or admin) (AC-8, AC-10)."""

    def _set() -> MemberResponse:
        try:
            record = team_membership_service.set_owner_authorized(
                team_id,
                payload.user_id,
                payload.is_owner,
                actor.user_id,
                actor.is_admin,
            )
        except Exception as exc:  # noqa: BLE001
            raise _map_service_error(exc) from exc
        return _member_response(record)

    return await run_in_threadpool(_set)


# ── Invitations ──────────────────────────────────────────────────


@router.get("/{team_id}/invitations", response_model=list[InvitationResponse])
async def list_invitations(
    team_id: str,
    actor: UserRecord = Depends(get_current_user),
) -> list[InvitationResponse]:
    def _list() -> list[InvitationResponse]:
        try:
            records = team_membership_service.list_invitations_authorized(
                team_id, actor.user_id, actor.is_admin
            )
        except Exception as exc:  # noqa: BLE001
            raise _map_service_error(exc) from exc
        return [_invitation_response(r) for r in records]

    return await run_in_threadpool(_list)


@router.post(
    "/{team_id}/invitations",
    response_model=InvitationResponse,
    status_code=status.HTTP_201_CREATED,
)
async def invite(
    team_id: str,
    payload: InviteRequest,
    actor: UserRecord = Depends(get_current_user),
) -> InvitationResponse:
    """Invite a user/email to a team you own or belong to (AC-4, AC-5, AC-7)."""

    def _invite() -> InvitationResponse:
        try:
            # AC-7: must be a member/owner of THIS team (or an admin) to invite.
            record, team = team_membership_service.create_invitation_authorized(
                team_id, payload.email, actor.user_id, actor.is_admin
            )
        except Exception as exc:  # noqa: BLE001
            raise _map_service_error(exc) from exc

        # Best-effort delivery: a transport failure must not undo a created
        # invitation (mirrors the account-invite path in the admin router).
        try:
            token = create_team_invite_token(
                record.invitation_id, record.team_id, record.email
            )
            decline_token = create_team_decline_token(
                record.invitation_id, record.team_id, record.email
            )
            email_service.send_team_invite(
                record.email,
                token,
                decline_token,
                team_name=team.name,
                inviter_name=actor.name,
            )
        except EmailDeliveryError:
            logger.warning(
                "Team-invite email delivery failed for %s", record.email, exc_info=True
            )

        return _invitation_response(record)

    return await run_in_threadpool(_invite)


@router.post("/invitations/accept", response_model=MemberResponse)
async def accept_invitation(payload: AcceptInvitationRequest) -> MemberResponse:
    """Accept a team invitation via its token (AC-5, AC-6).

    The token authorizes joining a specific team as a specific email. If no
    account exists, one is created after a password is supplied. Existing
    accounts must prove ownership by supplying their current password.
    """

    try:
        claims = decode_team_invite_token(payload.token)
    except TokenValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=exc.detail,
            headers={"X-Auth-Error-Code": exc.code},
        ) from exc

    def _accept() -> MemberResponse:
        email = normalize_email(claims["email"])
        invitation_id = claims["invitation_id"]
        invitation = team_membership_service.get_invitation(invitation_id)
        if invitation is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Invitation '{invitation_id}' was not found.",
            )
        if invitation.team_id != claims["team_id"] or invitation.email != email:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invitation token does not match this invitation.",
                headers={"X-Auth-Error-Code": "INVALID_INVITE_CLAIM"},
            )
        if invitation.status != "pending":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This invitation is no longer actionable.",
            )
        if invitation.expires_at_epoch and invitation.expires_at_epoch < int(time.time()):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This invitation is no longer actionable.",
            )

        # Resolve or create the invitee's account (AC-5).
        user = user_registry_service.get_user_by_email(email)
        if user is None:
            if not payload.new_password:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="A password is required to create your account.",
                    headers={"X-Auth-Error-Code": "PASSWORD_REQUIRED"},
                )
            try:
                user = user_registry_service.create_user(
                    email=email,
                    password=payload.new_password,
                    name=email.split("@", 1)[0],
                )
            except DuplicateEmailError:
                # Lost a race; fall back to the now-existing account.
                user = user_registry_service.get_user_by_email(email)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail=str(exc),
                ) from exc
        else:
            if not payload.new_password:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Sign in with your account password to join this team.",
                    headers={"X-Auth-Error-Code": "PASSWORD_REQUIRED"},
                )
            if user_registry_service.authenticate(email, payload.new_password) is None:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="The account password is incorrect.",
                    headers={"X-Auth-Error-Code": "INVALID_CREDENTIALS"},
                )

        if user is None:  # pragma: no cover - defensive
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Could not resolve the invited account.",
            )

        try:
            record = team_membership_service.accept_invitation(
                invitation_id, user.user_id
            )
        except Exception as exc:  # noqa: BLE001
            raise _map_service_error(exc) from exc
        return _member_response(record)

    return await run_in_threadpool(_accept)


@router.post("/invitations/decline", response_model=InvitationResponse)
async def decline_invitation(payload: DeclineInvitationRequest) -> InvitationResponse:
    """Decline a pending invitation using the invitee's signed email token (AC-6)."""

    try:
        claims = decode_team_decline_token(payload.token)
    except TokenValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=exc.detail,
            headers={"X-Auth-Error-Code": exc.code},
        ) from exc

    def _decline() -> InvitationResponse:
        try:
            invitation_id = claims["invitation_id"]
            existing = team_membership_service.get_invitation(invitation_id)
            if existing is None:
                raise InvitationNotFoundError(f"Invitation '{invitation_id}' was not found.")
            if (
                existing.team_id != claims["team_id"]
                or existing.email != normalize_email(claims["email"])
            ):
                raise ValueError("Invitation token does not match this invitation.")
            record = team_membership_service.decline_invitation(invitation_id)
        except Exception as exc:  # noqa: BLE001
            raise _map_service_error(exc) from exc
        return _invitation_response(record)

    return await run_in_threadpool(_decline)


@router.post("/invitations/{invitation_id}/revoke", response_model=InvitationResponse)
async def revoke_invitation(
    invitation_id: str,
    actor: UserRecord = Depends(get_current_user),
) -> InvitationResponse:
    """Revoke a pending invitation (inviter/owner/admin) (AC-6)."""

    def _revoke() -> InvitationResponse:
        try:
            revoked = team_membership_service.revoke_invitation_authorized(
                invitation_id, actor.user_id, actor.is_admin
            )
        except Exception as exc:  # noqa: BLE001
            raise _map_service_error(exc) from exc
        return _invitation_response(revoked)

    return await run_in_threadpool(_revoke)


@router.post("/invitations/{invitation_id}/test-expire", response_model=InvitationResponse)
async def test_expire_invitation(invitation_id: str) -> InvitationResponse:
    """Test-only hook to force an invitation into the expired terminal state."""

    if not get_settings().allow_test_reset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    def _expire() -> InvitationResponse:
        try:
            record = team_membership_service.expire_invitation(invitation_id)
        except Exception as exc:  # noqa: BLE001
            raise _map_service_error(exc) from exc
        return _invitation_response(record)

    return await run_in_threadpool(_expire)
