import fs from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { games, ratingSnapshots } from '../src/db/schema.js';
import { chesscomResult, mapChesscomGame, type ChesscomClient, type ChesscomGame } from '../src/clients/chesscom.js';
import { mapLichessGame, parseNdjson, type LichessClient, type LichessGame } from '../src/clients/lichess.js';
import { currentMonth, getCursor, importChesscomGames, importLichessGames } from '../src/services/games.js';
import archive from './fixtures/chesscom-archive.json' with { type: 'json' };

const chesscomGames = archive.games as ChesscomGame[];
const lichessNdjson = fs.readFileSync(new URL('./fixtures/lichess-games.ndjson', import.meta.url), 'utf8');
const lichessGames = parseNdjson<LichessGame>(lichessNdjson);

describe('Chess.com-Partien', () => {
  it('wertet Ergebnis-Codes richtig aus', () => {
    expect(chesscomResult('win')).toBe('win');
    for (const code of ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']) {
      expect(chesscomResult(code)).toBe('draw');
    }
    for (const code of ['checkmated', 'resigned', 'timeout', 'abandoned', 'lose']) expect(chesscomResult(code)).toBe('loss');
  });

  it('mappt eine Partie (Sekunden → ms, Farbe unabhängig von Groß-/Kleinschreibung)', () => {
    expect(mapChesscomGame(chesscomGames[0]!, 'TestSpieler')).toEqual({
      id: 'chesscom:aaaa-0001',
      platform: 'chesscom',
      playedAt: 1696150000000,
      timeClass: 'rapid',
      rated: true,
      color: 'white',
      result: 'win',
      myRating: 1210,
      opponent: 'Gegner1',
      opponentRating: 1190,
      eco: 'C50',
      openingName: 'Italian Game Two Knights Defense',
      pgn: chesscomGames[0]!.pgn,
      url: 'https://www.chess.com/game/live/1001',
    });
    expect(mapChesscomGame(chesscomGames[1]!, 'TestSpieler')).toMatchObject({ color: 'black', result: 'draw' });
    expect(mapChesscomGame(chesscomGames[2]!, 'testspieler')).toMatchObject({ color: 'black', result: 'loss', rated: false });
  });

  it('ignoriert Varianten wie Chess960', () => {
    expect(mapChesscomGame(chesscomGames[3]!, 'TestSpieler')).toBeNull();
  });
});

describe('Lichess-Partien', () => {
  it('liest NDJSON und überspringt Leerzeilen', () => {
    expect(lichessGames).toHaveLength(5);
  });

  it('mappt Sieg, Remis und Computer-Gegner; Rating nach der Partie', () => {
    const [win, draw, ai] = lichessGames.map((g) => mapLichessGame(g, 'TestSpieler'));
    expect(win).toMatchObject({
      id: 'lichess:game0001',
      playedAt: 1700000600000,
      color: 'black',
      result: 'win',
      myRating: 1855,
      opponent: 'Gegner1',
      opponentRating: 1800,
      eco: 'C68',
      openingName: 'Ruy Lopez: Exchange Variation',
      url: 'https://lichess.org/game0001',
    });
    expect(win?.pgn).toMatch(/0-1$/);
    expect(draw).toMatchObject({ color: 'white', result: 'draw', timeClass: 'blitz', pgn: null });
    expect(ai).toMatchObject({ result: 'loss', opponent: 'Stockfish Stufe 5', opponentRating: null, rated: false });
  });

  it('ignoriert abgebrochene Partien und Varianten', () => {
    expect(mapLichessGame(lichessGames[3]!, 'TestSpieler')).toBeNull();
    expect(mapLichessGame(lichessGames[4]!, 'TestSpieler')).toBeNull();
  });
});

describe('Inkrementeller Import', () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(':memory:');
  });

  const BASE = 'https://api.chess.com/pub/player/testspieler/games';

  it('Chess.com: lädt abgeschlossene Monate nur einmal, den laufenden Monat jedes Mal', async () => {
    const getArchiveGames = vi.fn(async (url: string) => (url.endsWith('2023/10') ? chesscomGames : []));
    const client = {
      getArchiveUrls: async () => [`${BASE}/2023/11`, `${BASE}/2023/10`, `${BASE}/2023/12`],
      getArchiveGames,
    } as unknown as ChesscomClient;
    const now = new Date(Date.UTC(2023, 11, 15)); // Dezember 2023 = laufender Monat

    const first = await importChesscomGames(db, client, 'TestSpieler', now);
    expect(first.newGames).toBe(3);
    // Rating-Verlauf nur aus gewerteten Partien
    expect(first.newRatingPoints).toBe(2);
    expect(getArchiveGames.mock.calls.map((c) => c[0])).toEqual([`${BASE}/2023/10`, `${BASE}/2023/11`, `${BASE}/2023/12`]);
    expect(getCursor(db, 'chesscom')).toBe('2023/11');

    getArchiveGames.mockClear();
    const second = await importChesscomGames(db, client, 'TestSpieler', now);
    expect(second).toEqual({ newGames: 0, newRatingPoints: 0 });
    expect(getArchiveGames.mock.calls.map((c) => c[0])).toEqual([`${BASE}/2023/12`]);
    expect(db.select().from(games).all()).toHaveLength(3);
    expect(db.select().from(ratingSnapshots).all()).toHaveLength(2);
  });

  it('Chess.com: ein Fehler mitten im Import lässt den Cursor beim letzten fertigen Monat', async () => {
    const client = {
      getArchiveUrls: async () => [`${BASE}/2023/10`, `${BASE}/2023/11`],
      getArchiveGames: async (url: string) => {
        if (url.endsWith('2023/11')) throw new Error('429');
        return chesscomGames;
      },
    } as unknown as ChesscomClient;
    await expect(importChesscomGames(db, client, 'TestSpieler', new Date(Date.UTC(2024, 0, 5)))).rejects.toThrow('429');
    expect(getCursor(db, 'chesscom')).toBe('2023/10');
    expect(db.select().from(games).all()).toHaveLength(3);
  });

  it('Lichess: setzt "since" auf die neueste Partie + 1 ms', async () => {
    const getGames = vi.fn(async (_name: string, since?: number) => (since ? [] : lichessGames));
    const client = { getGames } as unknown as LichessClient;

    expect(await importLichessGames(db, client, 'TestSpieler')).toEqual({ newGames: 3, newRatingPoints: 0 });
    expect(getGames).toHaveBeenLastCalledWith('TestSpieler', undefined);
    expect(getCursor(db, 'lichess')).toBe('1700400000001');

    expect(await importLichessGames(db, client, 'TestSpieler')).toEqual({ newGames: 0, newRatingPoints: 0 });
    expect(getGames).toHaveBeenLastCalledWith('TestSpieler', 1700400000001);
    expect(getCursor(db, 'lichess')).toBe('1700400000001');
  });

  it('currentMonth arbeitet in UTC', () => {
    expect(currentMonth(new Date(Date.UTC(2024, 0, 31, 23, 59)))).toBe('2024/01');
  });
});
