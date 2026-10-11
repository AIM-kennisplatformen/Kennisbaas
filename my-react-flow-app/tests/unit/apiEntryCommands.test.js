import { afterEach, describe, expect, it, vi } from 'vitest';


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
});


describe('knowledgebase entry', () => {
  it.each(['music', 'demand'])('does not let a late entry replace the latest selected identity in %s', async (kbSlug) => {
    let releaseFirst;
    const first = new Promise((resolve) => { releaseFirst = resolve; });
    const session = {};
    vi.doMock('../../src/utils/apiClient', () => ({
      knowledgebaseLogin: vi.fn().mockReturnValueOnce(first)
        .mockResolvedValueOnce({ token: 'team-b-token' }),
    }));
    vi.doMock('../../src/utils/authSession', () => ({
      setCurrentEntry: (entry) => { session.entry = entry; },
      setLastKnowledgebaseSlug: (slug) => { session.slug = slug; },
      setStoredAuthToken: (token) => { session.token = token; },
    }));
    const { enterKnowledgebase } = await import('../../src/utils/kbEntry');
    const older = enterKnowledgebase({ kbSlug: 'music', teamId: 'team-a' });
    const olderResult = expect(older).rejects.toMatchObject({ name: 'AbortError' });
    await enterKnowledgebase({ kbSlug, teamId: 'team-b' });
    releaseFirst({ token: 'team-a-token' });
    await olderResult;
    expect(session).toEqual({
      slug: kbSlug, token: 'team-b-token',
      entry: { kbSlug, kbName: kbSlug, teamId: 'team-b', teamName: '' },
    });
  });

  it('does not apply an entry cancelled by route cleanup', async () => {
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    const session = { token: 'previous-token' };
    vi.doMock('../../src/utils/apiClient', () => ({ knowledgebaseLogin: () => pending }));
    vi.doMock('../../src/utils/authSession', () => ({
      setCurrentEntry: (entry) => { session.entry = entry; },
      setLastKnowledgebaseSlug: (slug) => { session.slug = slug; },
      setStoredAuthToken: (token) => { session.token = token; },
    }));
    const { enterKnowledgebase } = await import('../../src/utils/kbEntry');
    const controller = new AbortController();
    const entry = enterKnowledgebase({ kbSlug: 'music', signal: controller.signal });
    const outcome = expect(entry).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    release({ token: 'obsolete-token' });
    await outcome;
    expect(session).toEqual({ token: 'previous-token' });
  });

  it('keeps the outgoing identity when its edits cannot be confirmed', async () => {
    const session = { token: 'outgoing-token', entry: { kbSlug: 'music', teamId: 'team-a' } };
    vi.doMock('../../src/utils/apiClient', () => ({
      knowledgebaseLogin: () => Promise.resolve({ token: 'incoming-token' }),
    }));
    vi.doMock('../../src/utils/authSession', () => ({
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
      'node.delete',
      'node.startRename',
      'edge.delete',
      'edge.flipDirection',
      'edge.startEditLabel',
      'navigation.closeDetailPanel',
      'navigation.closeContextMenu',
      'navigation.closeTypeSelector',
      'navigation.deselectAll',
      'view.fitMap',
      'view.zoomTo100',
    ].sort());
  });
});
