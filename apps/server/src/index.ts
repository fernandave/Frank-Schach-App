/**
 * Einstiegspunkt des Backends: liest die .env, öffnet die Datenbank,
 * erstellt die API-Clients und startet den Server auf localhost.
 */
import { databaseFile, env, userAgent } from './env.js';
import { openDb } from './db/client.js';
import { HttpClient } from './lib/http.js';
import { ChesscomClient } from './clients/chesscom.js';
import { LichessClient } from './clients/lichess.js';
import { buildApp } from './app.js';
import { backfillRatings } from './services/puzzleTraining.js';
import { availableParallelism } from 'node:os';
import { STOCKFISH_NAME, StockfishEngine } from './lib/engine.js';
import { AnalysisQueue } from './services/analysisQueue.js';

const db = openDb(databaseFile);

// Ein eigener HttpClient (= eigene Warteschlange) je Plattform.
const chesscom = new ChesscomClient(new HttpClient({ userAgent: userAgent(), minIntervalMs: 300 }));
const lichess = new LichessClient(
  // Lichess empfiehlt: nach einem 429 mindestens eine Minute warten.
  new HttpClient({ userAgent: userAgent(), token: env.LICHESS_TOKEN, minIntervalMs: 300, baseBackoffMs: 60_000, maxRetries: 1 }),
);

// Partie-Analyse: ein Stockfish-Prozess je Worker. Standard: alle Kerne bis auf einen, höchstens 4.
const analysisWorkers = env.ANALYSIS_WORKERS ?? Math.max(1, Math.min(4, availableParallelism() - 1));
let logAnalysis: (msg: string) => void = console.warn;
const analysis = new AnalysisQueue(db, {
  createEngine: () => new StockfishEngine(),
  engineName: STOCKFISH_NAME,
  workers: analysisWorkers,
  log: (msg) => logAnalysis(msg),
});

const app = buildApp({
  analysis,
  db,
  chesscom,
  lichess,
  logger: true,
  config: {
    chesscomUsername: env.CHESSCOM_USERNAME,
    lichessUsername: env.LICHESS_USERNAME,
    lichessTokenConfigured: !!env.LICHESS_TOKEN,
  },
});

logAnalysis = (msg) => app.log.warn(msg);

// Laufende Analyse beim Beenden sauber stoppen (Engine-Prozesse schließen).
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    analysis.cancel();
    void analysis.idle().finally(() => process.exit(0));
  });
}

// Versuche ohne Rating (z. B. aus der Zeit vor Phase 4) nachträglich bewerten.
const backfilled = backfillRatings(db);
if (backfilled > 0) app.log.info(`${backfilled} ältere Puzzle-Versuche nachträglich gewertet.`);

if (!env.CONTACT_EMAIL) {
  app.log.warn('CONTACT_EMAIL ist nicht gesetzt – bitte in der .env eintragen (Chess.com bittet um eine Kontaktangabe).');
}

// Nur an localhost binden: die App ist für die lokale Nutzung gedacht.
await app.listen({ port: env.PORT, host: '127.0.0.1' });
