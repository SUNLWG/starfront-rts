import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchOpenGames, type OpenGame } from '../src/net/room';
import { pickQuickMatch } from '../src/ui/openGames';

const game = (code: string, over: Partial<OpenGame> = {}): OpenGame => ({
  code,
  name: 'host',
  free: 2,
  map: 'Ashfall',
  v: '0.3.2',
  since: 1000,
  ...over,
});

describe('quick match', () => {
  it('picks the game that has waited longest', () => {
    const pick = pickQuickMatch([game('BBBBB', { since: 500 }), game('AAAAA', { since: 100 }), game('CCCCC', { since: 900 })], '0.3.2');
    expect(pick?.code).toBe('AAAAA');
  });

  it('skips full games and other versions', () => {
    const games = [game('AAAAA', { since: 1, free: 0 }), game('BBBBB', { since: 2, v: '0.2.0' }), game('CCCCC', { since: 3, v: '0.3.9' })];
    expect(pickQuickMatch(games, '0.3.2')?.code).toBe('CCCCC');
  });

  it('returns null when there is nothing to join', () => {
    expect(pickQuickMatch([], '0.3.2')).toBeNull();
    expect(pickQuickMatch([game('AAAAA', { v: '1.0.0' })], '0.3.2')).toBeNull();
  });
});

describe('open games list', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads the board over https and drops malformed entries', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          games: [game('K7QPX'), { code: 'bad code', free: 1, name: '', map: '', v: '0.3.2' }, { code: 'ZZZZZ' }, null],
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const games = await fetchOpenGames('wss://rooms.example');
    expect(games.map((g) => g.code)).toEqual(['K7QPX']);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe('https://rooms.example/lobby');
  });

  it('throws when the server answers with an error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
    await expect(fetchOpenGames('wss://rooms.example')).rejects.toThrow();
  });
});

describe('quick match with nothing open', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('hosts instead of giving up', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ games: [] }))));
    const { OpenGamesList } = await import('../src/ui/openGames');
    const quickListeners: Array<() => void> = [];
    const quick = { disabled: false, addEventListener: (_: string, f: () => void) => quickListeners.push(f) };
    const node = () => ({ innerHTML: '', textContent: '', className: '', appendChild: () => {}, isConnected: false, getClientRects: () => [] });
    const joined: string[] = [];
    let hosted = 0;
    const list = new OpenGamesList(
      { root: node() as never, list: node() as never, quick: quick as never, status: node() as never },
      (c) => joined.push(c),
      () => hosted++,
    );
    void list;
    vi.stubGlobal('document', { createElement: () => ({ ...node(), append: () => {}, addEventListener: () => {} }) });
    quickListeners[0]();
    await new Promise((r) => setTimeout(r, 10));
    expect(hosted).toBe(1);
    expect(joined).toEqual([]);
  });
});
