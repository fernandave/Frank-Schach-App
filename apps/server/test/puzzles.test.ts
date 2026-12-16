import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import type { NextPuzzleResponse, PuzzleStatsResponse } from '@schach/shared';
import { buildApp } from '../src/app.js';
import { openDb, type Db } from '../src/db/client.js';
import { accounts, puzzleAttempts, puzzles } from '../src/db/schema.js';
import type { ChesscomClient } from '../src/clients/chesscom.js';
import type { LichessClient } from '../src/clients/lichess.js';
import {
  DEFAULT_PUZZLE_FILTER,
  importPuzzleLines,
  openPuzzleSource,
  parsePuzzleLine,
  passesFilter,
} from '../src/services/puzzleImport.js';
import { resetThemeCache, selectPuzzle } from '../src/services/puzzles.js';
import { recordAttempt } from '../src/services/puzzleTraining.js';

const CSV_PATH = new URL('./fixtures/puzzles.csv', import.meta.url);
const csvLines = () => fs.readFileSync(CSV_PATH, 'utf8').split('\n');

describe('Puzzle-CSV', () => {
  it('liest eine Zeile und überspringt Kopfzeile und kaputte Zeilen', () => {
    const [header, first] = csvLines();
    expect(parsePuzzleLine(header!)).toBeNull();
    expect(parsePuzzleLine('kaputt,nur,drei')).toBeNull();
    expect(parsePuzzleLine(first!)).toEqual({
      id: '00008',
      fen: 'r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2R1/PqP2bPP/7K b - - 0 24',
      moves: 'f2g3 e6e7 b2b1 b3c1 b1c1 h6c1',
      rating: 1913,
      rating_deviation: 76,
      popularity: 94,
      nb_plays: 6230,
      themes: 'crushing hangingPiece long middlegame',
      game_url: 'https://lichess.org/787zsVup/black#48',
      opening_tags: null,
    });
  });

  it('filtert nach Beliebtheit, Anzahl Spieler und Rating-Unsicherheit', () => {
    const passing = csvLines()
      .map(parsePuzzleLine)
      .filter((p) => p && passesFilter(p, DEFAULT_PUZZLE_FILTER))
      .map((p) => p!.id);
    expect(passing).toEqual(['00008', 'T0001', 'T0002', 'T0003', 'T0004']);
  });
});

describe('Puzzle-Import', () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(':memory:');
    resetThemeCache();
  });

  it('speichert gefilterte Puzzles und aktualisiert sie bei erneutem Import', async () => {
    const res = await importPuzzleLines(db, csvLines());
    expect(res).toEqual({ read: 8, imported: 5 });
    expect(db.select().from(puzzles).all()).toHaveLength(5);

    const changed = csvLines().map((l) => l.replace(',1913,76,', ',1950,70,'));
    await importPuzzleLines(db, changed);
    const p = db.select().from(puzzles).all().find((r) => r.id === '00008');
    expect(p).toMatchObject({ rating: 1950, ratingDeviation: 70 });
    expect(db.select().from(puzzles).all()).toHaveLength(5);
  });

  it('--replace entfernt alte Puzzles erst, wenn die Quelle Daten liefert', async () => {
    await importPuzzleLines(db, csvLines());
    // Quelle ohne gültige Zeilen (z. B. Fehler): nichts löschen
    await importPuzzleLines(db, ['PuzzleId,FEN'], DEFAULT_PUZZLE_FILTER, undefined, { replace: true });
    expect(db.select().from(puzzles).all()).toHaveLength(5);
    // Strengerer Filter mit replace: nur noch die passenden bleiben
    const strict = { ...DEFAULT_PUZZLE_FILTER, minRating: 1500, maxRating: 1600 };
    expect(await importPuzzleLines(db, csvLines(), strict, undefined, { replace: true })).toEqual({ read: 8, imported: 2 });
    expect(db.select().from(puzzles).all().map((p) => p.id).sort()).toEqual(['T0002', 'T0003']);
  });

  it('liest auch zstd-gepackte Dateien (wie die Lichess-Datei)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'puzzles-'));
    const file = path.join(dir, 'puzzles.csv.zst');
    fs.writeFileSync(file, zlib.zstdCompressSync(fs.readFileSync(CSV_PATH)));
    try {
      const res = await importPuzzleLines(db, await openPuzzleSource(file, 'test'));
      expect(res).toEqual({ read: 8, imported: 5 });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('wählt nur im Rating-Bereich und nach Thema', async () => {
    await importPuzzleLines(db, csvLines());
    for (let i = 0; i < 20; i++) {
      const p = selectPuzzle(db, { minRating: 1400, maxRating: 1600 });
      expect(['T0002', 'T0003']).toContain(p?.id);
    }
    expect(selectPuzzle(db, { minRating: 1000, maxRating: 2000, theme: 'pin' })?.id).toBe('T0004');
    expect(selectPuzzle(db, { minRating: 1000, maxRating: 1100 })).toBeNull();
    expect(() => selectPuzzle(db, { minRating: 0, maxRating: 3000, theme: "x' OR 1=1" })).toThrow();
  });

  it('findet auch Puzzles unterhalb eines hohen Startwerts', async () => {
    await importPuzzleLines(db, csvLines());
    // random() = 0.99 → Startwert 1697, darüber liegt im Bereich nichts; es muss abwärts gesucht werden.
    expect(['T0002', 'T0003']).toContain(selectPuzzle(db, { minRating: 1400, maxRating: 1700 }, () => 0.99)?.id);
  });

  it('liefert nie bereits versuchte oder ausgeschlossene Puzzles', async () => {
    await importPuzzleLines(db, csvLines());
    recordAttempt(db, 'T0002', true, 5000);
    for (let i = 0; i < 10; i++) expect(selectPuzzle(db, { minRating: 1400, maxRating: 1600 })?.id).toBe('T0003');
    expect(selectPuzzle(db, { minRating: 1400, maxRating: 1600, excludeIds: ['T0003'] })).toBeNull();
  });

  it('wandelt Züge, Themen und Eröffnungs-Tags in Listen um', async () => {
    await importPuzzleLines(db, csvLines());
    const p = selectPuzzle(db, { minRating: 1550, maxRating: 1550 });
    expect(p).toMatchObject({
      id: 'T0003',
      moves: ['g8h8', 'a1a8'],
      themes: ['fork', 'middlegame', 'short'],
      openingTags: ['Sicilian_Defense', 'Sicilian_Defense_Najdorf_Variation'],
      gameUrl: null,
    });
  });
});

describe('Puzzle-API', () => {
  let db: Db;
  const app = () =>
    buildApp({
      db,
      chesscom: {} as ChesscomClient,
      lichess: {} as LichessClient,
      config: { lichessTokenConfigured: true },
    });
  beforeEach(async () => {
    db = openDb(':memory:');
    resetThemeCache();
    await importPuzzleLines(db, csvLines());
  });

  it('GET /api/puzzles/stats zählt Puzzles, Themen und Versuche', async () => {
    db.insert(accounts)
      .values({
        platform: 'lichess',
        username: 'TestSpieler',
        profileUrl: 'https://lichess.org/@/TestSpieler',
        currentRatings: [{ timeClass: 'puzzle', rating: 1777, rd: 80, provisional: false, games: 10, best: null, record: null }],
      })
      .run();
    recordAttempt(db, 'T0001', true, 1000);
    recordAttempt(db, 'T0002', false, 1000);
    const stats = (await app().inject({ method: 'GET', url: '/api/puzzles/stats' })).json<PuzzleStatsResponse>();
    // suggestedRating = eigenes Rating: Start bei 1777 (Lichess), danach durch die zwei Versuche verändert
    expect(stats).toMatchObject({ total: 5, minRating: 1200, maxRating: 1913, attempts: { total: 2, solved: 1 } });
    expect(Math.abs(stats.suggestedRating - 1777)).toBeLessThan(200);
    expect(stats.themes.slice(0, 3)).toEqual([
      { theme: 'endgame', count: 2 },
      { theme: 'middlegame', count: 2 },
      { theme: 'oneMove', count: 2 },
    ]);
  });

  it('GET /api/puzzles/stats schlägt ohne Lichess-Account 1500 vor', async () => {
    const stats = (await app().inject({ method: 'GET', url: '/api/puzzles/stats' })).json<PuzzleStatsResponse>();
    expect(stats.suggestedRating).toBe(1500);
  });

  it('GET /api/puzzles/next (manuell) liefert ein Puzzle oder null und prüft die Parameter', async () => {
    const res = (
      await app().inject({ method: 'GET', url: '/api/puzzles/next?mode=manual&min=1750&max=1850&theme=pin' })
    ).json<NextPuzzleResponse>();
    expect(res).toMatchObject({ kind: 'new', focusTheme: null, range: [1750, 1850], puzzle: { id: 'T0004' } });
    const none = (await app().inject({ method: 'GET', url: '/api/puzzles/next?mode=manual&min=100&max=200' })).json<NextPuzzleResponse>();
    expect(none.puzzle).toBeNull();
    expect((await app().inject({ method: 'GET', url: '/api/puzzles/next?mode=manual&min=1600&max=1400' })).statusCode).toBe(400);
    expect((await app().inject({ method: 'GET', url: '/api/puzzles/next?mode=manual' })).statusCode).toBe(400);
    expect((await app().inject({ method: 'GET', url: '/api/puzzles/next?mode=manual&min=1&max=2&theme=a%20b' })).statusCode).toBe(400);
  });

  it('GET /api/puzzles/next (automatisch) sucht um das eigene Rating', async () => {
    // Ohne Lichess-Account: Start bei 1500 → Bereich 1400–1600
    const res = (await app().inject({ method: 'GET', url: '/api/puzzles/next' })).json<NextPuzzleResponse>();
    expect(res.kind).toBe('new');
    expect(['T0002', 'T0003']).toContain(res.puzzle?.id);
    expect(res.range?.[1]! - res.range?.[0]!).toBeGreaterThanOrEqual(200);
  });

  it('POST /api/puzzles/:id/attempt speichert den Versuch', async () => {
    const ok = await app().inject({ method: 'POST', url: '/api/puzzles/T0001/attempt', payload: { solved: true, timeMs: 4200 } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ kind: 'new', rating: { before: 1500 }, review: null });
    expect(db.select().from(puzzleAttempts).all()).toMatchObject([{ puzzleId: 'T0001', solved: true, timeMs: 4200, kind: 'new' }]);
    expect((await app().inject({ method: 'POST', url: '/api/puzzles/XXXX/attempt', payload: { solved: true, timeMs: 1 } })).statusCode).toBe(404);
    expect((await app().inject({ method: 'POST', url: '/api/puzzles/T0001/attempt', payload: { solved: 'ja' } })).statusCode).toBe(400);
  });
});
