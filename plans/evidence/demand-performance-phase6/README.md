# Phase 6 journal persistence evidence

Recorded on 2026-10-08 and 2026-10-09 in the disposable `demand-phase6` Compose project. The existing `demand-phase0` project was not stopped or repurposed.

## Contents

- [measurements.json](measurements.json) contains all primary repeated-run records, six three-run distributions, save spans, checkpoint invariants, exercised checks and limitations.
- [failure-smoke.json](failure-smoke.json) records real full-filesystem SQLite rollback/reopening and retry after a lost successful real TypeDB commit response.
- [final-contract-smoke.json](final-contract-smoke.json) records final schema-version-2 retirement, migration, empty-graph recovery, final-version navigation, and a further container crash with an unapplied tail behind retired payloads.
- [fixture-positions.json](fixture-positions.json) contains the 475 stored Demand positions used by both KB fixtures. Graph/wiki seed values come from the committed Demand seed and its real headless serializer.
- `production-dist.tar.gz` is the complete exercised Vite production output, including the sourcemap for `index-DdjbjbUp.js`. The bundle SHA256 is recorded in the measurement file.
- `production-transition-trace.json.gz` is the additional production browser trace. Trace capture increased its journey duration; it is not part of the six primary distributions. A JWT-pattern scan found no token values.
- `projection-spans.log.gz` retains compact server capture, journal, projection, checkpoint and recovery spans, without bearer headers or graph/wiki dumps.
- `production-demand.webp` shows the real full Demand surface and separate durable/applied save status. `accepted-offline.webp` shows the warning that previously accepted values remain safe during a transport interruption.
- `manifest.json` inventories sizes and SHA256 checksums. `source-checksums.json` identifies the final core implementation source separately from the exercised frontend bundle.

## Environment and replay

The frontend was built with `npm run build -- --sourcemap` and local public endpoints for backend port 8100, WebSocket 1334 and control 1335. A temporary real Node static server served the output on 5274; the development surface on 5273 was used for setup and keyboard/drag crash smoke. Neither Vite preview nor a deployment change was used. TypeDB 3.11.5 ran on 1829. The container used Node 22.23.3, native journal probes Node 24.4.0, and the browser Chromium 150 at 1440×900 CSS pixels and device scale 1.25.

Bootstrap admin membership was added to Data Governance and AI Engineering Guild only in the disposable stack. Research and Sandbox each contained 475 concepts, 873 arrows and 475 wiki values. Both KBs were seeded through the journal; the final Sandbox positions were copied in one Y.Doc transaction through the same contract, not a snapshot writer. All copied positions/wiki values were checked exactly. The music crash fixture and both Demand position fixtures were restored and read back after smoke.

Readiness means the exact authenticated KB/team token and room, expected projection, every card dimension, eight measured handles per card, current subtitle signature, no wait modal and two subsequent animation frames. The 350 ms observation tail is excluded from completion time. Chooser opening is excluded, matching earlier recording boundaries. Long Tasks and rAF gaps are not certified INP or compositor timestamps.

No concurrent tests ran against the measured TypeDB during the primary save/transition samples. Another older stack remained on the host, so these are not universal device/network or isolated-host guarantees. The primary distributions preceded the final retirement and initialized-empty-stream corrections; final-source smoke is retained separately. There is no paired old/new executable control because the old HTTP acknowledgement protocol is removed.

## Verification limits

150 focused checks passed. Real SQLite/WAL and real TypeDB commits were used for storage, rollback and ambiguous-response proof. The serial Playwright container-recovery scenario is written but unrun because its stack owner hardcodes default ports occupied by the earlier stack. No full feature, lane or suite was launched. Physical engine-query/driver-round-trip attribution and coordinated backup/restore operations remain open; backend and data-model changes require Robert Holwerda's human review.

The under-one-second whole-transition target remains unmet. The primary clean distributions span 1.180–1.817 s; an additional final-source cross-KB transition took 2.183 s. Initial seed projection took about 32 s, and full-layout/copy batches about 11 s, even though journal acceptance allows safe departure before application.

Journal schema version 2 retires applied payloads only after TypeDB commits and active recovery readers release their pins. Small immutable ID/hash/ordering ledger records remain. Preserve matching TypeDB/journal checkpoints when backing up or restoring; an older base below the retired watermark is rejected. Permanent host/disk/volume loss remains outside the agreed guarantee.

The temporary static server, disk image, transport/failure scripts and probe KB are removed after capture. The isolated smoke services are stopped, but their TypeDB and journal volumes are retained.
