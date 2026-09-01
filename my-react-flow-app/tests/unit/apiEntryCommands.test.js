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
  it('stores the exact backend entry identity', async () => {
    const stored = [];
    vi.doMock('../../src/utils/apiClient', () => ({
      knowledgebaseLogin: vi.fn().mockResolvedValue({ token: 'kb-token' }),
    }));
    vi.doMock('../../src/utils/authSession', () => ({
      setCurrentEntry: (entry) => stored.push(['entry', entry]),
      setLastKnowledgebaseSlug: (slug) => stored.push(['slug', slug]),
      setStoredAuthToken: (token) => stored.push(['token', token]),
    }));
    const { enterKnowledgebase } = await import('../../src/utils/kbEntry');

    await expect(enterKnowledgebase({
      kbSlug: 'music',
      kbName: 'Music',
      teamId: 'team-a',
      teamName: 'Curators',
    })).resolves.toEqual({ kbSlug: 'music' });
    expect(stored).toEqual([
      ['slug', 'music'],
      ['token', 'kb-token'],
      ['entry', { kbSlug: 'music', kbName: 'Music', teamId: 'team-a', teamName: 'Curators' }],
    ]);
  });
});


describe('command registry', () => {
  it('registers every built-in command under a unique id', async () => {
    const { commandRegistry, registerBuiltinCommands } = await import('../../src/commands');
    registerBuiltinCommands();
    const commands = ['node', 'edge', 'navigation', 'view']
      .flatMap((category) => commandRegistry.getByCategory(category));
    expect(commands.length).toBeGreaterThan(0);
    expect(new Set(commands.map((command) => command.id)).size).toBe(commands.length);
  });
});
