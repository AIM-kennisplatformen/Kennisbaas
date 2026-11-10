from ._runtime import CrudEvent as CrudEvent
from ._runtime import CrudHook as CrudHook
from ._runtime import FieldToken as FieldToken
from ._runtime import FunctionRef as FunctionRef
from ._runtime import HookCancelled as HookCancelled
from ._runtime import ProjectedManagerComparison as ProjectedManagerComparison
from ._runtime import ProjectedModelFilter as ProjectedModelFilter
from ._runtime import ProjectedModelManager as ProjectedModelManager
from ._runtime import ProjectedModelNotFoundError as ProjectedModelNotFoundError
from ._runtime import RoleToken as RoleToken
from ._runtime import decode_archive as decode_archive
from ._runtime import decode_archive_controlled as decode_archive_controlled
from ._runtime import encode_archive as encode_archive
from ._runtime import encode_archive_controlled as encode_archive_controlled
from ._query import Aggregate as Aggregate
from ._query import BoundField as BoundField
from ._query import BoundRole as BoundRole
from ._query import BoundVar as BoundVar
from ._query import Collected as Collected
from ._query import FunctionCall as FunctionCall
from ._query import FunctionInput as FunctionInput
from ._query import GroupedQuery as GroupedQuery
from ._query import Page as Page
from ._query import Predicate as Predicate
from ._query import Query as Query
from ._query import QueryCancellation as QueryCancellation
from ._query import QueryExecutionResourceLimits as QueryExecutionResourceLimits
from ._query import QueryOrder as QueryOrder
from ._query import QuerySession as QuerySession
from ._query import RemoteGroupedQuery as RemoteGroupedQuery
from ._query import RemoteQuery as RemoteQuery
from ._query import RemoteQueryLimits as RemoteQueryLimits
from ._query import RemoteQuerySession as RemoteQuerySession
from ._query import SubtypeBoundVar as SubtypeBoundVar
from ._query import aggregate as aggregate
from pathlib import Path as _Path
from type_bridge_core import MigrationCatalog as MigrationCatalog
from type_bridge_core import open_migration_catalog as _open_migration_catalog
from ._authority import SCHEMA_AUTHORITY_BYTES as _SCHEMA_AUTHORITY_BYTES
from ._schema import PLAYING_FACTS as PLAYING_FACTS
from ._schema import PROJECTION_FINGERPRINT_JSON as PROJECTION_FINGERPRINT_JSON
from ._schema import RUNTIME_PROJECTION_JSON as RUNTIME_PROJECTION_JSON
from ._schema import SEMANTIC_SCHEMA_FINGERPRINT_JSON as SEMANTIC_SCHEMA_FINGERPRINT_JSON

MIGRATION_HISTORY_RESOURCE = "typebridge/migration-history.json"

def open_migration_catalog() -> MigrationCatalog:
    history = (_Path(__file__).parent / MIGRATION_HISTORY_RESOURCE).read_bytes()
    return _open_migration_catalog(_SCHEMA_AUTHORITY_BYTES, history)
from ._models import ActivityContributor as ActivityContributor
from ._models import ActivityContributorRef as ActivityContributorRef
from ._models import ActivityGroup as ActivityGroup
from ._models import ActivityGroupRef as ActivityGroupRef
from ._models import ActivityLabelInput as ActivityLabelInput
from ._models import ActivityLabelInputRef as ActivityLabelInputRef
from ._models import ActivityStream as ActivityStream
from ._models import ActivityStreamRef as ActivityStreamRef
from ._models import Concept as Concept
from ._models import ConceptRef as ConceptRef
from ._models import GraphAppliedBatch as GraphAppliedBatch
from ._models import GraphAppliedBatchRef as GraphAppliedBatchRef
from ._models import GraphStream as GraphStream
from ._models import GraphStreamRef as GraphStreamRef
from ._models import Arrow as Arrow
from ._models import ArrowRef as ArrowRef
from ._models import ActivityAvatarColor as ActivityAvatarColor
from ._models import ActivityAvatarInitials as ActivityAvatarInitials
from ._models import ActivityCaptureId as ActivityCaptureId
from ._models import ActivityCaptureOrdinal as ActivityCaptureOrdinal
from ._models import ActivityCategory as ActivityCategory
from ._models import ActivityCommandKind as ActivityCommandKind
from ._models import ActivityContentSequence as ActivityContentSequence
from ._models import ActivityContributorId as ActivityContributorId
from ._models import ActivityDetailsJson as ActivityDetailsJson
from ._models import ActivityExpiresAt as ActivityExpiresAt
from ._models import ActivityFirstContentAt as ActivityFirstContentAt
from ._models import ActivityGroupId as ActivityGroupId
from ._models import ActivityKbId as ActivityKbId
from ._models import ActivityLabelInputId as ActivityLabelInputId
from ._models import ActivityLabelInputStateJson as ActivityLabelInputStateJson
from ._models import ActivityLabelSupportJson as ActivityLabelSupportJson
from ._models import ActivityLatestContentAt as ActivityLatestContentAt
from ._models import ActivityName as ActivityName
from ._models import ActivityObjectKind as ActivityObjectKind
from ._models import ActivityProperty as ActivityProperty
from ._models import ActivityRevision as ActivityRevision
from ._models import ActivityRoomGeneration as ActivityRoomGeneration
from ._models import ActivityStatus as ActivityStatus
from ._models import ActivitySummary as ActivitySummary
from ._models import ActivityTargetId as ActivityTargetId
from ._models import ActivityTargetsJson as ActivityTargetsJson
from ._models import ActivityUserId as ActivityUserId
from ._models import ActivityVisible as ActivityVisible
from ._models import AppliedBatchId as AppliedBatchId
from ._models import AppliedSequence as AppliedSequence
from ._models import ArrowUuid as ArrowUuid
from ._models import Code as Code
from ._models import ConceptUuid as ConceptUuid
from ._models import CreatedAt as CreatedAt
from ._models import DataEpoch as DataEpoch
from ._models import Description as Description
from ._models import Domain as Domain
from ._models import FlippedDirection as FlippedDirection
from ._models import IsUnplaced as IsUnplaced
from ._models import LabelBackward as LabelBackward
from ._models import LabelForward as LabelForward
from ._models import LabelValue as LabelValue
from ._models import PositionX as PositionX
from ._models import PositionY as PositionY
from ._models import SolutionKind as SolutionKind
from ._models import StreamKbId as StreamKbId
from ._models import UpdatedAt as UpdatedAt
from ._models import WikiContent as WikiContent
from ._models import Problem as Problem
from ._models import ProblemRef as ProblemRef
from ._models import Solution as Solution
from ._models import SolutionRef as SolutionRef
from ._models import UnidentifiedFlyingConcept as UnidentifiedFlyingConcept
from ._models import UnidentifiedFlyingConceptRef as UnidentifiedFlyingConceptRef
from ._models import DemandArrow as DemandArrow
from ._models import DemandArrowRef as DemandArrowRef

__all__ = (
    "ActivityAvatarColor",
    "ActivityAvatarInitials",
    "ActivityCaptureId",
    "ActivityCaptureOrdinal",
    "ActivityCategory",
    "ActivityCommandKind",
    "ActivityContentSequence",
    "ActivityContributor",
    "ActivityContributorId",
    "ActivityContributorRef",
    "ActivityDetailsJson",
    "ActivityExpiresAt",
    "ActivityFirstContentAt",
    "ActivityGroup",
    "ActivityGroupId",
    "ActivityGroupRef",
    "ActivityKbId",
    "ActivityLabelInput",
    "ActivityLabelInputId",
    "ActivityLabelInputRef",
    "ActivityLabelInputStateJson",
    "ActivityLabelSupportJson",
    "ActivityLatestContentAt",
    "ActivityName",
    "ActivityObjectKind",
    "ActivityProperty",
    "ActivityRevision",
    "ActivityRoomGeneration",
    "ActivityStatus",
    "ActivityStream",
    "ActivityStreamRef",
    "ActivitySummary",
    "ActivityTargetId",
    "ActivityTargetsJson",
    "ActivityUserId",
    "ActivityVisible",
    "Aggregate",
    "AppliedBatchId",
    "AppliedSequence",
    "Arrow",
    "ArrowRef",
    "ArrowUuid",
    "BoundField",
    "BoundRole",
    "BoundVar",
    "Code",
    "Collected",
    "Concept",
    "ConceptRef",
    "ConceptUuid",
    "CreatedAt",
    "CrudEvent",
    "CrudHook",
    "DataEpoch",
    "DemandArrow",
    "DemandArrowRef",
    "Description",
    "Domain",
    "FieldToken",
    "FlippedDirection",
    "FunctionCall",
    "FunctionInput",
    "FunctionRef",
    "GraphAppliedBatch",
    "GraphAppliedBatchRef",
    "GraphStream",
    "GraphStreamRef",
    "GroupedQuery",
    "HookCancelled",
    "IsUnplaced",
    "LabelBackward",
    "LabelForward",
    "LabelValue",
    "MIGRATION_HISTORY_RESOURCE",
    "MigrationCatalog",
    "PLAYING_FACTS",
    "PROJECTION_FINGERPRINT_JSON",
    "Page",
    "PositionX",
    "PositionY",
    "Predicate",
    "Problem",
    "ProblemRef",
    "ProjectedManagerComparison",
    "ProjectedModelFilter",
    "ProjectedModelManager",
    "ProjectedModelNotFoundError",
    "Query",
    "QueryCancellation",
    "QueryExecutionResourceLimits",
    "QueryOrder",
    "QuerySession",
    "RUNTIME_PROJECTION_JSON",
    "RemoteGroupedQuery",
    "RemoteQuery",
    "RemoteQueryLimits",
    "RemoteQuerySession",
    "RoleToken",
    "SEMANTIC_SCHEMA_FINGERPRINT_JSON",
    "Solution",
    "SolutionKind",
    "SolutionRef",
    "StreamKbId",
    "SubtypeBoundVar",
    "UnidentifiedFlyingConcept",
    "UnidentifiedFlyingConceptRef",
    "UpdatedAt",
    "WikiContent",
    "aggregate",
    "open_migration_catalog",
)
