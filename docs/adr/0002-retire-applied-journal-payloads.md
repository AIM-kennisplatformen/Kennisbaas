# ADR-0002: Retire applied journal payloads behind recovery pins

Date: 2026-10-09

Status: Implements the accepted Phase 6 retirement contract. Backend/storage cutover requires Robert Holwerda's human review.

Supersedes only the initial retain-all-payloads implementation choice in [ADR-0001](0001-journal-first-collaboration-persistence.md). Its semantic format and failure model remain unchanged.

## Context

Retaining every accepted payload prevents recovery races but grows historical storage without limit. Phase 6 requires retirement only after the corresponding TypeDB checkpoint commits, while preserving a tail needed by a reader with an older base snapshot. Ordinary saves must not perform a whole-knowledgebase snapshot to enable retirement.

## Decision

SQLite schema version 2 adds a `retired_sequence` stream watermark and an immutable SHA256 payload hash to the batch ledger. Semantic batch format remains version 1. The additive migration hashes existing payloads before retiring them; its schema/version updates commit together. Batch ID, KB identity, epoch, sequence, hash and receipt timestamp remain after payload retirement. A stable retry with identical values returns the current durable watermark without rewriting values; conflicting reuse is rejected even after the payload is retired.

After a matching TypeDB application receipt, the SQLite worker can replace applied payloads with an empty ledger payload and release their SQLite pages for reuse. It does not retire failed or unapplied work. This is not an audit-history store, and retirement does not promise that the operating-system file shrinks immediately.

Recovery pins the slug in the journal worker before requesting the backend's consistent graph/checkpoint snapshot. Projection may advance its applied watermark while a reader is pinned, but payload retirement waits. The pin is released only after the tail has been copied and merged into immutable recovered values, or after the read fails. Releasing the last pin retires eligible applied payloads. Pins are process-local because an unfinished read cannot survive an HP/worker crash; durable maintenance fences remain separate persisted records.

A base snapshot older than the retired watermark fails closed instead of silently returning stale values. Current TypeDB checkpoints do not regress during the agreed HP/container/outage failure model. Restoring an older TypeDB backup without its required tail is a different operational action: backups and restores must preserve matching TypeDB and journal checkpoints. Fence and drain acceptance before a coordinated offline backup or rollback.

## Consequences

The application remains change-proportional; retirement does not fetch or serialize a complete KB. Historical payload storage is reclaimed for reuse, while small ordering/deduplication ledger records remain. Disk monitoring is still required. SQLite/WAL checkpointing controls physical file growth; a ledger is not a guarantee against full storage.

Recovery and application have explicit ownership rather than timing sleeps. A delayed snapshot cannot lose its accepted tail to concurrent projection. A crash during migration/retirement must leave either the prior durable ledger or the committed replacement, never a falsely acknowledged batch.
