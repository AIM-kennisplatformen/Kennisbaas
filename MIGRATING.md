# Changing the database schema

This guide covers schema changes for the registry and knowledgebase databases.
The backend uses [TypeBridge V2 migrations](https://ds1sqe.github.io/type-bridge/guide/migrations/)
with Split-YAML schema sources. Generated Python packages are projections of
those sources, not the place to author schema changes.

**Deployment caveat:** the backend does not sweep every existing knowledgebase
database for pending migrations. Deploying a new image and restarting it is not
a complete schema-upgrade procedure. See [Applying migrations](#applying-migrations).

## Choose the workspace

All paths below are relative to `backend/app/typebridge/`.

| Change | Schema sources | Affected databases |
| --- | --- | --- |
| Users, teams, memberships, knowledgebases | `schema/registry/` | Shared registry |
| Music types or attributes | `schema/graph/music/` | Every music knowledgebase |
| Culinary types or attributes | `schema/graph/culinary/` | Every culinary knowledgebase |
| Demand types or attributes | `schema/graph/demand/` | Every demand knowledgebase |
| Shared concepts, arrows, or graph checkpoints | `schema/graph/common/` | Every graph knowledgebase |

Each workspace has a `typebridge-<workspace>.yaml` manifest, a generated package
under `generated/`, and a migration chain under `migrations/<workspace>/v2/`.
A shared graph change needs a migration and regenerated bindings for each of
`music`, `culinary`, and `demand`.

## Author a schema change

1. Install the locked backend dependencies from the repository root:

   ```bash
   cd backend
   uv sync --frozen --dev
   cd ..
   ```

   Use the versions pinned in `backend/pyproject.toml`, `backend/uv.lock`, and
   `docker-compose.yml`. Connected migration commands currently require TypeDB
   3.12.3. Keep TypeBridge and TypeBridge Core pinned together.

2. Edit the relevant schema YAML. Define new attributes and declare which types
   own them. For example, to give musicians an optional website, add
   `website: {value: string}` to `attributes` and
   `website: {card: {min: 0, max: 1}}` under `entities.musician.owns` in
   `schema/graph/music/music.yaml`. Preserve the existing entries.

   An optional attribute lets existing records remain valid without a backfill.
   A required attribute, narrower constraint, rename, or value-type change needs
   an explicit plan for existing data. See [Data-changing migrations](#data-changing-migrations).

3. Validate, create the next migration, regenerate bindings, and inspect the plan.
   This example is for the music workspace, starting from the repository root:

   ```bash
   cd backend/app/typebridge
   ../../.venv/bin/type-bridge --manifest typebridge-music.yaml schema check
   ../../.venv/bin/type-bridge --manifest typebridge-music.yaml migration make --name add-musician-website
   ../../.venv/bin/type-bridge --manifest typebridge-music.yaml schema generate
   ../../.venv/bin/type-bridge --manifest typebridge-music.yaml migration plan
   ```

   These commands are offline. They do not change a running database. Generate
   bindings after authoring the migration so their embedded history is current.
   A second generation without source changes should leave the package unchanged,
   including its embedded migration history.
   Review the new `.tbmigration.json` manifest and its referenced TypeQL resources
   under `migrations/music/v2/`, including the safety classification, operations,
   and dependencies. Unexpected removals or constraint changes must be resolved
   before application.

4. Update application behavior and metadata. For graph fields and types,
   [`backend/app/models/schemas.py`](backend/app/models/schemas.py) holds form
   ordering, labels, icons, options, and templates. Update the relevant
   `attribute_order` when adding or removing domain attributes. The backend
   checks that this metadata matches the generated package. Update affected
   consumers, seed data, and behavior tests as needed.

5. Commit the schema YAML, new migration files, regenerated package, and related
   application/test changes together. Schema and migration PRs require Robert
   Holwerda's human review under the repository's review rules.

Treat applied migration history as immutable. Correct it with a new migration;
editing an applied migration causes checksum drift. Edit schema sources rather
than generated Python models or generated migration resources.

## Verify before release

Exercise both paths against disposable databases on the pinned TypeDB server:

- **Fresh database:** replay the entire committed chain, run `migration verify`,
  and exercise the changed application behavior.
- **Populated database:** start with the previous schema and representative
  records, apply the new migration, run `migration verify`, and check preserved
  values, relationships, and any backfilled data. Reapply to confirm a no-op.

A passing fresh-database test does not prove an upgrade preserves existing data.
The committed workspace manifests intentionally omit environments. Connected CLI
commands need a temporary manifest in the workspace directory with the target
environment added. The backend helper described below creates one for apply;
for direct CLI verification, use the environment format in the
[TypeBridge migration guide](https://ds1sqe.github.io/type-bridge/guide/migrations/).
Keep credentials out of committed manifests and remove temporary manifests afterward.

For a production-stack storage smoke check, run the existing named scenario from
`my-react-flow-app/`:

```bash
npm run test:e2e -- -- e2e/features/graph-typedb-storage.feature -g "Backend stores structured concepts in TypeDB" --project=chromium --no-deps
```

This checks music storage, not every domain or every possible migration. Add or
select coverage for the actual change. Follow [AGENTS.md](AGENTS.md#full-stack--e2e-tests)
for test-run ownership and [the E2E guide](my-react-flow-app/e2e/README.md) for stack options.

## Applying migrations

### What the application does automatically

- The registry services apply the registry chain during startup or lazy initialization.
- Knowledgebase provisioning applies the workspace chain when creating a database.
- Ordinary graph access only calls the migration helper when the backing database
  is missing. It does not upgrade an existing graph database on every access.
- The helper caches successful workspace/database pairs within its process.
- Failed migration attempts, including CLI timeouts, are not cached as successful.
  Temporary manifests are removed on failure. The helper does not retry
  automatically; a later explicit attempt can run again after the cause is resolved.

The implementation is in
[`schema_provisioning.py`](backend/app/services/schema_provisioning.py),
[`knowledgebase.py`](backend/app/services/knowledgebase.py), and
[`graph_v2.py`](backend/app/routers/graph_v2.py).

### Upgrade existing databases explicitly

1. Inventory every affected knowledgebase, its workspace, and its backing database.
   A domain change applies to all databases of that domain, not just one example.
2. Schedule maintenance. Drain pending collaboration writes and prevent new writes
   before changing schemas. Back up each managed database together with its
   `<database>__tbv2_journal` companion. Restore or clone them as a pair too.
3. Use an image containing the reviewed migration chain and matching generated
   bindings. Do not expose it to user traffic before the database upgrade is ready.
   Remember that starting the backend can already apply pending registry migrations.
4. Apply the chain to each target database. For an additive migration, this example
   uses the backend container's connection settings and a fresh helper process.
   Run from the repository root, replacing the workspace and knowledgebase slug:

   ```bash
   docker compose exec backend python -c "
   from app.services.schema_provisioning import apply_schema
   from app.services.typedb import typedb_service

   db_name = typedb_service.config.database_name('my-knowledgebase')
   apply_schema('music', db_name)
   "
   ```

   Use the intended Compose project and configuration. For base-only deployments,
   include `-f docker-compose.yml` before `exec`. The example assumes a running
   backend container with the new code and writers already quiesced. It does not
   drain collaboration, run a backfill, or approve destructive operations.
   For the standalone paired-backup deployment, replace `docker compose`
   with `scripts/compose PROJECT`, setting `ENV_FILE` if the environment file
   differs from `/srv/kennisbaas/.env`. This selects the production files and overlay without locking
   operations. Stop any backup timer and wait for an active backup to finish
   before upgrading; keep the timer off until verification is complete. See the
   [standalone runbook](README.md#standalone-paired-backup).
5. Run `migration verify --environment <name>` with a temporary environment manifest
   for every target, then check the changed behavior and preserved application data.
6. Restart backend and collaboration services with matching code, reconnect clients,
   and reopen traffic only after the checks pass.

Migration application uses the journal to track completed steps. Keep both the
managed database and its journal intact when diagnosing a failure. Do not delete
volumes or journals to make a production migration pass. If recovery is needed,
review the failure and use a tested forward fix, supported rollback, or paired
backup restore. A rollback is not a promise that deleted data can be recovered.

## Data-changing migrations

Use separate expand, backfill, and contract steps when existing data must move:

1. Add the new structure while retaining the old structure.
2. Run a reviewed data job against bindings generated for that intermediate schema.
   Coordinate application readers and writers so they remain compatible during the transition.
3. Verify that the new data is complete and correct in every affected database.
4. Remove the old structure in a later, separately reviewed migration.

A schema diff does not infer the intended data conversion. Keep application data
jobs separate from schema migration authority; do not embed Python model declarations
or callbacks into the canonical migration history.

All current manifests use `destructive: require-approval`. The backend helper does
not pass `--approve`, so it cannot apply a migration that requires destructive
approval. Use a reviewed temporary environment manifest and the CLI, approving the
exact compound identity printed by the plan, for example
`--approve music/0003_remove-old-field`. Approval authorizes the operation; it does  
not replace a backfill or a backup. See the upstream  
[apply, verify, and rollback instructions](https://ds1sqe.github.io/type-bridge/guide/migrations/).
