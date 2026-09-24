---
target: account and workspace surfaces (Teams, Users, Knowledge bases, Account, auth screens, their dialogs)
branch: feat/management-warm-tokens
timestamp: 2026-09-24
score_before: 9/20
score_after: 15/20
owning_test: my-react-flow-app/tests/component/features/team-panel-accessibility.{feature,browser.test.jsx}
---
# Audit: management surfaces

Method: all numbers come from direct measurement in the running stack (Chromium, 1440×900,
seeded data, nadia@example.com). The canvas measures the painted sRGB colour, WCAG 2.1
relative-luminance contrast. Focus rings are read once the 150 ms `transition-all` has
settled; a mid-transition read under-reports them.

## Audit Health Score

| # | Dimension | Before | After | Key finding |
|---|---|---|---|---|
| 1 | Accessibility | 1 | 3 | Every Teams tab stop now has a ≥3:1 ring (was 2.38, destructive ~1.3); disabled Invite is still unreachable |
| 2 | Performance | 3 | 3 | Drawer animates `width` (ManagementDrawer.jsx:69), which the detector misses in Tailwind form |
| 3 | Responsive | 2 | 2 | Desktop-first by PRD; not re-examined in this pass |
| 4 | Theming | 1 | 4 | `.kb-paper` scope; the dialogs are warm; no cool token reaches these surfaces |
| 5 | Implementation integrity | 2 | 3 | Inline styles and stray greys have been removed from KnowledgebasesPage; hex paper values remain |
| **Total** | | **9/20** | **15/20** | **Good: address the weak dimensions** |

## Implementation Integrity Verdict

Pass, with caveats. The palette collision described in DESIGN.md is resolved *on these surfaces*.
`.kb-paper` (index.css) redefines the shadcn tokens on a subtree, so `ui/button`, `ui/input`
and `ui/dialog` now draw warm paper and warm ink without any edit to a primitive. `:root` is
still cool slate, deliberately: the graph canvas and wiki panel read the same tokens and are
fixed. The cards and rows still carry literal `#f7f3ed`/`#ddd5c8` hex instead of
`bg-card`/`border-border`. That is harmless now that the tokens agree, but it is a duplicate
of the source of truth.

Detector: one finding, `index.css:308 transition: padding` (the `.properties-body` graph
panel). It is out of scope and pre-existing. There are no findings in the changed files.

## Fixed in this pass (measured before → after)

| Issue | Where | Before | After |
|---|---|---|---|
| Focus ring over paper | all `ui/button`, `ui/input` in scope | 2.38:1 (cool `--ring` at 50%) | 3.13–3.31:1 |
| Destructive button focus ring | Delete team, Remove, Delete user, … | ~1.3:1 (`destructive/20`) | 3.27–3.31:1 |
| Auth field focus ring | Login/Forgot/Set password | 1.28:1 (`rgba(107,94,84,.18)`) | 3.27:1 |
| Team row focus | TeamsPage list | only the global `outline-ring/50` | 3px inset ring, 3.13–3.27:1 |
| "Your teams", "Team name", "Invite by email" | TeamsPage | 4.33:1 | 6.91:1 |
| Member email subline | TeamsPage | 2.44:1 | 7.21:1 |
| Empty/loading text | Teams, Users, KBs, Account | 2.34:1 | 6.9:1 |
| Panel subtitles | Teams, Users, KBs, auth screens | 4.18:1 | 6.66:1 |
| Dev login hint | LoginScreen (dev only) | 3.46:1 | ≥4.5:1 (no remaining findings) |
| Selected vs unselected row | TeamsPage | 1.09:1, same tone as hover | 1.20:1, deeper tone than hover, semibold |
| Selected team announced | TeamsPage | none | `aria-current="true"` |
| Row buttons with the same name | Teams: 3×Remove, 2×Make owner; Users: ×N; KBs: ×N | duplicates | 0 duplicates (`Remove: Bob de Vries`, `Delete: x@y`, `Teams: Jazz Archive`) |
| Heading outline | drawer | H2 Teams → H1 Teams → H2 → H3 | H2 Teams → H3 list/team → H4 sections (same fix on Users, KBs, Account) |
| Unnamed lists | Teams members/invitations/teams | no name | `aria-labelledby` to their heading |
| Dialogs on white | 9 dialogs + SessionExpiredDialog | `oklch(1 0 0)` | `#fbf8f3` |
| Inline styles / stray greys | KnowledgebasesPage | `#d1d5db`, `#f1f5f9`, `#6b7280`, 4× `style={{}}` | none |
| KB create dialog | KnowledgebasesPage | input and select with no label | "Name" and "Schema" labels |

## Remaining findings

- **[P1] Invite button is never focusable while the field is empty** (TeamsPage, disabled
  `<button>`). Keyboard users cannot find the action; Enter does not submit the field.
  → `$impeccable adapt`.
- **[P1] Team list has 7–10 tab stops and no arrow-key model.** The measured Teams panel has
  22 stops. → `$impeccable adapt` (roving tabindex, copy ManagementDrawer.jsx:22-43).
- **[P2] Selection is 1.20:1 by fill alone.** It meets no WCAG criterion by itself, and it
  relies on weight plus `aria-current` as its second signal (the user chose the tonal step
  over an ink row). Revisit in `$impeccable polish` if a leading rule is wanted.
- **[P2] Users table rows are clickable `<tr>`s with no role and no keyboard path**
  (AdminUsersPage.jsx:243). Selection works only by mouse. → `$impeccable adapt`.
- **[P2] KB rows are clickable `<li>`s** (KnowledgebasesPage.jsx:332), with the same issue.
- **[P2] Drawer animates `width`** (ManagementDrawer.jsx:69). The motion-reduce guard exists.
  → `$impeccable optimize` if the drawer tier switch janks.
- **[P3] Hex paper values instead of `bg-card`/`border-border`** in cards and rows.
  → `$impeccable polish`, once the tokens are trusted.

## Positive findings

- Radix portals, together with a scope class per `DialogContent`, give dialogs the right
  palette without a global theme change. The same pattern extends to future popovers.
- Destructive, primary and outline buttons already differ by fill as well as by colour, so
  the warm migration did not cost any affordance.
- Account panel `aria-label`s and `role="status"`, and every `data-testid`, are unchanged.

## Recommended actions

1. **[P1] `$impeccable adapt`**: roving tabindex on the team list, Enter-to-submit and a
   reachable Invite, a keyboard path for the Users and KB rows.
2. **[P1] `$impeccable shape`**: make the team→knowledgebase gate visible.
3. **[P2] `$impeccable polish`**: swap the hex paper values for tokens and decide on a
   selection rule.
