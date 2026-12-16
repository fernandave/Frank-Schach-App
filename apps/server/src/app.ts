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
  type AccountsResponse,
  type DashboardResponse,
  type Platform,
  type SyncResponse,
  type SyncResult,
} from '@schach/shared';
import type { Db } from './db/client.js';
import { accounts } from './db/schema.js';
import type { ChesscomClient } from './clients/chesscom.js';
import type { LichessClient } from './clients/lichess.js';
import { safeSync, syncChesscom, syncLichess } from './services/sync.js';
import { loadDashboard } from './services/dashboard.js';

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
}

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
