import { describe, expect, it } from 'vitest';
import type { Puzzle } from '../src/index.js';
import { PuzzleSession, parseUci, themeLabel } from '../src/puzzle.js';

function puzzle(fen: string, moves: string): Puzzle {
  return {
    id: 'test',
    fen,
    moves: moves.split(' '),
    rating: 1500,
    ratingDeviation: 75,
    popularity: 90,
    nbPlays: 1000,
    themes: [],
    gameUrl: null,
    openingTags: [],
  };
}

/** Erstes Puzzle der Lichess-Datenbank (CC0). Schwarz zieht zuerst, gelöst wird mit Weiß. */
const P00008 = puzzle('r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2R1/PqP2bPP/7K b - - 0 24', 'f2g3 e6e7 b2b1 b3c1 b1c1 h6c1');

/** Konstruiert: nach Kh8 setzen sowohl Ra8 als auch Rb8 matt. */
const TWO_MATES = puzzle('6k1/5ppp/8/8/8/8/1R3PPP/R5K1 b - - 0 1', 'g8h8 a1a8');

describe('PuzzleSession', () => {
  it('der erste Zug gehört dem Gegner, der Spieler hat die andere Farbe', () => {
    const s = new PuzzleSession(P00008);
    expect(s.playerColor).toBe('white');
    expect(s.status).toBe('opponent');
    expect(s.tryMove('e6', 'e7')).toEqual({ kind: 'illegal' });
    expect(s.playOpponent()?.san).toBe('Bxg3');
    expect(s.status).toBe('player');
    expect(s.playOpponent()).toBeNull();
  });

  it('löst ein Puzzle mit mehreren Zügen', () => {
    const s = new PuzzleSession(P00008);
    s.playOpponent();
    expect(s.tryMove('e6', 'e7').kind).toBe('correct');
    expect(s.playOpponent()?.san).toBe('Qb1+');
    expect(s.tryMove('b3', 'c1').kind).toBe('correct');
    s.playOpponent();
    const last = s.tryMove('h6', 'c1');
    expect(last.kind).toBe('solved');
    expect(s.status).toBe('solved');
    expect(s.clean).toBe(true);
  });

  it('nimmt einen falschen Zug zurück und zählt den Fehler', () => {
    const s = new PuzzleSession(P00008);
    s.playOpponent();
    const before = s.fen;
    expect(s.tryMove('h6', 'h7')).toEqual({ kind: 'wrong' });
    expect(s.fen).toBe(before);
    expect(s.mistakes).toBe(1);
    expect(s.status).toBe('player');
    // Danach geht es normal weiter, zählt aber nicht mehr als sauber gelöst.
    s.tryMove('e6', 'e7');
    s.playOpponent();
    s.tryMove('b3', 'c1');
    s.playOpponent();
    s.tryMove('h6', 'c1');
    expect(s.status).toBe('solved');
    expect(s.clean).toBe(false);
  });

  it('erkennt regelwidrige Züge, ohne einen Fehler zu zählen', () => {
    const s = new PuzzleSession(P00008);
    s.playOpponent();
    expect(s.tryMove('a2', 'a5')).toEqual({ kind: 'illegal' });
    expect(s.mistakes).toBe(0);
  });

  it('akzeptiert ein anderes Matt als die gespeicherte Lösung', () => {
    const s = new PuzzleSession(TWO_MATES);
    s.playOpponent();
    expect(s.tryMove('b2', 'b8').kind).toBe('solved');
    expect(s.clean).toBe(true);
  });

  it('wählt bei der Umwandlung die Figur der Lösung (auch Unterverwandlung)', () => {
    const queen = new PuzzleSession(puzzle('8/4P3/8/8/8/8/k7/6K1 b - - 0 1', 'a2a3 e7e8q'));
    queen.playOpponent();
    expect(queen.tryMove('e7', 'e8')).toMatchObject({ kind: 'solved', move: { promotion: 'q' } });

    const knight = new PuzzleSession(puzzle('8/4P3/8/8/8/8/k7/6K1 b - - 0 1', 'a2a3 e7e8n'));
    knight.playOpponent();
    expect(knight.tryMove('e7', 'e8')).toMatchObject({ kind: 'solved', move: { promotion: 'n' } });
  });

  it('Hinweis und Lösung zeigen gelten als Hilfe', () => {
    const s = new PuzzleSession(P00008);
    s.playOpponent();
    expect(s.hint()).toBe('e6');
    expect(s.revealed).toBe(true);
    expect(s.revealMove()?.san).toBe('Rxe7');
    expect(s.status).toBe('opponent');
  });
});

describe('Hilfsfunktionen', () => {
  it('zerlegt UCI-Züge', () => {
    expect(parseUci('e2e4')).toEqual({ from: 'e2', to: 'e4' });
    expect(parseUci('e7e8q')).toEqual({ from: 'e7', to: 'e8', promotion: 'q' });
  });

  it('übersetzt Themen und lässt unbekannte stehen', () => {
    expect(themeLabel('fork')).toBe('Gabel');
    expect(themeLabel('irgendwas')).toBe('irgendwas');
  });
});
