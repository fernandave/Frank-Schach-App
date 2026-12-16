import { describe, expect, it } from 'vitest';
import { canonicalFamily, chesscomOpeningName, openingFamily, pgnHeader } from '../src/lib/openings.js';

describe('Eröffnungsnamen', () => {
  it('macht aus der Chess.com-URL einen lesbaren Namen ohne Züge', () => {
    expect(chesscomOpeningName('https://www.chess.com/openings/Petrovs-Defense-Classical-Variation-3...d6-4.Nf3')).toBe(
      "Petrov's Defense Classical Variation",
    );
    expect(chesscomOpeningName('https://www.chess.com/openings/Kings-Indian-Defense-Kings-Knight-Variation')).toBe(
      "King's Indian Defense King's Knight Variation",
    );
    expect(chesscomOpeningName('https://www.chess.com/openings/Sicilian-Defense-2.Nf3')).toBe('Sicilian Defense');
    expect(chesscomOpeningName('https://www.chess.com/openings/Pirc-Defense...3.f4-g6')).toBe('Pirc Defense');
    expect(chesscomOpeningName('https://www.chess.com/openings/Undefined')).toBeNull();
    expect(chesscomOpeningName(undefined)).toBeNull();
    expect(chesscomOpeningName('https://www.chess.com/game/live/1')).toBeNull();
  });

  it('ermittelt die Familie für beide Namensformate', () => {
    expect(openingFamily('Ruy Lopez: Exchange Variation')).toBe('Ruy Lopez');
    expect(openingFamily('Sicilian Defense')).toBe('Sicilian Defense');
    expect(openingFamily('Petrovs Defense Classical Variation')).toBe('Petrovs Defense');
    expect(openingFamily('Italian Game Two Knights Defense')).toBe('Italian Game');
    expect(openingFamily('Queens Gambit Declined Slav')).toBe('Queens Gambit Declined');
    expect(openingFamily('Caro Kann')).toBe('Caro Kann');
    expect(openingFamily(null)).toBeNull();
  });

  it('führt Schreibweisen beider Plattformen zusammen', () => {
    expect(canonicalFamily('Caro Kann Defense').key).toBe(canonicalFamily('Caro-Kann Defense').key);
    expect(canonicalFamily("Petrovs Defense").key).toBe(canonicalFamily("Petrov's Defense").key);
    expect(canonicalFamily('Queens Pawn Opening')).toEqual({ key: 'queenspawngame', displayName: "Queen's Pawn Game" });
    expect(canonicalFamily('Giuoco Piano Game').displayName).toBe('Italian Game');
    expect(canonicalFamily('Sicilian Defense')).toEqual({ key: 'siciliandefense', displayName: null });
  });

  it('liest PGN-Header', () => {
    const pgn = '[Event "Live Chess"]\n[ECO "C42"]\n\n1. e4 e5';
    expect(pgnHeader(pgn, 'ECO')).toBe('C42');
    expect(pgnHeader(pgn, 'Opening')).toBeNull();
    expect(pgnHeader(undefined, 'ECO')).toBeNull();
  });
});
