from __future__ import annotations

from app.services.user_registry import UserRegistryService, user_registry_service
from app.utils.auth import (
    INVITE_TOKEN_TYPE,
    RESET_TOKEN_TYPE,
    create_invite_token,
    create_password_reset_token,
    credential_token_digest,
    decode_invite_token,
    decode_password_reset_token,
)


def issue_credential_token(
    email: str,
    purpose: str,
    registry: UserRegistryService | None = None,
) -> str:
    active_registry = registry or user_registry_service
    if purpose == RESET_TOKEN_TYPE:
        token = create_password_reset_token(email)
        claims = decode_password_reset_token(token)
    elif purpose == INVITE_TOKEN_TYPE:
        token = create_invite_token(email)
        claims = decode_invite_token(token)
    else:
        raise ValueError(f"Unsupported credential token purpose '{purpose}'.")

    active_registry.store_credential_token(
        credential_token_digest(token),
        claims.email,
        claims.token_type,
        claims.expires_at_epoch,
    )
    return token
