from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel
from type_bridge import Database

from app.config import get_settings
from app.models.registry import register_schema
from app.services.dev_seed import ensure_demo_teams_and_knowledgebases
from app.services.email import EmailDeliveryError, email_service
from app.services.knowledgebase import (
    KnowledgebaseNotFoundError,
    TeamNotFoundError,
    knowledgebase_service,
)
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
    create_invite_token,
    create_kb_access_token,
    create_password_reset_token,
    create_user_access_token,
    decode_access_token,
    decode_invite_token,
    decode_kb_access_token,
    decode_password_reset_token,
    normalize_team_slug,
    normalize_username,
)
from app.utils.deps import get_current_user


logger = logging.getLogger(__name__)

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


class RequestPasswordResetRequest(BaseModel):
    email: str


class RequestPasswordResetResponse(BaseModel):
    # The reset link is delivered by email. The raw token is additionally
    # surfaced here ONLY in test/dev (ALLOW_TEST_RESET); in production it is
    # always null and travels via email only.
    reset_token: str | None = None


class ResetPasswordRequest(BaseModel):
    reset_token: str
    new_password: str


class AcceptInviteRequest(BaseModel):
    invite_token: str
    new_password: str


class MeResponse(BaseModel):
    user_id: str
    email: str
    name: str
    is_admin: bool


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
async def me(current_user: UserRecord = Depends(get_current_user)) -> MeResponse:
    return MeResponse(
        user_id=current_user.user_id,
        email=current_user.email,
        name=current_user.name,
        is_admin=current_user.is_admin,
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
        try:
            authenticated = user_registry_service.authenticate(
                current_user.email, payload.current_password
            )
        except Exception as exc:  # registry/TypeDB unavailable
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=f"Password change is temporarily unavailable: {exc}",
            ) from exc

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


@router.post("/request-password-reset", response_model=RequestPasswordResetResponse)
async def request_password_reset(
    payload: RequestPasswordResetRequest,
) -> RequestPasswordResetResponse:
    """Begin the password-reset flow for a user who cannot log in (AC-14).

    Always returns 200 with no indication of whether the email exists (avoids
    account enumeration). When the email is known, a single-use reset token is
    issued; in this POC it is surfaced in the response rather than emailed.
    """

    def _request() -> RequestPasswordResetResponse:
        settings = get_settings()
        try:
            user = user_registry_service.get_user_by_email(payload.email)
        except Exception as exc:  # registry/TypeDB unavailable
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=f"Password reset is temporarily unavailable: {exc}",
            ) from exc

        if user is None:
            # No account enumeration: respond the same as the success case.
            return RequestPasswordResetResponse(reset_token=None)

        reset_token = create_password_reset_token(user.email)

        # Deliver the reset link by email. Delivery is best-effort: a transport
        # failure must not reveal whether the account exists, so it is logged
        # rather than surfaced as an error.
        try:
            email_service.send_password_reset(user.email, reset_token)
        except EmailDeliveryError:
            logger.warning("Password-reset email delivery failed for %s", user.email, exc_info=True)

        # The raw token is only surfaced to the caller in test/dev environments
        # (where ALLOW_TEST_RESET is on). In production it travels via email only.
        surfaced = reset_token if settings.allow_test_reset else None
        return RequestPasswordResetResponse(reset_token=surfaced)

    return await run_in_threadpool(_request)


@router.post("/reset-password")
async def reset_password(payload: ResetPasswordRequest) -> dict[str, bool]:
    """Complete the password reset using a single-use reset token (AC-14)."""

    if not payload.new_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A new password is required.",
        )

    try:
        email = decode_password_reset_token(payload.reset_token)
    except TokenValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=exc.detail,
            headers={"X-Auth-Error-Code": exc.code},
        ) from exc

    def _reset() -> dict[str, bool]:
        try:
            user_registry_service.set_password_for_email(email, payload.new_password)
        except UserNotFoundError as exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=str(exc),
            ) from exc
        except Exception as exc:  # registry/TypeDB unavailable
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=f"Password reset is temporarily unavailable: {exc}",
            ) from exc
        return {"reset": True}

    return await run_in_threadpool(_reset)


@router.post("/accept-invite")
async def accept_invite(payload: AcceptInviteRequest) -> dict[str, bool]:
    """Activate an invited account by setting its initial password.

    The invite token (emailed by an admin via POST /admin/users/{id}/invite) is
    the verified channel: it authorizes setting the password for a known email.
    """

    if not payload.new_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A new password is required.",
        )

    try:
        email = decode_invite_token(payload.invite_token)
    except TokenValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=exc.detail,
            headers={"X-Auth-Error-Code": exc.code},
        ) from exc

    def _accept() -> dict[str, bool]:
        try:
            user_registry_service.set_password_for_email(email, payload.new_password)
        except UserNotFoundError as exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=str(exc),
            ) from exc
        except Exception as exc:  # registry/TypeDB unavailable
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=f"Invite acceptance is temporarily unavailable: {exc}",
            ) from exc
        return {"accepted": True}

    return await run_in_threadpool(_accept)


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
    # KB rooms (issue #44) also carry the knowledgebase slug and the entering
    # team; these stay None/echoes for legacy team rooms.
    kb_slug: str | None = None
    team_id: str | None = None
    is_admin_context: bool = False


def _extract_slug_from_document_name(
    document_name: str | None, prefix: str
) -> str | None:
    """Return the normalized slug from a ``{prefix}<slug>`` room/document name.

    Returns ``None`` when the name is missing, does not carry the given prefix,
    or normalizes to empty. Shared by the legacy ``team-`` and the KB ``kb-``
    room-name parsing so the two cannot drift.
    """

    if document_name is None or not document_name.startswith(prefix):
        return None

    extracted = normalize_team_slug(document_name.removeprefix(prefix))
    return extracted or None


def _extract_team_slug_from_document_name(document_name: str | None) -> str | None:
    return _extract_slug_from_document_name(document_name, "team-")


def _extract_kb_slug_from_document_name(document_name: str | None) -> str | None:
    return _extract_slug_from_document_name(document_name, "kb-")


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


# ── Knowledgebase entry (issue #44 / story 036) ──────────────────
#
# The KB-aware replacement for team-login. It requires an authenticated user
# (issue #82 identity token) and enforces membership → KB-assignment before
# issuing a KB room token (AC-3/AC-4). A global admin may enter any KB as an
# admin context (AC-10).


class KbLoginRequest(BaseModel):
    kb_slug: str
    # The team the user is entering as. Omitted (or ignored) for an admin
    # context; required for a regular member.
    team_id: str | None = None
    admin_context: bool = False


class KbLoginResponse(BaseModel):
    token: str
    kb_slug: str
    schema_name: str
    team_id: str | None
    is_admin_context: bool


def _kb_login(payload: KbLoginRequest, current_user: UserRecord) -> KbLoginResponse:
    kb_slug = normalize_team_slug(payload.kb_slug)
    if not kb_slug:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A knowledgebase is required.",
        )

    kb = knowledgebase_service.get_kb_by_slug(kb_slug)
    if kb is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Knowledgebase '{kb_slug}' was not found.",
        )

    admin_context = bool(payload.admin_context and current_user.is_admin)
    team_id: str | None = None

    if admin_context:
        # AC-10: global-admin override — enter without a real membership.
        team_id = None
    else:
        # AC-3/AC-4: the user must present a team of theirs assigned to this KB.
        eligible = knowledgebase_service.eligible_teams_for_user_in_kb(
            current_user.user_id, kb.kb_id
        )
        eligible_ids = {t.team_id for t in eligible}
        requested = (payload.team_id or "").strip()

        if not eligible_ids:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You have no team assigned to this knowledgebase.",
                headers={"X-Auth-Error-Code": "KB_ACCESS_DENIED"},
            )

        if requested:
            if requested not in eligible_ids:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="That team is not eligible for this knowledgebase.",
                    headers={"X-Auth-Error-Code": "KB_TEAM_NOT_ELIGIBLE"},
                )
            team_id = requested
        else:
            # No explicit team given: enter as the sole eligible team, else 400.
            if len(eligible_ids) == 1:
                team_id = next(iter(eligible_ids))
            else:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Choose which team to enter as.",
                    headers={"X-Auth-Error-Code": "KB_TEAM_REQUIRED"},
                )

    token = create_kb_access_token(
        user_id=current_user.user_id,
        email=current_user.email,
        name=current_user.name,
        is_admin=current_user.is_admin,
        kb_slug=kb.slug,
        schema_name=kb.schema_name,
        team_id=team_id,
        is_admin_context=admin_context,
    )

    return KbLoginResponse(
        token=token,
        kb_slug=kb.slug,
        schema_name=kb.schema_name,
        team_id=team_id,
        is_admin_context=admin_context,
    )


@router.post("/kb-login", response_model=KbLoginResponse)
async def kb_login(
    payload: KbLoginRequest,
    current_user: UserRecord = Depends(get_current_user),
) -> KbLoginResponse:
    return await run_in_threadpool(_kb_login, payload, current_user)


def _verify_kb_token(payload: VerifyRequest) -> VerifyResponse:
    """Verify a knowledgebase room token and enforce KB access (AC-4).

    The token carries the user's identity plus the KB slug and the team they
    entered as. Access is re-checked here (defence in depth): the entering team
    must still be assigned to the KB, unless the token was minted as an admin
    context (AC-10).
    """

    try:
        claims = decode_kb_access_token(payload.token)
    except TokenValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=exc.detail,
            headers={"X-Auth-Error-Code": exc.code},
        ) from exc

    kb_slug = str(claims["kb_slug"])

    # The room the client is opening must match the token's KB.
    document_kb_slug = _extract_kb_slug_from_document_name(payload.document_name)
    if payload.document_name is not None and document_kb_slug != kb_slug:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Document access is not authorized for this knowledgebase.",
            headers={"X-Auth-Error-Code": "KB_DOCUMENT_MISMATCH"},
        )

    kb = knowledgebase_service.get_kb_by_slug(kb_slug)
    if kb is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Knowledgebase '{kb_slug}' was not found.",
            headers={"X-Auth-Error-Code": "KB_NOT_FOUND"},
        )

    if kb.schema_name != claims["schema_name"]:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token schema does not match the knowledgebase schema.",
            headers={"X-Auth-Error-Code": "KB_SCHEMA_MISMATCH"},
        )

    is_admin_context = bool(claims["is_admin_context"]) and bool(claims["is_admin"])
    if not is_admin_context:
        # Re-verify membership → assignment (the assignment may have been
        # revoked after the token was issued).
        if not knowledgebase_service.user_can_access_kb(
            str(claims["user_id"]), kb.kb_id
        ):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="You no longer have access to this knowledgebase.",
                headers={"X-Auth-Error-Code": "KB_ACCESS_DENIED"},
            )

    return VerifyResponse(
        # ``team_slug`` echoes the KB slug purely for backward compatibility
        # with the legacy verify response shape (Hocuspocus keys the room by
        # this field). The KB slug is also surfaced explicitly as ``kb_slug``;
        # new consumers should read that instead.
        username=str(claims["name"]) or str(claims["email"]),
        team_slug=kb_slug,
        schema_name=str(claims["schema_name"]),
        kb_slug=kb_slug,
        team_id=claims["team_id"],  # type: ignore[arg-type]
        is_admin_context=is_admin_context,
    )


def _verify_token(payload: VerifyRequest) -> VerifyResponse:
    """Synchronous verification body.

    Decoding the JWT and reading the team registry (a small on-disk JSON file)
    are blocking operations, so this runs in a worker thread (see ``verify``)
    to keep the event loop free for concurrent requests.

    KB rooms (``kb-<slug>``, issue #44) are verified via the KB token path;
    legacy team rooms (``team-<slug>``) keep the original behaviour.
    """

    if _extract_kb_slug_from_document_name(payload.document_name) is not None:
        return _verify_kb_token(payload)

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

    return VerifyResponse(
        username=claims["username"],
        team_slug=claims["team_slug"],
        schema_name=claims["schema_name"],
    )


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


class InspectCredentialResponse(BaseModel):
    email: str
    password_hash: str | None


@router.get("/test-inspect-credential", response_model=InspectCredentialResponse)
async def test_inspect_credential(email: str) -> InspectCredentialResponse:
    """Return the RAW stored password hash for an email (E2E only).

    Lets the test suite assert the stored credential is a salted bcrypt hash and
    not plaintext (AC-3). Guarded by ``Settings.allow_test_reset`` — 404 unless
    explicitly enabled. The production API never exposes the hash.
    """

    settings = get_settings()
    if not settings.allow_test_reset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    def _inspect() -> InspectCredentialResponse:
        stored = user_registry_service.peek_password_hash(email)
        return InspectCredentialResponse(email=email.strip().lower(), password_hash=stored)

    return await run_in_threadpool(_inspect)


# ── Dev-only passwordless login (local development) ──────────────
#
# Back the "log in as user" select shown on the sign-in screen during local
# development. Both endpoints are guarded by ``Settings.allow_dev_login`` and
# return 404 unless it is explicitly enabled (only the local dev/E2E stack sets
# ``ALLOW_DEV_LOGIN=true``). They MUST never be enabled in production: dev-login
# issues a valid user token WITHOUT a password check.


class DevUserResponse(BaseModel):
    user_id: str
    email: str
    name: str
    is_admin: bool


class DevLoginRequest(BaseModel):
    # Identify the target user by id (preferred) or email. Exactly one is used;
    # user_id wins when both are supplied.
    user_id: str | None = None
    email: str | None = None


def _require_dev_login() -> None:
    if not get_settings().allow_dev_login:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")


@router.get("/dev-users", response_model=list[DevUserResponse])
async def dev_users() -> list[DevUserResponse]:
    """List every user in the registry for the dev-only login select.

    Provisions a few non-admin demo users first so the select is useful on a
    fresh registry. Guarded by ``Settings.allow_dev_login`` (404 otherwise).
    Never exposes password hashes.
    """

    _require_dev_login()

    def _list() -> list[DevUserResponse]:
        # Seed demo users and, alongside them, a handful of teams,
        # memberships and knowledgebases so a fresh dev stack has meaningful
        # data to choose from. Both are idempotent and dev-only.
        ensure_demo_teams_and_knowledgebases()
        return [
            DevUserResponse(
                user_id=record.user_id,
                email=record.email,
                name=record.name,
                is_admin=record.is_admin,
            )
            for record in user_registry_service.list_users()
        ]

    return await run_in_threadpool(_list)


@router.post("/dev-login", response_model=LoginResponse)
async def dev_login(payload: DevLoginRequest) -> LoginResponse:
    """Issue a user token for the selected user WITHOUT a password (dev only).

    Guarded by ``Settings.allow_dev_login`` (404 otherwise). Resolves the user
    by ``user_id`` (preferred) or ``email`` and mints the same token a normal
    password login would, so the rest of the app is unaffected.
    """

    _require_dev_login()

    def _login() -> LoginResponse:
        user = None
        if payload.user_id:
            user = user_registry_service.get_user_by_id(payload.user_id)
        if user is None and payload.email:
            user = user_registry_service.get_user_by_email(payload.email)
        if user is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No such user.",
            )
        return _user_login_response(user)

    return await run_in_threadpool(_login)
