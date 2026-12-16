import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import type { AccountsResponse, DashboardResponse, SyncResponse } from '@schach/shared';
import { buildApp } from '../src/app.js';
import { openDb, type Db } from '../src/db/client.js';
import { ratingSnapshots } from '../src/db/schema.js';
import type { ChesscomClient, ChesscomGame, ChesscomStats } from '../src/clients/chesscom.js';
import { parseNdjson, type LichessClient, type LichessGame, type LichessRatingHistoryEntry, type LichessUser } from '../src/clients/lichess.js';
import chesscomProfile from './fixtures/chesscom-profile.json' with { type: 'json' };
import chesscomStats from './fixtures/chesscom-stats.json' with { type: 'json' };
import lichessUser from './fixtures/lichess-user.json' with { type: 'json' };
import lichessHistory from './fixtures/lichess-rating-history.json' with { type: 'json' };
import chesscomArchive from './fixtures/chesscom-archive.json' with { type: 'json' };

const lichessGames = parseNdjson<LichessGame>(
  fs.readFileSync(new URL('./fixtures/lichess-games.ndjson', import.meta.url), 'utf8'),
);

/** Gefälschte Clients, die die Fixtures liefern statt ins Netz zu gehen. */
const fakeChesscom = {
  getProfile: async () => chesscomProfile,
  getStats: async () => chesscomStats as ChesscomStats,
  getArchiveUrls: async () => ['https://api.chess.com/pub/player/testspieler/games/2023/10'],
  getArchiveGames: async () => chesscomArchive.games as ChesscomGame[],
} as unknown as ChesscomClient;

const fakeLichess = {
  getUser: async () => lichessUser as LichessUser,
  getRatingHistory: async () => lichessHistory as LichessRatingHistoryEntry[],
  getGames: async (_name: string, since?: number) => (since ? [] : lichessGames),
} as unknown as LichessClient;

const config = { chesscomUsername: 'TestSpieler', lichessUsername: 'TestSpieler', lichessTokenConfigured: false };

describe('API', () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(':memory:');
  });

  it('GET /api/accounts ist vor dem ersten Sync leer', async () => {
    const app = buildApp({ db, chesscom: fakeChesscom, lichess: fakeLichess, config });
    const res = await app.inject({ method: 'GET', url: '/api/accounts' });
    const body = res.json<AccountsResponse>();
    expect(body.accounts).toEqual([]);
    expect(body.configured).toEqual({ chesscom: true, lichess: true });
  });

  it('POST /api/sync speichert Accounts, Ratings und Partien', async () => {
    const app = buildApp({ db, chesscom: fakeChesscom, lichess: fakeLichess, config });
    const sync = (await app.inject({ method: 'POST', url: '/api/sync' })).json<SyncResponse>();
    expect(sync.results).toEqual([
      // Chess.com: 3 Punkte aus den Stats + 2 aus gewerteten Partien
      { platform: 'chesscom', ok: true, newRatingPoints: 5, newGames: 3 },
      { platform: 'lichess', ok: true, newRatingPoints: 4, newGames: 3 },
    ]);

    const body = (await app.inject({ method: 'GET', url: '/api/accounts' })).json<AccountsResponse>();
    expect(body.accounts).toHaveLength(2);
    const lichess = body.accounts.find((a) => a.platform === 'lichess');
    expect(lichess?.ratings.find((r) => r.timeClass === 'blitz')?.rating).toBe(1700);
    expect(lichess?.lastSyncedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('ein zweiter Sync legt keine doppelten Rating-Punkte an', async () => {
    const app = buildApp({ db, chesscom: fakeChesscom, lichess: fakeLichess, config });
    await app.inject({ method: 'POST', url: '/api/sync' });
    const second = (await app.inject({ method: 'POST', url: '/api/sync' })).json<SyncResponse>();
    expect(second.results.map((r) => r.newRatingPoints)).toEqual([0, 0]);
    expect(second.results.map((r) => r.newGames)).toEqual([0, 0]);
    expect(db.select().from(ratingSnapshots).all()).toHaveLength(9);
  });

  it('ein Fehler bei einer Plattform verhindert nicht den Sync der anderen', async () => {
    const broken = { getProfile: async () => { throw new Error('kaputt'); } } as unknown as ChesscomClient;
    const app = buildApp({ db, chesscom: broken, lichess: fakeLichess, config });
    const sync = (await app.inject({ method: 'POST', url: '/api/sync' })).json<SyncResponse>();
    expect(sync.results[0]).toEqual({ platform: 'chesscom', ok: false, error: 'kaputt' });
    expect(sync.results[1]?.ok).toBe(true);
  });

  it('meldet fehlende Benutzernamen verständlich', async () => {
    const app = buildApp({ db, chesscom: fakeChesscom, lichess: fakeLichess, config: { lichessTokenConfigured: false } });
    const sync = (await app.inject({ method: 'POST', url: '/api/sync', payload: { platform: 'lichess' } })).json<SyncResponse>();
    expect(sync.results).toEqual([{ platform: 'lichess', ok: false, error: 'LICHESS_USERNAME ist in der .env nicht gesetzt.' }]);
  });

  it('warnt, wenn Lichess einen leeren Verlauf liefert, und behält vorhandene Punkte', async () => {
    const app = buildApp({ db, chesscom: fakeChesscom, lichess: fakeLichess, config });
    await app.inject({ method: 'POST', url: '/api/sync', payload: { platform: 'lichess' } });
    const emptyHistory = { ...fakeLichess, getRatingHistory: async () => [] } as unknown as LichessClient;
    const app2 = buildApp({ db, chesscom: fakeChesscom, lichess: emptyHistory, config });
    const sync = (await app2.inject({ method: 'POST', url: '/api/sync', payload: { platform: 'lichess' } })).json<SyncResponse>();
    expect(sync.results[0]?.ok).toBe(true);
    expect(sync.results[0]?.warnings?.[0]).toMatch(/leeren Rating-Verlauf/);
    expect(db.select().from(ratingSnapshots).all()).toHaveLength(4);
  });

  it('GET /api/dashboard wertet die importierten Partien aus', async () => {
    const app = buildApp({ db, chesscom: fakeChesscom, lichess: fakeLichess, config });
    await app.inject({ method: 'POST', url: '/api/sync' });

    const all = (await app.inject({ method: 'GET', url: '/api/dashboard' })).json<DashboardResponse>();
    expect(all.totals).toMatchObject({ games: 6, win: 2, draw: 2, loss: 2, score: 0.5 });
    expect(all.byColor.white.games + all.byColor.black.games).toBe(6);
    expect(all.availableTimeClasses).toEqual(['bullet', 'blitz', 'rapid', 'daily', 'puzzle']);
    expect(all.recentGames[0]?.id).toBe('lichess:game0003');

    const rated = (
      await app.inject({ method: 'GET', url: '/api/dashboard?platform=chesscom&ratedOnly=true' })
    ).json<DashboardResponse>();
    expect(rated.totals).toMatchObject({ games: 2, win: 1, draw: 1, loss: 0 });
    expect(rated.ratingHistory.every((s) => s.platform === 'chesscom')).toBe(true);

    const blitz = (await app.inject({ method: 'GET', url: '/api/dashboard?timeClass=blitz' })).json<DashboardResponse>();
    expect(blitz.totals.games).toBe(2);
    expect(blitz.openings).toEqual([
      { name: 'Sicilian Defense', color: 'black', eco: 'B20', games: 1, win: 0, draw: 1, loss: 0, score: 0.5 },
      { name: 'Sicilian Defense', color: 'white', eco: 'B20', games: 1, win: 0, draw: 1, loss: 0, score: 0.5 },
    ]);
  });

  it('GET /api/dashboard lehnt ungültige Filter ab', async () => {
    const app = buildApp({ db, chesscom: fakeChesscom, lichess: fakeLichess, config });
    expect((await app.inject({ method: 'GET', url: '/api/dashboard?timeClass=schnell' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/dashboard?days=-3' })).statusCode).toBe(400);
  });

  it('lehnt einen ungültigen Body ab', async () => {
    const app = buildApp({ db, chesscom: fakeChesscom, lichess: fakeLichess, config });
    const res = await app.inject({ method: 'POST', url: '/api/sync', payload: { platform: 'fics' } });
    expect(res.statusCode).toBe(400);
  });
});
