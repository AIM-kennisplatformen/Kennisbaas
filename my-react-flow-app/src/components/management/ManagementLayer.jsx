import { AdminUsersPage } from '../../pages/AdminUsersPage';
import { KnowledgebasesPage } from '../../pages/KnowledgebasesPage';
import { OnlinePage } from '../../pages/OnlinePage';
import { TeamsPage } from '../../pages/TeamsPage';
import { useUserSession } from '../../hooks/useUserSession';
import { AccountPanel } from './AccountPanel';
import { ManagementDrawer } from './ManagementDrawer';

const TITLES = {
  teams: 'Teams',
  knowledgebases: 'Knowledge bases',
  users: 'Users',
  online: 'Online',
  account: 'Account',
};

const MEMBER_TABS = [
  { id: 'teams', label: 'Teams' },
  { id: 'account', label: 'Account' },
];

const ADMIN_TABS = [
  ...MEMBER_TABS,
  { id: 'knowledgebases', label: 'Knowledge bases' },
  { id: 'users', label: 'Users' },
  { id: 'online', label: 'Online' },
];
const WIDTH_BY_PANEL = {
  teams: 'wide',
  account: 'compact',
  knowledgebases: 'medium',
  users: 'medium',
  online: 'medium',
};

export function ManagementLayer({
  panel,
  selectedTeamId,
  selectedKnowledgebaseId,
  selectedUserId,
  requestExportReceipt,
  onSelectPanel,
  onSelectRecord,
  onClose,
}) {
  const session = useUserSession();
  const tabs = session?.isAdmin ? ADMIN_TABS : MEMBER_TABS;
  if (!panel || !TITLES[panel]) {
    return null;
  }

  const adminOnly = panel === 'knowledgebases' || panel === 'users' || panel === 'online';
  if (adminOnly && !session?.isAdmin) {
    return null;
  }

  return (
    <ManagementDrawer
      title={TITLES[panel]}
      onClose={onClose}
      tabs={tabs}
      activeTab={panel}
      onSelectTab={onSelectPanel}
      width={WIDTH_BY_PANEL[panel]}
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
          requestExportReceipt={requestExportReceipt}
          onSelectKnowledgebase={(kbId) => onSelectRecord?.('knowledgebase', kbId)}
        />
      ) : null}
      {panel === 'users' ? (
        <AdminUsersPage
          initialSelectedUserId={selectedUserId}
          onSelectUser={(userId) => onSelectRecord?.('user', userId)}
        />
      ) : null}
      {panel === 'online' ? <OnlinePage /> : null}
      {panel === 'account' ? <AccountPanel session={session} /> : null}
    </ManagementDrawer>
  );
}