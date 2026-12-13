from ._runtime import AttributeBase as _Attribute, LongAttributeBase as _LongAttribute, EntityBase as _Entity, FieldDescriptor as _FieldDescriptor, ReferenceBase as _Reference, RelationBase as _Relation, RoleDescriptor as _RoleDescriptor
from ._query import BoundVar as _BoundVar, SubtypeBoundVar as _SubtypeBoundVar

class CredentialToken(_Entity):
    consumed_at_epoch: _FieldDescriptor[CredentialToken, ConsumedAtEpoch, ConsumedAtEpoch | None, ConsumedAtEpoch | None]
    digest: _FieldDescriptor[CredentialToken, Digest, Digest, Digest]
    expires_at_epoch: _FieldDescriptor[CredentialToken, ExpiresAtEpoch, ExpiresAtEpoch, ExpiresAtEpoch]
    purpose: _FieldDescriptor[CredentialToken, Purpose, Purpose, Purpose]
    subject_email: _FieldDescriptor[CredentialToken, SubjectEmail, SubjectEmail, SubjectEmail]
    def __init__(self, *, consumed_at_epoch: ConsumedAtEpoch | None = None, digest: Digest, expires_at_epoch: ExpiresAtEpoch, purpose: Purpose, subject_email: SubjectEmail) -> None:
        ...

class CredentialTokenRef(_Reference):
    @property
    def digest(self) -> Digest: ...
    def __init__(self, iid: str, *, digest: Digest) -> None:
        ...

class GraphSubsetValue(_Entity):
    field_name: _FieldDescriptor[GraphSubsetValue, FieldName, FieldName, FieldName]
    subset_label: _FieldDescriptor[GraphSubsetValue, SubsetLabel, SubsetLabel, SubsetLabel]
    subset_value_id: _FieldDescriptor[GraphSubsetValue, SubsetValueId, SubsetValueId, SubsetValueId]
    def __init__(self, *, field_name: FieldName, subset_label: SubsetLabel, subset_value_id: SubsetValueId) -> None:
        ...

class GraphSubsetValueRef(_Reference):
    @property
    def subset_value_id(self) -> SubsetValueId: ...
    def __init__(self, iid: str, *, subset_value_id: SubsetValueId) -> None:
        ...

class KbImportJob(_Entity):
    cleanup_state: _FieldDescriptor[KbImportJob, CleanupState, CleanupState, CleanupState]
    created_at_epoch: _FieldDescriptor[KbImportJob, CreatedAtEpoch, CreatedAtEpoch, CreatedAtEpoch]
    exclusive_fence: _FieldDescriptor[KbImportJob, ExclusiveFence, ExclusiveFence, ExclusiveFence]
    failure_code: _FieldDescriptor[KbImportJob, FailureCode, FailureCode | None, FailureCode | None]
    failure_message: _FieldDescriptor[KbImportJob, FailureMessage, FailureMessage | None, FailureMessage | None]
    field_name: _FieldDescriptor[KbImportJob, FieldName, FieldName | None, FieldName | None]
    finished_at_epoch: _FieldDescriptor[KbImportJob, FinishedAtEpoch, FinishedAtEpoch | None, FinishedAtEpoch | None]
    graph_database: _FieldDescriptor[KbImportJob, GraphDatabase, GraphDatabase | None, GraphDatabase | None]
    import_mode: _FieldDescriptor[KbImportJob, ImportMode, ImportMode, ImportMode]
    initial_batch_id: _FieldDescriptor[KbImportJob, InitialBatchId, InitialBatchId | None, InitialBatchId | None]
    job_status: _FieldDescriptor[KbImportJob, JobStatus, JobStatus, JobStatus]
    job_step: _FieldDescriptor[KbImportJob, JobStep, JobStep | None, JobStep | None]
    journal_database: _FieldDescriptor[KbImportJob, JournalDatabase, JournalDatabase | None, JournalDatabase | None]
    kb_id: _FieldDescriptor[KbImportJob, KbId, KbId, KbId]
    lease_expires_at_epoch: _FieldDescriptor[KbImportJob, LeaseExpiresAtEpoch, LeaseExpiresAtEpoch | None, LeaseExpiresAtEpoch | None]
    lease_fence: _FieldDescriptor[KbImportJob, LeaseFence, LeaseFence, LeaseFence]
    name: _FieldDescriptor[KbImportJob, Name, Name, Name]
    operation_id: _FieldDescriptor[KbImportJob, OperationId, OperationId, OperationId]
    owner_token: _FieldDescriptor[KbImportJob, OwnerToken, OwnerToken | None, OwnerToken | None]
    preview_id: _FieldDescriptor[KbImportJob, PreviewId, PreviewId, PreviewId]
    schema_artifact_ref: _FieldDescriptor[KbImportJob, SchemaArtifactRef, SchemaArtifactRef | None, SchemaArtifactRef | None]
    schema_name: _FieldDescriptor[KbImportJob, SchemaName, SchemaName, SchemaName]
    schema_revision: _FieldDescriptor[KbImportJob, SchemaRevision, SchemaRevision | None, SchemaRevision | None]
    schema_template: _FieldDescriptor[KbImportJob, SchemaTemplate, SchemaTemplate | None, SchemaTemplate | None]
    slug: _FieldDescriptor[KbImportJob, Slug, Slug | None, Slug | None]
    subset_values_json: _FieldDescriptor[KbImportJob, SubsetValuesJson, SubsetValuesJson | None, SubsetValuesJson | None]
    user_id: _FieldDescriptor[KbImportJob, UserId, UserId, UserId]
    def __init__(self, *, cleanup_state: CleanupState, created_at_epoch: CreatedAtEpoch, exclusive_fence: ExclusiveFence, failure_code: FailureCode | None = None, failure_message: FailureMessage | None = None, field_name: FieldName | None = None, finished_at_epoch: FinishedAtEpoch | None = None, graph_database: GraphDatabase | None = None, import_mode: ImportMode, initial_batch_id: InitialBatchId | None = None, job_status: JobStatus, job_step: JobStep | None = None, journal_database: JournalDatabase | None = None, kb_id: KbId, lease_expires_at_epoch: LeaseExpiresAtEpoch | None = None, lease_fence: LeaseFence, name: Name, operation_id: OperationId, owner_token: OwnerToken | None = None, preview_id: PreviewId, schema_artifact_ref: SchemaArtifactRef | None = None, schema_name: SchemaName, schema_revision: SchemaRevision | None = None, schema_template: SchemaTemplate | None = None, slug: Slug | None = None, subset_values_json: SubsetValuesJson | None = None, user_id: UserId) -> None:
        ...

class KbImportJobRef(_Reference):
    @property
    def operation_id(self) -> OperationId: ...
    def __init__(self, iid: str, *, operation_id: OperationId) -> None:
        ...

class KbImportPlanChunk(_Entity):
    chunk_index: _FieldDescriptor[KbImportPlanChunk, ChunkIndex, ChunkIndex, ChunkIndex]
    chunk_text: _FieldDescriptor[KbImportPlanChunk, ChunkText, ChunkText, ChunkText]
    plan_chunk_id: _FieldDescriptor[KbImportPlanChunk, PlanChunkId, PlanChunkId, PlanChunkId]
    preview_id: _FieldDescriptor[KbImportPlanChunk, PreviewId, PreviewId, PreviewId]
    def __init__(self, *, chunk_index: ChunkIndex, chunk_text: ChunkText, plan_chunk_id: PlanChunkId, preview_id: PreviewId) -> None:
        ...

class KbImportPlanChunkRef(_Reference):
    @property
    def plan_chunk_id(self) -> PlanChunkId: ...
    def __init__(self, iid: str, *, plan_chunk_id: PlanChunkId) -> None:
        ...

class KbImportPreview(_Entity):
    contract_digest: _FieldDescriptor[KbImportPreview, ContractDigest, ContractDigest | None, ContractDigest | None]
    created_at_epoch: _FieldDescriptor[KbImportPreview, CreatedAtEpoch, CreatedAtEpoch, CreatedAtEpoch]
    expires_at_epoch: _FieldDescriptor[KbImportPreview, ExpiresAtEpoch, ExpiresAtEpoch, ExpiresAtEpoch]
    field_name: _FieldDescriptor[KbImportPreview, FieldName, FieldName | None, FieldName | None]
    import_mode: _FieldDescriptor[KbImportPreview, ImportMode, ImportMode | None, ImportMode | None]
    kb_id: _FieldDescriptor[KbImportPreview, KbId, KbId | None, KbId | None]
    name: _FieldDescriptor[KbImportPreview, Name, Name | None, Name | None]
    preview_id: _FieldDescriptor[KbImportPreview, PreviewId, PreviewId, PreviewId]
    preview_kind: _FieldDescriptor[KbImportPreview, PreviewKind, PreviewKind, PreviewKind]
    schema_name: _FieldDescriptor[KbImportPreview, SchemaName, SchemaName | None, SchemaName | None]
    schema_revision: _FieldDescriptor[KbImportPreview, SchemaRevision, SchemaRevision | None, SchemaRevision | None]
    schema_template: _FieldDescriptor[KbImportPreview, SchemaTemplate, SchemaTemplate | None, SchemaTemplate | None]
    subset_values_json: _FieldDescriptor[KbImportPreview, SubsetValuesJson, SubsetValuesJson | None, SubsetValuesJson | None]
    team_id: _FieldDescriptor[KbImportPreview, TeamId, TeamId | None, TeamId | None]
    user_id: _FieldDescriptor[KbImportPreview, UserId, UserId, UserId]
    def __init__(self, *, contract_digest: ContractDigest | None = None, created_at_epoch: CreatedAtEpoch, expires_at_epoch: ExpiresAtEpoch, field_name: FieldName | None = None, import_mode: ImportMode | None = None, kb_id: KbId | None = None, name: Name | None = None, preview_id: PreviewId, preview_kind: PreviewKind, schema_name: SchemaName | None = None, schema_revision: SchemaRevision | None = None, schema_template: SchemaTemplate | None = None, subset_values_json: SubsetValuesJson | None = None, team_id: TeamId | None = None, user_id: UserId) -> None:
        ...

class KbImportPreviewRef(_Reference):
    @property
    def preview_id(self) -> PreviewId: ...
    def __init__(self, iid: str, *, preview_id: PreviewId) -> None:
        ...

class KbSlugGuard(_Entity):
    guard_version: _FieldDescriptor[KbSlugGuard, GuardVersion, GuardVersion, GuardVersion]
    slug_guard_id: _FieldDescriptor[KbSlugGuard, SlugGuardId, SlugGuardId, SlugGuardId]
    def __init__(self, *, guard_version: GuardVersion, slug_guard_id: SlugGuardId) -> None:
        ...

class KbSlugGuardRef(_Reference):
    @property
    def slug_guard_id(self) -> SlugGuardId: ...
    def __init__(self, iid: str, *, slug_guard_id: SlugGuardId) -> None:
        ...

class Knowledgebase(_Entity):
    is_published: _FieldDescriptor[Knowledgebase, IsPublished, IsPublished | None, IsPublished | None]
    kb_id: _FieldDescriptor[Knowledgebase, KbId, KbId, KbId]
    name: _FieldDescriptor[Knowledgebase, Name, Name, Name]
    schema_name: _FieldDescriptor[Knowledgebase, SchemaName, SchemaName, SchemaName]
    schema_revision: _FieldDescriptor[Knowledgebase, SchemaRevision, SchemaRevision | None, SchemaRevision | None]
    schema_template: _FieldDescriptor[Knowledgebase, SchemaTemplate, SchemaTemplate | None, SchemaTemplate | None]
    slug: _FieldDescriptor[Knowledgebase, Slug, Slug, Slug]
    subset_initialized: _FieldDescriptor[Knowledgebase, SubsetInitialized, SubsetInitialized | None, SubsetInitialized | None]
    def __init__(self, *, is_published: IsPublished | None = None, kb_id: KbId, name: Name, schema_name: SchemaName, schema_revision: SchemaRevision | None = None, schema_template: SchemaTemplate | None = None, slug: Slug, subset_initialized: SubsetInitialized | None = None) -> None:
        ...

class KnowledgebaseRef(_Reference):
    @property
    def kb_id(self) -> KbId: ...
    def __init__(self, iid: str, *, kb_id: KbId) -> None:
        ...

class Team(_Entity):
    name: _FieldDescriptor[Team, Name, Name, Name]
    team_id: _FieldDescriptor[Team, TeamId, TeamId, TeamId]
    def __init__(self, *, name: Name, team_id: TeamId) -> None:
        ...

class TeamRef(_Reference):
    @property
    def team_id(self) -> TeamId: ...
    def __init__(self, iid: str, *, team_id: TeamId) -> None:
        ...

class User(_Entity):
    email: _FieldDescriptor[User, Email, Email, Email]
    is_admin: _FieldDescriptor[User, IsAdmin, IsAdmin, IsAdmin]
    name: _FieldDescriptor[User, Name, Name, Name]
    password_hash: _FieldDescriptor[User, PasswordHash, PasswordHash, PasswordHash]
    user_id: _FieldDescriptor[User, UserId, UserId, UserId]
    def __init__(self, *, email: Email, is_admin: IsAdmin, name: Name, password_hash: PasswordHash, user_id: UserId) -> None:
        ...

class UserRef(_Reference):
    @property
    def user_id(self) -> UserId: ...
    def __init__(self, iid: str, *, user_id: UserId) -> None:
        ...

class Invitation(_Relation):
    expires_at_epoch: _FieldDescriptor[Invitation, ExpiresAtEpoch, ExpiresAtEpoch, ExpiresAtEpoch]
    invitation_id: _FieldDescriptor[Invitation, InvitationId, InvitationId, InvitationId]
    invited_by_user_id: _FieldDescriptor[Invitation, InvitedByUserId, InvitedByUserId, InvitedByUserId]
    status: _FieldDescriptor[Invitation, Status, Status, Status]
    target_email: _FieldDescriptor[Invitation, TargetEmail, TargetEmail, TargetEmail]
    invitee: _RoleDescriptor[Invitation, User, _BoundVar[User] | _SubtypeBoundVar[User], User | None, User | None]
    team: _RoleDescriptor[Invitation, Team, _BoundVar[Team] | _SubtypeBoundVar[Team], Team | None, Team | None]
    def __init__(self, *, expires_at_epoch: ExpiresAtEpoch, invitation_id: InvitationId, invited_by_user_id: InvitedByUserId, status: Status, target_email: TargetEmail, invitee: User | None = None, team: Team | None = None) -> None:
        ...

class InvitationRef(_Reference):
    @property
    def invitation_id(self) -> InvitationId: ...
    def __init__(self, iid: str, *, invitation_id: InvitationId) -> None:
        ...

class KnowledgebaseSubsetValue(_Relation):
    knowledgebase: _RoleDescriptor[KnowledgebaseSubsetValue, Knowledgebase, _BoundVar[Knowledgebase] | _SubtypeBoundVar[Knowledgebase], Knowledgebase | None, Knowledgebase | None]
    subset_value: _RoleDescriptor[KnowledgebaseSubsetValue, GraphSubsetValue, _BoundVar[GraphSubsetValue] | _SubtypeBoundVar[GraphSubsetValue], GraphSubsetValue | None, GraphSubsetValue | None]
    def __init__(self, *, knowledgebase: Knowledgebase | None = None, subset_value: GraphSubsetValue | None = None) -> None:
        ...

class KnowledgebaseSubsetValueRef(_Reference):
    def __init__(self, iid: str) -> None:
        ...

class Membership(_Relation):
    is_owner: _FieldDescriptor[Membership, IsOwner, IsOwner, IsOwner]
    membership_id: _FieldDescriptor[Membership, MembershipId, MembershipId, MembershipId]
    member: _RoleDescriptor[Membership, User, _BoundVar[User] | _SubtypeBoundVar[User], User | None, User | None]
    team: _RoleDescriptor[Membership, Team, _BoundVar[Team] | _SubtypeBoundVar[Team], Team | None, Team | None]
    def __init__(self, *, is_owner: IsOwner, membership_id: MembershipId, member: User | None = None, team: Team | None = None) -> None:
        ...

class MembershipRef(_Reference):
    @property
    def membership_id(self) -> MembershipId: ...
    def __init__(self, iid: str, *, membership_id: MembershipId) -> None:
        ...

class TeamKnowledgebaseAssignment(_Relation):
    assignment_id: _FieldDescriptor[TeamKnowledgebaseAssignment, AssignmentId, AssignmentId, AssignmentId]
    knowledgebase: _RoleDescriptor[TeamKnowledgebaseAssignment, Knowledgebase, _BoundVar[Knowledgebase] | _SubtypeBoundVar[Knowledgebase], Knowledgebase | None, Knowledgebase | None]
    team: _RoleDescriptor[TeamKnowledgebaseAssignment, Team, _BoundVar[Team] | _SubtypeBoundVar[Team], Team | None, Team | None]
    def __init__(self, *, assignment_id: AssignmentId, knowledgebase: Knowledgebase | None = None, team: Team | None = None) -> None:
        ...

class TeamKnowledgebaseAssignmentRef(_Reference):
    @property
    def assignment_id(self) -> AssignmentId: ...
    def __init__(self, iid: str, *, assignment_id: AssignmentId) -> None:
        ...

class TeamSubsetAssignment(_Relation):
    team_subset_assignment_id: _FieldDescriptor[TeamSubsetAssignment, TeamSubsetAssignmentId, TeamSubsetAssignmentId, TeamSubsetAssignmentId]
    knowledgebase: _RoleDescriptor[TeamSubsetAssignment, Knowledgebase, _BoundVar[Knowledgebase] | _SubtypeBoundVar[Knowledgebase], Knowledgebase | None, Knowledgebase | None]
    subset_value: _RoleDescriptor[TeamSubsetAssignment, GraphSubsetValue, _BoundVar[GraphSubsetValue] | _SubtypeBoundVar[GraphSubsetValue], GraphSubsetValue | None, GraphSubsetValue | None]
    team: _RoleDescriptor[TeamSubsetAssignment, Team, _BoundVar[Team] | _SubtypeBoundVar[Team], Team | None, Team | None]
    def __init__(self, *, team_subset_assignment_id: TeamSubsetAssignmentId, knowledgebase: Knowledgebase | None = None, subset_value: GraphSubsetValue | None = None, team: Team | None = None) -> None:
        ...

class TeamSubsetAssignmentRef(_Reference):
    @property
    def team_subset_assignment_id(self) -> TeamSubsetAssignmentId: ...
    def __init__(self, iid: str, *, team_subset_assignment_id: TeamSubsetAssignmentId) -> None:
        ...

class AssignmentId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class ChunkIndex(_LongAttribute):
    @property
    def value(self) -> int: ...
    def __init__(self, value: int) -> None: ...

class ChunkText(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class CleanupState(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class ConsumedAtEpoch(_LongAttribute):
    @property
    def value(self) -> int: ...
    def __init__(self, value: int) -> None: ...

class ContractDigest(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class CreatedAtEpoch(_LongAttribute):
    @property
    def value(self) -> int: ...
    def __init__(self, value: int) -> None: ...

class Digest(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class Email(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class ExclusiveFence(_LongAttribute):
    @property
    def value(self) -> int: ...
    def __init__(self, value: int) -> None: ...

class ExpiresAtEpoch(_LongAttribute):
    @property
    def value(self) -> int: ...
    def __init__(self, value: int) -> None: ...

class FailureCode(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class FailureMessage(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class FieldName(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class FinishedAtEpoch(_LongAttribute):
    @property
    def value(self) -> int: ...
    def __init__(self, value: int) -> None: ...

class GraphDatabase(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class GuardVersion(_LongAttribute):
    @property
    def value(self) -> int: ...
    def __init__(self, value: int) -> None: ...

class ImportMode(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class InitialBatchId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class InvitationId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class InvitedByUserId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class IsAdmin(_Attribute):
    @property
    def value(self) -> bool: ...
    def __init__(self, value: bool) -> None: ...

class IsOwner(_Attribute):
    @property
    def value(self) -> bool: ...
    def __init__(self, value: bool) -> None: ...

class IsPublished(_Attribute):
    @property
    def value(self) -> bool: ...
    def __init__(self, value: bool) -> None: ...

class JobStatus(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class JobStep(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class JournalDatabase(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class KbId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class LeaseExpiresAtEpoch(_LongAttribute):
    @property
    def value(self) -> int: ...
    def __init__(self, value: int) -> None: ...

class LeaseFence(_LongAttribute):
    @property
    def value(self) -> int: ...
    def __init__(self, value: int) -> None: ...

class MembershipId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class Name(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class OperationId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class OwnerToken(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class PasswordHash(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class PlanChunkId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class PreviewId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class PreviewKind(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class Purpose(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class SchemaArtifactRef(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class SchemaName(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class SchemaRevision(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class SchemaTemplate(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class Slug(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class SlugGuardId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class Status(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class SubjectEmail(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class SubsetInitialized(_Attribute):
    @property
    def value(self) -> bool: ...
    def __init__(self, value: bool) -> None: ...

class SubsetLabel(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class SubsetValueId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class SubsetValuesJson(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class TargetEmail(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class TeamId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class TeamSubsetAssignmentId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class UserId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...
