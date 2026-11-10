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
from ._models import ActiveYears as ActiveYears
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
from ._models import Awards as Awards
from ._models import BestFor as BestFor
from ._models import BirthPlace as BirthPlace
from ._models import BirthYear as BirthYear
from ._models import Category as Category
from ._models import ConceptUuid as ConceptUuid
from ._models import CoreIngredients as CoreIngredients
from ._models import Course as Course
from ._models import CreatedAt as CreatedAt
from ._models import DataEpoch as DataEpoch
from ._models import Description as Description
from ._models import Difficulty as Difficulty
from ._models import EmergedPeriod as EmergedPeriod
from ._models import EquipmentNeeded as EquipmentNeeded
from ._models import FlavorProfile as FlavorProfile
from ._models import FlippedDirection as FlippedDirection
from ._models import HallmarkDishes as HallmarkDishes
from ._models import ImageUrl as ImageUrl
from ._models import IntroducedYear as IntroducedYear
from ._models import IsUnplaced as IsUnplaced
from ._models import LabelBackward as LabelBackward
from ._models import LabelForward as LabelForward
from ._models import LabelValue as LabelValue
from ._models import Location as Location
from ._models import MainIngredients as MainIngredients
from ._models import OpenedYear as OpenedYear
from ._models import OriginContext as OriginContext
from ._models import OriginRegion as OriginRegion
from ._models import ParentCuisine as ParentCuisine
from ._models import PositionX as PositionX
from ._models import PositionY as PositionY
from ._models import PreparationTime as PreparationTime
from ._models import PriceRange as PriceRange
from ._models import SeatingCapacity as SeatingCapacity
from ._models import ServiceStyle as ServiceStyle
from ._models import ServingTemperature as ServingTemperature
from ._models import SignatureStyle as SignatureStyle
from ._models import Specialty as Specialty
from ._models import Status as Status
from ._models import StreamKbId as StreamKbId
from ._models import TypicalDuration as TypicalDuration
from ._models import UpdatedAt as UpdatedAt
from ._models import WikiContent as WikiContent
from ._models import Chef as Chef
from ._models import ChefRef as ChefRef
from ._models import Cuisine as Cuisine
from ._models import CuisineRef as CuisineRef
from ._models import Dish as Dish
from ._models import DishRef as DishRef
from ._models import Restaurant as Restaurant
from ._models import RestaurantRef as RestaurantRef
from ._models import Technique as Technique
from ._models import TechniqueRef as TechniqueRef
from ._models import UnidentifiedFlyingConcept as UnidentifiedFlyingConcept
from ._models import UnidentifiedFlyingConceptRef as UnidentifiedFlyingConceptRef
from ._models import GenericArrow as GenericArrow
from ._models import GenericArrowRef as GenericArrowRef

__all__ = (
    "ActiveYears",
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
    "Awards",
    "BestFor",
    "BirthPlace",
    "BirthYear",
    "BoundField",
    "BoundRole",
    "BoundVar",
    "Category",
    "Chef",
    "ChefRef",
    "Collected",
    "Concept",
    "ConceptRef",
    "ConceptUuid",
    "CoreIngredients",
    "Course",
    "CreatedAt",
    "CrudEvent",
    "CrudHook",
    "Cuisine",
    "CuisineRef",
    "DataEpoch",
    "Description",
    "Difficulty",
    "Dish",
    "DishRef",
    "EmergedPeriod",
    "EquipmentNeeded",
    "FieldToken",
    "FlavorProfile",
    "FlippedDirection",
    "FunctionCall",
    "FunctionInput",
    "FunctionRef",
    "GenericArrow",
    "GenericArrowRef",
    "GraphAppliedBatch",
    "GraphAppliedBatchRef",
    "GraphStream",
    "GraphStreamRef",
    "GroupedQuery",
    "HallmarkDishes",
    "HookCancelled",
    "ImageUrl",
    "IntroducedYear",
    "IsUnplaced",
    "LabelBackward",
    "LabelForward",
    "LabelValue",
    "Location",
    "MIGRATION_HISTORY_RESOURCE",
    "MainIngredients",
    "MigrationCatalog",
    "OpenedYear",
    "OriginContext",
    "OriginRegion",
    "PLAYING_FACTS",
    "PROJECTION_FINGERPRINT_JSON",
    "Page",
    "ParentCuisine",
    "PositionX",
    "PositionY",
    "Predicate",
    "PreparationTime",
    "PriceRange",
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
    "Restaurant",
    "RestaurantRef",
    "RoleToken",
    "SEMANTIC_SCHEMA_FINGERPRINT_JSON",
    "SeatingCapacity",
    "ServiceStyle",
    "ServingTemperature",
    "SignatureStyle",
    "Specialty",
    "Status",
    "StreamKbId",
    "SubtypeBoundVar",
    "Technique",
    "TechniqueRef",
    "TypicalDuration",
    "UnidentifiedFlyingConcept",
    "UnidentifiedFlyingConceptRef",
    "UpdatedAt",
    "WikiContent",
    "aggregate",
    "open_migration_catalog",
)
