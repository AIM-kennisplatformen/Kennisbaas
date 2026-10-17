---
status: awaiting confirmation
target: TeamsPage (knowledgebase access, read-only), KnowledgebasesPage (publish/withdraw)
decided_with_user: new read endpoint · per-knowledgebase "Manage access" link for admins · publish control included, admin-only
---
# Brief: make the team → knowledgebase gate visible, and let admins publish

## 1. Job and audience
- **Makers on the Teams panel** (Operate mode). A member arriving from an invitation needs to
  know what the team gives them. An owner or admin adding someone needs to answer: *if I add
  Bob here, what does Bob see?* Today the panel never mentions knowledgebases (0 occurrences
  in TeamsPage.jsx).
- **Admins on the Knowledge bases panel**, deciding whether a knowledgebase goes on the open
  internet for readers. Today this is possible only through the API.

## 2. Outcome and proof
- The Teams panel shows, for each team, which knowledgebases it opens and which slice of each
  graph it sees. An admin reaches the editing surface in one step.
- The Knowledge bases panel shows whether each knowledgebase is published and lets an admin
  publish or withdraw it. Publishing states plainly what becomes public.
- **Product truth this must carry:** a team assigned to a knowledgebase that has a subset field
  but no assigned values sees an **empty graph** (`App.jsx:492`, `allowed.size === 0 → []`).
  This is the one state an admin can create by accident and cannot see today. It must read as
  visible work ("Incompleteness is visible work"), not as an absence.
- **Seeded evidence** (measured on the stack, 2026-09-24):

  | Team | Knowledgebases | Subset |
  |---|---|---|
  | Onboarding Buddies | 0 | — |
  | Data Governance | 3 (Demand Research, Shared Library, Data Governance Pilot) | domain: 4 of 8 · whole graph · 2 of 4 |
  | AI Engineering Guild | 2 | Demand Sandbox: all 8 of 8 |
  | External Reviewers | 2 | 1 value each |
  | Music Curators, Culinary Editors | 1–2 | no subset field (whole graph) |

## 3. Selected direction
Inside the established Reading Room world. No new visual language.
- **Data: one new read endpoint** `GET /registry/teams/access`. It returns every team the
  caller can list, each with its knowledgebases (the `KnowledgebaseResponse` fields including
  `is_published`) and, per knowledgebase, `{field_name, assigned_values, value_count}`.
  - It is scoped **exactly like `GET /registry/teams`**: admins get all teams, everyone else
    their own. One call feeds both the list counts and the detail card, so there is no fan-out.
  - This is a new authorization surface, so **the PR waits for Robert's review** (AGENTS.md).
- **Teams list:** a second line under each team name: "3 knowledgebases" / "1 knowledgebase" /
  "No knowledgebase". Micro type, stone-600.
- **New detail card, "Knowledgebase access"**, placed second, between the name card and
  Members. It is the team's purpose, so it comes before who is in it. It is additive, and the
  panel structure is unchanged otherwise.
  - One flat row per knowledgebase: name, schema name (micro), a *Published* pill when
    published, and the subset line:
    - no subset field → "Whole graph"
    - values assigned → "Domain: DataOps, Responsible Data" (field name from `field_name`,
      values as neutral chips), plus "all" when `assigned == value_count`
    - field but no values → a pending band inside the row: "No domain assigned. This team
      sees an empty graph."
  - **Admins only:** a "Manage access" link at the right of each row. It opens the Knowledge
    bases panel with that knowledgebase's team dialog open, reusing the existing deep link
    (`KnowledgebasesPage.jsx:189`). Its accessible name is "Manage access: <kb name>".
- **Knowledge bases panel, per row:**
  - a *Published* pill, and the public address `/public/<slug>` as a link on the subline when
    published;
  - an outline button "Publish" or "Withdraw" (accessible name "Publish: <kb name>").
- **Publish is confirmed; withdraw is not.**
  - Publishing puts content on the open internet, so it opens a dialog.
  - Withdrawing is immediate and reversible, and it closes the public site at once (issue #85
    comment, E2E-covered). Withdraw shows a status line, not a dialog.

## 4. Scope and boundaries
- **In:** the endpoint and its pytest-bdd contract; the list second line; the access card; the
  admin link; the publish/withdraw control, its dialog and the Published pill.
- **Out / anti-goals:**
  - editing access from the Teams panel (assignment and subsets stay in the Knowledge bases
    dialog);
  - changing who may publish (stays `require_admin`; #85 is open);
  - versioning, snapshots, takedown workflow;
  - the reader-facing views (`/public/:slug`, Knowledge Cloud);
  - an "enter this knowledgebase as this team" action on the card (see open decisions).
- Every existing `data-testid` is preserved. New testids: `team-kb-access`,
  `team-kb-access-<slug>`, `team-kb-count-<teamName>`, `team-kb-manage-<slug>`,
  `kb-publish-<slug>`, `kb-published-<slug>`, `kb-publish-dialog`, `kb-publish-confirm`,
  `kb-publish-cancel`.

## 5. States and ranges
- **Ranges:** 0–3 knowledgebases per team in the seed. Design for about 10 (one row each; no
  inner scroll, per the One Scroll Region Rule). Subset values: 0–8, wrapping chips.
- **Empty:** "Not assigned to any knowledgebase. Members of this team can't open anything
  yet." Admins also get a link to the Knowledge bases panel.
- **Loading:** "Loading…" in stone-600 inside the card only.
- **Error:** an error band *inside the card*, not the panel-top banner. This is the first piece
  of the "errors next to the failing card" item from harden.
- **Stale:** the access payload is refetched after any action that changes it elsewhere. That
  means on panel open and on Teams-tab re-entry. There is no live push.
- **Publish dialog copy (facts only, from `routers/public.py` and the #85 comment):**
  - title: "Publish <name>?";
  - "Anyone with the link can read it, without an account, at /public/<slug>. Readers choose
    among all of its domains, including domains some teams are not assigned.";
  - "Unfinished concepts and concepts without a domain are not shown.";
  - "You can withdraw it at any time; the public page closes at once.";
  - buttons "Publish" and "Cancel".
- **Withdraw feedback:** a `role="status"` line: "<name> is no longer public."

## 6. Interaction and layout
- Each access row is text plus one link. It is not a button and not selectable.
- Tab order: the list (one stop), then the name card, then the access card's "Manage access"
  links (admin only), then Members.
- The link uses the house outline link style with a ≥3:1 focus ring from `.kb-paper`.
- The publish button follows the new form rule: never disabled for incomplete state;
  `aria-disabled` while the request runs.
- Pills follow DESIGN.md: *Published* uses the affirm pill.
- Chips use the neutral pill style. They are not interactive.

## 7. Constraints and open decisions
- **Pre-existing authorization finding (outside this brief; for Robert, not to be copied):**
  `GET /registry/knowledgebases/{kb_id}/teams` and
  `GET /registry/knowledgebases/{kb_id}/teams/{team_id}/subsets` require only a signed-in user.
  Measured: `gijs@example.com` (a member of Data Governance and Onboarding Buddies) read
  Quality Circle's subsets for Data Governance Pilot. The new endpoint must use the
  member-or-admin rule from `team_membership._require_member_or_admin`.
- **Test lanes:**
  - endpoint → pytest-bdd (a backend feature file);
  - access card and publish control → Vitest component Gherkin (msw);
  - the real publish-then-read round trip is already owned by
    `e2e/features/public-site.feature`, which stays as it is.
- **Open, not for the builder to invent:**
  1. Should a member's access row offer "Open as <team>"? It would duplicate the entry
     chooser.
  2. Does the Account panel's "Teams" section get the same knowledgebase count?
- **Sequencing:** the endpoint PR (security review) → the Teams card PR → the publish
  control PR. These are three single-purpose PRs; the publish control does not depend on the
  endpoint.
