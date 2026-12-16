import { describe, expect, it } from 'vitest';
import {
  classifyMove,
  gameAccuracy,
  gamePhase,
  moveAccuracy,
  toWhitePov,
  winPercent,
} from '../src/lib/evaluation.js';
import { parseInfoLine } from '../src/lib/engine.js';

describe('Bewertung', () => {
  it('rechnet Centipawns in Gewinnwahrscheinlichkeit um (wie Lichess)', () => {
    expect(winPercent({ cp: 0 })).toBe(50);
    expect(winPercent({ cp: 100 })).toBeCloseTo(59.1, 1);
    expect(winPercent({ cp: -100 })).toBeCloseTo(40.9, 1);
    // gekappt bei ±1000
    expect(winPercent({ cp: 5000 })).toBe(winPercent({ cp: 1000 }));
    expect(winPercent({ mate: 3 })).toBe(100);
    expect(winPercent({ mate: -1 })).toBe(0);
  });

  it('dreht die Sicht für Schwarz am Zug um', () => {
    expect(toWhitePov({ cp: 50 }, 'b')).toEqual({ cp: -50 });
    expect(toWhitePov({ mate: 2 }, 'b')).toEqual({ mate: -2 });
    expect(toWhitePov({ cp: 50 }, 'w')).toEqual({ cp: 50 });
  });

  it('Zug-Genauigkeit: 100 ohne Verlust, sinkt mit dem Verlust', () => {
    expect(moveAccuracy(60, 60)).toBeCloseTo(100, 0);
    expect(moveAccuracy(60, 70)).toBeCloseTo(100, 0); // Verbesserung zählt nicht über 100
    expect(moveAccuracy(60, 50)).toBeCloseTo(63.4, 0);
    expect(moveAccuracy(90, 10)).toBeLessThan(5);
  });

  it('stuft nach 5 / 10 / 15 Prozentpunkten ein', () => {
    expect(classifyMove(50, 46)).toBeNull();
    expect(classifyMove(50, 45)).toBe('inaccuracy');
    expect(classifyMove(50, 40)).toBe('mistake');
    expect(classifyMove(50, 35)).toBe('blunder');
  });

  it('Partie-Genauigkeit: fehlerfrei nahe 100, ein Patzer drückt sie deutlich', () => {
    const clean = Array(41).fill(50);
    expect(gameAccuracy(clean, 'white')).toBeGreaterThan(99);
    // Schwarz patzt in Halbzug 20 (Index 19→20): Weiß steht danach auf Gewinn.
    const blunder = clean.map((_, i) => (i >= 20 ? 90 : 50));
    const black = gameAccuracy(blunder, 'black')!;
    const white = gameAccuracy(blunder, 'white')!;
    expect(white).toBeGreaterThan(99);
    expect(black).toBeLessThan(80);
    expect(gameAccuracy([50], 'white')).toBeNull();
  });

  it('erkennt die Spielphase', () => {
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    expect(gamePhase(start, 0)).toBe('opening');
    expect(gamePhase(start, 30)).toBe('middlegame');
    expect(gamePhase('4k3/8/8/8/8/8/4P3/R3K2R w - - 0 40', 60)).toBe('endgame');
    // Turm + Läufer gegen Turm + Läufer = 16 Punkte → Endspiel
    expect(gamePhase('2b1r1k1/5ppp/8/8/8/8/5PPP/2B1R1K1 w - - 0 30', 12)).toBe('endgame');
  });
});

describe('UCI-Ausgabe', () => {
  it('liest Bewertung, MultiPV und Variante', () => {
    expect(
      parseInfoLine('info depth 18 seldepth 25 multipv 2 score cp -35 nodes 150000 nps 800000 time 190 pv e7e5 g1f3 b8c6'),
    ).toEqual({ multipv: 2, line: { move: 'e7e5', score: { cp: -35 }, pv: ['e7e5', 'g1f3', 'b8c6'] } });
    expect(parseInfoLine('info depth 5 score mate -3 pv h7h6 d1h5')).toEqual({
      multipv: 1,
      line: { move: 'h7h6', score: { mate: -3 }, pv: ['h7h6', 'd1h5'] },
    });
  });

  it('überspringt Schranken und Zeilen ohne Variante', () => {
    expect(parseInfoLine('info depth 10 score cp 20 lowerbound nodes 100 pv e2e4')).toBeNull();
    expect(parseInfoLine('info depth 0 score mate 0')).toBeNull();
    expect(parseInfoLine('info string NNUE evaluation enabled')).toBeNull();
    expect(parseInfoLine('bestmove e2e4 ponder e7e5')).toBeNull();
  });
});
