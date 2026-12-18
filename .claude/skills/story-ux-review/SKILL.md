---
name: story-ux-review
description: Reviews a PR or branch after a user story is implemented, focused on missed user interactions - whether every control does what its label promises, whether CRUD is complete for each entity the story touches, and whether every conceivable user error gets a visible and actionable response. Combines static diff review with actually running the app and clicking through the flows. Use when the user asks to review a story implementation, review a PR for UX or interaction completeness, check whether interactions, edge cases or error handling were missed, or says things like "story review", "review deze PR op UX", "heb ik interacties gemist", or "is de foutafhandeling compleet", even if they never literally say "user story".
---

# Story UX Review

Review the implementation of a user story the way a critical end user and a QA
engineer would, not the way a code reviewer would. Correctness of the code is
covered by other reviews; this review answers one question: **will a real user
be able to do everything the story promises, and does the app respond sensibly
to everything a real user might do — including the wrong things?**

Report in the language the user is speaking in the conversation.

## Step 0 — Gather context

1. **Determine the diff.** Default to the current branch vs the integration
   branch: `git fetch origin development` then `git diff origin/development...HEAD`.
   Feature branches target `development`, not `main`. If the user names a PR
   number, use `gh pr diff <n>` and `gh pr view <n>` instead.
2. **Find the user story.** Look in this order, stop at the first hit:
   - Story text or a file path passed as an argument to this skill
   - The PR description (`gh pr view --json title,body`)
   - A matching document in `plans/`, `docs/`, or `docs/plans/`
   - If nothing is found, ask the user for the story or its acceptance
     criteria before proceeding — without the story, "coverage" is guesswork.
3. **Build a mental inventory** from the diff before judging anything:
   - Which **entities** does the story touch (things a user creates, edits,
     deletes: notes, nodes, tasks, …)?
   - Which **UI surfaces** changed (buttons, menus, dialogs, inputs,
     keyboard shortcuts)?
   - Which **flows** does the story promise, end to end? For each flow, list
     the happy path *and* its unhappy paths: cancelling midway, abandoning
     (navigate away, close tab), going back a step, failing and retrying.
     Every unhappy path is part of the story's promise even when the story
     only describes the happy one — review both.
   - Which **rules** does the story contain/imply/need, and which **exceptions** to those rules are either specified or reasonable?

## Step 1 — Static review (the review dimensions)

Walk the diff and the surrounding code through each dimension below. The
dimensions are lenses, not a form to fill in: only findings go in the report,
and a dimension with no findings gets one line at most. For every finding,
note the file and line, and describe **what the user experiences**, not what
the code does ("after deleting a node the name of the deleted node is still
shown in the sidebar", not "stale state in selectedNode").

### 1. Story coverage
Map each acceptance criterion (or each promise in the story text) to where the
diff implements it. Flag criteria with no implementation, and implementation
with no criterion (scope creep — worth mentioning, not necessarily wrong). Also, report on whether functionality that the user might reasonably expect (wrt the story) is _not_ specified by the story or the AC's.

### 2. Interaction contract
Every clickable/tappable control that the diff adds or changes: does it do
exactly what its label, icon, or tooltip promises? Watch especially for:
- "Cancel"/"Close" that still leaves partial state behind
- Buttons whose label promises one thing but that also do something else
  (side effects the user didn't ask for)
- Disabled controls with no way for the user to discover *why*
- Controls that silently do nothing in some states

### 3. CRUD matrix
For each entity in the inventory, check all four operations plus the two that
are forgotten most often:
- **C**reate, **R**ead/list, **U**pdate/rename, **D**elete
- **Persistence**: does the change survive a page refresh / app restart?
- **Referential cleanup**: after delete, are references from elsewhere
  (links, selections, filters, "recently used") cleaned up, or do orphans
  and dangling references remain?

The story may intentionally scope to one operation — then the question
becomes: is the *absence* of the others a coherent experience, or does the
user get stuck (can create but never delete)?

### 4. Feedback & intermediate states
For every async or destructive action:
- Loading state while it runs (and is the trigger disabled meanwhile?)
- Success feedback when it completes
- Empty state when there is no data yet
- Confirmation before destructive actions — and if a "don't ask again"
  option exists, a way to re-enable it
- Undo, where losing the data would hurt

### 5. Error handling
Enumerate every way a user could do this wrong, and check each has a response
that is (a) visible, (b) understandable in human language, (c) actionable.
The standard catalogue:
- Empty input, whitespace-only input, input too long
- Duplicates (same name twice), invalid format
- Network/server failure mid-action — what does the user see, and is their
  typed input preserved so they can retry?
- Double-click / double-submit on the same button
- Acting on something that no longer exists (deleted in another tab/moment)

An error that only appears in the console is a finding: to the user that is
silent failure.

### 6. Edge cases
- Extremely long text, emoji, special characters, HTML-ish input
- 0 items, 1 item, very many items
- Rapid repeated interactions (spam-clicking, fast keyboard input)

### 7. Keyboard & focus
- Enter confirms, Escape cancels — in every new dialog and input
- Tab order through new UI is sensible
- After closing a dialog or deleting an item, focus lands somewhere useful
  (not lost to `<body>`)
- New mouse-only functionality that is unreachable by keyboard

### 8. Consistency
Does the new UI behave like the rest of the app? Same confirmation pattern,
same toast/notification style, same wording and language as neighbouring
features. Inconsistency is a finding even when each half is fine on its own.

### 9. Visual language
Do the graphics involved with the story have clear, consistent visual styling to indicate their state? Are important or unexpected changes made noticable to the user? Does the visual language provide clues about what is an interaction affordance, and what is 'static' graphics/text? Is the visual language compatible with the rest of the application?

### 10. Collaboration & external state changes
App state can change without the user causing it: another user edits or
deletes the same thing, the same account is open in a second tab, a realtime
sync or background refresh lands. For everything the story touches, ask:
- Does the UI reflect an external change, or does the user keep looking at
  (and acting on) stale state?
- What happens when the user's in-flight action collides with an external
  change (editing something that was just deleted or renamed elsewhere)?
  Silent overwrite and silent loss of the user's own input are both findings.
- Is the user made aware that something changed underneath them, or does
  content just jump without explanation?

If the app is genuinely single-user, the second-tab scenario still applies —
say so in the report rather than skipping the dimension silently.

### 11. Authorization & affordances
Check both directions:
- **Enforcement**: can the user do things they shouldn't be able to? Not
  just via the visible UI — also via keyboard shortcuts, context menus,
  drag & drop, deep links/URLs, or by racing state (start the action while
  still permitted, land it after permission changed). Hiding a button is
  not enforcement.
- **Honest affordances**: is the user shown controls they aren't allowed to
  use? Clicking something that then fails with "not allowed" is a broken
  promise; ideally the affordance is hidden or disabled *with a reason*.
  The reverse also counts: things the user *may* do but that are nowhere
  discoverable.

If the story has no roles or permissions at all, one line in the report
suffices.

## Step 2 — Dynamic pass (run the app)

Static review sees the code; only a running app shows focus, timing, loading
flashes, and what actually happens on the tenth rapid click. So:

1. Start the app the way this project prefers: a project `run`/dev skill if
   one exists, otherwise the obvious dev command (`npm run dev`, …). If the
   project has an e2e harness, driving it through that is ideal.
2. Walk every flow the story promises, end to end, as a user would — the
   happy path *and* each unhappy path from the step 0 inventory (cancel
   midway, navigate away, go back, fail and retry).
3. Then try to break it: execute the concrete error and edge scenarios you
   collected in dimensions 5 and 6 (paste 10k characters, double-click
   submit, delete the thing you're editing, refresh mid-flow).
4. Simulate external state changes where the setup allows it: open a second
   tab or session on the same data, change or delete something there, and
   watch what the first tab shows and what happens to an edit in progress.
   If roles/permissions exist, also walk the story as the *least* privileged
   user and try the forbidden actions.
5. Mark each static finding you could reproduce as **verified at runtime**;
   findings you couldn't check go in the report as **from code only**.

If the app cannot be started, say so explicitly in the report and list which
findings therefore remain unverified — do not silently skip this step.

## Report structure

Deliver the report in the chat, findings ranked by severity within each
section. Use this template:

```
# Story UX Review — <branch of PR>

**Story:** <one line + where it was found>
**Dynamisch getest:** ja/nee (+ reden indien nee)

## Oordeel
<2-3 sentences: does the implementation deliver the story, and what is the
single most important gap?>

## 🔴 Blockers — story fails or user loses data
## 🟠 Belangrijk — users will run into this
## 🟡 Klein — polish

<each finding: **what the user experiences** — file:line — verified at
runtime / from code only — concrete suggestion in one line>

## CRUD-matrix
| Entiteit | C | R | U | D | Persistentie | Cleanup na delete |
(✅ works, ❌ missing, ⚠️ partial, ➖ out of scope for this story)

## Story-dekking
<criterion → covered/not covered, one line each>

## Niet geverifieerd
<what could not be checked and why>
```

Keep the noise floor high: pre-existing issues outside the story's blast
radius belong in one short "buiten scope, wel gezien" line at the end, not in
the findings. A review with three real findings beats one with twenty
theoretical ones.
