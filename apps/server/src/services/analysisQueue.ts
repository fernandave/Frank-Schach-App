/**
 * Hintergrund-Analyse eigener Partien.
 *
 * Läuft im Serverprozess, startet je Worker einen Engine-Prozess und arbeitet
 * eine Liste von Partien ab (neueste zuerst). Jede fertige Partie wird sofort
 * gespeichert; ein Abbruch verliert also höchstens die gerade laufenden.
 */
import { and, desc, eq, inArray, isNotNull, notExists, sql } from 'drizzle-orm';
import type { AnalysisStatus, TimeClass } from '@schach/shared';
import type { Db } from '../db/client.js';
import { gameAnalyses, games } from '../db/schema.js';
import type { Engine } from '../lib/engine.js';
import { AnalysisCancelled, DEFAULT_NODES, analyzeGame, saveAnalysis } from './analysis.js';

export interface AnalysisQueueOptions {
  createEngine: () => Engine;
  engineName: string;
  workers: number;
  nodes?: number;
  log?: (msg: string) => void;
}

/** Noch nicht analysierte Partien mit PGN, neueste zuerst. */
export function pendingGameIds(db: Db, timeClasses: TimeClass[], limit: number, skip: Set<string> = new Set()): string[] {
  if (timeClasses.length === 0 || limit <= 0) return [];
  const rows = db
    .select({ id: games.id })
    .from(games)
    .where(
      and(
        inArray(games.timeClass, timeClasses),
        isNotNull(games.pgn),
        notExists(db.select({ x: sql`1` }).from(gameAnalyses).where(eq(gameAnalyses.gameId, games.id))),
      ),
    )
    .orderBy(desc(games.playedAt))
    .limit(limit + skip.size)
    .all();
  return rows.map((r) => r.id).filter((id) => !skip.has(id)).slice(0, limit);
}

export class AnalysisQueue {
  private state: AnalysisStatus;
  private stopRequested = false;
  /** Partien, die in diesem Serverlauf fehlgeschlagen sind (nicht endlos neu versuchen) */
  private readonly failedIds = new Set<string>();
  private runPromise: Promise<void> | null = null;

  constructor(
    private readonly db: Db,
    private readonly opts: AnalysisQueueOptions,
  ) {
    this.state = {
      running: false,
      total: 0,
      done: 0,
      failed: 0,
      current: [],
      startedAt: null,
      finishedAt: null,
      cancelled: false,
      lastError: null,
      engine: opts.engineName,
      workers: opts.workers,
    };
  }

  status(): AnalysisStatus {
    return { ...this.state, current: [...this.state.current] };
  }

  /** Startet einen Lauf. false, wenn schon einer läuft. */
  start(timeClasses: TimeClass[], limit: number): boolean {
    if (this.state.running) return false;
    const ids = pendingGameIds(this.db, timeClasses, limit, this.failedIds);
    this.stopRequested = false;
    this.state = {
      ...this.state,
      running: ids.length > 0,
      total: ids.length,
      done: 0,
      failed: 0,
      current: [],
      startedAt: Date.now(),
      finishedAt: ids.length > 0 ? null : Date.now(),
      cancelled: false,
      lastError: null,
    };
    if (ids.length > 0) this.runPromise = this.run(ids);
    return true;
  }

  cancel() {
    if (this.state.running) this.stopRequested = true;
  }

  /** Für Tests und beim Beenden: wartet, bis der aktuelle Lauf fertig ist. */
  async idle(): Promise<void> {
    await this.runPromise;
  }

  private async run(ids: string[]) {
    const queue = [...ids];
    const workers = Math.max(1, Math.min(this.opts.workers, ids.length));
    const nodes = this.opts.nodes ?? DEFAULT_NODES;

    const worker = async () => {
      let engine: Engine | null = null;
      try {
        engine = this.opts.createEngine();
        while (queue.length > 0 && !this.stopRequested) {
          const id = queue.shift()!;
          const game = this.db.select().from(games).where(eq(games.id, id)).get();
          if (!game?.pgn) continue;
          const current = { gameId: id, opponent: game.opponent, playedAt: game.playedAt };
          this.state.current.push(current);
          try {
            const result = await analyzeGame(engine, game.pgn, game.color, {
              nodes,
              shouldStop: () => this.stopRequested,
            });
            saveAnalysis(this.db, id, result, { engine: this.opts.engineName, nodes });
            this.state.done++;
          } catch (err) {
            if (err instanceof AnalysisCancelled) break;
            this.failedIds.add(id);
            this.state.failed++;
            this.state.lastError = `${id}: ${err instanceof Error ? err.message : String(err)}`;
            this.opts.log?.(`Analyse fehlgeschlagen: ${this.state.lastError}`);
            // Engine könnte in einem kaputten Zustand sein: neu starten.
            engine.close();
            engine = this.opts.createEngine();
          } finally {
            this.state.current = this.state.current.filter((c) => c !== current);
          }
        }
      } catch (err) {
        this.state.lastError = err instanceof Error ? err.message : String(err);
        this.opts.log?.(`Engine-Fehler: ${this.state.lastError}`);
      } finally {
        engine?.close();
      }
    };

    try {
      await Promise.all(Array.from({ length: workers }, worker));
    } finally {
      this.state.running = false;
      this.state.cancelled = this.stopRequested;
      this.state.finishedAt = Date.now();
      this.state.current = [];
    }
  }
}
