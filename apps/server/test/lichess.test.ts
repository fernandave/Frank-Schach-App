import { describe, expect, it } from 'vitest';
import {
  lichessHistoryToPoints,
  lichessPointToTimestamp,
  mapLichessPerfs,
  type LichessRatingHistoryEntry,
  type LichessUser,
} from '../src/clients/lichess.js';
import user from './fixtures/lichess-user.json' with { type: 'json' };
import history from './fixtures/lichess-rating-history.json' with { type: 'json' };

describe('Lichess-Mapping', () => {
  it('lässt Zeitkontrollen ohne Partien weg und ignoriert storm/racer', () => {
    const ratings = mapLichessPerfs(user as LichessUser);
    expect(ratings.map((r) => r.timeClass)).toEqual(['ultraBullet', 'bullet', 'blitz', 'rapid', 'puzzle']);
  });

  it('markiert vorläufige Ratings', () => {
    const ratings = mapLichessPerfs(user as LichessUser);
    expect(ratings.find((r) => r.timeClass === 'ultraBullet')?.provisional).toBe(true);
    expect(ratings.find((r) => r.timeClass === 'rapid')).toMatchObject({ rating: 1850, rd: 60, games: 150, provisional: false });
  });
});

describe('Lichess-Rating-Verlauf', () => {
  it('behandelt den Monat als 0-basiert (0 = Januar)', () => {
    expect(new Date(lichessPointToTimestamp([2025, 0, 15, 1450])).toISOString()).toBe('2025-01-15T00:00:00.000Z');
    expect(new Date(lichessPointToTimestamp([2025, 11, 31, 1500])).toISOString()).toBe('2025-12-31T00:00:00.000Z');
    // [2025, 2, 31] ist der 31. März – wäre der Monat 1-basiert, gäbe es keinen 31. Februar.
    expect(new Date(lichessPointToTimestamp([2025, 2, 31, 1650])).toISOString()).toBe('2025-03-31T00:00:00.000Z');
  });

  it('übernimmt nur bekannte Zeitkontrollen und ignoriert Varianten', () => {
    const points = lichessHistoryToPoints(history as LichessRatingHistoryEntry[]);
    expect(points).toHaveLength(4);
    expect(points.map((p) => p.timeClass)).toEqual(['bullet', 'bullet', 'blitz', 'puzzle']);
  });
});
