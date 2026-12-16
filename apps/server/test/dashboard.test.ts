import { describe, expect, it } from 'vitest';
import {
  buildMonthStats,
  buildOpeningStats,
  buildRatingSeries,
  computeDashboard,
  score,
  type DashboardGame,
} from '../src/services/dashboard.js';

function game(over: Partial<DashboardGame>): DashboardGame {
  return {
    id: Math.random().toString(36),
    platform: 'lichess',
    playedAt: Date.UTC(2024, 0, 10),
    timeClass: 'blitz',
    rated: true,
    color: 'white',
    result: 'win',
    myRating: 1500,
    opponent: 'Gegner',
    opponentRating: 1500,
    eco: null,
    openingName: null,
    url: null,
    ...over,
  };
}

describe('Dashboard-Kennzahlen', () => {
  it('berechnet die Punkte-Quote (Remis = halber Punkt)', () => {
    expect(score({ win: 1, draw: 1, loss: 2 })).toBe(0.375);
    expect(score({ win: 0, draw: 0, loss: 0 })).toBe(0);
  });

  it('zählt gesamt und nach Farbe', () => {
    const res = computeDashboard(
      [game({ result: 'win' }), game({ color: 'black', result: 'loss' }), game({ color: 'black', result: 'draw' })],
      [],
      [],
    );
    expect(res.totals).toEqual({ win: 1, draw: 1, loss: 1, games: 3, score: 0.5 });
    expect(res.byColor.white).toEqual({ win: 1, draw: 0, loss: 0, games: 1, score: 1 });
    expect(res.byColor.black).toEqual({ win: 0, draw: 1, loss: 1, games: 2, score: 0.25 });
  });

  it('gruppiert Eröffnungen nach Familie und Farbe, häufigster ECO gewinnt', () => {
    const stats = buildOpeningStats([
      game({ openingName: 'Sicilian Defense: Najdorf Variation', eco: 'B90', color: 'black' }),
      game({ openingName: 'Sicilian Defense: Alapin Variation', eco: 'B22', color: 'black', result: 'loss' }),
      game({ openingName: 'Sicilian Defense Alapin Variation', eco: 'B22', color: 'black', platform: 'chesscom' }),
      game({ openingName: 'Sicilian Defense', eco: 'B20', color: 'white' }),
      game({ openingName: null }),
    ]);
    expect(stats).toEqual([
      { name: 'Sicilian Defense', color: 'black', eco: 'B22', games: 3, win: 2, draw: 0, loss: 1, score: 2 / 3 },
      { name: 'Sicilian Defense', color: 'white', eco: 'B20', games: 1, win: 1, draw: 0, loss: 0, score: 1 },
    ]);
  });

  it('führt Chess.com- und Lichess-Schreibweisen zusammen und zeigt die Lichess-Schreibweise', () => {
    const stats = buildOpeningStats([
      game({ platform: 'chesscom', openingName: 'Caro Kann Defense Advance Variation' }),
      game({ platform: 'lichess', openingName: 'Caro-Kann Defense: Advance Variation' }),
      game({ platform: 'chesscom', openingName: 'Queens Pawn Opening Chigorin Variation' }),
    ]);
    expect(stats.map((s) => [s.name, s.games])).toEqual([
      ['Caro-Kann Defense', 2],
      ["Queen's Pawn Game", 1],
    ]);
  });

  it('fasst Monate in UTC zusammen', () => {
    expect(
      buildMonthStats([
        game({ playedAt: Date.UTC(2024, 1, 1), result: 'loss' }),
        game({ playedAt: Date.UTC(2024, 0, 31, 23, 59) }),
        game({ playedAt: Date.UTC(2024, 0, 1) }),
      ]),
    ).toEqual([
      { month: '2024-01', win: 2, draw: 0, loss: 0 },
      { month: '2024-02', win: 0, draw: 0, loss: 1 },
    ]);
  });

  it('verdichtet den Rating-Verlauf auf den letzten Wert je Tag', () => {
    const day = Date.UTC(2024, 0, 10);
    const series = buildRatingSeries([
      { platform: 'chesscom', timeClass: 'rapid', rating: 1210, recordedAt: day + 5_000 },
      { platform: 'chesscom', timeClass: 'rapid', rating: 1200, recordedAt: day + 1_000 },
      { platform: 'chesscom', timeClass: 'rapid', rating: 1190, recordedAt: day - 1_000 },
      { platform: 'chesscom', timeClass: 'blitz', rating: 900, recordedAt: day },
    ]);
    expect(series).toEqual([
      { platform: 'chesscom', timeClass: 'blitz', points: [{ t: day, rating: 900 }] },
      {
        platform: 'chesscom',
        timeClass: 'rapid',
        points: [
          { t: day - 86_400_000, rating: 1190 },
          { t: day, rating: 1210 },
        ],
      },
    ]);
  });

  it('liefert die neuesten Partien zuerst und sortiert die Zeitkontrollen', () => {
    const res = computeDashboard(
      [game({ id: 'alt', playedAt: 1 }), game({ id: 'neu', playedAt: 2 })],
      [],
      ['puzzle', 'rapid', 'bullet', 'rapid'],
    );
    expect(res.recentGames.map((g) => g.id)).toEqual(['neu', 'alt']);
    expect(res.availableTimeClasses).toEqual(['bullet', 'rapid', 'puzzle']);
  });
});
