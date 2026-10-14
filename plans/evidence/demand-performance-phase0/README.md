# Demand performance Phase 0 evidence

Recorded on 2026-10-08. See the [investigation plan and findings](../../demand-performance-plan.md) for conclusions, measured distributions, unresolved questions, and implementation gates.

This directory preserves all 105 files from the original evidence directory and 28 additional recordings referenced by its measurement JSON. Five referenced recordings already had equivalent selected copies and were deduplicated. Nothing from the original directory was discarded. This is recorded evidence, not a running deployment or an implemented performance fix.

## Files and references

- [manifest.json](manifest.json) records stored SHA256 checksums, original-file coverage, uncompressed trace checksums, and build-archive members. Paths are relative to this directory. Original filenames in `source_coverage` are provenance, not links to missing files.
- [measurement-summary.json](measurement-summary.json) contains repeated journey distributions.
- [trace-index.json](trace-index.json) indexes the selected baseline traces.
- Small measurement JSON files remain readable. Their `trace` and `path` references point to local archive files. A `bundle.tar.gz:member/path` reference identifies a member inside a preserved build bundle.
- Trace and log files are losslessly gzip-compressed. `production-dist.tar.gz` and `production-sourcemap.tar.gz` preserve the original production output and the separate source-mapping build, including all static assets.
- Runtime origins, source-code URLs, and recorded process details inside observations describe the original run. They do not assert that those servers or processes remain active.

Selected recordings:

- [Production A→B transition](production-team-A-to-B-trace.json.gz)
- [Production admin→restricted transition](production-admin-to-team-trace.json.gz)
- [Production direct Demand entry](production-demand-direct-trace.json.gz)
- [Production direct music entry](production-music-direct-trace.json.gz)
- [Held older schema response](production-stale-schema-trace.json.gz)
- [Development correlated commits](dev-correlated-commits-trace.json.gz)
- [Production fresh seeded entry](prod-fresh-seeded-trace.json.gz)
- [Production manual layout](prod-manual-layout-trace.json.gz)
- [Source mappings](production-profile-source-mappings.json)
- [Correlated server logs](server-correlated-spans.log.gz)
- [Persistence](backend-persistence-baseline.json)
- [Visible/hidden idle sessions](production-idle-10min.json)
- [Forced-GC switch stress](production-repeated-switch-retained-memory.json)

## Reading compressed evidence

From the repository root, unpack a recording to a disposable location and load the JSON in the browser Performance panel:

```bash
gzip -dc plans/evidence/demand-performance-phase0/production-team-A-to-B-trace.json.gz > /tmp/demand-team-A-to-B-trace.json
```

Verify a compressed file's stored checksum against `manifest.json`:

```bash
shasum -a 256 plans/evidence/demand-performance-phase0/production-team-A-to-B-trace.json.gz
```

Preserved build bundles can be extracted separately without changing the application's source or deployment configuration:

```bash
mkdir -p /tmp/demand-phase0-build
tar -xzf plans/evidence/demand-performance-phase0/production-dist.tar.gz -C /tmp/demand-phase0-build
```

## Build and comparison environment

- Host: Apple M4 Pro, 24 GiB RAM, macOS 27.0.1, arm64. Docker engine 29.4.0, 14 vCPUs, approximately 12 GiB assigned memory; TypeDB 3.11.5.
- Browser: Chromium 150. Main measurements used a 1440×900 CSS viewport and device scale factor 1.25 in headless mode. Idle capture used a separate headed profile with genuine visible/hidden tabs.
- Production build: Vite 7.1.12, 2,580 modules. Served JavaScript `index-CRtoB-Of.js`, SHA256 `ab5ac36b011a83fcea461e7c2385ea18a45cb1f5cae9fb451ca906c1faaa2646`. The separate sourcemap build has the same executable prefix, with an added source-map reference.
- Development frontend: localhost:5173. Temporary production static server: localhost:5174. Both used backend localhost:8000 and collaboration endpoints ws://localhost:1234 and http://localhost:1235. The production server was not Vite preview.
- [production-build.json](production-build.json) inventories original assets, compiler warnings, and endpoint checks. Build bundles preserve the exact output for source mapping and replay.

## Fixture preparation and action sequence

Use only a disposable local or staging environment. The original run used Compose project `demand-phase0` with the repository's local override and example-workspace seeding.

1. Open Demand Research with administrator access so the complete fixture is seeded and initial layout finishes. Confirm the backend has 475 concepts, 873 arrows, 475 nonempty wikis, and stored positions for every concept before measuring existing-graph entry.
2. Add the local bootstrap admin to Data Governance, AI Engineering Guild, and Music Curators, without changing their seeded domain assignments. Data Governance projects 268 nodes/435 edges; AI Engineering projects 210 nodes/251 edges.
3. Prepare a second existing Demand knowledgebase by copying the full graph, wiki contents, and stored positions into Demand Sandbox. Use separate persistence and fresh-seed probe knowledgebases. Music uses the 34-node/53-arrow fixture.
4. Exercise normal email/password admin login and chooser entry, authenticated direct entry/reload, A→B→A team switching, admin→restricted→admin switching, and completed Demand→Demand room transitions. Compare the corresponding music journeys on the same build/device/viewport. Existing-graph runs must not request layout.
5. Record fresh seeded entry and manual layout separately. Exercise selection, confirmed selected/unselected drags, real second-client concept/arrow edits, autocomplete, and reload in the sandbox. Restore probe concept/arrow fields after capture.
6. Hold one actual older team-schema response for 30 seconds, select the newer team, and observe state after release. This recorded case is not exhaustive stale-entry/failure coverage.
7. Measure full-snapshot no-op and one-field-change backend requests three times each in a separate full-fixture probe, verify durable reloads, and restore positions. Capture no-op wiki bulk separately.
8. Capture at least ten actual minutes of visible and hidden idle sessions. Separately stress repeated switches with comparable final projections and forced-GC checkpoints before drawing retention conclusions.

These are the recorded preparation/actions, not an automated benchmark runner. The plan retains open correctness and attribution questions.

## Instrumentation and limitations

Browser-only probes recorded compact state changes, DOM node/edge counts, provider/document identities, layout metrics, long tasks, and rAF gaps. Performance traces and network events were correlated with server timestamps. Development-only store subscriptions and a React commit hook recorded context/schema states and commit count; sourcemaps assigned production CPU samples. Memory stress used two successful `HeapProfiler.collectGarbage` calls per checkpoint, heap usage, and in-memory heap-snapshot retainer analysis. Raw heap snapshots were not saved.

The baseline shared backend resources with concurrent investigation work. Profiling overhead affects absolute timings. A deliberate backend restart interrupted one persistence request between groups. The idle host run timed out after 300 seconds while browser-local listeners continued for the actual 713-second interval; state snapshots have a 473-second gap. No unsaved-edit recovery experiment, exhaustive race/failure proof, production impact measurement, long-run retention plateau, or accepted responsiveness target is implied. An unsuccessful drag and incomplete early cross-knowledgebase observations remain preserved as diagnostic history; use their confirmed/complete counterparts for the reported baselines.
