import { afterEach, describe, expect, it, vi } from 'vitest';

const USER_ID = 'b737b10e-cb07-43ef-9a32-a644f1cb1272';
const KB_IDS = { music: '08c99e60-4aa7-411a-b362-7e3fdfb71270', demand: 'f3e951c0-6798-4c16-aed6-38731a9d1270' };


afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});


describe('authenticated API client', () => {
  it('preserves caller headers and reports non-JSON errors', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('upstream unavailable', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    const { authedFetch, authedJson } = await import('../../src/utils/apiClient');

    await authedFetch('/resource', { headers: { 'X-Correlation': 'one' } });
    const headers = new Headers(fetchMock.mock.calls[0][1].headers);
    expect(headers.get('X-Correlation')).toBe('one');
    await expect(authedJson('/broken')).rejects.toThrow('Request failed (503)');
  });

  it.each([
    { initialToken: 'expired-token', replacementToken: null, expectedToken: null, notifications: 1 },
    { initialToken: 'old-token', replacementToken: 'fresh-token', expectedToken: 'fresh-token', notifications: 0 },
    { initialToken: null, replacementToken: null, expectedToken: null, notifications: 0 },
  ])('invalidates only the request identity: $initialToken -> $replacementToken', async ({ initialToken, replacementToken, expectedToken, notifications }) => {
    const storage = new Map(initialToken ? [['kg.auth.userToken', initialToken]] : []);
    const browser = new EventTarget();
    browser.location = { pathname: '/', search: '?panel=teams' };
    browser.localStorage = {
      getItem: (key) => storage.get(key) ?? null,
      removeItem: (key) => storage.delete(key),
    };
    const expired = vi.fn();
    browser.addEventListener('kg:user-session-expired', expired);
    vi.stubGlobal('window', browser);
    let resolveResponse;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { resolveResponse = resolve; })));
    const { authedFetch } = await import('../../src/utils/apiClient');

    const response = authedFetch('/resource');
    if (replacementToken) storage.set('kg.auth.userToken', replacementToken);
    resolveResponse(new Response('{}', { status: 401 }));

    expect((await response).status).toBe(401);
    expect(storage.get('kg.auth.userToken') ?? null).toBe(expectedToken);
    expect(expired).toHaveBeenCalledTimes(notifications);
  });
});


describe('knowledgebase entry', () => {
  it.each(['music', 'demand'])('does not let a late entry replace the latest selected identity in %s', async (kbSlug) => {
    let releaseFirst;
    const first = new Promise((resolve) => { releaseFirst = resolve; });
    const session = {};
    vi.doMock('../../src/utils/apiClient', () => ({
      knowledgebaseLogin: vi.fn().mockReturnValueOnce(first)
        .mockResolvedValueOnce({ token: 'team-b-token', kb_id: KB_IDS[kbSlug], user_id: USER_ID, kb_slug: kbSlug }),
    }));
    vi.doMock('../../src/utils/authSession', () => ({
      getStoredUserSession: () => ({ userId: USER_ID }),
      setCurrentEntry: (entry) => { session.entry = entry; },
      setLastKnowledgebaseSlug: (slug) => { session.slug = slug; },
      setStoredAuthToken: (token) => { session.token = token; },
    }));
    const { enterKnowledgebase } = await import('../../src/utils/kbEntry');
    const older = enterKnowledgebase({ kbSlug: 'music', teamId: 'team-a' });
    const olderResult = expect(older).rejects.toMatchObject({ name: 'AbortError' });
    await enterKnowledgebase({ kbSlug, teamId: 'team-b' });
    releaseFirst({ token: 'team-a-token', kb_id: KB_IDS.music, user_id: USER_ID, kb_slug: 'music' });
    await olderResult;
    expect(session).toEqual({
      slug: kbSlug, token: 'team-b-token',
      entry: { kbSlug, kbId: KB_IDS[kbSlug], accountId: USER_ID, kbName: kbSlug, teamId: 'team-b', teamName: '' },
    });
  });

  it('does not apply an entry cancelled by route cleanup', async () => {
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    const session = { token: 'previous-token' };
    vi.doMock('../../src/utils/apiClient', () => ({ knowledgebaseLogin: () => pending }));
    vi.doMock('../../src/utils/authSession', () => ({
      getStoredUserSession: () => ({ userId: USER_ID }),
      setCurrentEntry: (entry) => { session.entry = entry; },
      setLastKnowledgebaseSlug: (slug) => { session.slug = slug; },
      setStoredAuthToken: (token) => { session.token = token; },
    }));
    const { enterKnowledgebase } = await import('../../src/utils/kbEntry');
    const controller = new AbortController();
    const entry = enterKnowledgebase({ kbSlug: 'music', signal: controller.signal });
    const outcome = expect(entry).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    release({ token: 'obsolete-token', kb_id: KB_IDS.music, user_id: USER_ID, kb_slug: 'music' });
    await outcome;
    expect(session).toEqual({ token: 'previous-token' });
  });

  it('keeps the outgoing identity when its edits cannot be confirmed', async () => {
    const session = { token: 'outgoing-token', entry: { kbSlug: 'music', teamId: 'team-a' } };
    vi.doMock('../../src/utils/apiClient', () => ({
      knowledgebaseLogin: () => Promise.resolve({ token: 'incoming-token' }),
    }));
    vi.doMock('../../src/utils/authSession', () => ({
      getStoredUserSession: () => ({ userId: USER_ID }),
      setCurrentEntry: (entry) => { session.entry = entry; },
      setLastKnowledgebaseSlug: (slug) => { session.slug = slug; },
      setStoredAuthToken: (token) => { session.token = token; },
    }));
    const { enterKnowledgebase } = await import('../../src/utils/kbEntry');
    await expect(enterKnowledgebase({
      kbSlug: 'demand', teamId: 'team-b', beforeEnter: async () => false,
    })).rejects.toThrow('Your latest edits are not durably accepted yet');
    expect(session).toEqual({ token: 'outgoing-token', entry: { kbSlug: 'music', teamId: 'team-a' } });
  });
});


describe('command registry', () => {
  it('registers every built-in command under a unique id', async () => {
    const { commandRegistry, registerBuiltinCommands } = await import('../../src/commands');
    registerBuiltinCommands();
    const commands = ['node', 'edge', 'navigation', 'view']
      .flatMap((category) => commandRegistry.getByCategory(category));
    expect(commands.map((command) => command.id).sort()).toEqual([
      'node.copy',
      'node.cut',
      'node.delete',
      'node.duplicate',
      'node.paste',
      'node.startRename',
      'navigation.selectAll',
      'edge.delete',
      'edge.flipDirection',
      'edge.startEditLabel',
      'navigation.closeDetailPanel',
      'navigation.closeContextMenu',
      'navigation.closeTypeSelector',
      'navigation.deselectAll',
      'view.fitMap',
      'view.zoomTo100',
      'search.focus',
    ].sort());
  });
});
