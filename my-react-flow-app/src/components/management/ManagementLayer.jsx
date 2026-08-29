import { AdminUsersPage } from '../../pages/AdminUsersPage';
import { KnowledgebasesPage } from '../../pages/KnowledgebasesPage';
import { TeamsPage } from '../../pages/TeamsPage';
import { useUserSession } from '../../hooks/useUserSession';
import { AccountPanel } from './AccountPanel';
import { ManagementDrawer } from './ManagementDrawer';

const TITLES = {
  teams: 'Teams',
  knowledgebases: 'Knowledge bases',
  users: 'Users',
  account: 'Account',
};

export function ManagementLayer({ panel, selectedTeamId, selectedKnowledgebaseId, selectedUserId, onSelectRecord, onClose }) {
  const session = useUserSession();
  if (!panel || !TITLES[panel]) {
    return null;
  }

  const adminOnly = panel === 'knowledgebases' || panel === 'users';
  if (adminOnly && !session?.isAdmin) {
    return null;
  }

  return (
    <ManagementDrawer
      title={TITLES[panel]}
      onClose={onClose}
      width={panel === 'teams' ? 'wide' : 'default'}
    >
      {panel === 'teams' ? (
        <TeamsPage
          session={session}
          initialSelectedTeamId={selectedTeamId}
          onSelectTeam={(teamId) => onSelectRecord?.('team', teamId)}
        />
      ) : null}
      {panel === 'knowledgebases' ? (
        <KnowledgebasesPage
          session={session}
          initialSelectedKnowledgebaseId={selectedKnowledgebaseId}
          onSelectKnowledgebase={(kbId) => onSelectRecord?.('knowledgebase', kbId)}
        />
      ) : null}
      {panel === 'users' ? (
        <AdminUsersPage
          initialSelectedUserId={selectedUserId}
          onSelectUser={(userId) => onSelectRecord?.('user', userId)}
        />
      ) : null}
      {panel === 'account' ? <AccountPanel session={session} /> : null}
    </ManagementDrawer>
  );
}