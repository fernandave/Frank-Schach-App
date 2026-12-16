import { describe, expect, it } from 'vitest';
import { chesscomStatsToPoints, mapChesscomStats, normalizeChesscomUsername, type ChesscomStats } from '../src/clients/chesscom.js';
import stats from './fixtures/chesscom-stats.json' with { type: 'json' };

describe('Chess.com-Mapping', () => {
  it('ordnet nur die bekannten Zeitkontrollen zu (tactics/puzzle_rush werden ignoriert)', () => {
    const ratings = mapChesscomStats(stats as ChesscomStats);
    expect(ratings.map((r) => r.timeClass)).toEqual(['blitz', 'rapid', 'daily']);
  });

  it('übernimmt Rating, RD, Bestwert und Bilanz', () => {
    const rapid = mapChesscomStats(stats as ChesscomStats).find((r) => r.timeClass === 'rapid');
    expect(rapid).toEqual({
      timeClass: 'rapid',
      rating: 1200,
      rd: 100,
      provisional: false,
      games: 190,
      best: 1250,
      record: { win: 100, draw: 10, loss: 80 },
    });
  });

  it('kommt mit fehlenden Zeitkontrollen und leerer Antwort zurecht', () => {
    expect(mapChesscomStats({})).toEqual([]);
    expect(mapChesscomStats({ chess_bullet: {} })).toEqual([]);
  });

  it('rechnet Sekunden-Zeitstempel in Millisekunden um', () => {
    const points = chesscomStatsToPoints(stats as ChesscomStats);
    const rapid = points.find((p) => p.timeClass === 'rapid');
    expect(rapid?.recordedAt).toBe(1700000100 * 1000);
    expect(new Date(rapid!.recordedAt).getUTCFullYear()).toBe(2023);
  });

  it('schreibt Benutzernamen für URLs klein', () => {
    expect(normalizeChesscomUsername('  TestSpieler ')).toBe('testspieler');
  });
});
