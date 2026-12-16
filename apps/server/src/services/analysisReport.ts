/**
 * Auswertung der Partie-Analysen und Training mit Aufgaben aus eigenen Fehlern.
 */
import { and, asc, count, desc, eq, isNull, lte, notInArray, sql } from 'drizzle-orm';
import {
  TIME_CLASS_ORDER,
  type AnalysisGameInfo,
  type AnalysisStatus,
  type AnalysisSummaryResponse,
  type AnalyzedGameSummary,
  type GameAnalysisResponse,
  type GamePhase,
  type MistakeAttemptResponse,
  type MistakeTask,
  type MistakeTaskCounts,
  type MoveCounts,
  type NextMistakeResponse,
  type PhaseStat,
  type TimeClass,
} from '@schach/shared';
import type { Db } from '../db/client.js';
import { gameAnalyses, games, mistakeTasks } from '../db/schema.js';
import { LEARNED_AFTER_DAYS, nextInterval } from './puzzleTraining.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const PHASES: GamePhase[] = ['opening', 'middlegame', 'endgame'];
const RECENT_GAMES = 50;

type GameRow = typeof games.$inferSelect;
type AnalysisRow = typeof gameAnalyses.$inferSelect;

function gameInfo(g: GameRow): AnalysisGameInfo {
  return {
    id: g.id,
    platform: g.platform,
    playedAt: g.playedAt,
    timeClass: g.timeClass,
    color: g.color,
    result: g.result,
    opponent: g.opponent,
    opponentRating: g.opponentRating,
    myRating: g.myRating,
    openingName: g.openingName,
    url: g.url,
  };
}

function summary(g: GameRow, a: AnalysisRow): AnalyzedGameSummary {
  return {
    ...gameInfo(g),
    accuracy: a.accuracy,
    opponentAccuracy: a.opponentAccuracy,
    counts: { inaccuracy: a.inaccuracies, mistake: a.mistakes, blunder: a.blunders },
  };
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function perGame(rows: AnalysisRow[]): MoveCounts {
  const n = Math.max(1, rows.length);
  return {
    inaccuracy: rows.reduce((a, r) => a + r.inaccuracies, 0) / n,
    mistake: rows.reduce((a, r) => a + r.mistakes, 0) / n,
    blunder: rows.reduce((a, r) => a + r.blunders, 0) / n,
  };
}

/** Rein: Kennzahlen aus analysierten Partien (Spiel + Analyse). */
export function computeAnalysisStats(rows: Array<{ game: GameRow; analysis: AnalysisRow }>) {
  const analyses = rows.map((r) => r.analysis);
  const accuracies = analyses.map((a) => a.accuracy).filter((x): x is number => x !== null);

  const byTimeClass = TIME_CLASS_ORDER.flatMap((tc) => {
    const sel = rows.filter((r) => r.game.timeClass === tc).map((r) => r.analysis);
    if (sel.length === 0) return [];
    return [
      {
        timeClass: tc,
        games: sel.length,
        accuracy: mean(sel.map((a) => a.accuracy).filter((x): x is number => x !== null)),
        perGame: perGame(sel),
      },
    ];
  });

  const phaseAcc = new Map<GamePhase, { accs: number[]; counts: MoveCounts }>(
    PHASES.map((p) => [p, { accs: [], counts: { inaccuracy: 0, mistake: 0, blunder: 0 } }]),
  );
  for (const { game, analysis } of rows) {
    const myParity = game.color === 'white' ? 1 : 0;
    for (const m of analysis.moves) {
      if (m.ply % 2 !== myParity) continue;
      const p = phaseAcc.get(m.phase)!;
      p.accs.push(m.accuracy);
      if (m.class) p.counts[m.class]++;
    }
  }
  const phases: PhaseStat[] = PHASES.map((phase) => {
    const p = phaseAcc.get(phase)!;
    return { phase, moves: p.accs.length, accuracy: mean(p.accs), ...p.counts };
  });

  const months = new Map<string, number[]>();
  for (const { game, analysis } of rows) {
    if (analysis.accuracy === null) continue;
    const month = new Date(game.playedAt).toISOString().slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), analysis.accuracy]);
  }
  const accuracyByMonth = [...months.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, accs]) => ({ month, games: accs.length, accuracy: mean(accs)! }));

  return {
    totals: { games: rows.length, accuracy: mean(accuracies), perGame: perGame(analyses) },
    byTimeClass,
    phases,
    accuracyByMonth,
  };
}

export function loadAnalysisSummary(db: Db, status: AnalysisStatus, now = Date.now()): AnalysisSummaryResponse {
  const rows = db
    .select({ game: games, analysis: gameAnalyses })
    .from(gameAnalyses)
    .innerJoin(games, eq(games.id, gameAnalyses.gameId))
    .orderBy(desc(games.playedAt))
    .all();

  const coverageRows = db
    .select({
      timeClass: games.timeClass,
      total: count(),
      analyzed: sql<number>`sum(case when ${gameAnalyses.gameId} is not null then 1 else 0 end)`,
    })
    .from(games)
    .leftJoin(gameAnalyses, eq(gameAnalyses.gameId, games.id))
    .groupBy(games.timeClass)
    .all();
  const coverage = TIME_CLASS_ORDER.flatMap((tc) => {
    const r = coverageRows.find((c) => c.timeClass === tc);
    return r ? [{ timeClass: tc as TimeClass, total: r.total, analyzed: Number(r.analyzed ?? 0) }] : [];
  });

  return {
    status,
    coverage,
    ...computeAnalysisStats(rows),
    games: rows.slice(0, RECENT_GAMES).map((r) => summary(r.game, r.analysis)),
    tasks: mistakeCounts(db, now),
  };
}

export function loadGameAnalysis(db: Db, gameId: string): GameAnalysisResponse | null {
  const row = db
    .select({ game: games, analysis: gameAnalyses })
    .from(gameAnalyses)
    .innerJoin(games, eq(games.id, gameAnalyses.gameId))
    .where(eq(gameAnalyses.gameId, gameId))
    .get();
  if (!row) return null;
  const taskPlies = db
    .select({ ply: mistakeTasks.ply })
    .from(mistakeTasks)
    .where(eq(mistakeTasks.gameId, gameId))
    .all()
    .map((t) => t.ply);
  return {
    game: summary(row.game, row.analysis),
    initialFen: initialFenOf(row.game.pgn),
    startWin: row.analysis.startWin,
    moves: row.analysis.moves,
    taskPlies,
    engine: `${row.analysis.engine}, ${new Intl.NumberFormat('de-DE').format(row.analysis.nodes)} Knoten pro Stellung`,
  };
}

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Startstellung aus dem PGN-Kopf ([FEN "…"]), sonst die normale Grundstellung. */
function initialFenOf(pgn: string | null): string {
  const m = pgn?.match(/\[FEN "([^"]+)"\]/);
  return m?.[1] ?? START_FEN;
}

// ---------------------------------------------------------------------------
// Aufgaben aus eigenen Fehlern
// ---------------------------------------------------------------------------

export function mistakeCounts(db: Db, now = Date.now()): MistakeTaskCounts {
  const r = db
    .select({
      total: count(),
      fresh: sql<number>`sum(case when ${mistakeTasks.attempts} = 0 then 1 else 0 end)`,
      due: sql<number>`sum(case when ${mistakeTasks.attempts} > 0 and not ${mistakeTasks.learned} and ${mistakeTasks.dueAt} <= ${now} then 1 else 0 end)`,
      learned: sql<number>`sum(case when ${mistakeTasks.learned} then 1 else 0 end)`,
    })
    .from(mistakeTasks)
    .get()!;
  return { total: r.total, fresh: Number(r.fresh ?? 0), due: Number(r.due ?? 0), learned: Number(r.learned ?? 0) };
}

/**
 * Nächste Aufgabe: zuerst fällige Wiederholungen (älteste zuerst), dann noch
 * nie geübte (Patzer vor Fehlern, neueste Partie zuerst).
 */
export function nextMistakeTask(db: Db, excludeIds: string[] = [], now = Date.now()): NextMistakeResponse {
  const notExcluded = excludeIds.length ? notInArray(mistakeTasks.id, excludeIds) : undefined;
  const base = db.select({ task: mistakeTasks, game: games }).from(mistakeTasks).innerJoin(games, eq(games.id, mistakeTasks.gameId));

  const due = base
    .where(and(eq(mistakeTasks.learned, false), sql`${mistakeTasks.attempts} > 0`, lte(mistakeTasks.dueAt, now), notExcluded))
    .orderBy(asc(mistakeTasks.dueAt))
    .limit(1)
    .get();
  const row =
    due ??
    base
      .where(and(eq(mistakeTasks.attempts, 0), isNull(mistakeTasks.intervalDays), notExcluded))
      .orderBy(sql`case ${mistakeTasks.severity} when 'blunder' then 0 else 1 end`, desc(games.playedAt), asc(mistakeTasks.ply))
      .limit(1)
      .get();

  const task: MistakeTask | null = row
    ? {
        id: row.task.id,
        fen: row.task.fen,
        moves: row.task.moves,
        gameId: row.task.gameId,
        ply: row.task.ply,
        severity: row.task.severity,
        phase: row.task.phase,
        playedSan: row.task.playedSan,
        bestSan: row.task.bestSan,
        winBest: row.task.winBest,
        winPlayed: row.task.winPlayed,
        attempts: row.task.attempts,
        kind: row.task.attempts > 0 ? 'review' : 'new',
        game: gameInfo(row.game),
      }
    : null;
  return { task, counts: mistakeCounts(db, now) };
}

/**
 * Ergebnis einer Aufgabe speichern. Gelöst → Abstand wächst (1 → 3 → 8 → …,
 * beim ersten Mal direkt 3 Tage); nicht gelöst → morgen wieder.
 * null = Aufgabe unbekannt.
 */
export function recordMistakeAttempt(db: Db, id: string, solved: boolean, now = Date.now()): MistakeAttemptResponse | null {
  const task = db.select().from(mistakeTasks).where(eq(mistakeTasks.id, id)).get();
  if (!task) return null;
  const interval = solved ? nextInterval(task.intervalDays ?? 1) : 1;
  const learned = solved && interval > LEARNED_AFTER_DAYS;
  const dueAt = now + interval * DAY_MS;
  db.update(mistakeTasks)
    .set({
      attempts: task.attempts + 1,
      solved: task.solved + (solved ? 1 : 0),
      lastAttemptAt: now,
      intervalDays: interval,
      dueAt,
      learned,
    })
    .where(eq(mistakeTasks.id, id))
    .run();
  return { review: learned ? 'learned' : { dueAt: new Date(dueAt).toISOString(), intervalDays: interval } };
}
