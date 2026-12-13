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
from ._models import CredentialToken as CredentialToken
from ._models import CredentialTokenRef as CredentialTokenRef
from ._models import GraphSubsetValue as GraphSubsetValue
from ._models import GraphSubsetValueRef as GraphSubsetValueRef
from ._models import Knowledgebase as Knowledgebase
from ._models import KnowledgebaseRef as KnowledgebaseRef
from ._models import PublicAddress as PublicAddress
from ._models import PublicAddressRef as PublicAddressRef
from ._models import PublicationState as PublicationState
from ._models import PublicationStateRef as PublicationStateRef
from ._models import PublishedRecord as PublishedRecord
from ._models import PublishedRecordRef as PublishedRecordRef
from ._models import PublishedSnapshot as PublishedSnapshot
from ._models import PublishedSnapshotRef as PublishedSnapshotRef
from ._models import Team as Team
from ._models import TeamRef as TeamRef
from ._models import User as User
from ._models import UserRef as UserRef
from ._models import Invitation as Invitation
from ._models import InvitationRef as InvitationRef
from ._models import KnowledgebaseSubsetValue as KnowledgebaseSubsetValue
from ._models import KnowledgebaseSubsetValueRef as KnowledgebaseSubsetValueRef
from ._models import Membership as Membership
from ._models import MembershipRef as MembershipRef
from ._models import TeamKnowledgebaseAssignment as TeamKnowledgebaseAssignment
from ._models import TeamKnowledgebaseAssignmentRef as TeamKnowledgebaseAssignmentRef
from ._models import TeamSubsetAssignment as TeamSubsetAssignment
from ._models import TeamSubsetAssignmentRef as TeamSubsetAssignmentRef
from ._models import ActiveSnapshotId as ActiveSnapshotId
from ._models import AssignmentId as AssignmentId
from ._models import AttemptErrorCode as AttemptErrorCode
from ._models import AttemptExpiresAtEpoch as AttemptExpiresAtEpoch
from ._models import AttemptGeneration as AttemptGeneration
from ._models import AttemptId as AttemptId
from ._models import AttemptMetadataVersion as AttemptMetadataVersion
from ._models import AttemptSnapshotId as AttemptSnapshotId
from ._models import AttemptStartedAtEpoch as AttemptStartedAtEpoch
from ._models import AttemptStatus as AttemptStatus
from ._models import AttemptUserId as AttemptUserId
from ._models import AttemptUserName as AttemptUserName
from ._models import ConsumedAtEpoch as ConsumedAtEpoch
from ._models import ContentDigest as ContentDigest
from ._models import CreatedAtEpoch as CreatedAtEpoch
from ._models import Digest as Digest
from ._models import Email as Email
from ._models import ExpiresAtEpoch as ExpiresAtEpoch
from ._models import FieldName as FieldName
from ._models import InvitationId as InvitationId
from ._models import InvitedByUserId as InvitedByUserId
from ._models import IsAdmin as IsAdmin
from ._models import IsOwner as IsOwner
from ._models import IsPublished as IsPublished
from ._models import IsRetired as IsRetired
from ._models import KbId as KbId
from ._models import LastPublishedAtEpoch as LastPublishedAtEpoch
from ._models import LastPublishedByName as LastPublishedByName
from ._models import LastPublishedByUserId as LastPublishedByUserId
from ._models import MembershipId as MembershipId
from ._models import MetadataVersion as MetadataVersion
from ._models import Name as Name
from ._models import PasswordHash as PasswordHash
from ._models import PublicSlug as PublicSlug
from ._models import PublicationGeneration as PublicationGeneration
from ._models import Purpose as Purpose
from ._models import RecordId as RecordId
from ._models import RecordKind as RecordKind
from ._models import RecordOrder as RecordOrder
from ._models import RecordPayload as RecordPayload
from ._models import RecordUuid as RecordUuid
from ._models import SchemaName as SchemaName
from ._models import Slug as Slug
from ._models import SnapshotId as SnapshotId
from ._models import SnapshotManifest as SnapshotManifest
from ._models import SnapshotStatus as SnapshotStatus
from ._models import Status as Status
from ._models import SubjectEmail as SubjectEmail
from ._models import SubsetLabel as SubsetLabel
from ._models import SubsetValueId as SubsetValueId
from ._models import TargetEmail as TargetEmail
from ._models import TeamId as TeamId
from ._models import TeamSubsetAssignmentId as TeamSubsetAssignmentId
from ._models import UserId as UserId

__all__ = (
    "ActiveSnapshotId",
    "Aggregate",
    "AssignmentId",
    "AttemptErrorCode",
    "AttemptExpiresAtEpoch",
    "AttemptGeneration",
    "AttemptId",
    "AttemptMetadataVersion",
    "AttemptSnapshotId",
    "AttemptStartedAtEpoch",
    "AttemptStatus",
    "AttemptUserId",
    "AttemptUserName",
    "BoundField",
    "BoundRole",
    "BoundVar",
    "Collected",
    "ConsumedAtEpoch",
    "ContentDigest",
    "CreatedAtEpoch",
    "CredentialToken",
    "CredentialTokenRef",
    "CrudEvent",
    "CrudHook",
    "Digest",
    "Email",
    "ExpiresAtEpoch",
    "FieldName",
    "FieldToken",
    "FunctionCall",
    "FunctionInput",
    "FunctionRef",
    "GraphSubsetValue",
    "GraphSubsetValueRef",
    "GroupedQuery",
    "HookCancelled",
    "Invitation",
    "InvitationId",
    "InvitationRef",
    "InvitedByUserId",
    "IsAdmin",
    "IsOwner",
    "IsPublished",
    "IsRetired",
    "KbId",
    "Knowledgebase",
    "KnowledgebaseRef",
    "KnowledgebaseSubsetValue",
    "KnowledgebaseSubsetValueRef",
    "LastPublishedAtEpoch",
    "LastPublishedByName",
    "LastPublishedByUserId",
    "MIGRATION_HISTORY_RESOURCE",
    "Membership",
    "MembershipId",
    "MembershipRef",
    "MetadataVersion",
    "MigrationCatalog",
    "Name",
    "PLAYING_FACTS",
    "PROJECTION_FINGERPRINT_JSON",
    "Page",
    "PasswordHash",
    "Predicate",
    "ProjectedManagerComparison",
    "ProjectedModelFilter",
    "ProjectedModelManager",
    "ProjectedModelNotFoundError",
    "PublicAddress",
    "PublicAddressRef",
    "PublicSlug",
    "PublicationGeneration",
    "PublicationState",
    "PublicationStateRef",
    "PublishedRecord",
    "PublishedRecordRef",
    "PublishedSnapshot",
    "PublishedSnapshotRef",
    "Purpose",
    "Query",
    "QueryCancellation",
    "QueryExecutionResourceLimits",
    "QueryOrder",
    "QuerySession",
    "RUNTIME_PROJECTION_JSON",
    "RecordId",
    "RecordKind",
    "RecordOrder",
    "RecordPayload",
    "RecordUuid",
    "RemoteGroupedQuery",
    "RemoteQuery",
    "RemoteQueryLimits",
    "RemoteQuerySession",
    "RoleToken",
    "SEMANTIC_SCHEMA_FINGERPRINT_JSON",
    "SchemaName",
    "Slug",
    "SnapshotId",
    "SnapshotManifest",
    "SnapshotStatus",
    "Status",
    "SubjectEmail",
    "SubsetLabel",
    "SubsetValueId",
    "SubtypeBoundVar",
    "TargetEmail",
    "Team",
    "TeamId",
    "TeamKnowledgebaseAssignment",
    "TeamKnowledgebaseAssignmentRef",
    "TeamRef",
    "TeamSubsetAssignment",
    "TeamSubsetAssignmentId",
    "TeamSubsetAssignmentRef",
    "User",
    "UserId",
    "UserRef",
    "aggregate",
    "open_migration_catalog",
)
