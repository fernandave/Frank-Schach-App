/**
 * Ablauf eines Puzzles (ohne UI, daher gut testbar).
 *
 * Format der Lichess-Puzzle-Datenbank: Die FEN ist die Stellung VOR dem
 * ersten Zug, und der erste Zug in `moves` ist der Zug des GEGNERS. Erst
 * danach ist der Spieler am Zug. Die Züge wechseln sich ab:
 *   moves[0] Gegner, moves[1] Spieler, moves[2] Gegner, moves[3] Spieler, …
 *
 * Wie bei Lichess gilt ein anderer Zug als der gespeicherte auch als richtig,
 * wenn er sofort matt setzt.
 */
import { Chess, type Move } from 'chess.js';
import type { PieceColor, PuzzleLine } from './index.js';

export type PuzzleStatus = 'opponent' | 'player' | 'solved';

export type MoveOutcome =
  /** Zug ist nach den Regeln nicht möglich; Stellung unverändert */
  | { kind: 'illegal' }
  /** Falscher Zug; er wurde zurückgenommen, der Spieler kann es erneut versuchen */
  | { kind: 'wrong' }
  /** Richtiger Zug; als Nächstes zieht der Gegner (playOpponent) */
  | { kind: 'correct'; move: Move }
  /** Richtiger letzter Zug: Puzzle gelöst */
  | { kind: 'solved'; move: Move };

/** Zerlegt einen UCI-Zug wie "e7e8q" in Felder und Umwandlungsfigur. */
export function parseUci(uci: string): { from: string; to: string; promotion?: string } {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci.length > 4 && { promotion: uci[4] }) };
}

export function moveToUci(m: Pick<Move, 'from' | 'to' | 'promotion'>): string {
  return `${m.from}${m.to}${m.promotion ?? ''}`;
}

export class PuzzleSession {
  readonly chess: Chess;
  readonly playerColor: PieceColor;
  /** Index des nächsten Zugs in puzzle.moves */
  private index = 0;
  /** Mindestens ein falscher Zug gespielt */
  mistakes = 0;
  /** Lösung (ganz oder teilweise) angezeigt */
  revealed = false;
  /** Letzter gespielter Zug (für die Hervorhebung auf dem Brett) */
  lastMove: Move | null = null;

  constructor(readonly puzzle: PuzzleLine) {
    this.chess = new Chess(puzzle.fen);
    // Der Spieler hat die Farbe, die NACH dem ersten (gegnerischen) Zug am Zug ist.
    this.playerColor = this.chess.turn() === 'w' ? 'black' : 'white';
  }

  get fen(): string {
    return this.chess.fen();
  }

  get status(): PuzzleStatus {
    if (this.index >= this.puzzle.moves.length) return 'solved';
    return this.index % 2 === 0 ? 'opponent' : 'player';
  }

  /** Gelöst ohne Fehler und ohne Hilfe: zählt als Erfolg. */
  get clean(): boolean {
    return this.status === 'solved' && this.mistakes === 0 && !this.revealed;
  }

  /** Erwarteter nächster Zug (UCI) oder null, wenn das Puzzle zu Ende ist. */
  get expected(): string | null {
    return this.puzzle.moves[this.index] ?? null;
  }

  /** Spielt den nächsten Zug des Gegners. Gibt null zurück, wenn der Spieler dran ist. */
  playOpponent(): Move | null {
    if (this.status !== 'opponent') return null;
    return this.applyExpected();
  }

  /**
   * Versucht einen Zug des Spielers.
   * Ohne Angabe der Umwandlungsfigur wird die der Lösung genommen, falls
   * Start- und Zielfeld passen, sonst eine Dame.
   */
  tryMove(from: string, to: string, promotion?: string): MoveOutcome {
    if (this.status !== 'player') return { kind: 'illegal' };
    const expected = parseUci(this.expected!);
    const promo = promotion ?? (expected.from === from && expected.to === to ? expected.promotion : undefined) ?? 'q';

    let move: Move;
    try {
      move = this.chess.move({ from, to, promotion: this.needsPromotion(from, to) ? promo : undefined });
    } catch {
      return { kind: 'illegal' };
    }

    const isExpected = moveToUci(move) === this.expected;
    if (!isExpected && !this.chess.isCheckmate()) {
      this.chess.undo();
      this.mistakes++;
      return { kind: 'wrong' };
    }

    this.lastMove = move;
    // Ein abweichendes Matt beendet das Puzzle sofort.
    this.index = isExpected ? this.index + 1 : this.puzzle.moves.length;
    const done = this.index >= this.puzzle.moves.length;
    return done ? { kind: 'solved', move } : { kind: 'correct', move };
  }

  /** Startfeld des erwarteten Zugs (für einen Hinweis). Zählt als Hilfe. */
  hint(): string | null {
    if (this.status !== 'player') return null;
    this.revealed = true;
    return parseUci(this.expected!).from;
  }

  /** Spielt den richtigen Zug für den Spieler. Zählt als Hilfe. */
  revealMove(): Move | null {
    if (this.status !== 'player') return null;
    this.revealed = true;
    return this.applyExpected();
  }

  private applyExpected(): Move {
    const m = this.chess.move(parseUci(this.puzzle.moves[this.index]!));
    this.lastMove = m;
    this.index++;
    return m;
  }

  private needsPromotion(from: string, to: string): boolean {
    const piece = this.chess.get(from as Parameters<Chess['get']>[0]);
    return piece?.type === 'p' && (to[1] === '8' || to[1] === '1');
  }
}

/**
 * Deutsche Namen der häufigsten Lichess-Themen. Unbekannte Themen werden
 * mit ihrem Originalnamen angezeigt.
 */
export const THEME_LABELS: Record<string, string> = {
  advancedPawn: 'Vorgerückter Bauer',
  advantage: 'Vorteil',
  anastasiaMate: 'Anastasias Matt',
  arabianMate: 'Arabisches Matt',
  attackingF2F7: 'Angriff auf f2/f7',
  attraction: 'Hinlenkung',
  backRankMate: 'Grundreihenmatt',
  bishopEndgame: 'Läuferendspiel',
  bodenMate: 'Bodens Matt',
  capturingDefender: 'Verteidiger schlagen',
  castling: 'Rochade',
  clearance: 'Räumung',
  crushing: 'Entscheidender Vorteil',
  defensiveMove: 'Verteidigungszug',
  deflection: 'Ablenkung',
  discoveredAttack: 'Abzugsangriff',
  discoveredCheck: 'Abzugsschach',
  collinearMove: 'Zug auf derselben Linie',
  operaMate: 'Opernmatt',
  pillsburysMate: 'Pillsbury-Matt',
  epauletteMate: 'Epaulettenmatt',
  cornerMate: 'Eckmatt',
  triangleMate: 'Dreiecksmatt',
  swallowstailMate: 'Schwalbenschwanzmatt',
  morphysMate: 'Morphy-Matt',
  killBoxMate: 'Kill-Box-Matt',
  blindSwineMate: 'Blinde-Schweine-Matt',
  vukovicMate: 'Vuković-Matt',
  balestraMate: 'Balestra-Matt',
  doubleBishopMate: 'Matt mit zwei Läufern',
  doubleCheck: 'Doppelschach',
  dovetailMate: 'Schwalbenschwanzmatt',
  endgame: 'Endspiel',
  enPassant: 'En passant',
  equality: 'Ausgleich',
  exposedKing: 'Ungeschützter König',
  fork: 'Gabel',
  hangingPiece: 'Hängende Figur',
  hookMate: 'Hakenmatt',
  interference: 'Unterbrechung',
  intermezzo: 'Zwischenzug',
  kingsideAttack: 'Königsangriff',
  knightEndgame: 'Springerendspiel',
  long: 'Lange Aufgabe',
  master: 'Meisterpartie',
  masterVsMaster: 'Meister gegen Meister',
  mate: 'Matt',
  mateIn1: 'Matt in 1',
  mateIn2: 'Matt in 2',
  mateIn3: 'Matt in 3',
  mateIn4: 'Matt in 4',
  mateIn5: 'Matt in 5+',
  middlegame: 'Mittelspiel',
  oneMove: 'Ein Zug',
  opening: 'Eröffnung',
  pawnEndgame: 'Bauernendspiel',
  pin: 'Fesselung',
  promotion: 'Umwandlung',
  queenEndgame: 'Damenendspiel',
  queenRookEndgame: 'Dame-Turm-Endspiel',
  queensideAttack: 'Damenflügelangriff',
  quietMove: 'Stiller Zug',
  rookEndgame: 'Turmendspiel',
  sacrifice: 'Opfer',
  short: 'Kurze Aufgabe',
  skewer: 'Spieß',
  smotheredMate: 'Ersticktes Matt',
  superGM: 'Super-GM-Partie',
  trappedPiece: 'Gefangene Figur',
  underPromotion: 'Unterverwandlung',
  veryLong: 'Sehr lange Aufgabe',
  xRayAttack: 'Röntgenangriff',
  zugzwang: 'Zugzwang',
};

export function themeLabel(theme: string): string {
  return THEME_LABELS[theme] ?? theme;
}
