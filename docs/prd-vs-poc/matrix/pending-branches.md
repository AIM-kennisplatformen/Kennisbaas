# Unmerged and recently landed work

Round one of this audit flagged one item as covered by unmerged work. That work
has since landed, but **not** the way the branch suggested, which is worth
recording because it changes how the next round should check.

## What happened

Round one, at `editing` @ `79bbf3e`, found branch
`auth-users-bases-admin-teams` @ `3483582` sitting one commit ahead of the merge
base and 22 commits behind. It added a shared-secret dependency for
server-to-server writes and `kb-` room parsing.

At `editing` @ `e2625a9` the capability is delivered, but the branch was **not
merged**. `git merge-base --is-ancestor origin/auth-users-bases-admin-teams
origin/editing` still returns false. The work arrived as a larger, different
commit:

| | |
|---|---|
| Commit | `d5f7933` — "feat: restructure KB authorization and management UI" |
| Followed by | `e2625a9` — "docs: refresh KB-native E2E migration handoff" |
| Scope | 40+ files: backend routers, Hocuspocus sync, 15 E2E feature files, a new management UI |
| Branch `auth-users-bases-admin-teams` | still open, still diverged, now superseded |

**Lesson for the next round:** do not test for a merge by ancestry alone. A
capability can arrive re-implemented under a different commit, with a wider blast
radius than the branch that previewed it. Check the behaviour, then the history.

## What this resolved

**PRD-GAP-005 — authenticated write path.** Resolved, and more thoroughly than
the branch proposed.

The entire `/teams/{slug}/...` surface is gone. Six routes remain in
`graph_v2.py`:

- `GET /knowledgebases/{kb_slug}/graph` and `.../concepts/{uuid}/wiki` — behind
  `get_kb_db` (`graph_v2.py:112`), which requires authentication *and* a team
  assigned to this knowledge base, returning 401 or 403.
- Four `/internal/knowledgebases/...` routes — behind
  `require_hocuspocus_service` (`deps.py:66`), which compares the bearer token
  with `secrets.compare_digest` and rejects an empty one, so it fails closed.

Hocuspocus now parses `kb-` rooms (`typedb-sync.js:142`) and calls the internal
endpoints with a bearer token (`typedb-sync.js:9-19`). A new
`knowledgebase-isolation.feature` covers the boundary.

Round one's most serious *functional* finding is therefore closed.

## What it did not resolve, and one thing it introduced

`JWT_SECRET: dev-secret-key` is still committed on line 58 of the deployed
`docker-compose.yml`, and it is still the one secret written as a literal rather
than `${VAR:-default}`, so it cannot even be overridden by environment.

And the restructure introduced the same pattern once more:
`HOCUSPOCUS_SERVICE_TOKEN` falls back to `dev-hocuspocus-service-token`
(`docker-compose.yml:62`, `config.py:25`). That token now guards every internal
write path, so a default value re-opens precisely the hole `d5f7933` closed. It
does at least honour an env override.

Both are folded into PRD-GAP-006, which stays the single most urgent item.

## Issue hygiene

Issues [#84](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/84) and
[#87](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/87) are both
still open although the code now addresses them. That is the documented
consequence of merging into `editing` rather than the default branch — `AGENTS.md`
says linked issues will not auto-close and must be closed by hand. Worth doing
before the next round, otherwise the backlog keeps pointing at solved problems.

## Currently unmerged

| Branch | Head | State |
|---|---|---|
| `auth-users-bases-admin-teams` | `3483582` | Superseded by `d5f7933`; safe to delete |
| `UI-restructuring` | new since round one | Not assessed — appeared during this round |

`UI-restructuring` was pushed while this round was running and has not been
looked at. If it lands before the next audit, check it the same way: behaviour
first, ancestry second.
