/**
 * Datenbankschema (SQLite über Drizzle ORM).
 *
 * Konventionen:
 * - Zeitpunkte werden als Unix-Millisekunden (INTEGER) gespeichert, egal ob
 *   die Quelle Sekunden (Chess.com) oder Millisekunden (Lichess) liefert.
 *   Die Umrechnung passiert ausschließlich in den API-Clients.
 * - Plattformen heißen "chesscom" bzw. "lichess".
 *
 * Nach einer Änderung hier: `npm run db:generate` erzeugt eine neue
 * Migration in apps/server/drizzle/. Beim Serverstart wird sie automatisch
 * angewendet.
 */
import { sqliteTable, text, integer, index, uniqueIndex, primaryKey } from 'drizzle-orm/sqlite-core';
import type { CurrentRating, Platform, TimeClass } from '@schach/shared';

/** Ein verbundener Account pro Plattform. */
export const accounts = sqliteTable('accounts', {
  platform: text('platform').$type<Platform>().primaryKey(),
  username: text('username').notNull(),
  profileUrl: text('profile_url').notNull(),
  /** Aktuelle Ratings aller Zeitkontrollen, so wie sie die UI anzeigt. */
  currentRatings: text('current_ratings', { mode: 'json' }).$type<CurrentRating[]>().notNull(),
  /** Rohes Profil-JSON der Plattform (für spätere Auswertungen). */
  rawProfile: text('raw_profile', { mode: 'json' }),
  lastSyncedAt: integer('last_synced_at'),
});

/**
 * Rating-Verlauf: ein Datenpunkt je Plattform, Zeitkontrolle und Zeitpunkt.
 * Der Unique-Index sorgt dafür, dass wiederholtes Synchronisieren keine
 * doppelten Punkte erzeugt.
 */
export const ratingSnapshots = sqliteTable(
  'rating_snapshots',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    platform: text('platform').$type<Platform>().notNull(),
    timeClass: text('time_class').$type<TimeClass>().notNull(),
    rating: integer('rating').notNull(),
    rd: integer('rd'),
    /** Zeitpunkt des Ratings in Unix-Millisekunden. */
    recordedAt: integer('recorded_at').notNull(),
  },
  (t) => [uniqueIndex('rating_snapshots_unique').on(t.platform, t.timeClass, t.recordedAt)],
);

/**
 * Eigene Partien beider Plattformen (nur Standard-Schach, keine Varianten).
 * Befüllt vom inkrementellen Partie-Import (services/games.ts).
 * my_rating ist das eigene Rating NACH der Partie.
 */
export const games = sqliteTable(
  'games',
  {
    /** "<plattform>:<id der Plattform>", z. B. "lichess:AbCdEfGh". */
    id: text('id').primaryKey(),
    platform: text('platform').$type<Platform>().notNull(),
    playedAt: integer('played_at').notNull(),
    timeClass: text('time_class').$type<TimeClass>().notNull(),
    rated: integer('rated', { mode: 'boolean' }).notNull(),
    color: text('color').$type<'white' | 'black'>().notNull(),
    result: text('result').$type<'win' | 'draw' | 'loss'>().notNull(),
    myRating: integer('my_rating'),
    opponent: text('opponent').notNull(),
    opponentRating: integer('opponent_rating'),
    eco: text('eco'),
    openingName: text('opening_name'),
    pgn: text('pgn'),
    url: text('url'),
  },
  (t) => [index('games_platform_played_at').on(t.platform, t.playedAt)],
);

/** Eine Zeile der games-Tabelle, wie die Clients sie erzeugen. */
export type GameRow = typeof games.$inferInsert;

/**
 * Merkt sich je Plattform und Datenart, wie weit bereits synchronisiert wurde
 * (z. B. letzter vollständig geladener Chess.com-Monat oder Lichess-"since").
 * So muss nicht jedes Mal alles neu geladen werden.
 */
export const syncState = sqliteTable(
  'sync_state',
  {
    platform: text('platform').$type<Platform>().notNull(),
    kind: text('kind').notNull(),
    cursor: text('cursor').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.platform, t.kind] })],
);
