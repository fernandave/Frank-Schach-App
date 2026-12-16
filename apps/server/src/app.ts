/**
 * Baut die Fastify-App mit allen Routen.
 *
 * Getrennt von index.ts, damit Tests die App mit einer In-Memory-Datenbank
 * und gefälschten API-Clients starten können (ohne Netzwerk, ohne Port).
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  TIME_CLASS_ORDER,
  type AccountSummary,
  type AnalysisStatus,
  type AnalysisSummaryResponse,
  type GameAnalysisResponse,
  type MistakeAttemptResponse,
  type NextMistakeResponse,
  type AccountsResponse,
  type DashboardResponse,
  type NextPuzzleResponse,
  type PuzzleAttemptResponse,
  type PuzzleProfileResponse,
  type PuzzleStatsResponse,
  type Platform,
  type SyncResponse,
  type SyncResult,
  type TimeClass,
} from '@schach/shared';
import type { Db } from './db/client.js';
import { accounts } from './db/schema.js';
import type { ChesscomClient } from './clients/chesscom.js';
import type { LichessClient } from './clients/lichess.js';
import { safeSync, syncChesscom, syncLichess } from './services/sync.js';
import { loadDashboard } from './services/dashboard.js';
import { THEME_PATTERN, puzzleStats, selectPuzzle } from './services/puzzles.js';
import { currentRating, nextAutoPuzzle, puzzleProfile, recordAttempt } from './services/puzzleTraining.js';
import type { AnalysisQueue } from './services/analysisQueue.js';
import { loadAnalysisSummary, loadGameAnalysis, nextMistakeTask, recordMistakeAttempt } from './services/analysisReport.js';

export interface AppDeps {
  db: Db;
  chesscom: ChesscomClient;
  lichess: LichessClient;
  config: {
    chesscomUsername?: string;
    lichessUsername?: string;
    lichessTokenConfigured: boolean;
  };
  logger?: boolean;
  /** Hintergrund-Analyse mit Stockfish; ohne Angabe ist die Analyse abgeschaltet. */
  analysis?: AnalysisQueue;
}

/** Status, wenn keine Engine verdrahtet ist (z. B. in Tests). */
const NO_ENGINE_STATUS: AnalysisStatus = {
  running: false,
  total: 0,
  done: 0,
  failed: 0,
  current: [],
  startedAt: null,
  finishedAt: null,
  cancelled: false,
  lastError: null,
  engine: 'keine',
  workers: 0,
};

const AnalysisStartBody = z.object({
  limit: z.number().int().min(1).max(10_000),
  timeClasses: z.array(z.enum(TIME_CLASS_ORDER as [string, ...string[]])).min(1),
});

const ExcludeQuery = z.object({ exclude: z.string().max(4000).optional() });

const SyncBody = z
  .object({ platform: z.enum(['chesscom', 'lichess']).optional() })
  .optional()
  .nullable();

/** Query-Parameter von GET /api/dashboard (kommen als Strings an). */
const DashboardQuerySchema = z.object({
  platform: z.enum(['all', 'chesscom', 'lichess']).default('all'),
  timeClass: z.enum(['all', ...TIME_CLASS_ORDER] as [string, ...string[]]).default('all'),
  days: z.coerce.number().int().positive().max(36_500).optional(),
  ratedOnly: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

/**
 * mode=auto (Standard): Wiederholungen zuerst, sonst eigenes Rating ±100 mit Themen-Gewichtung.
 * mode=manual: min und max (Pflicht), optional theme; nur neue Puzzles.
 */
const NextPuzzleQuery = z
  .object({
    mode: z.enum(['auto', 'manual']).default('auto'),
    min: z.coerce.number().int().min(0).max(4000).optional(),
    max: z.coerce.number().int().min(0).max(4000).optional(),
    theme: z.string().regex(THEME_PATTERN).optional(),
    /** Kommagetrennte IDs, die nicht geliefert werden sollen */
    exclude: z.string().max(2000).optional(),
  })
  .refine((q) => q.mode === 'auto' || (q.min !== undefined && q.max !== undefined && q.min <= q.max), {
    message: 'Im manuellen Modus sind min und max nötig, min ≤ max',
  });

const AttemptBody = z.object({
  solved: z.boolean(),
  timeMs: z.number().min(0).max(24 * 60 * 60 * 1000),
});

export function buildApp(deps: AppDeps): FastifyInstance {
  const { db, config } = deps;
  const app = Fastify({ logger: deps.logger ?? false });

  app.get('/api/health', async () => ({ ok: true }));

  /** Liefert die gespeicherten Accounts mit ihren aktuellen Ratings. */
  app.get('/api/accounts', async (): Promise<AccountsResponse> => {
    const rows = db.select().from(accounts).all();
    const summaries: AccountSummary[] = rows.map((r) => ({
      platform: r.platform,
      username: r.username,
      profileUrl: r.profileUrl,
      lastSyncedAt: r.lastSyncedAt ? new Date(r.lastSyncedAt).toISOString() : null,
      ratings: r.currentRatings,
    }));
    return {
      accounts: summaries,
      configured: { chesscom: !!config.chesscomUsername, lichess: !!config.lichessUsername },
      lichessTokenConfigured: config.lichessTokenConfigured,
    };
  });

  /**
   * Kennzahlen für das Dashboard. Query-Parameter (alle optional):
   * platform=all|chesscom|lichess, timeClass=all|blitz|…, days=<Zahl>, ratedOnly=true|false
   */
  app.get('/api/dashboard', async (req, reply): Promise<DashboardResponse | { error: string }> => {
    const parsed = DashboardQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      reply.code(400);
      return { error: 'Ungültige Filter für das Dashboard.' };
    }
    const q = parsed.data;
    return loadDashboard(db, {
      platform: q.platform as Platform | 'all',
      timeClass: q.timeClass as DashboardResponse['availableTimeClasses'][number] | 'all',
      days: q.days,
      ratedOnly: q.ratedOnly,
    });
  });

  /** Überblick über die importierten Puzzles; suggestedRating = eigenes Puzzle-Rating. */
  app.get('/api/puzzles/stats', async (): Promise<PuzzleStatsResponse> => puzzleStats(db, currentRating(db).rating));

  /** Eigenes Rating, Verlauf, Themen-Statistik und Wiederholungen. */
  app.get('/api/puzzles/profile', async (): Promise<PuzzleProfileResponse> => puzzleProfile(db));

  /**
   * Nächstes Puzzle. ?mode=auto (Standard) oder ?mode=manual&min=1400&max=1600[&theme=fork].
   * Optional &exclude=id1,id2 (z. B. gerade übersprungene Puzzles).
   */
  app.get('/api/puzzles/next', async (req, reply): Promise<NextPuzzleResponse | { error: string }> => {
    const parsed = NextPuzzleQuery.safeParse(req.query);
    if (!parsed.success) {
      reply.code(400);
      return { error: 'Ungültige Auswahl. Erwartet: mode=auto oder mode=manual mit min, max (Rating), optional theme und exclude.' };
    }
    const q = parsed.data;
    const excludeIds = q.exclude?.split(',').filter(Boolean).slice(0, 50) ?? [];
    if (q.mode === 'auto') return nextAutoPuzzle(db, excludeIds);
    const range: [number, number] = [q.min!, q.max!];
    const puzzle = selectPuzzle(db, { minRating: range[0], maxRating: range[1], theme: q.theme, excludeIds });
    return { puzzle, kind: 'new', focusTheme: null, range };
  });

  /** Ergebnis eines Puzzle-Versuchs speichern; liefert Rating-Änderung bzw. Wiederholungsplan. */
  app.post<{ Params: { id: string } }>(
    '/api/puzzles/:id/attempt',
    async (req, reply): Promise<PuzzleAttemptResponse | { error: string }> => {
      const parsed = AttemptBody.safeParse(req.body);
      if (!parsed.success) {
        reply.code(400);
        return { error: 'Ungültiger Body. Erwartet: { "solved": boolean, "timeMs": number }' };
      }
      const result = recordAttempt(db, req.params.id, parsed.data.solved, parsed.data.timeMs);
      if (!result) {
        reply.code(404);
        return { error: `Puzzle ${req.params.id} nicht gefunden.` };
      }
      return result;
    },
  );

  // ----- Phase 5: Partie-Analyse und Aufgaben aus eigenen Fehlern -----

  const analysisStatus = () => deps.analysis?.status() ?? NO_ENGINE_STATUS;

  app.get('/api/analysis/status', async (): Promise<AnalysisStatus> => analysisStatus());

  app.get('/api/analysis/summary', async (): Promise<AnalysisSummaryResponse> => loadAnalysisSummary(db, analysisStatus()));

  /** Startet die Analyse der neuesten noch nicht analysierten Partien. 409, wenn schon eine läuft. */
  app.post('/api/analysis/start', async (req, reply): Promise<AnalysisStatus | { error: string }> => {
    const parsed = AnalysisStartBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: 'Ungültiger Body. Erwartet: { "limit": Zahl ≥ 1, "timeClasses": ["blitz", …] }' };
    }
    if (!deps.analysis) {
      reply.code(503);
      return { error: 'Keine Engine verfügbar.' };
    }
    if (!deps.analysis.start(parsed.data.timeClasses as TimeClass[], parsed.data.limit)) {
      reply.code(409);
      return { error: 'Es läuft bereits eine Analyse.' };
    }
    return deps.analysis.status();
  });

  app.post('/api/analysis/cancel', async (): Promise<AnalysisStatus> => {
    deps.analysis?.cancel();
    return analysisStatus();
  });

  app.get<{ Params: { id: string } }>(
    '/api/analysis/games/:id',
    async (req, reply): Promise<GameAnalysisResponse | { error: string }> => {
      const result = loadGameAnalysis(db, req.params.id);
      if (!result) {
        reply.code(404);
        return { error: `Keine Analyse für ${req.params.id}.` };
      }
      return result;
    },
  );

  /** Nächste Aufgabe aus eigenen Fehlern (fällige Wiederholungen zuerst). */
  app.get('/api/mistakes/next', async (req, reply): Promise<NextMistakeResponse | { error: string }> => {
    const parsed = ExcludeQuery.safeParse(req.query);
    if (!parsed.success) {
      reply.code(400);
      return { error: 'Ungültiger Parameter exclude.' };
    }
    return nextMistakeTask(db, parsed.data.exclude?.split(',').filter(Boolean).slice(0, 50) ?? []);
  });

  app.post<{ Params: { id: string } }>(
    '/api/mistakes/:id/attempt',
    async (req, reply): Promise<MistakeAttemptResponse | { error: string }> => {
      const parsed = AttemptBody.safeParse(req.body);
      if (!parsed.success) {
        reply.code(400);
        return { error: 'Ungültiger Body. Erwartet: { "solved": boolean, "timeMs": number }' };
      }
      const result = recordMistakeAttempt(db, req.params.id, parsed.data.solved);
      if (!result) {
        reply.code(404);
        return { error: `Aufgabe ${req.params.id} nicht gefunden.` };
      }
      return result;
    },
  );

  /**
   * Startet eine Synchronisierung. Optionaler Body: { "platform": "chesscom" | "lichess" }.
   * Ohne Angabe werden alle konfigurierten Plattformen nacheinander synchronisiert.
   */
  app.post('/api/sync', async (req, reply): Promise<SyncResponse | { error: string }> => {
    const parsed = SyncBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: 'Ungültiger Body. Erlaubt: { "platform": "chesscom" | "lichess" }' };
    }
    const only: Platform | undefined = parsed.data?.platform;
    const results: SyncResult[] = [];

    if (!only || only === 'chesscom') {
      const name = config.chesscomUsername;
      results.push(
        name
          ? await safeSync('chesscom', () => syncChesscom(db, deps.chesscom, name))
          : { platform: 'chesscom', ok: false, error: 'CHESSCOM_USERNAME ist in der .env nicht gesetzt.' },
      );
    }
    if (!only || only === 'lichess') {
      const name = config.lichessUsername;
      results.push(
        name
          ? await safeSync('lichess', () => syncLichess(db, deps.lichess, name))
          : { platform: 'lichess', ok: false, error: 'LICHESS_USERNAME ist in der .env nicht gesetzt.' },
      );
    }
    return { results };
  });

  return app;
}
