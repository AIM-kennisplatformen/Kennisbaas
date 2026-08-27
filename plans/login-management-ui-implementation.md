# Login and Management UI Implementation

## Status

Implemented on branch `UI-restructuring`.

## Architecture

- Account authentication remains the email/password user JWT flow.
- Knowledgebase collaboration uses a separate resource-bound KB token issued by `POST /auth/kb-login`.
- Canonical browser URLs are `/kb/:kbSlug` and `/kb/:kbSlug/node/:conceptUuid`.
- Canonical collaboration documents are `kb-<slug>`.
- Hocuspocus verifies browser KB tokens with `/auth/verify` and uses a private service bearer credential for internal graph, schema, and wiki persistence.
- Legacy display-name/team/schema login, `team-*` documents, `/auth/team-login`, and public `/teams/{slug}` graph/wiki APIs are removed.

## Management UI

Management is presented as route-backed right-side drawers. The underlying chooser or KB workspace remains mounted.

Supported panel state:

- `?panel=teams`
- `?panel=knowledgebases` — administrator only
- `?panel=users` — administrator only
- `?panel=account`

The identity menu exposes available panels according to live `/auth/me` identity. Browser Back/Forward and refresh preserve panel state. Opening or closing a panel does not recreate the Y.Doc or collaboration provider.

Selected team and knowledgebase records are also encoded in the URL through
`team=<id>` and `knowledgebase=<id>`, so refresh and browser history restore the
same management detail. Drawers use a Radix dialog foundation for focus trapping,
Escape dismissal, overlay semantics, and focus restoration. On narrow viewports
they occupy the full width; desktop uses a bounded right-side sheet.

## Permissions

- Any authenticated user may create a team and becomes its owner.
- Team members may inspect membership and invite collaborators.
- Team owners may rename/delete the team, promote members, and remove members.
- Global administrators may manage all teams, users, KBs, and team↔KB assignments.
- KB entry requires an exact eligible team context, except for an explicit global-administrator context.
- Team ownership does not grant KB administration.

## Account and Invitation UX

- Account settings expose current identity/role and password change.
- User administration defaults to account invitation by email; temporary-password creation is an advanced option.
- Existing account invitations can be resent.
- Team invitation acceptance first performs a non-mutating inspection and displays team, invited email, and inviter.
- Invitation decline requires an explicit confirmation; loading the link does not mutate state.
- Existing-account team invitations require that account's current password;
  possession of the email token alone cannot attach a membership to an account.
- API 401 responses open an explicit session-expired dialog and preserve the
  current workspace/drawer destination for reauthentication.

## Revocation

- KB token verification reloads the user and rechecks the exact team context or current administrator role.
- Membership removal and KB unassignment evict affected KB rooms, requiring clients to reauthenticate.
- User deletion cascades memberships and invitations.
- Frontend account role state refreshes from `/auth/me`; API 401 responses invalidate the visible session reactively.
- The last still-accessible knowledgebase is restored before sole-context
  auto-entry or the chooser is shown.

## Deployment Configuration

Set the same strong `HOCUSPOCUS_SERVICE_TOKEN` secret on backend and Hocuspocus. The token is internal only and must not be exposed to the frontend.

The current local Compose default is development-only. Deployed environments must override it through secret management.

## Deferred Security Story

`user-stories/032-http-only-cookie-auth-migration.md` tracks migration of the account JWT from localStorage to secure, revocable HttpOnly-cookie sessions with CSRF protection.

## Verification

- Removed runtime routes return 404:
  - `/auth/team-login`
  - `/teams/{slug}/graph`
  - `/schema/teams/{slug}/concept-types`
- Internal endpoints return 401 for missing/wrong service credentials and proceed to resource lookup with the service credential.
- `knowledgebases.feature`: 16 passed.
- `teams-ui.feature`: 3 passed.
- `admin-users.feature`: 11 passed.
- Changed frontend files pass ESLint.
- Production frontend build passes.
- `git diff --check` passes.
