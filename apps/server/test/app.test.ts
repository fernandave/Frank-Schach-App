import { beforeEach, describe, expect, it } from 'vitest';
import type { AccountsResponse, SyncResponse } from '@schach/shared';
import { buildApp } from '../src/app.js';
import { openDb, type Db } from '../src/db/client.js';
import { ratingSnapshots } from '../src/db/schema.js';
import type { ChesscomClient, ChesscomStats } from '../src/clients/chesscom.js';
import type { LichessClient, LichessRatingHistoryEntry, LichessUser } from '../src/clients/lichess.js';
import chesscomProfile from './fixtures/chesscom-profile.json' with { type: 'json' };
import chesscomStats from './fixtures/chesscom-stats.json' with { type: 'json' };
import lichessUser from './fixtures/lichess-user.json' with { type: 'json' };
import lichessHistory from './fixtures/lichess-rating-history.json' with { type: 'json' };

/** Gefälschte Clients, die die Fixtures liefern statt ins Netz zu gehen. */
const fakeChesscom = {
  getProfile: async () => chesscomProfile,
  getStats: async () => chesscomStats as ChesscomStats,
} as unknown as ChesscomClient;

const fakeLichess = {
  getUser: async () => lichessUser as LichessUser,
  getRatingHistory: async () => lichessHistory as LichessRatingHistoryEntry[],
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

  it('POST /api/sync speichert Accounts und Ratings', async () => {
    const app = buildApp({ db, chesscom: fakeChesscom, lichess: fakeLichess, config });
    const sync = (await app.inject({ method: 'POST', url: '/api/sync' })).json<SyncResponse>();
    expect(sync.results).toEqual([
      { platform: 'chesscom', ok: true, newRatingPoints: 3 },
      { platform: 'lichess', ok: true, newRatingPoints: 4 },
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
    expect(db.select().from(ratingSnapshots).all()).toHaveLength(7);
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

  it('lehnt einen ungültigen Body ab', async () => {
    const app = buildApp({ db, chesscom: fakeChesscom, lichess: fakeLichess, config });
    const res = await app.inject({ method: 'POST', url: '/api/sync', payload: { platform: 'fics' } });
    expect(res.statusCode).toBe(400);
  });
});
