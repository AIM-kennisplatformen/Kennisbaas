from __future__ import annotations

import base64
import json
import logging
from collections.abc import Callable, Sequence
from datetime import datetime, timedelta, timezone
from threading import Event, Thread
from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

from pydantic import AwareDatetime, Field
from type_bridge.crud.formatting import format_value

from app.models.changes import ActivityValue, CapturedAction
from app.models.schemas import require_graph_schema

if TYPE_CHECKING:
    from app.services.knowledgebase import KnowledgebaseService
    from app.services.typedb import TypeDBService


logger = logging.getLogger(__name__)


RETENTION = timedelta(days=90)
MOVEMENT_WINDOW = timedelta(seconds=30)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def timestamp(value: datetime) -> str:
    return utc(value).isoformat().replace("+00:00", "Z")


class FeedCursor(ActivityValue):
    kb_id: str
    latest_content_at: AwareDatetime
    content_sequence: int = Field(ge=1, strict=True)
    group_id: UUID

    def encode(self) -> str:
        return base64.urlsafe_b64encode(self.model_dump_json().encode()).decode().rstrip("=")

    @classmethod
    def decode(cls, value: str, kb_id: str) -> FeedCursor:
        try:
            if len(value) > 2048:
                raise ValueError("Cursor is too long")
            raw = base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)
            cursor = cls.model_validate_json(raw)
            if cursor.kb_id != kb_id:
                raise ValueError("Cursor belongs to another knowledgebase")
            return cursor
        except ValueError as exc:
            raise ValueError("Invalid Changes cursor") from exc


class ChangesService:
    """Retained activity in one authorized KB, projected in the graph transaction.

    Actor snapshots are accepted only from the trusted collaboration ingestion
    boundary. Public readers never supply or override an actor.
    """

    def __init__(
        self, db: Any, schema_name: str, kb_id: str,
        *, clock: Callable[[], datetime] | None = None,
    ) -> None:
        self.db = db
        self.schema = require_graph_schema(schema_name)
        self.kb_id = kb_id
        self.clock = clock or utc_now

    def _record(self, model_cls: type[Any], values: dict[str, Any]) -> Any:
        fields = self.schema.fields(model_cls)
        wrapped = {}
        for name, value in values.items():
            spec = fields[name]
            if spec.multi_valued:
                wrapped[name] = tuple(spec.wrapper(item) for item in value)
            else:
                if isinstance(value, datetime):
                    value = utc(value).replace(tzinfo=None)
                wrapped[name] = spec.wrapper(value)
        return model_cls(**wrapped)

    def _complete_group(self, tx: Any, group: Any, revision: int) -> None:
        package = self.schema.package
        groups = package.ActivityGroup.manager(tx)
        if group.activity_visible is not None and not group.activity_visible.value:
            identity = group.activity_group_id.value
            package.ActivityContributor.manager(tx).filter(activity_group_id=identity).delete()
            groups.filter(activity_group_id=identity).delete()
            return
        fields = self.schema.fields(package.ActivityGroup)
        group.activity_status = fields["activity_status"].wrapper("completed")
        group.activity_revision = fields["activity_revision"].wrapper(revision)
        groups.update(group)

    def _end_contributor_group(self, tx: Any, action: CapturedAction, revision: int) -> None:
        rows = tx.execute(
            f"match $group isa activity_group, has activity_kb_id {format_value(self.kb_id)}, "
            "has activity_group_id $identity, has activity_content_sequence $sequence; "
            "$contributor isa activity_contributor, has activity_group_id $identity, "
            f"has activity_user_id {format_value(action.actor.user_id)}; "
            'sort $sequence desc; limit 1; fetch {"group_id": $identity};'
        )
        if not rows:
            return
        model = self.schema.package.ActivityGroup
        groups = model.manager(tx)
        group = groups.filter(activity_group_id=rows[0]["group_id"]).first()
        if group.activity_status.value != "active":
            return
        self._complete_group(tx, group, revision)

    def _end_other_position_groups(self, tx: Any, action: CapturedAction, revision: int) -> None:
        overlap = " or ".join(
            f"{{ $group has activity_target_id {format_value(change.object_id)}; }}"
            for change in action.changes if change.before != change.after
        )
        rows = tx.execute(
            f"match $group isa activity_group, has activity_kb_id {format_value(self.kb_id)}, "
            'has activity_group_id $identity, has activity_category "movement", '
            'has activity_status "active", has activity_latest_content_at $latest; '
            "$contributor isa activity_contributor, has activity_group_id $identity, "
            "has activity_user_id $user; "
            f"$user != {format_value(action.actor.user_id)}; {overlap}; "
            f"$latest > {format_value(utc(action.occurred_at - MOVEMENT_WINDOW).replace(tzinfo=None))}; "
            'fetch {"group_id": $identity};'
        )
        model = self.schema.package.ActivityGroup
        groups = model.manager(tx)
        for identity in {row["group_id"] for row in rows}:
            group = groups.filter(activity_group_id=identity).first()
            self._complete_group(tx, group, revision)

    def _continuing_movement(self, tx: Any, action: CapturedAction) -> Any | None:
        rows = tx.execute(
            f"match $group isa activity_group, has activity_kb_id {format_value(self.kb_id)}, "
            "has activity_group_id $identity, has activity_content_sequence $sequence; "
            "$contributor isa activity_contributor, has activity_group_id $identity, "
            f"has activity_user_id {format_value(action.actor.user_id)}; "
            'sort $sequence desc; limit 1; fetch {"group_id": $identity};'
        )
        if not rows:
            return None
        group = self.schema.package.ActivityGroup.manager(tx).filter(activity_group_id=rows[0]["group_id"]).first()
        if (
            group.activity_status.value != "active"
            or group.activity_category.value != "movement"
            or group.activity_command_kind.value != action.command_kind
            or {target.value for target in group.activity_target_id} != set(action.target_ids)
            or utc(action.occurred_at) >= utc(group.activity_latest_content_at.value) + MOVEMENT_WINDOW
        ):
            return None
        return group

    def _continue_movement(
        self, tx: Any, group: Any, action: CapturedAction, sequence: int, revision: int,
    ) -> None:
        details = json.loads(group.activity_details_json.value)
        changes = {change["object_id"]: change for change in details["changes"]}
        for change in action.changes:
            original = changes.get(change.object_id)
            values = change.model_dump(mode="json") if original is None else dict(original)
            values["after"] = change.after.model_dump(mode="json")
            values["displacement"] = {
                "x": change.after.x - values["before"]["x"],
                "y": change.after.y - values["before"]["y"],
            }
            changes[change.object_id] = values
        details["changes"] = list(changes.values())
        package = self.schema.package
        fields = self.schema.fields(package.ActivityGroup)
        for name, value in {
            "activity_details_json": json.dumps(details, separators=(",", ":")),
            "activity_visible": any(change["before"] != change["after"] for change in changes.values()),
            "activity_latest_content_at": utc(action.occurred_at).replace(tzinfo=None),
            "activity_content_sequence": sequence,
            "activity_revision": revision,
            "activity_expires_at": utc(action.occurred_at + RETENTION).replace(tzinfo=None),
        }.items():
            setattr(group, name, fields[name].wrapper(value))
        package.ActivityGroup.manager(tx).update(group)
        contributors = package.ActivityContributor.manager(tx)
        contributor = contributors.filter(activity_contributor_id=f"{group.activity_group_id.value}:{action.actor.user_id}").first()
        contributor.activity_latest_content_at = group.activity_latest_content_at
        contributor.activity_content_sequence = group.activity_content_sequence
        contributors.update(contributor)

    def revision(self, tx: Any) -> int:
        stream = self.schema.package.ActivityStream.manager(tx).filter(activity_kb_id=self.kb_id).first()
        return stream.activity_revision.value if stream is not None else 0

    def project(self, tx: Any, actions: Sequence[CapturedAction]) -> int:
        """Use the caller's write transaction; never acknowledge or commit here."""
        if not actions:
            return self.revision(tx)
        package = self.schema.package
        streams = package.ActivityStream.manager(tx)
        stream = streams.filter(activity_kb_id=self.kb_id).first()
        if stream is None:
            stream = self._record(package.ActivityStream, {
                "activity_kb_id": self.kb_id,
                "activity_content_sequence": 0,
                "activity_revision": 0,
                "activity_capture_ordinal": 0,
            })
            streams.insert(stream)
        source = stream.activity_capture_id.value if stream.activity_capture_id else None
        ordinal = stream.activity_capture_ordinal.value
        sequence = stream.activity_content_sequence.value
        revision = stream.activity_revision.value
        for action in actions:
            capture_id = str(action.capture_id)
            if capture_id != source:
                if action.action_ordinal != 1:
                    raise ValueError("A new activity capture source must begin at ordinal 1")
                source, ordinal = capture_id, 0
            if action.action_ordinal <= ordinal:
                continue
            if action.action_ordinal != ordinal + 1:
                raise ValueError("Activity capture ordinals must be continuous")
            ordinal = action.action_ordinal
            effective = [change for change in action.changes if change.before != change.after]
            if not effective:
                continue
            sequence += 1
            revision += 1
            if action.command_kind != "move":
                self._end_contributor_group(tx, action, revision)
                continue
            self._end_other_position_groups(tx, action, revision)
            continuing = self._continuing_movement(tx, action)
            if continuing is not None:
                self._continue_movement(tx, continuing, action, sequence, revision)
                continue
            self._end_contributor_group(tx, action, revision)
            group_id = str(uuid4())
            targets = [{
                "object_id": change.object_id, "object_kind": change.object_kind, "label": change.label,
            } for change in action.changes]
            changes = []
            for change in effective:
                values = change.model_dump(mode="json")
                values["displacement"] = {
                    "x": change.after.x - change.before.x,
                    "y": change.after.y - change.before.y,
                }
                changes.append(values)
            groups = package.ActivityGroup.manager(tx)
            groups.insert(self._record(package.ActivityGroup, {
                "activity_group_id": group_id,
                "activity_kb_id": self.kb_id,
                "activity_category": "movement",
                "activity_command_kind": action.command_kind,
                "activity_target_id": action.target_ids,
                "activity_targets_json": json.dumps(targets, separators=(",", ":")),
                "activity_details_json": json.dumps({"changes": changes}, separators=(",", ":")),
                "activity_summary": f"Moved {targets[0]['label']}" if len(targets) == 1 else f"Moved {len(targets)} concepts",
                "activity_first_content_at": action.occurred_at,
                "activity_latest_content_at": action.occurred_at,
                "activity_content_sequence": sequence,
                "activity_revision": revision,
                "activity_status": "active",
                "activity_visible": True,
                "activity_expires_at": action.occurred_at + RETENTION,
            }))
            package.ActivityContributor.manager(tx).insert(self._record(package.ActivityContributor, {
                "activity_contributor_id": f"{group_id}:{action.actor.user_id}",
                "activity_group_id": group_id,
                "activity_user_id": action.actor.user_id,
                "activity_name": action.actor.name,
                "activity_avatar_initials": action.actor.avatar.initials,
                "activity_avatar_color": action.actor.avatar.color,
                "activity_first_content_at": action.occurred_at,
                "activity_latest_content_at": action.occurred_at,
                "activity_content_sequence": sequence,
            }))
        fields = self.schema.fields(package.ActivityStream)
        for name, value in {
            "activity_capture_id": source,
            "activity_capture_ordinal": ordinal,
            "activity_content_sequence": sequence,
            "activity_revision": revision,
        }.items():
            setattr(stream, name, fields[name].wrapper(value))
        streams.update(stream)
        return revision

    def _purge_expired_batch(self, cutoff: datetime, batch_size: int) -> tuple[int, int]:
        # The sweep holds the same KB lock as graph projection and maintenance.
        # Bound both group and contributor deletions; a large contributor set
        # can drain over several transactions while its already-expired row is hidden.
        with self.db.transaction("write") as tx:
            rows = tx.execute(
                f"match $group isa activity_group, has activity_kb_id {format_value(self.kb_id)}, "
                "has activity_group_id $identity, has activity_expires_at $expiry; "
                f"$expiry <= {format_value(utc(cutoff).replace(tzinfo=None))}; "
                f'sort $identity asc; limit {batch_size}; fetch {{"group_id": $identity}};'
            )
            groups = self.schema.package.ActivityGroup.manager(tx)
            contributors = self.schema.package.ActivityContributor.manager(tx)
            removed_groups = removed_contributors = 0
            for row in rows:
                remaining = batch_size - removed_contributors
                if remaining == 0:
                    break
                identity = row["group_id"]
                contributor_rows = tx.execute(
                    "match $contributor isa activity_contributor, "
                    f"has activity_group_id {format_value(identity)}, has activity_contributor_id $identity; "
                    f'limit {remaining}; fetch {{"contributor_id": $identity}};'
                )
                for contributor in contributor_rows:
                    removed_contributors += contributors.filter(
                        activity_contributor_id=contributor["contributor_id"],
                    ).delete()
                if contributors.filter(activity_group_id=identity).first() is None:
                    # Non-independent owned details expire with their group.
                    removed_groups += groups.filter(activity_group_id=identity).delete()
            if removed_groups or removed_contributors:
                streams = self.schema.package.ActivityStream.manager(tx)
                stream = streams.filter(activity_kb_id=self.kb_id).first()
                if stream is None:
                    raise ValueError("Retained activity is missing its KB ordering metadata")
                revision = self.schema.fields(self.schema.package.ActivityStream)["activity_revision"]
                stream.activity_revision = revision.wrapper(stream.activity_revision.value + 1)
                streams.update(stream)
        return removed_groups, removed_contributors

    def read(self, *, limit: int = 50, cursor: str | None = None) -> dict[str, Any]:
        if not 1 <= limit <= 100:
            raise ValueError("Changes page size must be between 1 and 100")
        after = FeedCursor.decode(cursor, self.kb_id) if cursor is not None else None
        now = utc(self.clock())
        with self.db.transaction("read") as tx:
            stream = self.schema.package.ActivityStream.manager(tx).filter(activity_kb_id=self.kb_id).first()
            revision = stream.activity_revision.value if stream is not None else 0
            condition = ""
            if after is not None:
                time = format_value(utc(after.latest_content_at).replace(tzinfo=None))
                sequence = after.content_sequence
                identity = format_value(str(after.group_id))
                condition = (
                    f"{{ $latest < {time}; }} or "
                    f"{{ $latest == {time}; $sequence < {sequence}; }} or "
                    f"{{ $latest == {time}; $sequence == {sequence}; $identity < {identity}; }};"
                )
            rows = tx.execute(
                f"match $group isa activity_group, has activity_kb_id {format_value(self.kb_id)}, "
                "has activity_group_id $identity, has activity_latest_content_at $latest, "
                "has activity_content_sequence $sequence, has activity_expires_at $expiry; "
                "not { $group has activity_visible false; }; "
                f"$expiry > {format_value(now.replace(tzinfo=None))}; {condition} "
                f"sort $latest desc, $sequence desc, $identity desc; limit {limit + 1}; "
                'fetch {"group_id": $identity};'
            )
            items = []
            groups = self.schema.package.ActivityGroup.manager(tx)
            for row in rows[:limit]:
                group = groups.filter(activity_group_id=row["group_id"]).first()
                items.append(self._entry(tx, group, now))
            next_cursor = None
            if len(rows) > limit:
                last = items[-1]
                next_cursor = FeedCursor(
                    kb_id=self.kb_id,
                    latest_content_at=last["latest_content_at"],
                    content_sequence=last["content_sequence"], group_id=last["group_id"],
                ).encode()
            return {"kb_id": self.kb_id, "revision": revision, "items": items, "next_cursor": next_cursor}

    def read_entries(self, group_ids: Sequence[str]) -> dict[str, Any]:
        if not 1 <= len(group_ids) <= 100:
            raise ValueError("Changes refresh requires between 1 and 100 group identities")
        identities = list(dict.fromkeys(str(UUID(identity)) for identity in group_ids))
        requested = " or ".join(
            f"{{ $group has activity_group_id {format_value(identity)}; }}" for identity in identities
        )
        now = utc(self.clock())
        with self.db.transaction("read") as tx:
            stream = self.schema.package.ActivityStream.manager(tx).filter(activity_kb_id=self.kb_id).first()
            revision = stream.activity_revision.value if stream is not None else 0
            rows = tx.execute(
                f"match $group isa activity_group, has activity_kb_id {format_value(self.kb_id)}, "
                "has activity_group_id $identity, has activity_expires_at $expiry; "
                "not { $group has activity_visible false; }; "
                f"$expiry > {format_value(now.replace(tzinfo=None))}; {requested}; "
                f'limit {len(identities)}; fetch {{"group_id": $identity}};'
            )
            found = {row["group_id"] for row in rows}
            groups = self.schema.package.ActivityGroup.manager(tx)
            items = [
                self._entry(tx, groups.filter(activity_group_id=identity).first(), now)
                for identity in identities if identity in found
            ]
            return {
                "kb_id": self.kb_id, "revision": revision, "items": items,
                "missing_ids": [identity for identity in identities if identity not in found],
            }

    def _entry(self, tx: Any, group: Any, now: datetime) -> dict[str, Any]:
        group_id = group.activity_group_id.value
        contributors = self.schema.package.ActivityContributor.manager(tx).filter(activity_group_id=group_id).all()
        status = group.activity_status.value
        # Deadline completion is presentation, not an interruption fence: a
        # qualifying action may have been captured before this read arrived.
        if (
            status == "active" and group.activity_category.value == "movement"
            and now >= utc(group.activity_latest_content_at.value) + MOVEMENT_WINDOW
        ):
            status = "completed"
        return {
            "group_id": group_id,
            "kb_id": group.activity_kb_id.value,
            "category": group.activity_category.value,
            "command_kind": group.activity_command_kind.value,
            "targets": json.loads(group.activity_targets_json.value),
            "contributors": [{
                "user_id": contributor.activity_user_id.value,
                "name": contributor.activity_name.value,
                "avatar": {
                    "initials": contributor.activity_avatar_initials.value,
                    "color": contributor.activity_avatar_color.value,
                },
                "first_content_at": timestamp(contributor.activity_first_content_at.value),
                "latest_content_at": timestamp(contributor.activity_latest_content_at.value),
                "last_content_sequence": contributor.activity_content_sequence.value,
            } for contributor in contributors],
            "summary": group.activity_summary.value,
            "details": json.loads(group.activity_details_json.value),
            "first_content_at": timestamp(group.activity_first_content_at.value),
            "latest_content_at": timestamp(group.activity_latest_content_at.value),
            "content_sequence": group.activity_content_sequence.value,
            "revision": group.activity_revision.value,
            "status": status,
            "expires_at": timestamp(group.activity_expires_at.value),
        }


def sweep_expired(
    *, knowledgebases: KnowledgebaseService, typedb: TypeDBService,
    clock: Callable[[], datetime] | None = None, batch_size: int = 100,
    stop_event: Event | None = None,
) -> dict[str, Any]:
    """Sweep every registered KB, without loading or consulting collaborative rooms."""
    # Imported at execution time because GraphService projects through this module.
    from app.services.graph_service import graph_stream_lock

    if not 1 <= batch_size <= 1000:
        raise ValueError("Retention batch size must be between 1 and 1000")
    cutoff = utc((clock or utc_now)())
    result: dict[str, Any] = {"removed_groups": 0, "removed_contributors": 0, "failures": []}
    for kb in knowledgebases.list_kbs():
        if stop_event is not None and stop_event.is_set():
            break
        try:
            while stop_event is None or not stop_event.is_set():
                # Release between bounded transactions so edits and destructive
                # maintenance cannot be starved by an inactive KB's long backlog.
                with graph_stream_lock(kb.kb_id):
                    name = typedb.config.database_name(kb.slug)
                    if not typedb.database_exists(name):
                        break
                    with typedb.open_database(name) as db:
                        service = ChangesService(db, kb.schema_name, kb.kb_id, clock=clock)
                        groups, contributors = service._purge_expired_batch(cutoff, batch_size)
                result["removed_groups"] += groups
                result["removed_contributors"] += contributors
                if groups == 0 and contributors == 0:
                    break
        except Exception as exc:
            logger.exception("Changes retention failed for knowledgebase %s (%s)", kb.kb_id, kb.slug)
            result["failures"].append({"kb_id": kb.kb_id, "slug": kb.slug, "error": str(exc)})
    return result


class ChangesRetentionWorker:
    """Own one synchronous startup/periodic sweep thread through backend shutdown."""

    def __init__(
        self, *, knowledgebases: KnowledgebaseService, typedb: TypeDBService,
        interval_seconds: float = 300, clock: Callable[[], datetime] | None = None,
    ) -> None:
        if interval_seconds <= 0:
            raise ValueError("Retention sweep interval must be positive")
        self.knowledgebases = knowledgebases
        self.typedb = typedb
        self.interval_seconds = interval_seconds
        self.clock = clock
        self._stop = Event()
        self._thread = Thread(target=self._run, name="changes-retention", daemon=False)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._thread.join()

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                sweep_expired(
                    knowledgebases=self.knowledgebases, typedb=self.typedb,
                    clock=self.clock, stop_event=self._stop,
                )
            except Exception:
                logger.exception("Changes retention could not enumerate registered knowledgebases")
            if self._stop.wait(self.interval_seconds):
                break
