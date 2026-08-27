# 032: Migrate Account Authentication to HttpOnly Cookies

## User Story

**As a** platform operator,
**I want** account sessions stored in secure server-managed cookies,
**so that** browser JavaScript cannot read long-lived account credentials and session revocation can be managed centrally.

## Context

The KB-native workspace migration deliberately keeps the account JWT in
`localStorage` to avoid combining two high-risk authentication migrations in one
release. Knowledgebase room tokens remain short-lived, resource-bound
credentials minted after account authentication. This story replaces the
remaining browser-readable account credential in a separate, test-first change.

## Acceptance Criteria

### AC-1: Secure cookie session

```gherkin
Scenario: Successful login creates a protected account session
  When a user signs in with valid credentials
  Then the server sets an HttpOnly Secure SameSite account cookie
  And no account access or refresh token is stored in localStorage or sessionStorage
```

### AC-2: CSRF protection

```gherkin
Scenario: A state-changing request without valid CSRF proof is rejected
  Given a browser has a valid account cookie
  When a cross-site request attempts to change account or registry data
  Then the backend rejects it without applying the mutation
```

### AC-3: Credentialed CORS

```gherkin
Scenario: Only configured frontend origins can use account cookies
  Given the deployed frontend origin is configured
  Then credentialed API requests from that origin succeed
  And credentialed requests from other origins are rejected
```

### AC-4: Refresh and revocation

```gherkin
Scenario: A revoked account session cannot be refreshed
  Given a user has an active account session
  When an administrator revokes that session or deletes the account
  Then refresh fails
  And protected HTTP and knowledgebase entry requests are rejected
```

### AC-5: KB WebSocket token minting

```gherkin
Scenario: An authenticated cookie session mints a resource-bound KB token
  Given a user has a valid account cookie and an eligible KB context
  When the user enters the knowledgebase
  Then the backend returns a short-lived token bound to that KB and team context
  And the account cookie is never sent to or exposed by Hocuspocus
```

### AC-6: Logout

```gherkin
Scenario: Logout invalidates the server session
  Given a user is signed in
  When the user signs out
  Then the server revokes the session and expires its cookies
  And browser Back, refresh, and WebSocket reconnect cannot restore access
```

### AC-7: Safe rollout

```gherkin
Scenario: Existing localStorage sessions are retired during deployment
  Given a browser contains a pre-migration account JWT
  When the cookie-auth release is loaded
  Then the old token is removed
  And the user is guided through one explicit sign-in
```

## Technical Notes

- Prefer a short-lived access session plus rotated, hashed refresh token records.
- Cookies must be `HttpOnly`, `Secure` outside local development, and use an
  explicitly selected `SameSite` policy.
- Add CSRF protection to every cookie-authenticated state-changing endpoint.
- Replace wildcard credentialed CORS with an explicit origin allowlist.
- Keep KB room tokens resource-bound and short-lived; do not place the account
  cookie or refresh credential in WebSocket URLs, logs, or browser-readable state.
- Define server-side session revocation for logout, password change, account
  deletion, administrator demotion where applicable, and "log out all devices".
- Update Playwright storage helpers, deployment secrets, and incident/runbook
  documentation as part of the migration.

## Out of Scope

- The KB-native room and management-drawer migration.
- Adding a third-party identity provider or SSO.

## Dependencies

- Secure KB-native authorization and `kb-*` collaboration rooms.
