import { Chess } from 'chess.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Score } from '@schach/shared';
import { buildApp } from '../src/app.js';
import { openDb, type Db } from '../src/db/client.js';
import { gameAnalyses, games, mistakeTasks } from '../src/db/schema.js';
import { StockfishEngine, type AnalyseOptions, type Engine, type EngineLine } from '../src/lib/engine.js';
import { analyzeGame, parsePgn, saveAnalysis } from '../src/services/analysis.js';
import { AnalysisQueue, pendingGameIds } from '../src/services/analysisQueue.js';
import {
  computeAnalysisStats,
  loadGameAnalysis,
  mistakeCounts,
  nextMistakeTask,
  recordMistakeAttempt,
} from '../src/services/analysisReport.js';
import type { ChesscomClient } from '../src/clients/chesscom.js';
import type { LichessClient } from '../src/clients/lichess.js';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 0, 10);

/** Schäfermatt: Schwarz (= ich) patzt mit 3...Nf6?? statt 3...Qe7. */
const SCHOLARS_MATE = '[Event "Test"]\n[White "Gegner"]\n[Black "TestSpieler"]\n[Result "1-0"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0';
/** Position vor 3...Nf6 (Schwarz am Zug) */
const BEFORE_NF6 = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
const AFTER_NF6 = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';

const board = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

/**
 * Gefälschte Engine: feste Antworten für bestimmte Stellungen, sonst
 * "ausgeglichen, erster legaler Zug". Zählt die Aufrufe.
 */
class FakeEngine implements Engine {
  readonly name = 'Fake';
  calls = 0;
  closed = false;
  constructor(
    private readonly table: Record<string, EngineLine[]> = {},
    /** Optional: jede Suche wartet hierauf (um einen laufenden Auftrag zu simulieren) */
    private readonly gate?: Promise<void>,
  ) {}
  async newGame() {}
  async analyse(fen: string, opts: AnalyseOptions): Promise<EngineLine[]> {
    this.calls++;
    await this.gate;
    const known = this.table[board(fen)];
    if (known) return known.slice(0, opts.multiPv ?? 1);
    const legal = new Chess(fen).moves({ verbose: true });
    return legal.slice(0, opts.multiPv ?? 1).map((m) => ({ move: m.lan, score: { cp: 0 }, pv: [m.lan] }));
  }
  close() {
    this.closed = true;
  }
}

const line = (move: string, score: Score): EngineLine => ({ move, score, pv: [move] });

/** Stellungstabelle für das Schäfermatt aus Sicht der Seite am Zug. */
const scholarsTable = (): Record<string, EngineLine[]> => ({
  [board(BEFORE_NF6)]: [line('d8e7', { cp: 0 }), line('g7g6', { cp: -350 })],
  // nach 3...Nf6 setzt Weiß matt in 1
  [board(AFTER_NF6)]: [line('h5f7', { mate: 1 })],
});

function addGame(db: Db, id: string, opts: Partial<typeof games.$inferInsert> = {}) {
  db.insert(games)
    .values({
      id,
      platform: 'lichess',
      playedAt: T0,
      timeClass: 'blitz',
      rated: true,
      color: 'black',
      result: 'loss',
      opponent: 'Gegner',
      pgn: SCHOLARS_MATE,
      url: `https://lichess.org/${id}`,
      ...opts,
    })
    .run();
}

describe('Partie-Analyse', () => {
  it('liest PGN mit Uhr-Kommentaren', () => {
    const p = parsePgn('1. e4 {[%clk 0:03:00]} 1... e5 {[%clk 0:02:59]} 2. Nf3 *');
    expect(p.moves.map((m) => m.uci)).toEqual(['e2e4', 'e7e5', 'g1f3']);
    expect(p.initialFen).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  });

  it('findet den Patzer, bewertet Genauigkeit und macht eine Aufgabe daraus', async () => {
    const engine = new FakeEngine(scholarsTable());
    const r = await analyzeGame(engine, SCHOLARS_MATE, 'black');

    expect(r.moves).toHaveLength(7);
    const nf6 = r.moves[5]!;
    expect(nf6).toMatchObject({ ply: 6, san: 'Nf6', class: 'blunder', bestSan: 'Qe7', phase: 'opening' });
    expect(nf6.eval).toEqual({ mate: 1 });
    // Matt auf dem Brett: keine Engine-Abfrage, Weiß gewinnt
    expect(r.moves[6]).toMatchObject({ san: 'Qxf7#', eval: { mate: 0 }, win: 100, class: null });
    expect(r.counts).toEqual({ inaccuracy: 0, mistake: 0, blunder: 1 });
    expect(r.accuracy!).toBeLessThan(r.opponentAccuracy!);

    expect(r.tasks).toEqual([
      {
        ply: 6,
        // Stellung vor dem letzten Zug des Gegners (3. Bc4), dann bester Zug
        fen: 'r1bqkbnr/pppp1ppp/2n5/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3',
        moves: ['f1c4', 'd8e7'],
        severity: 'blunder',
        phase: 'opening',
        playedSan: 'Nf6',
        bestSan: 'Qe7',
        winBest: 50,
        winPlayed: 0,
      },
    ]);
    // 7 Stellungen bewertet (Mattstellung ohne Engine) + 1 MultiPV-Prüfung
    expect(engine.calls).toBe(7 + 1);
  });

  it('macht keine Aufgabe, wenn die Lösung nicht eindeutig ist', async () => {
    const table = scholarsTable();
    table[board(BEFORE_NF6)] = [line('d8e7', { cp: 0 }), line('d8f6', { cp: -20 })];
    const r = await analyzeGame(new FakeEngine(table), SCHOLARS_MATE, 'black');
    expect(r.counts.blunder).toBe(1);
    expect(r.tasks).toEqual([]);
  });

  it('macht keine Aufgabe aus einer schon verlorenen Stellung', async () => {
    const table = scholarsTable();
    table[board(BEFORE_NF6)] = [line('d8e7', { cp: -400 }), line('g7g6', { cp: -900 })];
    const r = await analyzeGame(new FakeEngine(table), SCHOLARS_MATE, 'black');
    expect(r.tasks).toEqual([]);
  });

  it('wertet Fehler des Gegners nicht als eigene', async () => {
    const r = await analyzeGame(new FakeEngine(scholarsTable()), SCHOLARS_MATE, 'white');
    expect(r.counts).toEqual({ inaccuracy: 0, mistake: 0, blunder: 0 });
    expect(r.tasks).toEqual([]);
  });
});

describe('Speichern, Auswertung und Aufgaben', () => {
  let db: Db;
  beforeEach(async () => {
    db = openDb(':memory:');
    addGame(db, 'lichess:g1');
    saveAnalysis(db, 'lichess:g1', await analyzeGame(new FakeEngine(scholarsTable()), SCHOLARS_MATE, 'black'), {
      engine: 'Fake',
      nodes: 1000,
      now: T0,
    });
  });

  it('erneutes Speichern behält den Übungsstand der Aufgaben', async () => {
    recordMistakeAttempt(db, 'lichess:g1#6', true, T0);
    saveAnalysis(db, 'lichess:g1', await analyzeGame(new FakeEngine(scholarsTable()), SCHOLARS_MATE, 'black'), {
      engine: 'Fake',
      nodes: 1000,
      now: T0 + DAY,
    });
    expect(db.select().from(gameAnalyses).all()).toHaveLength(1);
    expect(db.select().from(mistakeTasks).get()).toMatchObject({ attempts: 1, intervalDays: 3 });
  });

  it('Partieansicht mit Zügen und Aufgaben-Markierung', () => {
    const view = loadGameAnalysis(db, 'lichess:g1')!;
    expect(view.game).toMatchObject({ id: 'lichess:g1', color: 'black', counts: { blunder: 1 } });
    expect(view.moves).toHaveLength(7);
    expect(view.taskPlies).toEqual([6]);
    expect(view.initialFen).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    expect(loadGameAnalysis(db, 'lichess:fehlt')).toBeNull();
  });

  it('Kennzahlen nach Phase, Zeitkontrolle und Monat', () => {
    const game = db.select().from(games).get()!;
    const analysis = db.select().from(gameAnalyses).get()!;
    const stats = computeAnalysisStats([{ game, analysis }]);
    expect(stats.totals).toMatchObject({ games: 1, perGame: { blunder: 1, mistake: 0, inaccuracy: 0 } });
    // Schwarz hat 3 Züge gemacht, alle in der Eröffnung
    expect(stats.phases.find((p) => p.phase === 'opening')).toMatchObject({ moves: 3, blunder: 1 });
    expect(stats.phases.find((p) => p.phase === 'endgame')).toMatchObject({ moves: 0, accuracy: null });
    expect(stats.byTimeClass).toEqual([expect.objectContaining({ timeClass: 'blitz', games: 1 })]);
    expect(stats.accuracyByMonth).toEqual([expect.objectContaining({ month: '2026-01', games: 1 })]);
  });

  it('Aufgaben: neu → gelöst (3 Tage) → fällig → Fehler (1 Tag) → … → gelernt', () => {
    expect(mistakeCounts(db, T0)).toEqual({ total: 1, fresh: 1, due: 0, learned: 0 });
    const first = nextMistakeTask(db, [], T0);
    expect(first.task).toMatchObject({ id: 'lichess:g1#6', kind: 'new', moves: ['f1c4', 'd8e7'], game: { opponent: 'Gegner' } });

    expect(recordMistakeAttempt(db, 'lichess:g1#6', true, T0)).toEqual({
      review: { dueAt: new Date(T0 + 3 * DAY).toISOString(), intervalDays: 3 },
    });
    // nicht fällig → keine Aufgabe
    expect(nextMistakeTask(db, [], T0 + DAY).task).toBeNull();
    const due = nextMistakeTask(db, [], T0 + 3 * DAY);
    expect(due.task).toMatchObject({ kind: 'review', attempts: 1 });
    expect(due.counts.due).toBe(1);
    // ausgeschlossen (z. B. gerade übersprungen)
    expect(nextMistakeTask(db, ['lichess:g1#6'], T0 + 3 * DAY).task).toBeNull();

    expect(recordMistakeAttempt(db, 'lichess:g1#6', false, T0 + 3 * DAY)).toMatchObject({ review: { intervalDays: 1 } });
    let t = T0 + 4 * DAY;
    const intervals: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = recordMistakeAttempt(db, 'lichess:g1#6', true, t)!;
      if (r.review === 'learned') break;
      intervals.push(r.review.intervalDays);
      t += r.review.intervalDays * DAY;
    }
    expect(intervals).toEqual([3, 8, 20, 50]);
    expect(mistakeCounts(db, t)).toMatchObject({ learned: 1, due: 0 });
    expect(nextMistakeTask(db, [], t + 365 * DAY).task).toBeNull();
    expect(recordMistakeAttempt(db, 'gibt-es-nicht', true)).toBeNull();
  });
});

describe('Hintergrund-Warteschlange', () => {
  it('analysiert die neuesten passenden Partien und zählt Fehler', async () => {
    const db = openDb(':memory:');
    addGame(db, 'lichess:alt', { playedAt: T0 - DAY });
    addGame(db, 'lichess:neu', { playedAt: T0 });
    addGame(db, 'lichess:bullet', { playedAt: T0 + DAY, timeClass: 'bullet' });
    addGame(db, 'lichess:kaputt', { playedAt: T0 - 2 * DAY, pgn: '1. e4 e5 2. Ke3?? Kxx9' });
    expect(pendingGameIds(db, ['blitz'], 10)).toEqual(['lichess:neu', 'lichess:alt', 'lichess:kaputt']);

    const engines: FakeEngine[] = [];
    const queue = new AnalysisQueue(db, {
      createEngine: () => {
        const e = new FakeEngine(scholarsTable());
        engines.push(e);
        return e;
      },
      engineName: 'Fake',
      workers: 2,
      nodes: 1000,
    });
    expect(queue.start(['blitz'], 2)).toBe(true);
    expect(queue.start(['blitz'], 2)).toBe(false); // läuft schon
    await queue.idle();
    expect(queue.status()).toMatchObject({ running: false, total: 2, done: 2, failed: 0, current: [] });
    expect(db.select().from(gameAnalyses).all().map((a) => a.gameId).sort()).toEqual(['lichess:alt', 'lichess:neu']);
    expect(engines.every((e) => e.closed)).toBe(true);

    // Kaputte PGN: fehlgeschlagen, wird in diesem Lauf nicht erneut versucht
    queue.start(['blitz'], 5);
    await queue.idle();
    expect(queue.status()).toMatchObject({ total: 1, done: 0, failed: 1 });
    expect(queue.status().lastError).toContain('lichess:kaputt');
    queue.start(['blitz'], 5);
    expect(queue.status()).toMatchObject({ running: false, total: 0 });
  });

  it('kann abgebrochen werden', async () => {
    const db = openDb(':memory:');
    for (let i = 0; i < 5; i++) addGame(db, `lichess:g${i}`, { playedAt: T0 + i });
    const queue = new AnalysisQueue(db, { createEngine: () => new FakeEngine(), engineName: 'Fake', workers: 1 });
    queue.start(['blitz'], 5);
    queue.cancel();
    await queue.idle();
    const s = queue.status();
    expect(s).toMatchObject({ running: false, cancelled: true });
    expect(s.done).toBeLessThan(5);
  });
});

describe('API', () => {
  const fakeClient = {} as ChesscomClient & LichessClient;
  const config = { lichessTokenConfigured: false };

  it('Start, Status, Zusammenfassung, Partie und Aufgaben', async () => {
    const db = openDb(':memory:');
    addGame(db, 'lichess:g1');
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const queue = new AnalysisQueue(db, { createEngine: () => new FakeEngine(scholarsTable(), gate), engineName: 'Fake', workers: 1 });
    const app = buildApp({ db, chesscom: fakeClient, lichess: fakeClient, config, analysis: queue });

    expect((await app.inject({ method: 'POST', url: '/api/analysis/start', payload: { limit: 0, timeClasses: ['blitz'] } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/analysis/start', payload: { limit: 5, timeClasses: ['nix'] } })).statusCode).toBe(400);
    const start = await app.inject({ method: 'POST', url: '/api/analysis/start', payload: { limit: 5, timeClasses: ['blitz'] } });
    expect(start.statusCode).toBe(200);
    expect(start.json()).toMatchObject({ running: true, total: 1 });
    expect((await app.inject({ method: 'POST', url: '/api/analysis/start', payload: { limit: 5, timeClasses: ['blitz'] } })).statusCode).toBe(409);
    expect((await app.inject('/api/analysis/status')).json().current).toEqual([
      { gameId: 'lichess:g1', opponent: 'Gegner', playedAt: T0 },
    ]);
    open();
    await queue.idle();

    const summary = (await app.inject('/api/analysis/summary')).json();
    expect(summary.status).toMatchObject({ running: false, done: 1, engine: 'Fake' });
    expect(summary.coverage).toEqual([{ timeClass: 'blitz', total: 1, analyzed: 1 }]);
    expect(summary.games).toHaveLength(1);
    expect(summary.tasks).toMatchObject({ total: 1, fresh: 1 });

    expect((await app.inject('/api/analysis/games/lichess:g1')).json().moves).toHaveLength(7);
    expect((await app.inject('/api/analysis/games/lichess:x')).statusCode).toBe(404);

    const next = (await app.inject('/api/mistakes/next')).json();
    expect(next.task.id).toBe('lichess:g1#6');
    expect((await app.inject(`/api/mistakes/next?exclude=${encodeURIComponent('lichess:g1#6')}`)).json().task).toBeNull();
    const attempt = await app.inject({
      method: 'POST',
      url: `/api/mistakes/${encodeURIComponent('lichess:g1#6')}/attempt`,
      payload: { solved: true, timeMs: 4000 },
    });
    expect(attempt.json()).toMatchObject({ review: { intervalDays: 3 } });
    expect((await app.inject({ method: 'POST', url: '/api/mistakes/x/attempt', payload: { solved: true, timeMs: 1 } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/mistakes/x/attempt', payload: { solved: 'ja' } })).statusCode).toBe(400);
    await app.close();
  });

  it('ohne Engine: Status "keine", Start 503', async () => {
    const db = openDb(':memory:');
    const app = buildApp({ db, chesscom: fakeClient, lichess: fakeClient, config });
    expect((await app.inject('/api/analysis/status')).json()).toMatchObject({ running: false, engine: 'keine' });
    expect((await app.inject({ method: 'POST', url: '/api/analysis/start', payload: { limit: 5, timeClasses: ['blitz'] } })).statusCode).toBe(503);
    await app.close();
  });
});

describe('Echter Stockfish (WASM)', () => {
  const engine = new StockfishEngine();
  afterAll(() => engine.close());

  it('findet ein Matt in 1 und liefert zwei Varianten mit MultiPV', { timeout: 30_000 }, async () => {
    // Grundreihenmatt: Weiß Ta1, König g1; Schwarz König g8 hinter seinen Bauern
    const fen = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
    const lines = await engine.analyse(fen, { nodes: 20_000, multiPv: 2 });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ move: 'a1a8', score: { mate: 1 } });
    expect(lines[1]!.move).not.toBe('a1a8');
    // Keine legalen Züge (matt): leere Liste statt Hänger
    expect(await engine.analyse('R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 1 1', { nodes: 1000 })).toEqual([]);
  });
});
