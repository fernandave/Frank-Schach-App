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

const db = openDb(databaseFile);

// Ein eigener HttpClient (= eigene Warteschlange) je Plattform.
const chesscom = new ChesscomClient(new HttpClient({ userAgent: userAgent(), minIntervalMs: 300 }));
const lichess = new LichessClient(
  // Lichess empfiehlt: nach einem 429 mindestens eine Minute warten.
  new HttpClient({ userAgent: userAgent(), token: env.LICHESS_TOKEN, minIntervalMs: 300, baseBackoffMs: 60_000, maxRetries: 1 }),
);

const app = buildApp({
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

if (!env.CONTACT_EMAIL) {
  app.log.warn('CONTACT_EMAIL ist nicht gesetzt – bitte in der .env eintragen (Chess.com bittet um eine Kontaktangabe).');
}

// Nur an localhost binden: die App ist für die lokale Nutzung gedacht.
await app.listen({ port: env.PORT, host: '127.0.0.1' });
