"""A knowledgebase export archive restores its schema, data and migration state (live TypeDB)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest
from typedb.driver import TransactionType

from app.backup.typedb_backup import connect_driver, run_backup
from app.backup.typedb_restore import read_archive, restore, select_databases
from app.services.schema_provisioning import apply_schema, forget_applied, journal_database_name
from app.services.typedb import typedb_service


@pytest.mark.integration
def test_restored_knowledgebase_keeps_its_migration_state(tmp_path: Path) -> None:
    # A knowledgebase restored with its __tbv2_journal must pass TypeBridge's
    # migration-state check, or the backend cannot open it again.
    name = f"test_backup_kb_{uuid.uuid4().hex}"
    driver = connect_driver()
    try:
        apply_schema("music", name)
        with driver.transaction(name, TransactionType.WRITE) as tx:
            tx.query(
                f'insert $c isa unidentified_flying_concept, has concept_uuid "{uuid.uuid4()}",'
                ' has label_value "Miles Davis", has description "", has position_x 0.0,'
                " has position_y 0.0, has created_at 2026-11-12T00:00:00,"
                " has updated_at 2026-11-12T00:00:00;"
            ).resolve()
            tx.commit()

        result = run_backup(
            [driver.databases.get(name), driver.databases.get(journal_database_name(name))],
            None,
            None,
            now=datetime.now(UTC),
            workdir=tmp_path / "work",
            output_dir=tmp_path / "out",
        )
        typedb_service.drop_database(name)

        manifest, directory = read_archive(tmp_path / "out" / result.archive_name, tmp_path / "unpacked")
        assert restore(driver.databases, select_databases(manifest, [name]), directory) == [
            name,
            journal_database_name(name),
        ]
        forget_applied(name)
        apply_schema("music", name)

        with driver.transaction(name, TransactionType.READ) as tx:
            labels = [
                row["l"]
                for row in tx.query('match $c isa concept, has label_value $l; fetch { "l": $l };')
                .resolve()
                .as_concept_documents()
            ]
        assert labels == ["Miles Davis"]
    finally:
        typedb_service.drop_database(name)
        driver.close()
