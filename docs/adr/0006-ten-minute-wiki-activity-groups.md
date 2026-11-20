# ADR-0006: Group wiki activity by ten minutes of inactivity

Date: 2026-11-11

Status: Accepted product decision. Implementation belongs to issue #132. Authentication, data-model and storage changes still require Robert Holwerda's review before merge or release.

Amended by [ADR-0007](0007-collaborative-undo.md): the product now has local, per-editor wiki undo and a graph undo. The statement below that no local undo is added applies to #132 and to the Changes feed; a wiki undo is an ordinary Yjs update from the user's own editor and changes nothing in this decision's capture or grouping.

Complements [ADR-0004](0004-retained-changes-projection.md) and [ADR-0005](0005-track-live-label-input-cancellation.md). This decision supersedes the wiki visit and word-summary requirements in [issue #132](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/132) and [epic #136](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/136) where they conflict with the decisions below. Other epic requirements and native issue relationships are unchanged.

## Context

The original specification grouped wiki edits by explicit editor visits and required net words added and removed. Recovering those summaries without historical plaintext would require durable word-level comparison data. Recovering visit state after an unobserved process crash would also require a defined liveness and reconnect policy.

The user rejected that complexity and selected a simple description such as `Alice edited the wiki text of <concept title>`. The user then chose inactivity-based groups, explicitly changing the proposed two-minute window to **ten minutes**.

## Decision

Group actual saved wiki changes by immutable knowledgebase and concept identity. A qualifying edit continues that wiki's latest eligible group strictly before ten minutes have elapsed since its latest actual content edit. At exactly ten minutes, start a new group. Each qualifying edit restarts the inactivity window.

Different authenticated contributors can join the same wiki group. List every actual contributor once by stable account identity, preserving recorded names and presence-style avatars. Keep each contributor's own latest-content marker for later filters and unseen tracking. Merely viewing the wiki does not confer authorship.

Other graph work, opening or closing an editor, changing focus, and connection lifecycle events neither split nor extend a wiki group. Actual wiki edits still interrupt that contributor's incompatible graph group. Updates by another contributor to a shared wiki group must not interrupt an earlier participant's unrelated graph group merely because that participant appears in its contributor list.

Use a generic description of editing wiki text, including supported formatting, links, initial writing and clearing. There are no word counts, excerpts, text comparisons or separately named wiki objects. A concept rename is not a second wiki-title activity. A concept deletion and its dependent wiki removal retain the existing single cascade summary.

Do not add wiki visit IDs, visit lifecycle frames, active/completed wiki presentation, heartbeat leases, a crash recorder or special thirty-second wiki reconnect grace. Reconnection is not a separate grouping rule: the ordinary ten-minute captured-content window applies across reload and supported server replacement.

Retain existing whole-saved-content fingerprints only as needed for complete net-zero suppression and valid continuation. Do not add word fingerprints, HMAC keys, historical plaintext snapshots or an edit archive. A group whose complete saved wiki content returns to its starting value is omitted; qualifying later edits can revive its aggregate within the same window. This does not promise reconstruction of earlier content.

## Durability and integration

Capture actual authenticated contributions before coalescing, preserving independent action and command identities and Lexical binding origins. Hydration, template prefill, registration, echoes and derived `has_wiki` updates are not additional writing activity.

Keep the existing journal-first acceptance, ordered capture-prefix deduplication, atomic TypeDB content/activity/checkpoint projection, recovery and applied-payload retirement contracts. No best-effort client activity log is introduced. Preserve accepted legacy payload bytes and hashes. Do not backfill wiki activity from current stored content.

The new retained wiki category requires a matched activity capability across frontend, collaboration service and backend. Existing ordered action inputs already carry authenticated wiki fingerprints; do not add a new envelope, journal schema, database engine or epoch reset solely for discarded visit/word-summary requirements. Reuse existing retained group/contributor storage and private aggregate fields where sufficient. Any genuinely necessary schema change still follows [MIGRATING.md](../../MIGRATING.md).

Groups and private aggregate details expire ninety days after their latest actual content edit. Viewing, reconnecting and reading the feed do not advance content timestamps, ordering, contributor freshness or expiry. Expired baselines cannot be revived.

### Implementation contract

Activity capability `6` is required exactly in backend startup requests/responses,
frontend startup and socket admission. Semantic envelope `3`, live graph format
`3` and SQLite schema `2` remain unchanged. This ticket adds no
TypeDB schema migration, new store or data-epoch reset.

Existing `activity_group` details JSON keeps a single starting/latest whole-content
SHA aggregate. Public wiki entries use category `wiki`, command kind `wiki-edit`,
empty details `{}`, and a wiki target with its attached concept ID and historical
title. Existing contributor records supply unique stable-account membership,
historical appearance and each account's own latest content sequence. Graph
grouping queries exclude wiki rows, so a shared participant list cannot act as
evidence that every participant made the latest saved action.

Hidden net-zero groups retain their baseline while an earlier captured qualifying
edit can still continue them. A later ordered edit outside the ten-minute window
definitively completes the old aggregate, deleting hidden groups and participants
or removing unnecessary hashes from completed visible groups. Ninety-day physical
retention also covers hidden aggregates. Private fingerprints never enter public
details or text-comparison UI. Full current wiki content remains in the existing
graph/wiki save and recovery path.

An independent saved wiki action remains retained even when a later concept
deletion occurs in the same accepted prefix. Its historical target becomes
unavailable. Suppress duplicate wiki removal only when that same action also
deletes the concept; final sparse content or final object existence cannot
erase an earlier action's authenticated writing.

### Collaborative editor dependency

Continuous-writing checks exposed Lexical `0.45.0` falsely reporting update
cascades during bounded local/remote edits, including separate browser message
tasks without application plugins. The upstream guard could discard queued
updates. Lexical `0.46.0` is the first release containing the official
[bounded-activity fix #8635](https://github.com/meta/lexical/pull/8635), with the
guard's [warning callback routing #8658](https://github.com/meta/lexical/pull/8658).
Use that minimal release in lockstep across frontend and headless collaboration
packages. Do not replace the guard with an application counter reset or suppress
its reports.

The [Collab V2 signature change #8603](https://github.com/meta/lexical/pull/8603)
requires `dirtyLeaves` between `dirtyElements` and `normalizedNodes` in every
direct update callback. The wiki-link plugin also removes its redundant
per-update resolution listener, retaining the node transform and graph/schema
resolution pass. A public mutation listener resolves only newly created wiki-link
keys after V2 hydration, which skips transforms; updated/destroyed nodes do not
schedule another resolution pass. Runtime binding origins, current wiki
persistence and semantic journal formats remain independent of these fixes.

Verification covers old `0.45.0` Y.Doc content, rich markdown round-trips,
event-separated plain V2 updates, real two-user continuous writing, and the guard
still stopping genuinely recursive listeners. Both warning and error reports
must be observed so a severity change cannot hide a failed collaboration check.

## Verification

Backend BDD owns the strict ten-minute boundary, shared contributors, graph/wiki grouping independence, net-zero behavior, replay, current access and retention. Browser component BDD owns readable generic wiki summaries and participant presentation without active-session or text-comparison controls. Focused real two-user transport and actual UI checks prove shared writing, saved content, reload and supported recovery. Technical capture, origin and protocol matrices remain in their existing native owners.

No local undo (added later by ADR-0007), revision archive, historical versions or restore controls are added by this decision. This decision does not authorize a push, merge or deployment and does not remove the existing connected-socket revocation release blocker.
