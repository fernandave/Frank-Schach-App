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
import { sqliteTable, text, integer, real, index, uniqueIndex, primaryKey } from 'drizzle-orm/sqlite-core';
import type { AnalyzedMove, CurrentRating, GamePhase, Platform, TimeClass } from '@schach/shared';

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

/**
 * Puzzles aus der Lichess-Puzzle-Datenbank (CC0), gefiltert importiert über
 * `npm run puzzles:import`. Ein erneuter Import aktualisiert Rating,
 * Beliebtheit usw. (die Lichess-Werte ändern sich zwischen den Exporten).
 */
export const puzzles = sqliteTable(
  'puzzles',
  {
    id: text('id').primaryKey(),
    /** Stellung VOR dem ersten Zug; der erste Zug ist der des Gegners. */
    fen: text('fen').notNull(),
    /** UCI-Züge, durch Leerzeichen getrennt */
    moves: text('moves').notNull(),
    rating: integer('rating').notNull(),
    ratingDeviation: integer('rating_deviation').notNull(),
    /** -100 bis 100 (Lichess-Bewertung durch die Spieler) */
    popularity: integer('popularity').notNull(),
    nbPlays: integer('nb_plays').notNull(),
    /** Themen, durch Leerzeichen getrennt (z. B. "fork middlegame short") */
    themes: text('themes').notNull(),
    gameUrl: text('game_url'),
    /** Eröffnungs-Tags, durch Leerzeichen getrennt (nur bei Puzzles aus der Eröffnung) */
    openingTags: text('opening_tags'),
  },
  (t) => [index('puzzles_rating').on(t.rating)],
);

/**
 * Eigene Versuche an Puzzles. Bei neuen Puzzles (kind = "new") steht hier
 * auch das eigene Glicko-2-Rating NACH dem Versuch; Wiederholungen
 * (kind = "review") werden nicht gewertet, die Rating-Spalten bleiben leer.
 */
export const puzzleAttempts = sqliteTable(
  'puzzle_attempts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    puzzleId: text('puzzle_id').notNull(),
    /** true = ohne Fehler und ohne Hilfe gelöst */
    solved: integer('solved', { mode: 'boolean' }).notNull(),
    timeMs: integer('time_ms').notNull(),
    /** Unix-Millisekunden */
    attemptedAt: integer('attempted_at').notNull(),
    kind: text('kind').$type<'new' | 'review'>().notNull().default('new'),
    /** Puzzle-Rating zum Zeitpunkt des Versuchs */
    puzzleRating: integer('puzzle_rating'),
    /** Eigenes Rating, RD und Volatilität nach dem Versuch (nur bei kind = "new") */
    userRating: real('user_rating'),
    userRd: real('user_rd'),
    userVolatility: real('user_volatility'),
  },
  (t) => [index('puzzle_attempts_puzzle').on(t.puzzleId), index('puzzle_attempts_at').on(t.attemptedAt)],
);

/**
 * Spaced Repetition: nicht gelöste Puzzles kommen wieder, mit wachsendem
 * Abstand (1, 3, 8, 20, 50 Tage). Ein Fehler setzt auf 1 Tag zurück.
 * Nach dem letzten Abstand gilt das Puzzle als gelernt und wird entfernt.
 */
export const puzzleReviews = sqliteTable(
  'puzzle_reviews',
  {
    puzzleId: text('puzzle_id').primaryKey(),
    /** Aktueller Abstand in Tagen */
    intervalDays: integer('interval_days').notNull(),
    /** Fällig ab (Unix-Millisekunden) */
    dueAt: integer('due_at').notNull(),
    /** Wie oft in Folge bei Wiederholungen gelöst */
    streak: integer('streak').notNull().default(0),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('puzzle_reviews_due').on(t.dueAt)],
);

/**
 * Stockfish-Analyse einer eigenen Partie (Phase 5). Eine Zeile pro Partie,
 * wird nur geschrieben, wenn die Analyse vollständig ist.
 */
export const gameAnalyses = sqliteTable('game_analyses', {
  gameId: text('game_id').primaryKey(),
  analyzedAt: integer('analyzed_at').notNull(),
  /** Engine und Suchbudget, damit spätere Analysen mit anderen Einstellungen erkennbar sind */
  engine: text('engine').notNull(),
  nodes: integer('nodes').notNull(),
  /** Partie-Genauigkeit (0–100) für mich bzw. den Gegner */
  accuracy: real('accuracy'),
  opponentAccuracy: real('opponent_accuracy'),
  /** Eigene Fehler */
  inaccuracies: integer('inaccuracies').notNull(),
  mistakes: integer('mistakes').notNull(),
  blunders: integer('blunders').notNull(),
  /** Gewinnwahrscheinlichkeit für Weiß in der Startstellung */
  startWin: real('start_win').notNull(),
  /** Alle Halbzüge mit Bewertung (JSON) */
  moves: text('moves', { mode: 'json' }).$type<AnalyzedMove[]>().notNull(),
});

/**
 * Trainingsaufgaben aus eigenen Fehlern: Stellung vor dem Fehler, in der es
 * genau einen klar besten Zug gab. Mit eigenem Wiederholungsplan.
 */
export const mistakeTasks = sqliteTable(
  'mistake_tasks',
  {
    /** "<gameId>#<ply>" */
    id: text('id').primaryKey(),
    gameId: text('game_id').notNull(),
    /** Halbzug des eigenen Fehlers */
    ply: integer('ply').notNull(),
    /** Stellung vor dem letzten Zug des Gegners (wie bei Lichess-Puzzles) */
    fen: text('fen').notNull(),
    /** [Zug des Gegners, bester Zug] in UCI */
    moves: text('moves', { mode: 'json' }).$type<string[]>().notNull(),
    severity: text('severity').$type<'mistake' | 'blunder'>().notNull(),
    phase: text('phase').$type<GamePhase>().notNull(),
    playedSan: text('played_san').notNull(),
    bestSan: text('best_san').notNull(),
    winBest: real('win_best').notNull(),
    winPlayed: real('win_played').notNull(),
    createdAt: integer('created_at').notNull(),
    /** Wiederholungsplan: null = noch nie geübt */
    intervalDays: integer('interval_days'),
    dueAt: integer('due_at'),
    attempts: integer('attempts').notNull().default(0),
    solved: integer('solved').notNull().default(0),
    lastAttemptAt: integer('last_attempt_at'),
    learned: integer('learned', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [index('mistake_tasks_game').on(t.gameId), index('mistake_tasks_due').on(t.dueAt)],
);
