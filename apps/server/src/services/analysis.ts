/**
 * Analyse einer eigenen Partie mit einer Engine (Phase 5).
 *
 * Ablauf pro Partie:
 * 1. PGN mit chess.js einlesen → Stellung vor jedem Halbzug.
 * 2. Jede Stellung einmal bewerten (Suchbudget in Knoten). Die Bewertung nach
 *    einem Zug ist die Bewertung der nächsten Stellung, daher genügt ein
 *    Suchlauf pro Halbzug.
 * 3. Gewinnwahrscheinlichkeit, Genauigkeit und Einstufung je Zug berechnen.
 * 4. Für eigene Fehler/Patzer prüfen, ob es genau einen klar besten Zug gab
 *    (zweite Suche mit MultiPV 2). Nur dann wird daraus eine Trainingsaufgabe.
 */
import { Chess } from 'chess.js';
import { eq } from 'drizzle-orm';
import type { AnalyzedMove, GamePhase, MoveCounts, PieceColor, Score } from '@schach/shared';
import type { Db } from '../db/client.js';
import { gameAnalyses, mistakeTasks } from '../db/schema.js';
import type { Engine } from '../lib/engine.js';
import { classifyMove, gameAccuracy, gamePhase, moveAccuracy, toWhitePov, winPercent } from '../lib/evaluation.js';

/** Standard-Suchbudget pro Stellung: ca. 0,15 s mit Stockfish-WASM (lite). */
export const DEFAULT_NODES = 150_000;
/** Mit dem besten Zug darf die Stellung für mich nicht schon verloren sein (Gewinnwahrscheinlichkeit in %). */
export const TASK_MIN_WIN_BEFORE = 30;
/** So viele Prozentpunkte muss der beste Zug besser sein als der zweitbeste, damit die Lösung eindeutig ist. */
export const TASK_MIN_GAP = 10;

interface ParsedMove {
  san: string;
  uci: string;
  color: 'w' | 'b';
  before: string;
  after: string;
}

/** Liest eine PGN. Wirft bei ungültiger PGN. */
export function parsePgn(pgn: string): { initialFen: string; moves: ParsedMove[] } {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const history = chess.history({ verbose: true });
  const initialFen = history[0]?.before ?? chess.fen();
  return {
    initialFen,
    moves: history.map((m) => ({
      san: m.san,
      uci: m.from + m.to + (m.promotion ?? ''),
      color: m.color,
      before: m.before,
      after: m.after,
    })),
  };
}

function uciToSan(fen: string, uci: string): string | null {
  try {
    const chess = new Chess(fen);
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return null;
  }
}

/** Bewertung einer Stellung aus Sicht von Weiß und bester Zug. Endstellungen ohne Engine. */
async function evaluate(engine: Engine, fen: string, nodes: number): Promise<{ score: Score; win: number; best: string | null }> {
  const chess = new Chess(fen);
  const stm = chess.turn();
  if (chess.isCheckmate()) {
    // Matt: die Seite am Zug hat verloren. mate 0 = "Matt auf dem Brett", Vorzeichen über `win`.
    return { score: { mate: 0 }, win: stm === 'w' ? 0 : 100, best: null };
  }
  if (chess.isStalemate() || chess.isInsufficientMaterial()) return { score: { cp: 0 }, win: 50, best: null };
  const lines = await engine.analyse(fen, { nodes });
  const top = lines[0];
  if (!top) return { score: { cp: 0 }, win: 50, best: null };
  const score = toWhitePov(top.score, stm);
  return { score, win: winPercent(score), best: top.move };
}

export interface TaskCandidate {
  ply: number;
  fen: string;
  moves: string[];
  severity: 'mistake' | 'blunder';
  phase: GamePhase;
  playedSan: string;
  bestSan: string;
  winBest: number;
  winPlayed: number;
}

export interface GameAnalysisResult {
  initialFen: string;
  startWin: number;
  moves: AnalyzedMove[];
  accuracy: number | null;
  opponentAccuracy: number | null;
  counts: MoveCounts;
  tasks: TaskCandidate[];
}

/** Analysiert eine Partie. `color` = meine Farbe. */
export async function analyzeGame(
  engine: Engine,
  pgn: string,
  color: PieceColor,
  opts: { nodes?: number; shouldStop?: () => boolean } = {},
): Promise<GameAnalysisResult> {
  const nodes = opts.nodes ?? DEFAULT_NODES;
  const { initialFen, moves } = parsePgn(pgn);
  await engine.newGame();

  const fens = [initialFen, ...moves.map((m) => m.after)];
  const evals: Array<{ score: Score; win: number; best: string | null }> = [];
  for (const fen of fens) {
    if (opts.shouldStop?.()) throw new AnalysisCancelled();
    evals.push(await evaluate(engine, fen, nodes));
  }
  const wins = evals.map((e) => e.win);
  const me = color === 'white' ? 'w' : 'b';
  const pov = (win: number, side: 'w' | 'b') => (side === 'w' ? win : 100 - win);

  const counts: MoveCounts = { inaccuracy: 0, mistake: 0, blunder: 0 };
  const analyzed: AnalyzedMove[] = [];
  const tasks: TaskCandidate[] = [];

  for (let i = 0; i < moves.length; i++) {
    const m = moves[i]!;
    const before = pov(wins[i]!, m.color);
    const after = pov(wins[i + 1]!, m.color);
    const best = evals[i]!.best;
    // Der Zug der Engine selbst ist nie ein Fehler (Schwankungen durch das Knotenbudget ignorieren).
    const cls = best === m.uci ? null : classifyMove(before, after);
    const phase = gamePhase(m.before, i);
    analyzed.push({
      ply: i + 1,
      san: m.san,
      uci: m.uci,
      eval: evals[i + 1]!.score,
      win: wins[i + 1]!,
      bestUci: best,
      bestSan: best ? uciToSan(m.before, best) : null,
      accuracy: best === m.uci ? 100 : moveAccuracy(before, after),
      class: cls,
      phase,
    });
    if (m.color !== me || !cls) continue;
    counts[cls]++;

    // Aufgabe nur bei Fehler/Patzer, mit vorherigem Gegnerzug, aus nicht verlorener Stellung.
    if (cls === 'inaccuracy' || i === 0 || before < TASK_MIN_WIN_BEFORE) continue;
    if (opts.shouldStop?.()) throw new AnalysisCancelled();
    const lines = await engine.analyse(m.before, { nodes: nodes * 2, multiPv: 2 });
    if (lines.length < 2) continue; // nur ein legaler Zug: keine Aufgabe
    const winBest = pov(winPercent(toWhitePov(lines[0]!.score, m.color)), m.color);
    const winSecond = pov(winPercent(toWhitePov(lines[1]!.score, m.color)), m.color);
    const bestMove = lines[0]!.move;
    if (bestMove === m.uci || winBest - winSecond < TASK_MIN_GAP || winBest - after < TASK_MIN_GAP) continue;
    const bestSan = uciToSan(m.before, bestMove);
    if (!bestSan) continue;
    tasks.push({
      ply: i + 1,
      fen: moves[i - 1]!.before,
      moves: [moves[i - 1]!.uci, bestMove],
      severity: cls,
      phase,
      playedSan: m.san,
      bestSan,
      winBest,
      winPlayed: after,
    });
  }

  return {
    initialFen,
    startWin: wins[0]!,
    moves: analyzed,
    accuracy: gameAccuracy(wins, color),
    opponentAccuracy: gameAccuracy(wins, color === 'white' ? 'black' : 'white'),
    counts,
    tasks,
  };
}

export class AnalysisCancelled extends Error {
  constructor() {
    super('Analyse abgebrochen');
  }
}

/** Speichert das Ergebnis. Bestehende Aufgaben (mit Übungsstand) bleiben erhalten. */
export function saveAnalysis(
  db: Db,
  gameId: string,
  result: GameAnalysisResult,
  meta: { engine: string; nodes: number; now?: number },
) {
  const now = meta.now ?? Date.now();
  const row = {
    gameId,
    analyzedAt: now,
    engine: meta.engine,
    nodes: meta.nodes,
    accuracy: result.accuracy,
    opponentAccuracy: result.opponentAccuracy,
    inaccuracies: result.counts.inaccuracy,
    mistakes: result.counts.mistake,
    blunders: result.counts.blunder,
    startWin: result.startWin,
    moves: result.moves,
  };
  db.transaction(() => {
    db.insert(gameAnalyses).values(row).onConflictDoUpdate({ target: gameAnalyses.gameId, set: row }).run();
    for (const t of result.tasks) {
      db.insert(mistakeTasks)
        .values({ id: `${gameId}#${t.ply}`, gameId, createdAt: now, ...t })
        .onConflictDoNothing()
        .run();
    }
  });
}

export function hasAnalysis(db: Db, gameId: string): boolean {
  return !!db.select({ id: gameAnalyses.gameId }).from(gameAnalyses).where(eq(gameAnalyses.gameId, gameId)).get();
}
