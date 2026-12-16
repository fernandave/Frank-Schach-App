/**
 * Lädt und prüft die Konfiguration aus der .env-Datei im Projekt-Root.
 *
 * Die .env enthält persönliche Daten (Benutzernamen, Kontakt-E-Mail,
 * Lichess-Token) und ist deshalb in .gitignore eingetragen. Als Vorlage
 * dient .env.example.
 */
import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { z } from 'zod';

/** Absoluter Pfad zum Projekt-Root (zwei Ebenen über apps/server/src). */
export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

config({ path: path.join(PROJECT_ROOT, '.env'), quiet: true });

/** Leere Strings aus der .env wie "nicht gesetzt" behandeln. */
const optionalString = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3001),
  /** Pfad zur SQLite-Datei, relativ zum Projekt-Root. */
  DATABASE_PATH: z.string().default('data/chess.db'),
  CHESSCOM_USERNAME: optionalString,
  LICHESS_USERNAME: optionalString,
  /**
   * Kontakt für den User-Agent. Chess.com bittet darum, damit sie sich bei
   * Problemen melden können, statt die Anfragen einfach zu blockieren.
   */
  CONTACT_EMAIL: optionalString,
  /** Persönliches Lichess-API-Token (Scope puzzle:read). Optional in Phase 1. */
  LICHESS_TOKEN: optionalString,
  /** Anzahl paralleler Stockfish-Prozesse für die Partie-Analyse (Standard: Kerne − 1, max. 4). */
  ANALYSIS_WORKERS: z.coerce.number().int().min(1).max(32).optional(),
});

export type Env = z.infer<typeof EnvSchema>;

export const env: Env = EnvSchema.parse(process.env);

/** Absoluter Pfad zur Datenbank-Datei. */
export const databaseFile = path.isAbsolute(env.DATABASE_PATH)
  ? env.DATABASE_PATH
  : path.join(PROJECT_ROOT, env.DATABASE_PATH);

/**
 * User-Agent für alle ausgehenden API-Anfragen.
 * Beispiel: "schach-app/0.1 (+mailto:du@example.com)"
 */
export function userAgent(contact = env.CONTACT_EMAIL): string {
  return contact ? `schach-app/0.1 (+mailto:${contact})` : 'schach-app/0.1';
}
