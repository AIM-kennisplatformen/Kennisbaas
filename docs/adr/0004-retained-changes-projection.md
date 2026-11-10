# ADR-0004: Project retained Changes with graph content

Date: 2026-11-08

Status: Implemented for #127. Authentication, data-model and storage changes require Robert Holwerda's review before merge or release.

Complements [ADR-0001](0001-journal-first-collaboration-persistence.md), [ADR-0002](0002-retire-applied-journal-payloads.md) and [ADR-0003](0003-field-grained-graph-collaboration.md). The shared implementation contract and acceptance criteria are in [issue #127](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/127), under [epic #136](https://github.com/AIM-kennisplatformen/Kennisbaas/issues/136).

## Context

The field tracker coalesces values before persistence. It cannot reconstruct individual contributors, command boundaries or deleted labels afterward. Applied recovery payloads also retire, so they cannot supply a retained catch-up feed.

The user selected a TypeDB retained feed over dedicated activity tables in the existing SQLite database. This keeps grouping, account-authorized reads and retention in the backend, alongside the graph transaction and the approved backend BDD owner.

## Decision

Capture authenticated semantic actions before field coalescing. Keep action, command-execution, display-group and persistence-batch identities separate. Preserve binding-specific origins. Neither awareness identity nor a client-supplied name authenticates the contributor.

New semantic batches use format 2 and carry the sparse content changes plus ordered action inputs. A SQLite commit accepts both together. Preserve legacy format-1 bytes, hashes and replay without inventing older activity. Activity capture capability 1 is separate from live graph format 2 and must be negotiated before editing.

Project content, grouped activity, capture-prefix deduplication and the applied checkpoint in one TypeDB write transaction. A failure rolls back the transaction. Retire the journal payload only after that checkpoint commits, subject to existing recovery pins. This does not require an atomic transaction spanning SQLite and TypeDB.

Retain activity groups and historical contributor snapshots in the knowledgebase database, separate from graph concepts and arrows. Keep content-order markers independent of room generations and journal epochs. Status-only updates do not advance content markers or extend expiry.

Concept labels and both directional arrow-label fields reuse the same captured scalar values, projection transaction, retained entry schema and authorized feed. Successive saved edits by the same contributor to the same label field continue their group strictly before two minutes since its latest content edit, preserving its initial value and historical target. They do not create a separate label-history store or a duplicate wiki-title change.

An effective label edit by another contributor completes only active rename groups for that same object and logical field. Contributor matching uses stable account IDs; the other arrow direction and unrelated properties do not interrupt a rename.

A saved movement on another target completes the contributor's previous graph group. A definitive interruption removes a suppressed zero-net group's temporary details and contributor snapshots in the same projection transaction. Read-clock inactivity alone remains presentation metadata, not an irreversible grouping fence: an earlier captured qualifying action may still arrive late.

Authorize each feed read against current account access and immutable knowledgebase identity. Live socket messages invalidate the feed without broadcasting retained rows; readers refetch through the authorized interface. Use bounded keyset pages without a total-result cutoff.

Expire retained activity and supported details 90 days after the latest actual content edit. Backend maintenance covers inactive knowledgebases too. Grouping and net-zero suppression do not create an audit trail, undo stack or revision archive. Current full wiki content keeps its existing save and recovery path.

## Consequences and rollout

Feed visibility follows asynchronous projection and can lag a durable save receipt. The receipt must not claim that a feed row is already queryable.

Shared schema changes require migrations and generated bindings for music, culinary and demand, including populated upgrades. The release must fence and drain writers, upgrade databases and use matched frontend, collaboration-server and backend images. Do not reset data epochs merely to enable Changes or automatically roll back to readers/writers that cannot preserve the activity contract.

A pre-existing authorization gap leaves an already-connected graph socket active after access revocation: ordinary room unload refuses active clients, and sync checks do not revalidate access. An isolated runtime probe confirmed this behavior. Changes HTTP reads enforce current access, but they do not fix socket authorization. Resolve this separate issue before production release.

Wiki visit recovery and active-summary baseline lifetime must be resolved in #132 before its production changes. This ADR does not authorize deployment or claim that the complete epic has passed verification.
