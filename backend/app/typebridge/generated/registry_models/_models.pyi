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

class Knowledgebase(_Entity):
    is_published: _FieldDescriptor[Knowledgebase, IsPublished, IsPublished | None, IsPublished | None]
    kb_id: _FieldDescriptor[Knowledgebase, KbId, KbId, KbId]
    name: _FieldDescriptor[Knowledgebase, Name, Name, Name]
    schema_name: _FieldDescriptor[Knowledgebase, SchemaName, SchemaName, SchemaName]
    slug: _FieldDescriptor[Knowledgebase, Slug, Slug, Slug]
    def __init__(self, *, is_published: IsPublished | None = None, kb_id: KbId, name: Name, schema_name: SchemaName, slug: Slug) -> None:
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

class ConsumedAtEpoch(_LongAttribute):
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

class ExpiresAtEpoch(_LongAttribute):
    @property
    def value(self) -> int: ...
    def __init__(self, value: int) -> None: ...

class FieldName(_Attribute):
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

class KbId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class MembershipId(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class Name(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class PasswordHash(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class Purpose(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class SchemaName(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class Slug(_Attribute):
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

class SubsetLabel(_Attribute):
    @property
    def value(self) -> str: ...
    def __init__(self, value: str) -> None: ...

class SubsetValueId(_Attribute):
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
