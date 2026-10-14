"""Invitation status values stored in the registry's ``status`` attribute."""

INVITATION_PENDING = "pending"
INVITATION_ACCEPTED = "accepted"
INVITATION_DECLINED = "declined"
INVITATION_REVOKED = "revoked"
INVITATION_EXPIRED = "expired"

# Statuses on which no further action (accept/decline) is possible.
INVITATION_TERMINAL_STATUSES = frozenset(
    {INVITATION_ACCEPTED, INVITATION_DECLINED, INVITATION_REVOKED, INVITATION_EXPIRED}
)
