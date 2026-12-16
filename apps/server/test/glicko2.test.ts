import { describe, expect, it } from 'vitest';
import { MAX_RD, MIN_RD, glicko2Update, inflateForIdle, ratePuzzleAttempt } from '../src/lib/glicko2.js';

const DAY = 24 * 60 * 60 * 1000;

describe('Glicko-2', () => {
  it('rechnet das Beispiel aus Glickmans Papier nach', () => {
    // Spieler 1500/200/0,06 gegen 1400/30 (Sieg), 1550/100 (Niederlage), 1700/300 (Niederlage), τ = 0,5
    const res = glicko2Update({ rating: 1500, rd: 200, volatility: 0.06 }, [
      { rating: 1400, rd: 30, score: 1 },
      { rating: 1550, rd: 100, score: 0 },
      { rating: 1700, rd: 300, score: 0 },
    ]);
    expect(res.rating).toBeCloseTo(1464.06, 1);
    expect(res.rd).toBeCloseTo(151.52, 1);
    expect(res.volatility).toBeCloseTo(0.05999, 4);
  });

  it('ohne Ergebnisse wächst nur die RD', () => {
    const res = glicko2Update({ rating: 1700, rd: 100, volatility: 0.06 }, []);
    expect(res.rating).toBe(1700);
    expect(res.rd).toBeGreaterThan(100);
  });

  it('Sieg gegen stärkeres Puzzle bringt mehr als gegen schwächeres', () => {
    const me = { rating: 1500, rd: 80, volatility: 0.06 };
    const hard = ratePuzzleAttempt(me, { rating: 1800, rd: 75 }, true).rating - 1500;
    const easy = ratePuzzleAttempt(me, { rating: 1200, rd: 75 }, true).rating - 1500;
    expect(hard).toBeGreaterThan(easy);
    expect(easy).toBeGreaterThan(0);
    expect(ratePuzzleAttempt(me, { rating: 1500, rd: 75 }, false).rating).toBeLessThan(1500);
  });

  it('hohe RD bewegt das Rating stärker', () => {
    const puzzle = { rating: 1500, rd: 75 };
    const unsure = ratePuzzleAttempt({ rating: 1500, rd: 300, volatility: 0.06 }, puzzle, true).rating - 1500;
    const sure = ratePuzzleAttempt({ rating: 1500, rd: 60, volatility: 0.06 }, puzzle, true).rating - 1500;
    expect(unsure).toBeGreaterThan(3 * sure);
  });

  it('hält die RD zwischen den Grenzen', () => {
    // Pro Versuch kommt σ² dazu, daher pendelt sich die RD bei ca. 60 ein und fällt nicht gegen 0.
    let r = { rating: 1500, rd: 200, volatility: 0.06 };
    for (let i = 0; i < 500; i++) r = ratePuzzleAttempt(r, { rating: 1500, rd: 60 }, i % 2 === 0);
    expect(r.rd).toBeGreaterThanOrEqual(MIN_RD);
    expect(r.rd).toBeLessThan(65);
    expect(ratePuzzleAttempt({ rating: 1500, rd: MIN_RD, volatility: 0.001 }, { rating: 1500, rd: 45 }, true).rd).toBeGreaterThanOrEqual(MIN_RD);
    expect(inflateForIdle({ rating: 1500, rd: 300, volatility: 0.06 }, 10_000 * DAY).rd).toBe(MAX_RD);
  });

  it('Pausen erhöhen die Unsicherheit erst ab einem vollen Tag', () => {
    const r = { rating: 1500, rd: 60, volatility: 0.06 };
    expect(inflateForIdle(r, 23 * 60 * 60 * 1000)).toEqual(r);
    expect(inflateForIdle(r, 30 * DAY).rd).toBeGreaterThan(70);
  });
});
