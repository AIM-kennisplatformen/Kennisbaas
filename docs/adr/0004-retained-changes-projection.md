# ADR-0004: Project retained Changes with graph content

Date: 2026-11-08

Status: Implemented for #127. Authentication, data-model and storage changes require Robert Holwerda's review before merge or release.

Amended by [ADR-0007](0007-collaborative-undo.md): the product now has local, per-tab graph and wiki undo. The statements below that there are no undo commands, and that Changes is not an undo stack, describe the #127 scope and the feed; they stay true for the feed. An undo reaches Changes as an ordinary command of the account that invoked it.

Complements [ADR-0001](0001-journal-first-collaboration-persistence.md), [ADR-0002](0002-retire-applied-journal-payloads.md) and [ADR-0003](0003-field-grained-graph-collaboration.md). The shared implementation contract and acceptance criteria are in [issue #127](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/127), under [epic #136](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/136).

## Context

The field tracker coalesces values before persistence. It cannot reconstruct individual contributors, command boundaries or deleted labels afterward. Applied recovery payloads also retire, so they cannot supply a retained catch-up feed.

The user selected a TypeDB retained feed over dedicated activity tables in the existing SQLite database. This keeps grouping, account-authorized reads and retention in the backend, alongside the graph transaction and the approved backend BDD owner.

## Decision

Capture authenticated semantic actions before field coalescing. Keep action, command-execution, display-group and persistence-batch identities separate. Preserve binding-specific origins. Neither awareness identity nor a client-supplied name authenticates the contributor.

The #127 contract introduced semantic format 2 and activity capture capability 1. ADR-0005 introduced semantic format 3 with ordered inputs for label cancellation. Issue #129 advanced lifecycle support to capability 3; #130 required capability 4 for saved properties, types and direction. Issue #131 requires capability 5 for final layout intent and selected-position baselines. The semantic envelope remains 3. SQLite accepts sparse content and attributed inputs together. Preserve accepted format-1/2/3 bytes, hashes and replay without inventing older activity. Live graph format remains 2.

Project content, grouped activity, capture-prefix deduplication and the applied checkpoint in one TypeDB write transaction. A failure rolls back the transaction. Retire the journal payload only after that checkpoint commits, subject to existing recovery pins. This does not require an atomic transaction spanning SQLite and TypeDB.

Retain activity groups and historical contributor snapshots in the knowledgebase database, separate from graph concepts and arrows. Keep content-order markers independent of room generations and journal epochs. Status-only updates do not advance content markers or extend expiry.

Concept labels and both directional arrow-label fields reuse the same captured scalar values, projection transaction, retained entry schema and authorized feed. Successive saved edits by the same contributor to the same label field continue their group strictly before two minutes since its latest content edit, preserving its initial value and historical target. They do not create a separate label-history store or a duplicate wiki-title change.

An effective label edit by another contributor completes only active rename groups for that same object and logical field. Contributor matching uses stable account IDs; the other arrow direction and unrelated properties do not interrupt a rename.

A saved movement on another target completes the contributor's previous graph group. A definitive interruption removes a suppressed zero-net group's temporary details and contributor snapshots in the same projection transaction. Read-clock inactivity alone remains presentation metadata, not an irreversible grouping fence: an earlier captured qualifying action may still arrive late.

Selected drags freeze their original stable target set and use one validated batch of atomic position pairs at drag completion. Before applying the command, trusted server capture retains each selected member's starting position and historical label, including initially stationary members. Consecutive manual drags merge only for the same original set (order irrelevant), contributor and strict thirty-second inactivity window, with the existing own-action and other-contributor property fences. Public summaries, targets and details omit zero-net members; private aggregate baselines and original target IDs remain available for valid continuation and label-preserving revival. No per-command history array is retained in the group.

Final saved layout operations use the existing position input shape with a distinct `layout` command kind/category. They are completed per command and do not merge with manual movement or another layout. The server honors layout intent only for exclusively observed position effects and a valid compatible selection; a client label claim cannot relabel unrelated effects. Only the final React-committed position batch is published. Hydration and local animation/calculation frames are not activity. Origin-only legacy-seed normalization is a newly saved final layout, not hydration of stored coordinates. No layout producer, algorithm or visible control is added.

Creation and deletion have completed command-boundary groups, with no time-based merging across commands. Retain the captured action ID, command execution ID and original valid selection separately from the display group and complete affected targets. Historical graph snapshots are captured before nested parent deletion. Concept deletion adds incident arrows and only genuinely owned dependent wikis to that summary. A scoped ownership read before cascade and earlier ordered wiki inputs supply this evidence; retained details contain no deleted wiki text or fingerprints.

Saved property, type-change and direction commands also produce completed command-boundary groups. Preserve each actual logical field's before/after values, action ID, command UUID and original target set. One multi-field command has one row, with typed replacement taking category precedence over direction, then generic properties. Pure labels/positions keep their existing categories and windows. Typed before/after maps retain supported source attributes and removals, including the existing arrow typed-binding effect. Source-type tombstones already absent in storage and structural type-conversion rebuilds are transport/persistence machinery, not extra clears or lifecycle events. Current sparse application and typed-map A-to-B-to-A guards remain unchanged.

A mixed wiki-edit action can carry these graph effects. Keep its raw command kind and identities, but retain only its graph changes in the graph row, never wiki fingerprints or wiki text. ADR-0006 adds separate shared generic wiki rows with private whole-content aggregates. The renderer indexes existing schema property labels once per schema and uses the existing type-name display convention. It shows short values inline and full supported values beneath the row. Persisted is_unplaced is a supported property; schema-derived colors, unfinished styling and personal viewing state are not independent appearance edits. There are no new appearance controls, arrow-type selector or undo commands in #127 (amended by ADR-0007, which adds local undo outside this projection). Routine property capture adds no ownership hydration or unchanged arrow-endpoint reads.

Authorize each feed read against current account access and immutable knowledgebase identity. Live socket messages invalidate the feed without broadcasting retained rows; readers refetch through the authorized interface. Use bounded keyset pages without a total-result cutoff.

The #134 consumer adds optional stable-account and semantic-category predicates to both paged reads and known-ID refresh, before keyset/limit. Cursors bind immutable knowledgebase identity and normalized filters. Authorized filter choices read all visible, unexpired retained groups without a result cap or current-user/presence join. Each account's option uses its own latest retained contribution presentation, with deterministic tie-breaking; another participant's later shared edit cannot advance that account's presentation. Filtering never rewrites retained grouping or shared authorship and requires no schema, activity capability, journal-format or producer change.

Feed reads batch current target availability for only their returned page or known-ID target set, in the same authorized KB transaction. This metadata can change while a group's content revision stays unchanged. Readers must refresh it without changing historical labels, attribution, content markers or expiry. Missing identities cannot be replaced by objects with equal labels.

Issue #135 adds an authorized read-only summary for the authenticated viewer, with the maximum other-account contributor content sequence across all visible, unexpired KB groups and the next retained expiry. It does not use group last-modifier identity, group sequence or save receipts as another person's content marker. Cursorless unfiltered heads include an account-bound presentation watermark from the same read transaction, covering retained activity beyond the first page. Filtered/cursor pages and known-ID refreshes cannot supply a fresh unfiltered head boundary.

The browser acknowledges that head watermark only after a successful visible-document latest unfiltered presentation. Independent metadata or later known-ID responses cannot acknowledge beyond it. The closed drawer keeps one fenced metadata lifetime; access denial retires in-flight metadata and private reader caches. Browser storage holds only a monotonic safe integer keyed by full immutable KB/account identity. It survives document/room recreation, not independent storage or identity replacement. Missing/corrupt storage leaves retained other contributions unseen, and storage failure keeps acknowledgment only in memory. Expiry/net-zero suppression can lower visible metadata without rewinding acknowledgment. No server-side seen storage, read timestamps, read receipts, producer, schema or protocol-version change is added.

Expire retained activity and supported details 90 days after the latest actual content edit. Backend maintenance covers inactive knowledgebases too. Grouping and net-zero suppression do not create an audit trail, undo stack or revision archive in the feed (local undo is ADR-0007). Current full wiki content keeps its existing save and recovery path.

Capability 6 is the current bidirectional startup contract, extending capability 5's layout support with ADR-0006's shared wiki presentation. Hocuspocus requests backend startup status with `activity_capture_format=6`; the backend rejects missing or mismatched values, including legacy capability 5, with HTTP 409 and `ACTIVITY_BACKEND_INCOMPATIBLE`, and replies with `activity_capture_format: 6` on success. Hocuspocus requires that exact response and semantic-format-3 support before opening a room. Frontend and socket admission also require capability 6. This blocks old collaboration services against the new backend as well as old frontends against the new service. It does not replace fencing and draining already-admitted old sockets during a matched-image cutover.

## Consequences and rollout

Feed visibility follows asynchronous projection and can lag a durable save receipt. The receipt must not claim that a feed row is already queryable.

Shared schema changes require migrations and generated bindings for music, culinary and demand, including populated upgrades. The release must fence and drain writers, upgrade databases and use matched frontend, collaboration-server and backend images. Do not reset data epochs merely to enable Changes or automatically roll back to readers/writers that cannot preserve the activity contract.

A pre-existing authorization gap leaves an already-connected graph socket active after access revocation: ordinary room unload refuses active clients, and sync checks do not revalidate access. An isolated runtime probe confirmed this behavior. Changes HTTP reads enforce current access, but they do not fix socket authorization. Resolve this separate issue before production release.

[ADR-0006](0006-ten-minute-wiki-activity-groups.md) replaces the original #132 visit and word-summary design with ten-minute shared wiki activity groups. It requires no additional schema or recovery-liveness store. This ADR does not authorize deployment or claim that the complete epic has passed verification.
