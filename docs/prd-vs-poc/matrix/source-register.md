# Source register

Every source file this audit consulted, with its upstream blob SHA. The copies in
`../sources/` are byte-identical: each was verified with `git hash-object` against
the SHA below, so the audit stays reproducible even if `k-baas-2` changes.

- Source repo: `AIM-kennisplatformen/k-baas-2`
- Source commit: `a523fd65770bfa7f84f5ed6cf99eaa8b46d97e45` (branch `main`, 19 Dec 2025)
- Retrieved: 27 Aug 2026

`k-baas-2` has only one branch on GitHub. This commit is therefore the *final
abandoned state* of the old project, not a pristine "initial" PRD — Epic 2 was
rewritten for Authentik in this very commit. See `../decisions-and-deviations.md`.

## Files

`Combined` shows whether the content also appears inside `prd-combined.md`. Five
files do not, which is why all 15 are snapshotted rather than trusting the
combined document alone.

| # | Upstream path | Bytes | Blob SHA | Combined | Disposition |
|---|---|---|---|---|---|
| 1 | `docs/User-Stories-Acceptance-Criteria-Deliverables.md` | 43101 | `a67726ffc6fb` | no | **Primary unit of record** — 62 stories + criteria |
| 2 | `docs/knowledge-graph-wiki-ui-ux-spec.md` | 13572 | `a9646e89d922` | no | Mapped in full — `ux-and-future.md` |
| 3 | `docs/prd/change-log.md` | 272 | `de320c176aa9` | no | Provenance — PRD drafted 06/06/2025 v0.1 |
| 4 | `docs/prd/checklist-results-report.md` | 1266 | `6c3bc6660f74` | no | Provenance — PM self-assessment, no requirements |
| 5 | `docs/prd/epic-overview.md` | 14534 | `aa35cb4c2937` | yes | Cross-checked; 11 epics, coarser than the stories doc |
| 6 | `docs/prd/functional-requirements-mvp.md` | 3271 | `b22096cfa609` | yes | Mapped in full — `functional.md` |
| 7 | `docs/prd/goal-objective-and-context.md` | 1877 | `63862b1c6eb8` | yes | Product intent; drives the verdict |
| 8 | `docs/prd/index.md` | 9182 | `7ae7df7c56a7` | no | Navigation only — table of contents |
| 9 | `docs/prd/initial-architect-prompt.md` | 2557 | `795e4b0d2b4a` | no | Constraints; feeds `decisions-and-deviations.md` |
| 10 | `docs/prd/key-reference-documents.md` | 215 | `d32539e55809` | yes | Empty placeholder — no content |
| 11 | `docs/prd/non-functional-requirements-mvp.md` | 3794 | `8c202b461db9` | yes | Mapped in full — `non-functional.md` |
| 12 | `docs/prd/optional-for-simplified-pm-to-development-workflow-only-core-technical-decisions-application-structure.md` | 4142 | `ce2107adea73` | no | Stack/layout; feeds `decisions-and-deviations.md` |
| 13 | `docs/prd/out-of-scope-ideas-post-mvp.md` | 1959 | `a7108f8812a1` | yes | Mapped in full — `ux-and-future.md` |
| 14 | `docs/prd/prd-combined.md` | 33465 | `34964bf89f8d` | n/a | Aggregate of 9 files; cross-check only |
| 15 | `docs/prd/prompt-for-design-architect-uiux-specification-mode.md` | 869 | `6e9784db67ea` | no | Provenance — commissioned the UI/UX spec |
| 16 | `docs/prd/technical-assumptions.md` | 3369 | `1b6e6b0993a0` | yes | Stack; feeds `decisions-and-deviations.md` |
| 17 | `docs/prd/user-interaction-and-design-goals.md` | 4361 | `6c0bfa68e84f` | yes | Mapped in full — `ux-and-future.md` |

## Verified counts

Counts come from parsing headings and bullets in the snapshot, not from the
documents' own summaries. Where they disagree, the parsed value wins.

| What | Count | Note |
|---|---|---|
| Files in `docs/prd/` | 15 | |
| Sibling documents | 2 | stories doc + UI/UX spec |
| Epics (`## Epic`) | 13 | Epic 0.5 and Epic 12 exist only in the stories doc |
| Stories (`### Story`) | 62 | The document's own summary claims 61 — a source error. No duplicate IDs |
| Epics in `epic-overview.md` | 11 | Different numbering; never use as story inventory |
| Functional requirement groups | 11 | |
| Functional requirement bullets | 53 | |
| Non-functional groups | 10 | |
| Non-functional bullets | 57 | 52 top level + 5 nested document formats |
| Post-MVP idea groups | 9 | |
| Post-MVP idea bullets | 31 | |

## Reproducing this snapshot

```bash
REF=a523fd65770bfa7f84f5ed6cf99eaa8b46d97e45
gh api "repos/AIM-kennisplatformen/k-baas-2/git/trees/$REF?recursive=1" \
  --jq '.tree[] | select(.type=="blob") | select(.path|startswith("docs/prd/")) | .path'
```

Then `gh api "repos/.../contents/<path>?ref=$REF" --jq .content | base64 -d`, and
confirm each file with `git hash-object` against the table above.
