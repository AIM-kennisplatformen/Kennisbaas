# Auth / Team / Knowledgebase Issue Reorganization

Traceable plan for the cleanup of the user/team/membership/knowledgebase/access/auth/admin
issue cluster on the `kennisbaas` project board (repo: `AIM-kennisplatformen/Kennisbaas`).

> Decisions in this document come from a discovery interview. They are recorded so the
> reorg can be executed without dropping any acceptance criterion and without inventing
> product decisions.

## Decisions

| # | Decision |
|---|----------|
| 1 | **Global teams** assigned to KBs (one team object, one membership list, assignable to many KBs). |
| 2 | **KB entry = real backend auth**; team-scoped concept visibility is a **UX-only filter** for now. |
| 3 | **Global admin + team-owner role** (no per-KB manager). |
| 4 | **Self-service team creation**; creator becomes owner. |
| 5 | **Pending invites** (accept/decline); may target an email with **no account yet** (account+membership created on acceptance); expiry/revoke. |
| 6 | User lifecycle in scope: first-admin bootstrap, password reset/change, email verification, last-admin protection, email uniqueness+case, session expiry+logout. **Deferred:** deactivate-vs-hard-delete. |
| 7 | **Merge #41 + #42** into a new combined auth+registry story; close both. |
| 8 | **All KB-lifecycle items in scope** for #44 (accessible-KB list, default landing, delete/archive+room cleanup, rename/slug, migration from team==room, admin override). |
| 9 | #46 concept-team edits allowed for **anyone with KB edit access**. |
| 10 | #47 hidden-neighbour **titles OK** to show. |
| 11 | Public Site publication unit = **per-knowledgebase**. |
| 12 | #40 author label = **live registry identity**; anyone in KB resolves; @mentions limited to KB/team-eligible; presence #68–#70 scoped to KB/team; all four **depend on the merged auth story**. |
| 13 | Team ownership: multiple owners, transfer, owner-delete, admin-repair; **no** proactive orphan guard (rely on admin repair). |
| 14 | Deferred items → **one tracking issue each**: (a) deactivate-vs-delete, (b) team-visibility hardening, (c) public-site publication policy. |

## AC inventory — every existing AC and its destination

Legend: **KEEP** (unchanged), **REWORD** (same intent, clarified), **NEW** (added), **MOVE** (to another issue).

### NEW combined story — "Authentication + Users Registry" (replaces #41 + #42)
Absorbs all of #41 and #42:
- #41 AC-1 Login valid → KEEP
- #41 AC-2 Invalid rejected → KEEP
- #41 AC-3 Passwords hashed → KEEP
- #41 AC-4 Session persists → KEEP
- #41 AC-5 Logout → REWORD (define logout scope)
- #42 AC-1 Admin view users → KEEP
- #42 AC-2 Admin create user → KEEP
- #42 AC-3 Admin edit/mark admin → KEEP
- #42 AC-4 Admin delete user → REWORD (note deactivate deferred to tracking issue)
- #42 AC-5 Non-admin denied admin → KEEP
- NEW: first-admin bootstrap
- NEW: password reset/change
- NEW: email verification
- NEW: last-admin protection (cannot delete/demote final admin)
- NEW: email uniqueness + case normalization
- NEW: session expiry behaviour
- BDD AC → KEEP

### #43 Teams, Membership and Invitations (rewrite in place)
- AC-1 Admin create/rename/delete teams → REWORD (admin still can; see new self-service)
- AC-2 View membership → KEEP
- AC-3 Member invites to own team → REWORD (pending invite; resolve "becomes/offered" ambiguity)
- AC-4 Cannot invite to team you don't belong to → KEEP
- AC-5 Admin manages any membership → KEEP
- NEW: self-service team creation (creator = owner)
- NEW: multiple owners
- NEW: owner can transfer/assign ownership
- NEW: owner can delete own team
- NEW: admin can reassign/repair ownership
- NEW: invite may target an email with no account (account created on accept)
- NEW: invite accept/decline + expiry/revoke
- NOTE: ownerless teams allowed; admin repair (no proactive guard) — explicit non-goal
- BDD AC → KEEP

### #44 Knowledgebases and Team Assignment (rewrite in place)
- AC-1 Admin create/rename/delete KBs → KEEP
- AC-2 Assign teams to KB → KEEP
- AC-3 Enter KB as assigned team → KEEP
- AC-4 No eligible team → no access → REWORD (clarify backend-enforced auth)
- NEW: list of accessible KBs
- NEW: default KB/team after login
- NEW: KB delete/archive + TypeDB DB + Y.js room cleanup
- NEW: KB rename + slug/room handling
- NEW: migration from old "team == DB/room" model
- NEW: admin override (enter any KB as any team)
- BDD AC → KEEP

### #45 Team-Scoped Knowledgebase View (rewrite in place)
- AC-1..AC-5 → KEEP
- REWORD: explicitly state filtering is UX-only; cross-link team-visibility hardening tracking issue
- BDD AC → KEEP

### #46 Manage a Concept's Team Associations (rewrite in place)
- AC-1 View teams → KEEP
- AC-2 Add team → KEEP
- AC-3 Remove team → KEEP
- AC-4 Collaborative sync → KEEP
- NEW: permission — any member with KB edit access may change associations
- BDD AC → KEEP

### #47 Cross-Team Hidden-Neighbour Hint (rewrite in place)
- AC-1 Badge appears → KEEP
- AC-2 Badge opens read-only list (titles) → KEEP (titles confirmed OK)
- AC-3 Disabled cross-team wiki link → KEEP
- AC-4 No badge when none hidden → KEEP
- REWORD: public link target = per-KB published graph
- BDD AC → KEEP

### #40 Inline Wiki Comments (rewrite in place)
- AC-1..AC-11 → KEEP
- REWORD AC-3 (author label): live registry identity, placeholder if user deleted
- REWORD AC-6 (resolve): anyone in KB
- REWORD AC-8 (@mention): limited to KB/team-eligible users
- NEW dependency note: depends on merged auth story

### #68 / #69 / #70 Presence (rewrite in place — these have no ACs yet)
- Add scoping note: presence shown only within same KB (+ team-scoped view)
- Add dependency: merged auth story

### Epics
- #36 Schema Stijn: fix "team within a KB" → global teams assigned to KBs
- #38 Admin & Auth: reflect merged story + team-owner role
- #37 Public Site: record per-KB publication unit; link publication-policy tracking issue

## New issues
1. Tracking: **Deactivate vs hard-delete users** (deferred from auth+registry).
2. Tracking: **Team-visibility server-side hardening** (deferred from #45).
3. Tracking: **Public-site publication policy & details** (per-KB unit decided; rest TBD).

## Closures
- #41 → closed, references new combined story.
- #42 → closed, references new combined story.
