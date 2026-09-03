# 031: Production Email Transport for Deployment

## User Story

**As a** platform operator,
**I want** a reliable, configured email transport in deployed environments,
**so that** account invites and password-reset emails actually reach real users in production (not just MailPit in development).

## Description

A pluggable email module already exists in the backend (`app/services/email.py`)
with two backends:

- `console` — logs the rendered message (default; used by tests and any env
  without SMTP configured).
- `smtp` — sends via SMTP; in **development/E2E** this targets the local
  **MailPit** container (`mailpit:1025`, web UI/REST on `:8025`), wired up in
  `docker-compose.override.yml`.

It is consumed by:
- `POST /auth/request-password-reset` → `send_password_reset` (AC-14 reset flow).
- `POST /admin/users` (with `invite: true` or no password) and
  `POST /admin/users/{id}/invite` → `send_invite` (admin-provisioned accounts).

The demo/Dokploy deployment uses SMTP2GO's authenticated SMTP relay. The base
`docker-compose.yml` selects the `smtp` backend and supplies the provider host,
port, STARTTLS setting, and public frontend URL. Credentials and the verified
From address are injected through Dokploy's environment management.

## Acceptance Criteria

### AC-1: Configured production transport
```gherkin
Given a deployed environment
When the email transport is configured (SMTP relay or a transactional email API)
Then password-reset and invite emails are delivered to real recipients
```

### AC-2: Secrets are not committed
```gherkin
Given the production email credentials
When the deployment is configured
Then credentials are supplied via environment/secret management, never committed to the repo
```

### AC-3: Deliverability basics
```gherkin
Given outbound transactional email
When messages are sent from the deployed app
Then sender domain authentication (SPF/DKIM/DMARC as applicable) is in place
And a verified, monitored From/Reply-To address is used
```

### AC-4: Failure handling and observability
```gherkin
Given a transient transport failure
When an email cannot be delivered
Then the failure is logged/observable and does not break the auth flow
And there is a documented way to retry or resend (e.g. admin "resend invite")
```

### AC-5: Configuration is documented
```gherkin
Given a new deployment
When an operator sets it up
Then the required EMAIL_* / SMTP_* settings and the chosen provider are documented
```

## Technical Notes

- Backend selection + SMTP settings live in `app/config.py`
  (`email_backend`, `smtp_host/port/username/password/use_tls/timeout_seconds`,
  `email_from`, `frontend_base_url`).
- The selected deployment transport is SMTP2GO SMTP on
  `mail.smtp2go.com:2525` with STARTTLS. Dokploy supplies `SMTP_USERNAME`,
  `SMTP_PASSWORD`, and the verified `EMAIL_FROM`; none are committed.
- `frontend_base_url` must be set to the public frontend URL in deployment so
  the links in emails resolve correctly.
- The frontend `/reset-password` and `/accept-invite` routes/screens that
  consume the emailed token links are tracked separately (UI work).

## Out of scope
- The email module itself (already implemented).
- MailPit dev wiring (already in `docker-compose.override.yml`).

## Dependencies
- Builds on the auth + users registry work (#82) and the email module.
