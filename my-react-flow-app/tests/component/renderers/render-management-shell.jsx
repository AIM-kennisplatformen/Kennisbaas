import { useState } from 'react';
import { Provider as JotaiProvider, createStore } from 'jotai';
import { MemoryRouter } from 'react-router-dom';

import { ManagementLayer } from '@/components/management/ManagementLayer';
import { SetPasswordScreen } from '@/components/SetPasswordScreen';


export function installComponentSession({
  userId = 'user-admin',
  email = 'admin@example.com',
  name = 'Admin',
  isAdmin = true,
} = {}) {
  const header = btoa(JSON.stringify({ alg: 'none', typ: 'JWT' }));
  const payload = btoa(JSON.stringify({
    sub: userId,
    user_id: userId,
    email,
    name,
    is_admin: isAdmin,
    exp: Math.floor(Date.now() / 1000) + 3600,
  }));
  window.localStorage.setItem('kg.auth.userToken', `${header}.${payload}.component`);
  window.dispatchEvent(new Event('kg:user-session-change'));
}

export function ManagementShell({ initialPanel = 'teams', initialTeamId }) {
  const [panel, setPanel] = useState(initialPanel);
  const [record, setRecord] = useState(initialTeamId ? { team: initialTeamId } : {});
  const store = createStore();
  return (
    <MemoryRouter initialEntries={[`/?panel=${initialPanel}`]}>
      <JotaiProvider store={store}>
        <ManagementLayer
          panel={panel}
          selectedTeamId={record.team}
          selectedKnowledgebaseId={record.knowledgebase}
          selectedUserId={record.user}
          onSelectPanel={setPanel}
          onSelectRecord={(kind, id) => setRecord((current) => ({ ...current, [kind]: id }))}
          onClose={() => setPanel(null)}
        />
      </JotaiProvider>
    </MemoryRouter>
  );
}

export function PasswordShell({ variant = 'reset', onSubmit = () => {} }) {
  return (
    <MemoryRouter>
      <SetPasswordScreen variant={variant} onSubmit={onSubmit} />
    </MemoryRouter>
  );
}
