"""Outbound email module (issue #82 follow-up).

A small, pluggable email service used for transactional mail — currently
password-reset and account-invite messages. Two backends are provided:

* ``smtp``    — sends via SMTP. In development this targets **MailPit**
                (``mailpit`` host, port 1025); in production it targets a real
                provider. The deployment transport choice is tracked in a
                separate user story (see ``user-stories/``).
* ``console`` — logs the rendered message instead of sending. This is the safe
                default for tests and any environment without SMTP configured,
                so a missing mail server never breaks auth flows.

Sending is best-effort and synchronous (``smtplib`` is blocking); callers run
it in a worker thread and treat failures as non-fatal where appropriate.
"""

from __future__ import annotations

import logging
import smtplib
from dataclasses import dataclass
from email.message import EmailMessage

from app.config import Settings, get_settings


logger = logging.getLogger(__name__)


class EmailDeliveryError(RuntimeError):
    """Raised when an email could not be handed off to the transport."""


@dataclass(frozen=True)
class EmailMessageData:
    to: str
    subject: str
    text_body: str
    html_body: str | None = None


def _build_message(data: EmailMessageData, sender: str) -> EmailMessage:
    message = EmailMessage()
    message["From"] = sender
    message["To"] = data.to
    message["Subject"] = data.subject
    message.set_content(data.text_body)
    if data.html_body:
        message.add_alternative(data.html_body, subtype="html")
    return message


class EmailService:
    """Renders and sends transactional emails via the configured backend."""

    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()

    @property
    def settings(self) -> Settings:
        return self._settings

    # ── Transport ────────────────────────────────────────────────

    def send(self, data: EmailMessageData) -> None:
        """Send (or log) a single message. Raises EmailDeliveryError on failure."""

        backend = (self._settings.email_backend or "console").strip().lower()
        if backend == "console":
            self._send_console(data)
            return
        if backend == "smtp":
            self._send_smtp(data)
            return
        raise EmailDeliveryError(f"Unknown EMAIL_BACKEND '{backend}'.")

    def _send_console(self, data: EmailMessageData) -> None:
        logger.info(
            "[email:console] To=%s Subject=%s\n%s",
            data.to,
            data.subject,
            data.text_body,
        )

    def _send_smtp(self, data: EmailMessageData) -> None:
        settings = self._settings
        message = _build_message(data, settings.email_from)
        try:
            with smtplib.SMTP(
                settings.smtp_host,
                settings.smtp_port,
                timeout=settings.smtp_timeout_seconds,
            ) as client:
                if settings.smtp_use_tls:
                    client.starttls()
                if settings.smtp_username:
                    client.login(settings.smtp_username, settings.smtp_password)
                client.send_message(message)
        except (OSError, smtplib.SMTPException) as exc:
            raise EmailDeliveryError(
                f"Failed to send email to {data.to}: {exc}"
            ) from exc

    # ── Link helpers ─────────────────────────────────────────────

    def _link(self, path: str, token: str, token_param: str) -> str:
        base = self._settings.frontend_base_url.rstrip("/")
        from urllib.parse import quote

        return f"{base}{path}?{token_param}={quote(token)}"

    # ── Transactional templates ──────────────────────────────────

    def send_password_reset(self, to: str, reset_token: str) -> None:
        """Email a password-reset link carrying a single-use reset token.

        Tone: reassuring + security-aware. This goes to someone who already has
        an account and is trying to get back in, so it leads with the action,
        notes expiry, and reassures them they can ignore it if it wasn't them.
        """

        link = self._link("/reset-password", reset_token, "token")
        subject = "Reset your Kennisbaas password"
        text = (
            "Hi,\n\n"
            "Someone asked to reset the password for your Kennisbaas account. "
            "If that was you, choose a new password here:\n\n"
            f"{link}\n\n"
            "For your security this link can be used once and expires shortly.\n\n"
            "Didn't request this? You can safely ignore this email — your current "
            "password stays unchanged.\n\n"
            "— The Kennisbaas team"
        )
        html = (
            "<p>Hi,</p>"
            "<p>Someone asked to reset the password for your Kennisbaas account. "
            "If that was you, choose a new password below:</p>"
            f'<p><a href="{link}">Reset my password</a></p>'
            "<p>For your security this link can be used once and expires shortly.</p>"
            "<p>Didn&rsquo;t request this? You can safely ignore this email — your "
            "current password stays unchanged.</p>"
            "<p>— The Kennisbaas team</p>"
        )
        self.send(EmailMessageData(to=to, subject=subject, text_body=text, html_body=html))

    def send_invite(self, to: str, invite_token: str, inviter_name: str | None = None) -> None:
        """Email an account-invite link carrying a single-use invite token.

        Tone: welcoming + onboarding. This goes to a brand-new user who has no
        account yet, so it leads with the welcome/who-invited-them and frames
        the action as activating a new account rather than recovering one.
        """

        link = self._link("/accept-invite", invite_token, "token")
        intro = (
            f"{inviter_name} has invited you to join Kennisbaas"
            if inviter_name
            else "You've been invited to join Kennisbaas"
        )
        subject = (
            f"{inviter_name} invited you to Kennisbaas"
            if inviter_name
            else "Welcome to Kennisbaas — activate your account"
        )
        text = (
            "Welcome!\n\n"
            f"{intro}. To get started, set a password and activate your account:\n\n"
            f"{link}\n\n"
            "This invitation link is personal to you and expires in a few days, "
            "so finish setting up before then.\n\n"
            "See you inside,\n"
            "— The Kennisbaas team"
        )
        html = (
            "<p>Welcome!</p>"
            f"<p>{intro}. To get started, set a password and activate your account:</p>"
            f'<p><a href="{link}">Activate my account</a></p>'
            "<p>This invitation link is personal to you and expires in a few days, "
            "so finish setting up before then.</p>"
            "<p>See you inside,<br>— The Kennisbaas team</p>"
        )
        self.send(EmailMessageData(to=to, subject=subject, text_body=text, html_body=html))

    def send_team_invite(
        self,
        to: str,
        invite_token: str,
        team_name: str,
        inviter_name: str | None = None,
    ) -> None:
        """Email a team-invitation link carrying a single-use team-invite token.

        Goes to someone being invited to collaborate on a specific team. They
        may or may not already have an account — the accept-invitation flow
        handles both (creating/linking the account on acceptance), so the copy
        stays neutral about whether they need to register.
        """

        link = self._link("/accept-invitation", invite_token, "token")
        who = inviter_name or "Someone"
        subject = f"{who} invited you to the {team_name} team on Kennisbaas"
        text = (
            "Hi,\n\n"
            f"{who} invited you to join the \"{team_name}\" team on Kennisbaas. "
            "Accept the invitation to start collaborating:\n\n"
            f"{link}\n\n"
            "If you don't have an account yet, you'll set a password when you "
            "accept. This link is personal to you and expires after a while.\n\n"
            "Didn't expect this? You can safely ignore this email.\n\n"
            "— The Kennisbaas team"
        )
        html = (
            "<p>Hi,</p>"
            f"<p>{who} invited you to join the <strong>{team_name}</strong> team "
            "on Kennisbaas. Accept the invitation to start collaborating:</p>"
            f'<p><a href="{link}">Accept invitation</a></p>'
            "<p>If you don&rsquo;t have an account yet, you&rsquo;ll set a password "
            "when you accept. This link is personal to you and expires after a while.</p>"
            "<p>Didn&rsquo;t expect this? You can safely ignore this email.</p>"
            "<p>— The Kennisbaas team</p>"
        )
        self.send(EmailMessageData(to=to, subject=subject, text_body=text, html_body=html))


# Module-level singleton, mirroring the other services in this package.
email_service = EmailService()
