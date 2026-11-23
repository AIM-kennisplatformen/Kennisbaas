# Production deployment and migration runbook

Prepared 23 November 2026 for Robert Holwerda.

**This is an execution plan, not a record of a completed deployment.** Read a whole phase before running its commands. Complete one phase, check its exit conditions, and obtain the stated approval before proceeding. Do not paste the entire document into a terminal.

## 1. Goal and boundaries

Deploy the application currently integrated into `development`, including the SURF-compatible upload fix, to the existing standalone production installation. Preserve accounts, teams, permissions, knowledgebases, graph data, wiki text, collaboration receipts, database migration journals, existing production volume names, credentials, and unrelated services.

The sequence is:

1. Resolve disk-space and operator-access prerequisites.
2. Commit and integrate the uploader fix; choose the final release revision.
3. Stage that exact revision and prepare its private configuration.
4. Build and identify the production images.
5. Test the updated WebDAV client against SURF without uploading production data.
6. Restore a real production archive into a separate stack running the old application images.
7. Rehearse every migration and verify preserved data before starting new application writers.
8. Exercise the candidate against that restored stack.
9. Obtain approval for production maintenance and rollback policy.
10. Back up, drain and stop production writers; capture an authoritative cold rollback snapshot.
11. Apply and verify the rehearsed migrations against production.
12. Start the matching candidate services, activate their backup configuration and verify a real SURF backup.
13. Reopen traffic and check the actual application.
14. Record the release and, separately, approve scheduling and retention.

This plan does not authorize an agent to execute the cutover, publish production data to SURF, discard post-cutover edits, delete volumes, or enable unattended pruning. Those actions have approval gates below.

### Non-negotiable safeguards

- Never run `docker compose down -v` against production.
- Never delete a TypeBridge companion database to make a migration pass.
- Never combine an old TypeDB backup with a newer SQLite journal, or vice versa.
- Never point an old backend/collaboration image at upgraded data and call that a rollback.
- Never start candidate application services against production before migrations and preservation checks have passed.
- Never change the source tree inside an already identified release to sneak in an uncommitted fix.
- Never print a complete environment file, rendered Compose configuration, password, JWT, or private SURF share URL.
- Do not `source` a deployment `.env` into a shell. Compose and the application parse it; it is not shell code.
- Preserve `/etc/caddy/conf.d/*.conf`, including the unrelated Cockpit configuration.
- Keep old images, the old runtime configuration and the verified backups until the release has been accepted.

## 2. Verified starting point

### Repository state

| Item | State verified while preparing this plan |
|---|---|
| Remote `development` | `9a7b31ffda43a96c77c45f7d6d3aec91e99582be` |
| Remote `main` / deployed application release | `67eac62c3d02406e276116bbf69b4a408f99106e` |
| Backup feature branch | `feature/full-backup-research-drive`, at `e781d37b1087d08f6e8c3e4916322d45a1dc148a` |
| Backup integration | Already merged and pushed to development in `9a7b31f` |
| New uploader fix | **Uncommitted**, not in the staged candidate or running images |
| Uploader regression verification | `backend/tests/test_full_backup.py`: 11 passed |
| Unrelated untracked artifact | `kennisbaas-commit-graph.svg`; exclude it from this change |

The uncommitted fix touches exactly these existing files:

```text
README.md
backend/app/backup/full_backup.py
backend/tests/test_full_backup.py
scripts/prove-full-backup.mjs
```

It changes paired-upload staging from `.part` to `.uploading`. Checksum readback, no-overwrite MOVE publication and pruning-after-verification remain in place.

**Do not build `9a7b31f` as the final release.** It lacks that fix. The final revision is not known until Phase 1 is complete.

### Server and production

| Item | Value |
|---|---|
| SSH account | `rholwerda@145.38.207.13` |
| Account home | `/home/rholwerda` |
| Architecture | `x86_64`; build Linux AMD64 images on this server |
| Root filesystem | 19 GB total, approximately **3.7 GB free** at the check |
| RAM | Approximately 31 GiB total, 29 GiB available at the check |
| Production Compose project | `kennisbaas-standalone` |
| Production TypeDB | `TypeDB CE 3.12.3`, from the verified backup manifest |
| TypeDB volume | `demand-demand-knowledge-wiki-yk5caf_typedb-data` |
| Collaboration volume | `demand-demand-knowledge-wiki-yk5caf_collaboration-journal` |
| Current host lock | `/run/lock/kennisbaas-full-backup-kennisbaas-standalone.lock` |
| Active backup entry point | `/etc/kennisbaas/job` |
| Active environment | `/etc/kennisbaas/full-backup.env` |
| Active private override | `/etc/kennisbaas/compose.production.yml` |
| User-edited SURF settings | `/home/rholwerda/kennisbaas-dokploy-production.env` |

The file is named **`kennisbaas-dokploy-production.env`**, not `kennisbaas-deploy-production.env`.

The production host runner was deliberately patched after release `67eac62` to support inherited external volumes and the private overlay. That fix is committed as `e781d37` and is in development. Do not overwrite the old server release's patched runner with its original Git version.

An earlier candidate directory exists at:

```text
/srv/kennisbaas/releases/9a7b31ffda43a96c77c45f7d6d3aec91e99582be
```

Its `.env` and private overlay were prepared with **local WebDAV**, not the newly entered SURF settings. Leave this directory intact as a previous staging attempt. Create a new release directory for the final revision.

The protected release/configuration directories could not be re-read without an authenticated sudo session during this plan's preparation. Revalidate them as an operator before execution; do not assume nothing else has changed.

### Backups and WebDAV

The retained, independently validated production archive is:

```text
/home/rholwerda/kennisbaas-backups/kennisbaas-full-20261121T173641Z-0bd85e5a7f0447a5887c3b5f573ad88d.tar.gz
```

Its recorded SHA-256 is:

```text
b49f9a0cf813cbf757cd51db7611ce42c84aa4727d44fe5cc84f9b9b9f5e194e
```

It contains eight TypeDB databases, including migration companions, and three graph checkpoints/journal streams. Those are counts at backup time, not an assertion about today's live inventory.

The archive was checked for checksums, SQLite integrity and checkpoint agreement. **That actual archive has not yet been restored.** The earlier disposable backup/restore proof is not a substitute for Phase 6.

SURF tests established that the user file's configured share/folder permits a small upload, byte-for-byte download, MOVE without overwrite and deletion using `.uploading`. The old `.part` upload failed with HTTP 400. A nonexistent `.part` path also had unusual WebDAV resource behavior. Do not infer that a successful folder PROPFIND proves uploads will work.

The last observed SURF test folder was `local-test`. Earlier local-candidate configuration used `Kennisbaas-backups`. **Confirm which SURF folder is intended for real backups.** The commands below copy the four user-supplied values unchanged; they do not silently rename that folder.

The existing local WebDAV container and old local archives remain useful for rollback. Its private test implementation restricts staging to `.part`; a candidate that still targets local WebDAV would need that fixture updated to accept `.uploading` too. This plan's new candidate targets SURF. There is no silent fallback from SURF to local storage.

### Required migrations

There is no registry-chain change between the deployed release and development. Each registered graph database needs the chain for its own domain:

| Sequence | Music / culinary / demand migration | Declared safety | Reversible |
|---|---|---|---|
| `0002` | `add-retained-changes` | Conditional | No |
| `0003` | `add-activity-visibility` | Additive | Yes |
| `0004` | `track-live-label-inputs` | Conditional | No |

The installed TypeBridge 2.2.5 CLI's offline plans were run against the development files and confirmed these chains for all three domains. No database migration was executed.

Do not apply a graph chain to all eight databases indiscriminately. Inventory the registry, map each registered knowledgebase to its graph database and domain, and apply only that domain's chain. The migration CLI manages its `__tbv2_journal` companion.

The candidate and deployed server both specify TypeDB 3.12.3. **This release is not intended to upgrade the TypeDB version.** Production will follow the repository's explicit image tag rather than a private image override. If the final revision changes the tag or the negotiated version differs, stop and add a separately reviewed database-server upgrade procedure.

## 3. Terminal conventions and approval gates

- **Laptop / OMP:** repository commits, integration and user-owned test runs.
- **Server user shell:** `rholwerda`, including the existing `gh` login.
- **Server root Bash shell:** private files, Docker, Caddy, locks and service lifecycle.
- Commands in later server phases assume the variables and functions established below are present in the same root shell.
- If a shell is lost, reload the generated `ops/session.vars`, then the function definitions. Do not recreate variables by guessing a revision or archive.
- Use a persistent terminal session if available. A lost SSH connection is not proof that a container or migration stopped.

Approval gates:

1. Capacity/access remediation.
2. Final release revision and human review of the schema/data-model changes.
3. Successful real-data rehearsal and accepted rollback policy.
4. Production maintenance start.
5. Upload of a real production backup to the intended SURF share/folder.
6. Reopening public traffic.
7. Any rollback that discards post-cutover writes.
8. Enabling a backup timer or retention deletion.

## Phase 0. Obtain operator access and sufficient disk space

**Do not build yet.** Approximately 3.7 GB free is poor headroom for several images, frontend build layers, the source archive, rehearsal volumes and rollback snapshots.

Enter an authenticated root Bash shell yourself:

```bash
ssh -t rholwerda@145.38.207.13
sudo -i
set -euo pipefail
umask 077
```

A root password/sudo prompt is an operator action. Do not paste the password into chat or files. Earlier passwordless sudo availability is not evidence that it is available now.

Inspect storage without deleting anything:

```bash
id
uname -m
df -h / /srv/kennisbaas
free -h
docker info --format 'Docker data directory: {{.DockerRootDir}}'
docker system df
lsblk -f
```

Choose one of these before proceeding:

- Preferred: expand the root disk or provision adequate Docker/build storage through the server provider. Determine the actual partition and filesystem before choosing expansion commands; do not guess `growpart`, filesystem tools or dashboard steps.
- Alternatively: review and remove only demonstrably disposable build cache or unrelated artifacts with the operator. Do not prune rollback images, existing data volumes, releases or backup archives.

For this runbook, use **at least 10 GiB free before building** as a conservative operational gate, then recheck after every image build. This is a chosen safety margin, not a Docker minimum or a guarantee about final image sizes.

```bash
FREE_KIB=$(df -Pk /srv/kennisbaas | awk 'NR == 2 {print $4}')
test "$FREE_KIB" -ge 10485760
```

**Exit condition:** authenticated privileged access; storage destination identified; sufficient free space; original images, data and backups retained.

## Phase 1. Commit and integrate the uploader fix

**Laptop / OMP.** Do not include the SVG or unrelated work. This runbook may be committed separately, but it is not part of the uploader fix.

For an assistant-driven commit, use the selective commit API:

```javascript
const draft = await commit.draft();
await draft.take('README.md');
await draft.take('backend/app/backup/full_backup.py');
await draft.take('backend/tests/test_full_backup.py');
await draft.take('scripts/prove-full-backup.mjs');
await draft.only('README.md', 'backend/app/backup/full_backup.py',
                 'backend/tests/test_full_backup.py', 'scripts/prove-full-backup.mjs');
await draft.commit('fix(backup): use SURF-compatible upload staging');
```

Only run that after approval to commit. Then push the feature branch and integrate it into development in a dedicated clean worktree:

```bash
cd /Users/robert/orca/workspaces/kennisbaas/full-backup-research-drive
git push origin feature/full-backup-research-drive
git fetch origin development feature/full-backup-research-drive
MERGE_DIR=$(mktemp -d /tmp/kennisbaas-release-integration.XXXXXX)
git worktree add "$MERGE_DIR" development
git -C "$MERGE_DIR" merge --ff-only origin/development
git -C "$MERGE_DIR" merge --no-ff --no-edit feature/full-backup-research-drive
```

If development is checked out in another worktree, use that worktree only after inspecting and preserving its changes. Do not force-move the branch. If the merge conflicts, resolve both intents, especially the background-retention fence already integrated in `9a7b31f`; do not take the older feature's application code wholesale.

Verify the focused fix against the merged code:

```bash
cd "$MERGE_DIR/backend"
uv sync --frozen --dev
uv run --no-sync python -m pytest -q tests/test_full_backup.py
```

The pre-integration worktree result was 11 passing tests. The merged result must be recorded separately.

Robert owns larger test runs. If choosing a full release run, use the stack owner rather than manually launching generated Playwright files:

```bash
cd "$MERGE_DIR/my-react-flow-app"
npm ci
npm --prefix ../hocuspocus-server ci
npm run test:all
```

Resolve local port conflicts before starting this run. Use the repository's documented worktree port-prefix mechanism when another stack is running. Do not overwrite an existing local `.env`.

A passing fresh-data suite does not replace the populated restore-and-upgrade rehearsal below. Reuse existing test evidence only when its revision and scope are applicable; do not claim a suite was run if only the focused file passed.

After the owning checks and schema-change human review pass:

```bash
git -C "$MERGE_DIR" push origin development
git -C "$MERGE_DIR" rev-parse HEAD
```

Record the full 40-character result as the final candidate revision. Do not merge/push `main` merely to obtain build source. The server can download this development commit directly.

**Exit condition:** uploader fix committed, integrated and pushed; final revision recorded; schema changes reviewed by Robert; applicable test evidence recorded.

## Phase 2. Stage a new immutable candidate on the server

**Server root shell.** The `gh` login belongs to `rholwerda`, not necessarily root. Use that account for downloads.

```bash
read -r -p 'Paste the final 40-character development revision: ' NEW_REV
[[ "$NEW_REV" =~ ^[0-9a-f]{40}$ ]]
test "$NEW_REV" != 9a7b31ffda43a96c77c45f7d6d3aec91e99582be

OLD_REV=67eac62c3d02406e276116bbf69b4a408f99106e
OLD_RELEASE="/srv/kennisbaas/releases/$OLD_REV"
RELEASE="/srv/kennisbaas/releases/$NEW_REV"
PROJECT=kennisbaas-standalone
LOCK="/run/lock/kennisbaas-full-backup-$PROJECT.lock"
USER_ENV=/home/rholwerda/kennisbaas-dokploy-production.env
OLD_ARCHIVE=/home/rholwerda/kennisbaas-backups/kennisbaas-full-20261121T173641Z-0bd85e5a7f0447a5887c3b5f573ad88d.tar.gz

REMOTE_REV=$(sudo -u rholwerda -H gh api \
    repos/AIM-kennisplatformen/Kennisbaas/git/ref/heads/development \
    --jq '.object.sha')
test "$REMOTE_REV" = "$NEW_REV"

mkdir "$RELEASE"
mkdir "$RELEASE/source" "$RELEASE/ops" "$RELEASE/evidence" "$RELEASE/rollback"

sudo -u rholwerda -H gh api --method GET \
    "repos/AIM-kennisplatformen/Kennisbaas/tarball/$NEW_REV" \
    > "$RELEASE/source.tar.gz"

gzip -t "$RELEASE/source.tar.gz"
(cd "$RELEASE" && sha256sum source.tar.gz > source.tar.gz.sha256)
tar -xzf "$RELEASE/source.tar.gz" -C "$RELEASE/source" \
    --strip-components=1 --exclude='*/plans/evidence' --no-same-owner
printf '%s\n' "$NEW_REV" > "$RELEASE/REVISION"
test -x "$RELEASE/source/scripts/full-backup"
grep -Fq 'pending = remote + ".uploading"' \
    "$RELEASE/source/backend/app/backup/full_backup.py"
```

`mkdir` deliberately fails if this release directory already exists. Inspect existing contents rather than extracting over them. Do not alter the `9a7b31f` directory to pretend it is a newer commit.

A GitHub archive includes historical evidence during download even though extraction excludes it. Its byte-level checksum identifies this download; GitHub may regenerate a differently compressed archive with the same commit contents later.

Capture the current operational configuration for rollback without printing it:

```bash
install -m 0600 /etc/kennisbaas/full-backup.env \
    "$RELEASE/rollback/previous.full-backup.env"
install -m 0600 /etc/kennisbaas/compose.production.yml \
    "$RELEASE/rollback/previous.compose.production.yml"
install -m 0700 /etc/kennisbaas/job "$RELEASE/rollback/previous.job"
cp -a /etc/caddy/Caddyfile "$RELEASE/rollback/Caddyfile.before-cutover"
sha256sum "$OLD_RELEASE/source/scripts/full-backup" \
    > "$RELEASE/evidence/old-host-runner.sha256"

declare -p NEW_REV OLD_REV OLD_RELEASE RELEASE PROJECT LOCK USER_ENV OLD_ARCHIVE \
    > "$RELEASE/ops/session.vars"
chmod 0600 "$RELEASE/ops/session.vars"
```

If reconnecting later, obtain the recorded release path and source **only** its `ops/session.vars`, never `.env`.

**Exit condition:** exact source staged in a new directory; uploader fix present; old configuration saved; no live service/configuration changed.

## Phase 3. Prepare the candidate `.env` and private overlay

The candidate must combine the active runtime settings with the four new SURF values. Copying only the old user file would drop backup/release settings. Copying only the old active environment would keep local WebDAV.

Use the old backend image's already-installed dotenv parser. This container has no network or production data mounts. The writable bind is only the new release directory.

```bash
install -m 0600 /etc/kennisbaas/full-backup.env "$RELEASE/.env"

docker run --rm --network none \
    --label com.docker.compose.project=kennisbaas-deployment-tools \
    --label com.docker.compose.service=prepare-env \
    --mount "type=bind,src=$RELEASE,dst=/release" \
    --mount "type=bind,src=$USER_ENV,dst=/user.env,readonly" \
    --env "CANDIDATE_REV=$NEW_REV" \
    --entrypoint /app/.venv/bin/python kennisbaas/backend:67eac62c3d02 -c '
import os
from urllib.parse import urlsplit
from dotenv import dotenv_values, set_key, unset_key
os.umask(0o077)
source = dotenv_values("/user.env", interpolate=False)
keys = ("RESEARCH_DRIVE_URL", "RESEARCH_DRIVE_USER",
        "RESEARCH_DRIVE_PASSWORD", "RESEARCH_DRIVE_FOLDER")
assert all(key in source for key in keys)
assert all(source[key] for key in keys[:3])
url = urlsplit(source["RESEARCH_DRIVE_URL"])
assert url.scheme == "https" and url.hostname.endswith(".surf.nl")
assert "<share-token>" not in source["RESEARCH_DRIVE_URL"]
for key in keys:
    set_key("/release/.env", key, source[key] or "", quote_mode="always")
set_key("/release/.env", "FULL_BACKUP_RELEASE", os.environ["CANDIDATE_REV"])
set_key("/release/.env", "BACKUP_RETENTION_DAYS", "0")
unset_key("/release/.env", "KENNISBAAS_TYPEDB_IMAGE")
os.chmod("/release/.env", 0o600)
print("Candidate environment prepared; credentials withheld.")
'
```

Confirm the intended SURF folder before the first real production upload. Change the source user file deliberately if `local-test` is not the desired final destination, then regenerate the four values in this new candidate. Do not print the URL or password.

Create the deployment overlay. This preserves existing mounts, ports, measured warm-room setting and current `NODE_ENV`, while letting the base Compose file choose TypeDB's image.

```bash
cat > "$RELEASE/compose.production.yml" <<'YAML'
services:
  typedb:
    ports: !reset []
  backend:
    image: "kennisbaas/backend:${FULL_BACKUP_RELEASE:?Set the release}"
    pull_policy: never
    ports: !override
      - "127.0.0.1:8000:8000"
    environment:
      SEED_EXAMPLE_DATA: "false"
      ALLOW_DEV_LOGIN: "false"
      ALLOW_TEST_RESET: "false"
  hocuspocus:
    image: "kennisbaas/hocuspocus:${FULL_BACKUP_RELEASE:?Set the release}"
    pull_policy: never
    ports: !override
      - "127.0.0.1:1234:1234"
      - "127.0.0.1:1235:1235"
    environment:
      NODE_ENV: development
      ROOM_IDLE_MAX_WARM_DOCUMENTS: "${ROOM_IDLE_MAX_WARM_DOCUMENTS:?Use the measured value}"
  frontend:
    image: "kennisbaas/frontend:${FULL_BACKUP_RELEASE:?Set the release}"
    pull_policy: never
    ports: !override
      - "127.0.0.1:5173:5173"
  full-backup:
    image: "kennisbaas/backend:${FULL_BACKUP_RELEASE:?Set the release}"
    pull_policy: never
volumes:
  typedb-data:
    external: true
    name: demand-demand-knowledge-wiki-yk5caf_typedb-data
  collaboration-journal:
    external: true
    name: demand-demand-knowledge-wiki-yk5caf_collaboration-journal
YAML
chmod 0600 "$RELEASE/compose.production.yml"
```

The explicit `SEED_EXAMPLE_DATA=false` prevents startup from reseeding restored/live business data. It does not remove existing example content. Approve this choice if the old installation intentionally reseeded on every startup; do not silently retain a seed policy that changes the preservation baseline. Dev login and test-reset endpoints must remain disabled in production.

There is deliberately no TypeDB `image` override or `pull_policy: never` under `typedb`. The old pinned override remains only in the rollback copy.

Define the ordinary locked wrappers:

```bash
candidate() {
    FULL_BACKUP_COMPOSE_OVERLAY="$RELEASE/compose.production.yml" \
        "$RELEASE/source/scripts/full-backup" "$PROJECT" "$RELEASE/.env" "$@"
}
old_job() {
    FULL_BACKUP_COMPOSE_OVERLAY="$RELEASE/rollback/previous.compose.production.yml" \
        "$OLD_RELEASE/source/scripts/full-backup" "$PROJECT" \
        "$RELEASE/rollback/previous.full-backup.env" "$@"
}
```

Do not use `/etc/kennisbaas/job compose build` here: it still selects the old source and old image tags.

Validate the actual merged configuration in memory, including the profile-gated backup service:

```bash
python3 - "$RELEASE" "$NEW_REV" <<'PY'
import json, os, runpy, sys
from pathlib import Path
release = Path(sys.argv[1]); revision = sys.argv[2]
os.environ["FULL_BACKUP_COMPOSE_OVERLAY"] = str(release / "compose.production.yml")
module = runpy.run_path(str(release / "source/scripts/full-backup"))
with module["project_lock"]("kennisbaas-standalone"):
    runner = module["Runner"]("kennisbaas-standalone", release / ".env")
    runner.require_local_engine()
    runner.check_oneoffs(runner.containers())
    runner.load_config()
    config = runner.config
services = config["services"]
assert services["typedb"]["image"] == "typedb/typedb:3.12.3"
assert not services["typedb"].get("ports")
for name in ("backend", "hocuspocus", "frontend"):
    assert services[name]["image"] == f"kennisbaas/{name}:{revision}"
assert services["full-backup"]["image"] == services["backend"]["image"]
assert services["backend"]["environment"]["FULL_BACKUP_RELEASE"] == revision
assert services["hocuspocus"]["environment"]["FULL_BACKUP_RELEASE"] == revision
assert str(services["full-backup"]["environment"]["BACKUP_RETENTION_DAYS"]) == "0"
assert config["volumes"]["typedb-data"]["name"] == "demand-demand-knowledge-wiki-yk5caf_typedb-data"
assert config["volumes"]["collaboration-journal"]["name"] == "demand-demand-knowledge-wiki-yk5caf_collaboration-journal"
assert services["backend"]["environment"]["SEED_EXAMPLE_DATA"] == "false"
for name in (".env", "compose.production.yml"):
    stat = (release / name).stat()
    assert stat.st_uid == 0 and stat.st_mode & 0o777 == 0o600
print("Candidate configuration valid; no rendered configuration printed.")
PY
```

**Stop** if any image, domain, volume, prefix, registry name, security flag or TypeDB version differs unexpectedly. Do not fix that by disabling assertions.

## Phase 4. Install the operational helpers

Create the helper files in Appendix A under `$RELEASE/ops` now. They are operational scripts outside the immutable source tree, not application changes.

The helpers provide:

- `snapshot.py`: read-only registry/graph/wiki/checkpoint inventory, with hashes rather than credentials or wiki contents.
- `schema-ops.py`: offline chain plans, explicit graph applies, and read-only verification of every managed database.
- `compare.py`: strict preservation comparison before application writers start.
- `api-smoke.py`: interactive account sign-in and authenticated reads, without printing tokens/passwords.
- `surf-probe.py`: actual updated-image WebDAV transport proof with a small non-backup test file.
- `locked-compose.py`: Compose invocation inside a host lock already owned by the operator.

Set their permissions to `0700`. Do not execute `schema-ops.py apply` until the rehearsal/production phases explicitly call it.

The appendix also supplies `download-check.py` for selecting, downloading and validating the first real SURF archive. Create all seven helper files before running any phase that invokes them. The root-shell `set -euo pipefail` is intentional: a failed gate must stop the command sequence instead of letting later commands start writers. After an error or disconnected shell, inspect current state before resuming.

## Phase 5. Build and identify the production images

Recheck free space. Capture the running image identities before any pulls:

```bash
df -h /srv/kennisbaas
docker inspect --format '{{.Name}} {{.Image}} {{.State.StartedAt}}' \
    kennisbaas-standalone-typedb-1 \
    kennisbaas-standalone-backend-1 \
    kennisbaas-standalone-hocuspocus-1 \
    kennisbaas-standalone-frontend-1 \
    > "$RELEASE/evidence/production-before.images"

candidate compose build backend
df -h /srv/kennisbaas
candidate compose build hocuspocus
df -h /srv/kennisbaas
candidate compose build frontend
df -h /srv/kennisbaas
candidate compose pull typedb
```

These are build/pull commands only. Do not run candidate `up` against production yet. Avoid gratuitous `--no-cache` and base-image refreshes that add unrelated changes and disk pressure.

Record the built artifacts:

```bash
docker image inspect --format '{{.Id}} {{.Os}}/{{.Architecture}} {{json .RepoTags}}' \
    "kennisbaas/backend:$NEW_REV" \
    "kennisbaas/hocuspocus:$NEW_REV" \
    "kennisbaas/frontend:$NEW_REV" \
    typedb/typedb:3.12.3 \
    > "$RELEASE/images.lock"
```

Require Linux AMD64 images. Tags are not intrinsically immutable: retain these IDs and never rebuild an accepted release tag in place. If source or build configuration changes, give the next build a new release identity.

If the TypeDB tag resolves to a different image ID from the current container, record the difference. The server version must still be 3.12.3. Rehearse that selected image and approve its recreation before production; do not assume identical tag text means identical binaries.

### Verify the actual updated client against SURF

```bash
docker run --rm --network bridge \
    --label com.docker.compose.project=kennisbaas-deployment-tools \
    --label com.docker.compose.service=surf-probe \
    --mount "type=bind,src=$RELEASE/ops,dst=/ops,readonly" \
    --mount "type=bind,src=$RELEASE/.env,dst=/probe.env,readonly" \
    --entrypoint /app/.venv/bin/python \
    "kennisbaas/backend:$NEW_REV" /ops/surf-probe.py
```

Expected: upload, staged readback, no-overwrite MOVE, published readback and cleanup pass. The helper does not upload a database or create something named like a recovery archive. Do not activate production backups if this fails.

**Exit condition:** three candidate application images and selected TypeDB image recorded; no production container replaced; actual new-image WebDAV client passes.

## Phase 6. Restore the real archive into an isolated stack

### 6.1 Validate the retained archive

```bash
printf '%s  %s\n' \
    b49f9a0cf813cbf757cd51db7611ce42c84aa4727d44fe5cc84f9b9b9f5e194e \
    "$OLD_ARCHIVE" | sha256sum --check

docker run --rm --network none \
    --label com.docker.compose.project=kennisbaas-deployment-tools \
    --label com.docker.compose.service=validate-archive \
    --mount "type=bind,src=$OLD_ARCHIVE,dst=/input/archive.tar.gz,readonly" \
    --entrypoint /app/.venv/bin/python kennisbaas/backend:67eac62c3d02 -c '
import tempfile
from pathlib import Path
from app.backup.full_backup import read_full_archive
with tempfile.TemporaryDirectory() as temporary:
    manifest, _ = read_full_archive(Path("/input/archive.tar.gz"), Path(temporary)/"unpacked")
    assert manifest["release"] == "67eac62c3d02406e276116bbf69b4a408f99106e"
    assert manifest["typedb_server"] == "TypeDB CE 3.12.3"
    print("Archive structure, checksums, SQLite and checkpoint pairing verified.")
'
```

Restoring requires the **actual old backend image** and `FULL_BACKUP_RELEASE=67eac62...`, matching the archive. Do not pass the candidate image a false old release label. The host runner may be the updated runner; it is the restore container's image, release, naming settings and server version that must match.

### 6.2 Create independent rehearsal configuration

```bash
RP="kennisbaas-rehearsal-${NEW_REV:0:12}-$(date -u +%Y%m%dt%H%M%Sz)"
mkdir "$RELEASE/rehearsal"
printf '%s\n' "$RP" > "$RELEASE/rehearsal/PROJECT"
install -m 0600 "$RELEASE/rollback/previous.full-backup.env" "$RELEASE/rehearsal/old.env"
install -m 0600 "$RELEASE/.env" "$RELEASE/rehearsal/new.env"

docker run --rm --network none \
    --label com.docker.compose.project=kennisbaas-deployment-tools \
    --label com.docker.compose.service=rehearsal-env \
    --mount "type=bind,src=$RELEASE/rehearsal,dst=/rehearsal" \
    --env "CANDIDATE_REV=$NEW_REV" \
    --entrypoint /app/.venv/bin/python kennisbaas/backend:67eac62c3d02 -c '
import os
from dotenv import set_key
os.umask(0o077)
for name, revision in (("old", "67eac62c3d02406e276116bbf69b4a408f99106e"),
                       ("new", os.environ["CANDIDATE_REV"])):
    file = f"/rehearsal/{name}.env"
    for key, value in {
        "FULL_BACKUP_RELEASE": revision,
        "SEED_EXAMPLE_DATA": "false",
        "ALLOWED_ORIGINS": "http://localhost:15173",
        "FRONTEND_BASE_URL": "http://localhost:15173",
        "VITE_BACKEND_URL": "http://localhost:18000",
        "VITE_HOCUSPOCUS_URL": "ws://localhost:11234",
        "VITE_HOCUSPOCUS_STATUS_URL": "http://localhost:11235",
        "BACKUP_RETENTION_DAYS": "0",
    }.items():
        set_key(file, key, value, quote_mode="always")
    os.chmod(file, 0o600)
'
```

Do not change `REGISTRY_DATABASE_NAME` or `TYPEDB_DATABASE_PREFIX` to isolate the rehearsal. Restore checks them against the archive. Isolation comes from a different project, TypeDB server, volumes, network and host ports.

Create the old-image override, then derive the new-image override:

```bash
cat > "$RELEASE/rehearsal/old.yml" <<'YAML'
services:
  typedb:
    ports: !reset []
  backend:
    image: kennisbaas/backend:67eac62c3d02
    pull_policy: never
    ports: !override
      - "127.0.0.1:18000:8000"
    environment:
      SEED_EXAMPLE_DATA: "false"
      EMAIL_BACKEND: console
      SMTP_USERNAME: ""
      SMTP_PASSWORD: ""
      ALLOW_DEV_LOGIN: "false"
      ALLOW_TEST_RESET: "false"
  hocuspocus:
    image: kennisbaas/hocuspocus:67eac62c3d02
    pull_policy: never
    ports: !override
      - "127.0.0.1:11234:1234"
      - "127.0.0.1:11235:1235"
    environment:
      NODE_ENV: development
  frontend:
    image: kennisbaas/frontend:67eac62c3d02
    pull_policy: never
    ports: !override
      - "127.0.0.1:15173:5173"
  full-backup:
    image: kennisbaas/backend:67eac62c3d02
    pull_policy: never
YAML

python3 - "$RELEASE" <<'PY'
from pathlib import Path
import sys
release = Path(sys.argv[1]); revision = release.name
text = (release/"rehearsal/old.yml").read_text()
text = text.replace("kennisbaas/backend:67eac62c3d02", f"kennisbaas/backend:{revision}")
text = text.replace("kennisbaas/hocuspocus:67eac62c3d02", f"kennisbaas/hocuspocus:{revision}")
text = text.replace("kennisbaas/frontend:67eac62c3d02", f"kennisbaas/frontend:{revision}-rehearsal")
(release/"rehearsal/new.yml").write_text(text)
PY
chmod 0600 "$RELEASE/rehearsal/old.yml" "$RELEASE/rehearsal/new.yml"

rehearsal_old() {
    FULL_BACKUP_COMPOSE_OVERLAY="$RELEASE/rehearsal/old.yml" \
        "$RELEASE/source/scripts/full-backup" "$RP" "$RELEASE/rehearsal/old.env" "$@"
}
rehearsal_new() {
    FULL_BACKUP_COMPOSE_OVERLAY="$RELEASE/rehearsal/new.yml" \
        "$RELEASE/source/scripts/full-backup" "$RP" "$RELEASE/rehearsal/new.env" "$@"
}
```

Neither rehearsal override declares external volumes or production volume names. The base Compose file creates fresh project-owned volumes. Do not copy the production overlay into this project.

Inspect port availability and existing project names before starting:

```bash
ss -ltn | grep -E ':(15173|18000|11234|11235)[[:space:]]' || true
docker ps --format '{{.Names}}\t{{.Ports}}'
```

Stop if a chosen port is occupied. Pick and consistently substitute another set; do not stop an unrelated service to free it.

### 6.3 Restore with old images, not new application writers

```bash
rehearsal_old compose up -d --wait typedb
rehearsal_old restore "$OLD_ARCHIVE"
```

Expected:

```text
full restore: verified TypeDB and SQLite; application writers remain stopped
```

A partial restore is not a target for blind retries. Keep it for diagnosis and create another fresh rehearsal project/volumes if necessary. Do not delete migration journals to retry.

Verify the old migration state and capture the baseline while only TypeDB is running:

```bash
rehearsal_old compose run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" full-backup python /ops/snapshot.py \
    --journal /backup-journal/journal.sqlite \
    > "$RELEASE/evidence/rehearsal-before.json"

rehearsal_old compose run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" \
    -v "$RELEASE/evidence:/evidence:ro" \
    full-backup python /ops/schema-ops.py verify /evidence/rehearsal-before.json
```

This verifies the old chain with old bindings. It does not apply the new graph schema or bootstrap the application.

## Phase 7. Rehearse the candidate migrations and application

### 7.1 Plan, apply, verify and compare before starting writers

```bash
rehearsal_new compose run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" \
    -v "$RELEASE/evidence:/evidence:ro" \
    full-backup python /ops/schema-ops.py plan /evidence/rehearsal-before.json
```

`migration plan` is an **offline ordering of the committed chain**, not an online list of pending production steps. The previous old-image verification establishes the old schema/history state; the new plan establishes what will be applied.

Review all domain plans. Expect `0001_initial` followed by `0002`, `0003`, `0004` as listed earlier. Unexpected migrations, checksum drift or server-version admission errors are stop conditions.

After reviewing the plans:

```bash
rehearsal_new compose run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" \
    -v "$RELEASE/evidence:/evidence:ro" \
    full-backup python /ops/schema-ops.py apply /evidence/rehearsal-before.json

rehearsal_new compose run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" \
    -v "$RELEASE/evidence:/evidence:ro" \
    full-backup python /ops/schema-ops.py verify /evidence/rehearsal-before.json

rehearsal_new compose run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" full-backup python /ops/snapshot.py \
    --journal /backup-journal/journal.sqlite \
    > "$RELEASE/evidence/rehearsal-after.json"

python3 "$RELEASE/ops/compare.py" \
    "$RELEASE/evidence/rehearsal-before.json" \
    "$RELEASE/evidence/rehearsal-after.json"
```

The comparison must preserve the database inventory, registry records, knowledgebase/domain mapping, graph values, wiki hashes and stream checkpoints. New schema types alone are not an excuse for data differences.

The apply helper deliberately does not pass `--approve`. If the CLI requires destructive approval, stop and have Robert review the exact compound migration identity and operation. Do not approve every migration automatically. Do not change the committed `0001` history or reduce its safety policy.

Prove idempotence with a **new one-off process**, not an in-process call hidden by the helper's success cache:

```bash
rehearsal_new compose run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" \
    -v "$RELEASE/evidence:/evidence:ro" \
    full-backup python /ops/schema-ops.py apply /evidence/rehearsal-after.json

rehearsal_new compose run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" full-backup python /ops/snapshot.py \
    --journal /backup-journal/journal.sqlite \
    > "$RELEASE/evidence/rehearsal-reapply.json"

python3 "$RELEASE/ops/compare.py" \
    "$RELEASE/evidence/rehearsal-after.json" \
    "$RELEASE/evidence/rehearsal-reapply.json"
```

Do not start the new backend until these checks pass. Its new retention worker is an application writer.

### 7.2 Build a rehearsal frontend with isolated browser endpoints

The production frontend image has public production URLs compiled into its JavaScript. Opening that image on a different port would **not** isolate its API/WebSocket traffic.

Build a separate frontend tag from the same source with localhost rehearsal URLs:

```bash
rehearsal_new compose build frontend
rehearsal_new compose up -d --wait backend hocuspocus frontend
python3 "$RELEASE/ops/api-smoke.py" http://127.0.0.1:18000
```

The backend and collaboration images are the exact candidate production images. The rehearsal frontend differs only in its build-time endpoint configuration and has its own recorded tag.

From your laptop, open the four local forwards:

```bash
ssh -N \
    -L 127.0.0.1:15173:127.0.0.1:15173 \
    -L 127.0.0.1:18000:127.0.0.1:18000 \
    -L 127.0.0.1:11234:127.0.0.1:11234 \
    -L 127.0.0.1:11235:127.0.0.1:11235 \
    rholwerda@145.38.207.13
```

Open <http://localhost:15173/>. Use a separate browser profile and verify in the browser's Network panel that requests go only to these localhost endpoints, never the public production API or collaboration domains.

Check, using restored data:

- Existing administrator sign-in and ordinary-member sign-in.
- All expected knowledgebases and team-based access restrictions.
- Representative music, culinary and demand content for every domain actually present.
- Graph labels, attributes, arrows and positions.
- Existing wiki headings, formatting, links and images.
- Two simultaneous clients receiving graph and wiki edits.
- Graph undo/redo and wiki undo/redo.
- Changes feed updates and contributor attribution.
- Copy/paste, layout tools and reload persistence.
- Old-format journal recovery followed by a new accepted edit and a fresh reload.

Changes in this isolated restored stack are allowed for verification. Do not use a production browser tab for the rehearsal. Do not trigger invitations/password-reset mail; rehearsal mail is console-only and its logs can contain tokens.

Record which accounts/knowledgebases were checked without recording passwords or tokens. The preserved-data comparison was intentionally performed **before** these test edits; do not expect byte-identical data after deliberate edits.

Keep the rehearsal until the cutover is accepted. Do not automatically delete failed evidence or its volumes.

**Approval gate:** Robert accepts the rehearsal, migration plans, test evidence, selected images and rollback/data-loss policy.

## Phase 8. Prepare the production maintenance window

Notify users of the window. Ask them to wait for saved/durable status, finish edits and close active tabs. Offline edits that have never reached the server are not captured by a server backup. Do not promise otherwise.

Tell users to reload after release: old frontend clients do not speak the candidate's graph/activity capture protocol. Both frontend and collaboration Lexical dependencies move from 0.45.0 to 0.46.0; do not roll the packages out separately.

Record whether a backup timer exists and whether it was active:

```bash
systemctl list-timers --all kennisbaas-full-backup.timer \
    > "$RELEASE/evidence/timer-before.txt"
if systemctl cat kennisbaas-full-backup.timer >/dev/null 2>&1; then
    systemctl stop kennisbaas-full-backup.timer
fi
if systemctl is-active --quiet kennisbaas-full-backup.service; then
    echo 'A backup service is active. Wait for it to finish before continuing.'
    false
fi
```

No timer had been enabled during the earlier setup, but check again. Do not stop an unknown live one-off or release someone else's fence to get past a lock.

### 8.1 Take a fresh old-release paired backup

The old uploader uses `.part`; use its still-working **local** backup destination. Do not point the old uploader at SURF.

```bash
old_job backup | tee "$RELEASE/evidence/pre-cutover-backup.log"
```

Use a Bash shell with `set -o pipefail` for this command so `tee` cannot hide a failed backup. Select the exact name from the successful log, not `latest` at a later time:

```bash
FRESH_NAME=$(python3 - "$RELEASE/evidence/pre-cutover-backup.log" <<'PY'
import re, sys
from pathlib import Path
names = re.findall(r'^full backup: verified (kennisbaas-full-\d{8}T\d{6}Z-[0-9a-f]{32}\.tar\.gz)$',
                   Path(sys.argv[1]).read_text(), re.M)
assert len(names) == 1
print(names[0])
PY
)
FRESH_ARCHIVE="/home/rholwerda/kennisbaas-backups/$FRESH_NAME"
test -f "$FRESH_ARCHIVE"
sha256sum "$FRESH_ARCHIVE" > "$RELEASE/evidence/pre-cutover-backup.sha256"
declare -p FRESH_NAME FRESH_ARCHIVE >> "$RELEASE/ops/session.vars"
```

If the captured old configuration no longer uses the local destination, stop and reconcile that change. Do not use the old `.part` uploader against SURF or overwrite the existing old source in place.

This native archive is a fresh recovery point. A later authoritative cold snapshot will cover any accepted edits between this backup and final writer shutdown.

### 8.2 Acquire the deployment lock for the entire cutover

```bash
exec 9<> "$LOCK"
flock -n 9
```

Keep this root shell open through Phase 11. Do not call `candidate`, `old_job` or `/etc/kennisbaas/job` while FD 9 owns the lock: those wrappers correctly attempt another lock and would refuse.

Use the following helpers only inside this already-locked shell. They retain the runner's explicit file selection and environment sanitization without acquiring a nested lock:

```bash
old_locked() {
    python3 "$RELEASE/ops/locked-compose.py" \
        "$OLD_RELEASE/source/scripts/full-backup" "$PROJECT" \
        "$RELEASE/rollback/previous.full-backup.env" \
        "$RELEASE/rollback/previous.compose.production.yml" "$@"
}
new_locked() {
    python3 "$RELEASE/ops/locked-compose.py" \
        "$RELEASE/source/scripts/full-backup" "$PROJECT" \
        "$RELEASE/.env" "$RELEASE/compose.production.yml" "$@"
}
```

### 8.3 Put only the application domains into maintenance

```bash
cat > "$RELEASE/Caddyfile.maintenance" <<'CADDY'
import /etc/caddy/conf.d/*.conf

kennisbaas.demopreview.nl {
    header Retry-After 300
    respond "Kennisbaas maintenance. Please retry later." 503
}
api.kennisbaas.demopreview.nl {
    @internal path /internal /internal/* /api/internal /api/internal/*
    respond @internal 404
    header Retry-After 300
    respond "Kennisbaas maintenance. Please retry later." 503
}
collab.kennisbaas.demopreview.nl {
    header Retry-After 300
    respond "Kennisbaas maintenance. Please retry later." 503
}
collab-status.kennisbaas.demopreview.nl {
    @public path /health /startup-status/*
    handle @public {
        header Retry-After 300
        respond "Kennisbaas maintenance. Please retry later." 503
    }
    handle {
        respond 404
    }
}
CADDY
caddy validate --config "$RELEASE/Caddyfile.maintenance" --adapter caddyfile
install -m 0644 "$RELEASE/Caddyfile.maintenance" /etc/caddy/Caddyfile
caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile

test "$(curl -sS -o /dev/null -w '%{http_code}' https://kennisbaas.demopreview.nl/)" = 503
test "$(curl -sS -o /dev/null -w '%{http_code}' https://api.kennisbaas.demopreview.nl/internal)" = 404
```

Caddy maintenance blocks new public requests. It is not, by itself, proof that all existing WebSockets or in-flight requests have drained.

### 8.4 Fence collaboration, drain accepted edits and stop writers

```bash
CUTOVER_OWNER=$(python3 -c 'from uuid import uuid4; print(uuid4())')
printf '%s\n' "$CUTOVER_OWNER" > "$RELEASE/evidence/cutover-owner"

docker exec kennisbaas-standalone-backend-1 /app/.venv/bin/python -c '
import sys
from app.backup.full_backup import control
control("acquire", sys.argv[1], 90)
control("check", sys.argv[1], 90)
print("Owned collaboration fence drained and checked.")
' "$CUTOVER_OWNER"

old_locked stop -t 10 frontend
old_locked stop -t 120 hocuspocus
old_locked stop -t 60 backend
```

Hocuspocus is stopped before the backend so accepted deltas can finish projection. A failed acquire response does not prove no fence was granted: retain the owner ID and investigate. Never release another owner's UUID.

Check for forced termination/OOM and surviving writer containers. A timeout, forced kill or unexpected replica is a stop condition, not permission to migrate.

```bash
docker inspect --format '{{.Name}} {{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}}' \
    kennisbaas-standalone-backend-1 kennisbaas-standalone-hocuspocus-1 \
    > "$RELEASE/evidence/stopped-writers.txt"
cat "$RELEASE/evidence/stopped-writers.txt"
```

## Phase 9. Capture the final baseline and cold rollback snapshot

With writers stopped, capture the final pre-migration inventory and verify the old migration state:

```bash
old_locked run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" full-backup python /ops/snapshot.py \
    --journal /backup-journal/journal.sqlite \
    > "$RELEASE/evidence/production-before.json"

old_locked run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" \
    -v "$RELEASE/evidence:/evidence:ro" \
    full-backup python /ops/schema-ops.py verify /evidence/production-before.json

old_locked stop -t 120 typedb
```

Confirm TypeDB is stopped cleanly. Then archive both volume filesystems together. This snapshot, not the earlier live backup, is the authoritative rollback point for the exact final shutdown state.

```bash
docker run --rm --network none \
    --label com.docker.compose.project=kennisbaas-deployment-tools \
    --label com.docker.compose.service=cold-snapshot \
    --mount type=volume,src=demand-demand-knowledge-wiki-yk5caf_typedb-data,dst=/snapshot/typedb-data,readonly \
    --mount type=volume,src=demand-demand-knowledge-wiki-yk5caf_collaboration-journal,dst=/snapshot/collaboration-journal,readonly \
    --mount "type=bind,src=$RELEASE/rollback,dst=/output" \
    --entrypoint /bin/sh kennisbaas/backend:67eac62c3d02 -c \
    'tar --numeric-owner -C /snapshot -czf /output/pre-upgrade-volumes.tar.gz typedb-data collaboration-journal'

chmod 0600 "$RELEASE/rollback/pre-upgrade-volumes.tar.gz"
gzip -t "$RELEASE/rollback/pre-upgrade-volumes.tar.gz"
(cd "$RELEASE/rollback" && sha256sum pre-upgrade-volumes.tar.gz > pre-upgrade-volumes.tar.gz.sha256)
```

Verify the archive contains only the two intended top-level directories. Preserve the original old images and private configuration alongside its checksum. A cold snapshot is tied to this server/image/storage format; do not treat it as a portable cross-version TypeDB export.

Do not proceed if the snapshot is incomplete, writers survived, disk space ran out, or the old inventory/state verification failed.

## Phase 10. Apply production migrations while traffic remains closed

Start only the selected TypeDB service, retaining the original volume name:

```bash
new_locked up -d --no-deps --wait typedb
```

This is the first production service recreation in the plan. Require the expected version `TypeDB CE 3.12.3`. If it differs from the rehearsed version, stop before applying schemas.

Use exactly the same reviewed sequence as the rehearsal:

```bash
new_locked run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" \
    -v "$RELEASE/evidence:/evidence:ro" \
    full-backup python /ops/schema-ops.py plan /evidence/production-before.json

new_locked run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" \
    -v "$RELEASE/evidence:/evidence:ro" \
    full-backup python /ops/schema-ops.py apply /evidence/production-before.json

new_locked run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" \
    -v "$RELEASE/evidence:/evidence:ro" \
    full-backup python /ops/schema-ops.py verify /evidence/production-before.json

new_locked run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" full-backup python /ops/snapshot.py \
    --journal /backup-journal/journal.sqlite \
    > "$RELEASE/evidence/production-after.json"

python3 "$RELEASE/ops/compare.py" \
    "$RELEASE/evidence/production-before.json" \
    "$RELEASE/evidence/production-after.json"
```

**Hard stop on failure.** Keep maintenance active and application writers stopped. Keep both the managed databases and their journals. Diagnose the failed migration, choose a reviewed forward fix or execute the approved rollback procedure. Do not repeatedly restart the backend hoping it will upgrade everything.

Do not reset `data_epoch`, clear the collaboration journal, change migration checksums, or seed a replacement graph to get past an error.

## Phase 11. Start matching candidate services and activate their backup job

Only after migration verification and strict preservation comparison pass:

```bash
new_locked up -d --no-deps --wait backend
new_locked up -d --no-deps --wait hocuspocus
new_locked up -d --no-deps --wait frontend

curl -fsS http://127.0.0.1:8000/health
curl -fsS http://127.0.0.1:1235/health
curl -fsS -o /dev/null http://127.0.0.1:5173/
python3 "$RELEASE/ops/api-smoke.py" http://127.0.0.1:8000
```

Do not open a production frontend in a browser while Caddy is still in maintenance and assume its API requests work: its compiled public URLs still route through Caddy. The rehearsal covered browser behavior; the public checks happen in Phase 13.

Activate all three operational files while the host lock is still held:

```bash
install -m 0600 "$RELEASE/.env" /etc/kennisbaas/full-backup.env
install -m 0600 "$RELEASE/compose.production.yml" /etc/kennisbaas/compose.production.yml

cat > "$RELEASE/ops/job" <<EOF
#!/bin/sh
set -eu
export FULL_BACKUP_COMPOSE_OVERLAY=/etc/kennisbaas/compose.production.yml
exec $RELEASE/source/scripts/full-backup kennisbaas-standalone /etc/kennisbaas/full-backup.env "\$@"
EOF
chmod 0700 "$RELEASE/ops/job"
install -m 0700 "$RELEASE/ops/job" /etc/kennisbaas/job
```

The release ID, image tags, full-backup image and job source path must all agree. The TypeDB image must come from the source Compose file; the private overlay must not reintroduce the old digest override.

Release the outer lock before using the wrapper again:

```bash
flock -u 9
exec 9>&-
```

Keep public traffic in maintenance. If any activation step failed, do not release the lock and walk away with a half-updated job; restore the previous files or complete the matching set before proceeding.

## Phase 12. Verify a real candidate backup to SURF

**Approval gate:** this uploads real production databases, account registry and collaboration journal to the configured SURF destination. Confirm the intended share/folder and access scope first. The earlier 51-byte write test did not authorize silently uploading production data.

```bash
set -o pipefail
/etc/kennisbaas/job backup | tee "$RELEASE/evidence/first-surf-backup.log"
```

Require both staging/readback and final publication verification to succeed. Keep `BACKUP_RETENTION_DAYS=0`; do not prune old or unrelated files during this first run.

The wrapper must accept the inherited external data volumes, select exactly one healthy service of each required type, reject competing writers, and use the same backend image as the running backend. Do not bypass those checks if they fail.

Select the exact successfully published archive and download/validate it with the new image:

```bash
SURF_NAME=$(python3 - "$RELEASE/evidence/first-surf-backup.log" <<'PY'
import re, sys
from pathlib import Path
names = re.findall(r'^full backup: verified (kennisbaas-full-\d{8}T\d{6}Z-[0-9a-f]{32}\.tar\.gz)$',
                   Path(sys.argv[1]).read_text(), re.M)
assert len(names) == 1
print(names[0])
PY
)

docker run --rm --network bridge \
    --label com.docker.compose.project=kennisbaas-deployment-tools \
    --label com.docker.compose.service=download-backup \
    --mount "type=bind,src=$RELEASE/ops,dst=/ops,readonly" \
    --mount "type=bind,src=$RELEASE/.env,dst=/probe.env,readonly" \
    --mount "type=bind,src=$RELEASE/evidence,dst=/output" \
    --entrypoint /app/.venv/bin/python \
    "kennisbaas/backend:$NEW_REV" /ops/download-check.py "$SURF_NAME" "$NEW_REV"

NEW_ARCHIVE="$RELEASE/evidence/$SURF_NAME"
test -f "$NEW_ARCHIVE"
sha256sum "$NEW_ARCHIVE" > "$RELEASE/evidence/first-surf-backup.sha256"
```

Before claiming this new backup is recoverable, restore it into another fresh project using the **new** application images and matching `FULL_BACKUP_RELEASE=NEW_REV`. No old-to-new migration is required for this archive.

Close the old rehearsal browser tabs. Stop only that rehearsal's application services to free its loopback ports, retaining its volumes and evidence:

```bash
RP=$(cat "$RELEASE/rehearsal/PROJECT")
rehearsal_new compose stop -t 120 frontend hocuspocus backend

RP2="kennisbaas-restorecheck-${NEW_REV:0:12}-$(date -u +%Y%m%dt%H%M%Sz)"
printf '%s\n' "$RP2" > "$RELEASE/rehearsal/POST_RELEASE_RESTORE_PROJECT"
post_restore() {
    FULL_BACKUP_COMPOSE_OVERLAY="$RELEASE/rehearsal/new.yml" \
        "$RELEASE/source/scripts/full-backup" "$RP2" "$RELEASE/rehearsal/new.env" "$@"
}

post_restore compose up -d --wait typedb
post_restore restore "$NEW_ARCHIVE"
post_restore compose run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" full-backup python /ops/snapshot.py \
    --journal /backup-journal/journal.sqlite \
    > "$RELEASE/evidence/first-surf-restored.json"
post_restore compose run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" \
    -v "$RELEASE/evidence:/evidence:ro" \
    full-backup python /ops/schema-ops.py verify /evidence/first-surf-restored.json
post_restore compose up -d --wait backend hocuspocus frontend
python3 "$RELEASE/ops/api-smoke.py" http://127.0.0.1:18000
```

Use the existing four-port SSH tunnel to check sign-in, an existing wiki, a collaborative edit in this restored stack and persistence after reload. Reusing the loopback ports is safe only because the original rehearsal application services were stopped; the projects, networks and data volumes remain different.

This plan keeps public maintenance active until that restore proof passes. Moving the restore check after public reopening is a downtime-versus-risk decision for Robert, not an automatic shortcut. Never reuse populated recovery volumes or skip archive validation to shorten the window.

If SURF backup or validation fails, keep maintenance active and diagnose it. Do not silently switch to local storage or claim the previous small write test proves backup success.

## Phase 13. Reopen traffic and verify the actual surface

**Approval gate:** Robert accepts application health, authenticated reads, preserved data and the first SURF backup result.

Acquire the project lock again, restore the known public routing file, validate and reload Caddy:

```bash
exec 9<> "$LOCK"
flock -n 9
caddy validate --config "$RELEASE/rollback/Caddyfile.before-cutover" --adapter caddyfile
install -m 0644 "$RELEASE/rollback/Caddyfile.before-cutover" /etc/caddy/Caddyfile
caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
flock -u 9
exec 9>&-

curl -fsS -o /dev/null https://kennisbaas.demopreview.nl/
curl -fsS https://api.kennisbaas.demopreview.nl/health
curl -fsS https://collab-status.kennisbaas.demopreview.nl/health
test "$(curl -sS -o /dev/null -w '%{http_code}' https://api.kennisbaas.demopreview.nl/internal)" = 404
test "$(curl -sS -o /dev/null -w '%{http_code}' https://collab-status.kennisbaas.demopreview.nl/maintenance)" = 404

python3 "$RELEASE/ops/api-smoke.py" https://api.kennisbaas.demopreview.nl
```

In a freshly reloaded browser, verify:

- Sign-in and knowledgebase/team selection.
- Existing graph and wiki content.
- Two-client collaboration over the public WebSocket endpoint.
- Changes feed, undo/redo, copy/paste and layout controls.
- Saved status after an edit and persistence after a fresh reload.
- Ordinary-user access restrictions and public/private graph behavior.

Obtain approval before making a production smoke edit. Prefer a clearly named, private, temporary knowledgebase rather than editing an existing user's document. Confirm the exact temporary target before deleting it. Record any intentionally created/deleted test data so later inventory differences are explained.

If public verification fails, return these four application domains to maintenance. Do not take unrelated Caddy hosts down. Keep the failure evidence and use the rollback decision table below.

## Phase 14. Close the release and decide backup scheduling separately

Record:

- Final application commit and source archive checksum.
- Production and rehearsal image IDs and the selected TypeDB image/version.
- Migration plans, per-database verification and preservation comparisons.
- Pre-cutover native archive and cold snapshot checksums.
- First SURF archive identity, validation and restore result.
- Public checks, browser checks and any smoke-test data cleanup.
- Maintenance start/end and any unexpected events.

Only after acceptance, move `main` forward to the tested release commit through the repository's normal release process. Confirm Dokploy automatic deployment remains disabled before pushing `main`; do not accidentally invoke an obsolete deployment path. `development` is the integration branch, not an instruction for Dokploy to deploy.

Scheduling is a separate approval. The repository's example systemd unit uses a generic project/path and must not be installed blindly. If scheduling is approved, use the active wrapper:

```ini
[Unit]
Description=Paired Kennisbaas backup to SURF
Requires=docker.service
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=root
Group=root
UMask=0077
ExecStart=/etc/kennisbaas/job backup
TimeoutStartSec=4h
```

Preserve the timer's intended timezone and schedule deliberately. Keep retention disabled until the intended SURF folder, restore proof and deletion policy have been approved. Do not delete old local archives or the previous release as part of enabling a timer.

## Rollback decision table

| Failure point | Safe response |
|---|---|
| Before production maintenance | Stop preparation. Production is untouched. |
| Maintenance active, no production schema changes | Re-establish the old matched configuration/images, release only this operation's fence if still applicable, verify old health, then restore public routing. |
| Schema migration started, failed or completed | Do not merely restart old images on the modified databases. Keep maintenance and choose a reviewed forward fix or an explicit data restore. |
| Candidate services have written new semantic journal batches | Treat old-worker replay as unsupported. Same SQLite schema version does not prove semantic compatibility. Restore a matching pre-upgrade pair if rolling back. |
| Users have edited after reopening | A pre-upgrade restore loses those accepted edits. Obtain explicit data-loss approval and preserve the candidate data for recovery before replacing anything. |
| TypeDB image/version differs unexpectedly | Stop before schema operations. Resolve the separately scoped server/image upgrade. |

### Concrete rollback using the authoritative cold snapshot

This restores the **original volume names** and original project. It is destructive to the candidate's current state. Do not run it without approval of the exact rollback point and loss of all later edits.

1. Put the four application domains back into maintenance using Phase 8's file.
2. Stop the timer, acquire FD 9, and stop frontend, Hocuspocus, backend, then TypeDB.
3. Check that no other live container can write either original volume. Include paused/restarting containers in the check.
4. Capture the failed candidate volumes into another cold archive first, using Phase 9's read-only snapshot command with output name `failed-candidate-volumes.tar.gz` rather than overwriting `pre-upgrade-volumes.tar.gz`.
5. Verify the pre-upgrade snapshot checksum.
6. Type the explicit confirmation below, then clear and restore only the two mounted data directories.

```bash
(cd "$RELEASE/rollback" && sha256sum --check pre-upgrade-volumes.tar.gz.sha256)
read -r -p 'This discards data after the pre-upgrade snapshot. Type RESTORE-PRE-UPGRADE: ' CONFIRM
test "$CONFIRM" = RESTORE-PRE-UPGRADE

docker run --rm --network none \
    --label com.docker.compose.project=kennisbaas-deployment-tools \
    --label com.docker.compose.service=cold-restore \
    --mount type=volume,src=demand-demand-knowledge-wiki-yk5caf_typedb-data,dst=/restore/typedb-data \
    --mount type=volume,src=demand-demand-knowledge-wiki-yk5caf_collaboration-journal,dst=/restore/collaboration-journal \
    --mount "type=bind,src=$RELEASE/rollback/pre-upgrade-volumes.tar.gz,dst=/input/pre-upgrade.tar.gz,readonly" \
    --entrypoint /app/.venv/bin/python kennisbaas/backend:67eac62c3d02 -c '
import pathlib, shutil, subprocess, tarfile
archive = "/input/pre-upgrade.tar.gz"
with tarfile.open(archive, "r:gz") as source:
    for member in source:
        parts = pathlib.PurePosixPath(member.name).parts
        assert parts and parts[0] in {"typedb-data", "collaboration-journal"}
        assert ".." not in parts and not member.name.startswith("/")
for root in (pathlib.Path("/restore/typedb-data"), pathlib.Path("/restore/collaboration-journal")):
    for child in root.iterdir():
        if child.is_dir() and not child.is_symlink():
            shutil.rmtree(child)
        else:
            child.unlink()
subprocess.run(["tar", "--numeric-owner", "--same-owner", "-xzf", archive, "-C", "/restore"], check=True)
'
```

This is an offline filesystem recovery of a trusted, operator-created cold archive, not the native `job restore` path. Native paired restore intentionally refuses production's inherited external targets and requires fresh project-owned volumes. Do not weaken that safety check.

Restore the old matched operational files and images while still locked:

```bash
install -m 0600 "$RELEASE/rollback/previous.full-backup.env" /etc/kennisbaas/full-backup.env
install -m 0600 "$RELEASE/rollback/previous.compose.production.yml" /etc/kennisbaas/compose.production.yml
install -m 0700 "$RELEASE/rollback/previous.job" /etc/kennisbaas/job

old_locked up -d --no-deps --wait typedb
old_locked run --rm --no-deps -T \
    -v "$RELEASE/ops:/ops:ro" full-backup python /ops/snapshot.py \
    --journal /backup-journal/journal.sqlite \
    > "$RELEASE/evidence/rollback-restored.json"
python3 "$RELEASE/ops/compare.py" \
    "$RELEASE/evidence/production-before.json" \
    "$RELEASE/evidence/rollback-restored.json"
old_locked up -d --no-deps --wait backend
old_locked up -d --no-deps --wait hocuspocus
old_locked up -d --no-deps --wait frontend
python3 "$RELEASE/ops/api-smoke.py" http://127.0.0.1:8000
```

If the rollback point cannot be verified, keep maintenance. Do not overwrite more data trying random combinations of old/new images and journal files.

After successful rollback, release FD 9, verify the old backup wrapper/configuration, and restore the prior public Caddy routing only with operator approval. Preserve the failed candidate snapshot and logs for recovering post-cutover edits. Do not automatically re-enable a timer that had been disabled for diagnosis.

## Appendix A. Operational helper files

Create these files only after `$RELEASE/ops` exists. Their Python syntax can be checked without executing them:

```bash
python3 - "$RELEASE/ops" <<'PY'
import ast, sys
from pathlib import Path
for path in Path(sys.argv[1]).glob("*.py"):
    ast.parse(path.read_text(), filename=str(path))
print("Operational helper syntax valid; no helper executed.")
PY
chmod 0700 "$RELEASE/ops/"*.py
```

### A1. `snapshot.py`

Run this in an old/new backend image through its `full-backup` service, never by importing `app.main`. It does not call `ensure_registry`, `ensure_stream`, `apply_schema` or an application startup hook. It seals a temporary SQLite copy before pair verification; `verify_pair` must not be called directly on a live WAL-mode journal.

```bash
cat > "$RELEASE/ops/snapshot.py" <<'PY'
import argparse
from contextlib import closing
from datetime import date, datetime
import hashlib
import json
from pathlib import Path
import tempfile

from app.backup.full_backup import connect_driver, server_version, snapshot_journal, typedb_checkpoints, verify_pair
from app.config import get_settings
from app.services.graph_service import GraphService
from app.services.typedb import typedb_service
from app.typebridge.generated import registry_models as R


def plain(value):
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: plain(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [plain(item) for item in value]
    if hasattr(value, "value"):
        return plain(value.value)
    if hasattr(value, "runtime_values"):
        return plain(value.runtime_values())
    raise TypeError(f"Unsupported preserved value type: {type(value).__name__}")


def canonical(value):
    if isinstance(value, dict):
        return {key: canonical(item) for key, item in sorted(value.items())}
    if isinstance(value, list):
        items = [canonical(item) for item in value]
        return sorted(items, key=lambda item: json.dumps(item, sort_keys=True, ensure_ascii=False))
    return value


def digest(value):
    body = json.dumps(canonical(plain(value)), sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(body.encode()).hexdigest()


parser = argparse.ArgumentParser()
parser.add_argument("--journal", required=True)
args = parser.parse_args()
settings = get_settings()
registry = settings.registry_database_name
classes = (R.User, R.Team, R.Knowledgebase, R.GraphSubsetValue, R.CredentialToken,
           R.Membership, R.Invitation, R.TeamKnowledgebaseAssignment,
           R.KnowledgebaseSubsetValue, R.TeamSubsetAssignment)
with closing(connect_driver()) as driver:
    names = {database.name for database in driver.databases.all()}
    checkpoints = typedb_checkpoints(driver, names, registry)
    result = {"format": "kennisbaas-deployment-snapshot/v1", "server": server_version(driver),
              "databases": sorted(names), "registry": {}, "knowledgebases": []}
    with typedb_service.open_database(registry) as db:
        with db.transaction("read") as tx:
            rows = R.Knowledgebase.manager(tx).all()
            inventory = [{"kb_id": row.kb_id.value, "slug": row.slug.value,
                          "workspace": row.schema_name.value,
                          "database": typedb_service.config.database_name(row.slug.value)} for row in rows]
            for cls in classes:
                records = [plain(row) for row in cls.manager(tx).all()]
                result["registry"][cls.__name__] = {"count": len(records), "sha256": digest(records)}
    expected = {registry, registry + "__tbv2_journal"}
    by_database = {row["database"]: row for row in checkpoints}
    for row in sorted(inventory, key=lambda item: item["database"]):
        assert row["workspace"] in {"music", "culinary", "demand"}
        expected.update((row["database"], row["database"] + "__tbv2_journal"))
        with typedb_service.open_database(row["database"]) as db:
            service = GraphService(db, row["workspace"], kb_id=row["kb_id"])
            graph = service.get_full_graph()
            wikis = {}
            for concept in graph["concepts"]:
                identity = concept["concept_uuid"]
                content = service.get_wiki_content(identity)
                wikis[identity] = None if content is None else hashlib.sha256(content.encode()).hexdigest()
        result["knowledgebases"].append({**row, "checkpoint": by_database[row["database"]],
            "concepts": len(graph["concepts"]), "arrows": len(graph["arrows"]),
            "graph_sha256": digest(graph), "wiki_sha256": digest(wikis)})
    if names != expected:
        raise RuntimeError("Database inventory includes missing or unclassified databases; review before migration")
    with tempfile.TemporaryDirectory() as temporary:
        sealed = Path(temporary) / "journal.sqlite"
        snapshot_journal(Path(args.journal), sealed, 30)
        result["journal_streams"] = verify_pair(sealed, checkpoints)
print(json.dumps(result, sort_keys=True, indent=2))
PY
```

The helper hashes all registry models, including access relations and password/token attributes, without printing their values. It hashes graph values and wiki content and records stable checkpoint identities. List ordering is normalized because TypeDB multi-valued attributes/query results are unordered; wiki bytes are hashed before normalization.

If it finds unregistered/orphan databases, classify them rather than deleting them or applying a guessed domain chain. If a serialization/API mismatch appears, stop and correct the helper against the pinned release; do not replace missing values with fabricated defaults.

### A2. `schema-ops.py`

The private manifest helper used here is part of this pinned application release. It appends an environment using credential **references**, not literal passwords, and keeps relative migration/schema paths valid.

```bash
cat > "$RELEASE/ops/schema-ops.py" <<'PY'
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import subprocess
import tempfile

from app.backup.full_backup import connect_driver, server_version
from app.config import get_settings
from app.services.schema_provisioning import WORKSPACE_ROOT, _manifest_for, apply_schema

parser = argparse.ArgumentParser()
parser.add_argument("mode", choices=("plan", "apply", "verify"))
parser.add_argument("inventory")
args = parser.parse_args()
record = json.loads(Path(args.inventory).read_text())
settings = get_settings()
assert record["server"] == "TypeDB CE 3.12.3"
with closing(connect_driver()) as driver:
    assert server_version(driver) == record["server"]
    existing = {database.name for database in driver.databases.all()}
assert existing == set(record["databases"])
targets = [(item["workspace"], item["database"]) for item in record["knowledgebases"]]
assert len({database for _, database in targets}) == len(targets)
assert all(workspace in {"music", "culinary", "demand"} for workspace, _ in targets)
assert all(not database.endswith("__tbv2_journal") for _, database in targets)
cli = str(Path(os.sys.executable).with_name("type-bridge"))
environment = {**os.environ, "TYPEDB_USERNAME": settings.typedb_username,
               "TYPEDB_PASSWORD": settings.typedb_password}
if args.mode == "plan":
    for workspace in sorted({workspace for workspace, _ in targets}):
        subprocess.run([cli, "--manifest", str(WORKSPACE_ROOT / f"typebridge-{workspace}.yaml"),
                        "migration", "plan"], cwd=WORKSPACE_ROOT, env=environment, check=True)
elif args.mode == "apply":
    for workspace, database in targets:
        apply_schema(workspace, database)
        print(f"Applied reviewed chain: {workspace} -> {database}", flush=True)
else:
    for workspace, database in [("registry", settings.registry_database_name), *targets]:
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(mode="w", prefix=".deployment-", suffix=".yaml",
                                             dir=WORKSPACE_ROOT, delete=False) as file:
                temporary = Path(file.name)
                file.write(_manifest_for(workspace, database))
            subprocess.run([cli, "--manifest", str(temporary), "migration", "verify",
                            "--environment", "runtime"], cwd=WORKSPACE_ROOT, env=environment, check=True)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)
        print(f"Verified state triad: {workspace} -> {database}", flush=True)
PY
```

Keep migration output/evidence private. Do not paste raw driver errors until reviewed for secrets. This helper never passes `--approve`, runs application startup, creates a missing target database intentionally, or changes history. Inventory assertions precede apply.

### A3. `compare.py`

```bash
cat > "$RELEASE/ops/compare.py" <<'PY'
import json
from pathlib import Path
import sys
before = json.loads(Path(sys.argv[1]).read_text())
after = json.loads(Path(sys.argv[2]).read_text())
assert before["format"] == after["format"] == "kennisbaas-deployment-snapshot/v1"
if before != after:
    changed = [key for key in sorted(set(before) | set(after)) if before.get(key) != after.get(key)]
    raise SystemExit("STOP: preserved snapshot differs in " + ", ".join(changed))
print("PASS: registry, database inventory, graph/wiki hashes and stream checkpoints preserved.")
PY
```

### A4. `locked-compose.py`

Only use this when the invoking root shell owns FD 9 on the production lock. Ordinary operations must use `candidate`, `old_job` or `/etc/kennisbaas/job` instead.

```bash
cat > "$RELEASE/ops/locked-compose.py" <<'PY'
import fcntl
import os
from pathlib import Path
import runpy
import subprocess
import sys
script, project, environment_file, overlay, *arguments = sys.argv[1:]
assert project == "kennisbaas-standalone"
expected = f"/run/lock/kennisbaas-full-backup-{project}.lock"
assert os.readlink("/proc/self/fd/9") == expected
fcntl.flock(9, fcntl.LOCK_EX | fcntl.LOCK_NB)
os.environ["FULL_BACKUP_COMPOSE_OVERLAY"] = overlay
module = runpy.run_path(script)
runner = module["Runner"](project, module["private_file"](environment_file))
runner.require_local_engine()
runner.check_oneoffs(runner.containers())
raise SystemExit(subprocess.call(runner.compose + arguments, env=runner.environment))
PY
```

Do not add an outer `flock` and then call the normal wrapper: different open file descriptions would contend. Do not bypass the project lock by pointing at a new lock directory.

### A5. `api-smoke.py`

Run interactively with a real existing administrator account. Passwords and returned tokens stay in memory. Do not supply a password in a command argument or assume the bootstrap environment password still matches an account changed later.

```bash
cat > "$RELEASE/ops/api-smoke.py" <<'PY'
import getpass
import json
import sys
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

base = sys.argv[1].rstrip("/")
def call(path, token=None, body=None):
    headers = {}
    if token:
        headers["Authorization"] = "Bearer " + token
    if body is not None:
        headers["Content-Type"] = "application/json"
    request = Request(base + path, data=None if body is None else json.dumps(body).encode(), headers=headers)
    try:
        with urlopen(request, timeout=30) as response:
            return json.load(response)
    except HTTPError as error:
        raise SystemExit(f"STOP: API request returned HTTP {error.code}; response withheld") from None

email = input("Existing administrator email: ")
password = getpass.getpass("Password: ")
login = call("/auth/login", body={"email": email, "password": password})
del password
token = login["token"]
identity = call("/auth/me", token)
assert identity["is_admin"] is True
knowledgebases = call("/registry/knowledgebases", token)
for knowledgebase in knowledgebases:
    slug = quote(knowledgebase["slug"], safe="")
    graph = call(f"/knowledgebases/{slug}/graph", token)
    if graph["concepts"]:
        concept = quote(graph["concepts"][0]["concept_uuid"], safe="")
        call(f"/knowledgebases/{slug}/concepts/{concept}/wiki", token)
print(f"PASS: existing admin sign-in, identity, {len(knowledgebases)} knowledgebases, graph and representative wiki reads; no tokens printed.")
PY
```

### A6. `surf-probe.py`

This verifies the actual new image's client from the server. It uses a unique small text object, not a fake recovery archive. Cleanup touches only the unique names generated by this process.

```bash
cat > "$RELEASE/ops/surf-probe.py" <<'PY'
import hashlib
from pathlib import Path
import tempfile
from urllib.parse import urlsplit
from uuid import uuid4
from dotenv import dotenv_values
from app.backup.webdav import WebDavClient

env = dotenv_values("/probe.env", interpolate=False)
url = urlsplit(env["RESEARCH_DRIVE_URL"])
assert url.scheme == "https" and url.hostname.endswith(".surf.nl")
folder = (env.get("RESEARCH_DRIVE_FOLDER") or "").strip("/")
name = "kennisbaas-deployment-probe-" + uuid4().hex + ".txt"
final = (folder + "/" if folder else "") + name
pending = final + ".uploading"
cleanup = {pending}
with tempfile.TemporaryDirectory() as temporary, WebDavClient(
    env["RESEARCH_DRIVE_URL"], env["RESEARCH_DRIVE_USER"], env["RESEARCH_DRIVE_PASSWORD"],
    timeout=30, retry_delay_seconds=0,
) as drive:
    root = Path(temporary)
    source = root / "probe.txt"
    source.write_bytes(b"Kennisbaas deployment transport probe. No production data.\n")
    expected = hashlib.sha256(source.read_bytes()).hexdigest()
    drive.ensure_folder(folder)
    try:
        drive.upload(source, pending)
        drive.download(pending, root / "staged")
        assert hashlib.sha256((root / "staged").read_bytes()).hexdigest() == expected
        cleanup.add(final)
        drive.move(pending, final)
        cleanup.discard(pending)
        drive.download(final, root / "published")
        assert hashlib.sha256((root / "published").read_bytes()).hexdigest() == expected
    finally:
        for remote in sorted(cleanup):
            drive.delete(remote)
print("PASS: updated-image SURF upload, staged/final readback, no-overwrite MOVE and test cleanup.")
PY
```

### A7. `download-check.py`

This downloads only the selected backup into the private evidence directory, refuses to overwrite an existing local artifact and validates the complete paired archive without contacting TypeDB.

```bash
cat > "$RELEASE/ops/download-check.py" <<'PY'
import hashlib
import json
from pathlib import Path
import sys
import tempfile
from dotenv import dotenv_values
from app.backup.full_backup import download_full_archive, read_full_archive
from app.backup.typedb_backup import BackupConfig
from app.backup.webdav import WebDavClient

name, revision = sys.argv[1:3]
output = Path("/output")
assert not (output / name).exists(), "Refusing to overwrite a recorded backup"
config = BackupConfig.from_env(dotenv_values("/probe.env", interpolate=False))
with WebDavClient(config.url, config.username, config.password) as drive:
    archive = download_full_archive(drive, config, name, output)
with tempfile.TemporaryDirectory() as temporary:
    manifest, _ = read_full_archive(archive, Path(temporary) / "unpacked")
    assert manifest["release"] == revision
    assert manifest["typedb_server"] == "TypeDB CE 3.12.3"
with archive.open("rb") as source:
    checksum = hashlib.file_digest(source, "sha256").hexdigest()
print(json.dumps({"archive": archive.name, "bytes": archive.stat().st_size,
                  "sha256": checksum, "release": manifest["release"],
                  "databases": len(manifest["databases"]),
                  "checkpoints": len(manifest["checkpoints"]),
                  "validation": "archive checksums, SQLite integrity and TypeDB/SQLite pairing passed"},
                 indent=2))
PY
```

## Appendix B. Completion checklist

- [ ] Capacity and privileged access gates passed.
- [ ] Uploader fix committed, merged into development and pushed.
- [ ] Final revision is newer than the incomplete `9a7b31f` candidate.
- [ ] Source, configuration and image identities recorded without leaking secrets.
- [ ] SURF folder explicitly accepted; actual updated client passed.
- [ ] Real old archive restored into fresh project-owned volumes with old images.
- [ ] Every registered graph database's domain chain planned/applied/verified.
- [ ] Registry, graph, wiki and checkpoint preservation comparisons passed.
- [ ] Fresh-process reapply was a no-op.
- [ ] Candidate browser/collaboration tests passed against isolated endpoints.
- [ ] Users notified; pending/offline edit limitations explained.
- [ ] Fresh native backup and final stopped-service cold snapshot retained.
- [ ] Production migrations verified before new writers started.
- [ ] New application images, release identifiers and backup wrapper agree.
- [ ] First real SURF backup validated; fresh new-release restore proof recorded.
- [ ] Public routing, sign-in, access restrictions and collaboration checked.
- [ ] Old release and rollback artifacts retained.
- [ ] Timer and retention remain off unless separately approved.

## Sources and limits of evidence

Repository contracts:

- [Schema migration runbook](../MIGRATING.md), especially explicit existing-database upgrades and populated-data verification.
- [Standalone paired backup/restore runbook](../README.md#standalone-paired-backup).
- [Host runner](../scripts/full-backup): explicit files, private settings, per-project lock, image/mount checks and external-volume restore refusal.
- [Paired archive implementation](../backend/app/backup/full_backup.py): exact release/server matching, snapshot checks, publication and restore preconditions.
- [Migration helper](../backend/app/services/schema_provisioning.py): runtime manifest, 120-second apply timeout and no automatic destructive approval.
- [Disposable proof](../scripts/prove-full-backup.mjs): separate Compose projects and backup/restore boundary coverage.

Primary external references:

- [GitHub source archives](https://docs.github.com/en/repositories/working-with-files/using-files/downloading-source-code-archives).
- [GitHub CLI API requests](https://cli.github.com/manual/gh_api).
- [Docker Compose build](https://docs.docker.com/reference/cli/docker/compose/build/).
- [Docker Compose service and volume definitions](https://docs.docker.com/reference/compose-file/services/).
- [Caddy validation/reload commands](https://caddyserver.com/docs/command-line).
- [TypeBridge migration guide](https://ds1sqe.github.io/type-bridge/guide/migrations/).

The upstream TypeBridge documentation describes newer releases too. Use the repository-pinned TypeBridge 2.2.5 CLI; its help was checked here. Do not copy newer `upgrade-profile`, `status`, `--dry-run` or JSON-output flags into this plan without verifying they exist in the installed version.

During preparation, repository refs, migration metadata/offline plans, helper APIs and unprivileged server capacity/Caddy metadata were inspected. No production backup, restore, image build, migration, configuration activation or service restart was performed to author this document. Protected current server state still needs operator revalidation. The operational scripts require the real-data rehearsal before production use; static syntax checks are not a claim that the deployment has been exercised.
