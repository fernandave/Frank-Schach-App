/**
 * Öffnet die SQLite-Datenbank und wendet ausstehende Migrationen an.
 */
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import * as schema from './schema.js';

/** Drizzle-Datenbank; `$client` ist die darunterliegende better-sqlite3-Verbindung (für schnelle Massen-Inserts). */
export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

/** Ordner mit den von drizzle-kit erzeugten Migrationen. */
const MIGRATIONS_FOLDER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');

/**
 * Erstellt eine Datenbankverbindung.
 * @param file Pfad zur Datei oder ":memory:" (z. B. für Tests).
 */
export function openDb(file: string): Db {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  // WAL: bessere Performance und gleichzeitiges Lesen während Schreibvorgängen.
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return db;
}
