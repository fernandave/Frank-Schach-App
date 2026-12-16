/**
 * Puzzle-Training (Phase 4): eigenes Glicko-2-Rating, Spaced Repetition und
 * Themen-Gewichtung nach Schwächen.
 *
 * Rating
 * - Startwert: aktuelles Lichess-Puzzle-Rating (RD mindestens 100), sonst 1500/350.
 * - Jedes NEUE Puzzle ist eine Partie gegen das Puzzle (Lichess-Rating + RD).
 * - Der aktuelle Stand steht im letzten gewerteten Versuch (puzzle_attempts.user_*).
 *
 * Wiederholungen
 * - Ein nicht gelöstes neues Puzzle kommt nach 1 Tag wieder, danach (wenn
 *   gelöst) nach 3, 8, 20, 50 Tagen; dann gilt es als gelernt.
 * - Ein Fehler bei einer Wiederholung setzt auf 1 Tag zurück.
 * - Wiederholungen zählen nicht fürs Rating (man kennt das Puzzle ja schon).
 *
 * Automatische Auswahl
 * 1. Fällige Wiederholungen zuerst (älteste zuerst).
 * 2. Sonst ein neues Puzzle im Bereich eigenes Rating ±100 (bei Bedarf ±200,
 *    ±400). In FOCUS_SHARE der Fälle mit einem Thema, gewichtet nach
 *    Schwäche; sonst ohne Themen-Vorgabe (Abwechslung).
 */
import { and, desc, eq, isNotNull, lte, sql } from 'drizzle-orm';
import type {
  NextPuzzleResponse,
  PuzzleAttemptResponse,
  PuzzleProfileResponse,
  PuzzleRatingInfo,
  ThemeStat,
} from '@schach/shared';
import type { Db } from '../db/client.js';
import { accounts, puzzleAttempts, puzzleReviews, puzzles } from '../db/schema.js';
import {
  DEFAULT_RATING,
  DEFAULT_VOLATILITY,
  MAX_RD,
  PROVISIONAL_RD,
  inflateForIdle,
  ratePuzzleAttempt,
  type GlickoRating,
} from '../lib/glicko2.js';
import { getPuzzle, puzzleStats, selectPuzzle } from './puzzles.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Mindest-RD für den Startwert aus Lichess (unsere Wertung weicht leicht ab) */
const SEED_MIN_RD = 100;
/** Ab diesem Abstand gilt ein Puzzle als gelernt */
export const LEARNED_AFTER_DAYS = 60;
/** Anteil der automatischen Puzzles mit Themen-Vorgabe */
export const FOCUS_SHARE = 0.6;
/** Suchbreiten um das eigene Rating */
const RANGE_STEPS = [100, 200, 400];
/** Nur Themen mit genug Puzzles in der Datenbank werden gezielt geübt */
const MIN_PUZZLES_FOR_FOCUS = 200;

/**
 * Themen, die keine Taktik beschreiben (Länge, Spielphase, Bewertung,
 * Herkunft). Sie werden weder gewichtet noch in der Themen-Tabelle gezeigt.
 */
export const META_THEMES = new Set([
  'short',
  'long',
  'veryLong',
  'oneMove',
  'opening',
  'middlegame',
  'endgame',
  'advantage',
  'crushing',
  'equality',
  'master',
  'masterVsMaster',
  'superGM',
  'mix',
  'playerGames',
]);

// --- Rating ------------------------------------------------------------------

interface RatingState extends GlickoRating {
  /** Zeitpunkt des letzten gewerteten Versuchs; null beim Startwert */
  at: number | null;
  rated: number;
  seededFrom: 'lichess' | 'default';
}

/** Startwert aus dem Lichess-Puzzle-Rating, sonst 1500/350. */
export function seedRating(db: Db): Omit<RatingState, 'at' | 'rated'> {
  const lichess = db.select().from(accounts).where(eq(accounts.platform, 'lichess')).get();
  const p = lichess?.currentRatings.find((r) => r.timeClass === 'puzzle');
  if (p) {
    return { rating: p.rating, rd: Math.min(MAX_RD, Math.max(SEED_MIN_RD, p.rd ?? SEED_MIN_RD)), volatility: DEFAULT_VOLATILITY, seededFrom: 'lichess' };
  }
  return { rating: DEFAULT_RATING, rd: MAX_RD, volatility: DEFAULT_VOLATILITY, seededFrom: 'default' };
}

/** Aktueller Stand (ohne Pausen-Unsicherheit): letzter gewerteter Versuch oder Startwert. */
function ratingState(db: Db): RatingState {
  const last = db
    .select()
    .from(puzzleAttempts)
    .where(and(eq(puzzleAttempts.kind, 'new'), isNotNull(puzzleAttempts.userRating)))
    .orderBy(desc(puzzleAttempts.attemptedAt), desc(puzzleAttempts.id))
    .limit(1)
    .get();
  const rated = (
    db.$client.prepare("SELECT COUNT(*) AS n FROM puzzle_attempts WHERE kind = 'new' AND user_rating IS NOT NULL").get() as {
      n: number;
    }
  ).n;
  const seed = seedRating(db);
  if (!last) return { ...seed, at: null, rated: 0 };
  return {
    rating: last.userRating!,
    rd: last.userRd!,
    volatility: last.userVolatility!,
    at: last.attemptedAt,
    rated,
    seededFrom: seed.seededFrom,
  };
}

/** Rating wie angezeigt: mit wachsender Unsicherheit seit dem letzten Puzzle. */
export function currentRating(db: Db, now = Date.now()): PuzzleRatingInfo {
  const s = ratingState(db);
  const r = s.at === null ? s : inflateForIdle(s, now - s.at);
  return {
    rating: Math.round(r.rating),
    rd: Math.round(r.rd),
    provisional: r.rd > PROVISIONAL_RD,
    rated: s.rated,
    seededFrom: s.seededFrom,
  };
}

/**
 * Bewertet nachträglich Versuche ohne Rating (z. B. aus Phase 3, vor dem
 * Glicko-2-Rating) in zeitlicher Reihenfolge und plant für nicht gelöste
 * Wiederholungen ein. Wird beim Serverstart aufgerufen; idempotent.
 */
export function backfillRatings(db: Db): number {
  const pending = db
    .select()
    .from(puzzleAttempts)
    .where(and(eq(puzzleAttempts.kind, 'new'), sql`${puzzleAttempts.userRating} IS NULL`))
    .orderBy(puzzleAttempts.attemptedAt, puzzleAttempts.id)
    .all();
  if (pending.length === 0) return 0;

  // better-sqlite3 ist synchron mit einer Verbindung: Aufrufe über `db` laufen in derselben Transaktion.
  db.transaction(() => {
    for (const a of pending) {
      const state = ratingState(db);
      const puzzle = db.select().from(puzzles).where(eq(puzzles.id, a.puzzleId)).get();
      // Puzzle nicht (mehr) in der Datenbank: Stand unverändert übernehmen.
      const after = puzzle
        ? ratePuzzleAttempt(state, { rating: puzzle.rating, rd: puzzle.ratingDeviation }, a.solved, state.at ? a.attemptedAt - state.at : 0)
        : state;
      db.update(puzzleAttempts)
        .set({ puzzleRating: puzzle?.rating ?? null, userRating: after.rating, userRd: after.rd, userVolatility: after.volatility })
        .where(eq(puzzleAttempts.id, a.id))
        .run();
      if (!a.solved) {
        db.insert(puzzleReviews)
          .values({ puzzleId: a.puzzleId, intervalDays: 1, dueAt: a.attemptedAt + DAY_MS, streak: 0, createdAt: a.attemptedAt })
          .onConflictDoNothing()
          .run();
      }
    }
  });
  return pending.length;
}

// --- Wiederholungen ----------------------------------------------------------

/** Nächster Abstand nach einer gelösten Wiederholung: 1 → 3 → 8 → 20 → 50 → gelernt. */
export function nextInterval(days: number): number {
  return days <= 1 ? 3 : Math.round(days * 2.5);
}

/** Speichert einen Versuch, aktualisiert Rating bzw. Wiederholungsplan. null = Puzzle unbekannt. */
export function recordAttempt(
  db: Db,
  puzzleId: string,
  solved: boolean,
  timeMs: number,
  now = Date.now(),
): PuzzleAttemptResponse | null {
  const puzzle = db.select().from(puzzles).where(eq(puzzles.id, puzzleId)).get();
  if (!puzzle) return null;

  // better-sqlite3 ist synchron mit einer Verbindung: Aufrufe über `db` laufen in derselben Transaktion.
  return db.transaction(() => {
    const seenBefore = !!db.select({ id: puzzleAttempts.id }).from(puzzleAttempts).where(eq(puzzleAttempts.puzzleId, puzzleId)).get();
    const base = { puzzleId, solved, timeMs: Math.round(timeMs), attemptedAt: now, puzzleRating: puzzle.rating };
    const scheduleFailure = () => {
      const row = { intervalDays: 1, dueAt: now + DAY_MS, streak: 0 };
      db.insert(puzzleReviews)
        .values({ puzzleId, createdAt: now, ...row })
        .onConflictDoUpdate({ target: puzzleReviews.puzzleId, set: row })
        .run();
      return { dueAt: new Date(row.dueAt).toISOString(), intervalDays: 1 };
    };

    if (!seenBefore) {
      // Neues Puzzle: gewertet.
      const state = ratingState(db);
      const after = ratePuzzleAttempt(state, { rating: puzzle.rating, rd: puzzle.ratingDeviation }, solved, state.at ? now - state.at : 0);
      db.insert(puzzleAttempts)
        .values({ ...base, kind: 'new', userRating: after.rating, userRd: after.rd, userVolatility: after.volatility })
        .run();
      return {
        kind: 'new' as const,
        rating: { before: Math.round(state.rating), after: Math.round(after.rating), rd: Math.round(after.rd) },
        review: solved ? null : scheduleFailure(),
      };
    }

    // Bekanntes Puzzle: Wiederholung, nicht gewertet.
    db.insert(puzzleAttempts).values({ ...base, kind: 'review' }).run();
    const review = db.select().from(puzzleReviews).where(eq(puzzleReviews.puzzleId, puzzleId)).get();
    let plan: PuzzleAttemptResponse['review'] = null;
    if (!solved) {
      plan = scheduleFailure();
    } else if (review) {
      const interval = nextInterval(review.intervalDays);
      if (interval > LEARNED_AFTER_DAYS) {
        db.delete(puzzleReviews).where(eq(puzzleReviews.puzzleId, puzzleId)).run();
        plan = 'learned';
      } else {
        const dueAt = now + interval * DAY_MS;
        db.update(puzzleReviews)
          .set({ intervalDays: interval, dueAt, streak: review.streak + 1 })
          .where(eq(puzzleReviews.puzzleId, puzzleId))
          .run();
        plan = { dueAt: new Date(dueAt).toISOString(), intervalDays: interval };
      }
    }
    return { kind: 'review' as const, rating: null, review: plan };
  });
}

// --- Themen ------------------------------------------------------------------

/**
 * Gewicht eines Themas für die automatische Auswahl. Die Lösungsquote des
 * Themas wird zur Gesamtquote hin geglättet (wie 2 zusätzliche Versuche mit
 * Gesamtquote), damit wenige Versuche nicht übergewichtet werden.
 * Gleich gut wie insgesamt → 1; 20 Prozentpunkte schlechter → 1,8; deutlich besser → 0,1.
 */
export function themeWeight(attempts: number, solved: number, overallRate: number): number {
  const smoothed = (solved + 2 * overallRate) / (attempts + 2);
  const weakness = Math.max(-0.5, Math.min(0.5, overallRate - smoothed));
  return Math.max(0.1, Math.round((1 + 4 * weakness) * 100) / 100);
}

/** Lösungsstatistik je Taktik-Thema aus den gewerteten (neuen) Versuchen. */
export function themeStats(db: Db): { themes: ThemeStat[]; overallSolveRate: number | null } {
  const rows = db.$client
    .prepare(
      `SELECT a.solved AS solved, p.themes AS themes
       FROM puzzle_attempts a JOIN puzzles p ON p.id = a.puzzle_id
       WHERE a.kind = 'new'`,
    )
    .all() as Array<{ solved: number; themes: string }>;
  if (rows.length === 0) return { themes: [], overallSolveRate: null };

  const overall = rows.filter((r) => r.solved).length / rows.length;
  const counts = new Map<string, { attempts: number; solved: number }>();
  for (const r of rows) {
    for (const t of r.themes.split(' ')) {
      if (!t || META_THEMES.has(t)) continue;
      const c = counts.get(t) ?? { attempts: 0, solved: 0 };
      c.attempts++;
      if (r.solved) c.solved++;
      counts.set(t, c);
    }
  }
  const themes = [...counts.entries()]
    .map(([theme, c]) => ({ theme, ...c, weight: themeWeight(c.attempts, c.solved, overall) }))
    .sort((a, b) => b.attempts - a.attempts || a.theme.localeCompare(b.theme));
  return { themes, overallSolveRate: overall };
}

/** Gewichtete Zufallsauswahl. */
export function weightedPick<T>(items: Array<{ item: T; weight: number }>, random = Math.random): T | null {
  const total = items.reduce((s, i) => s + i.weight, 0);
  if (total <= 0) return null;
  let x = random() * total;
  for (const i of items) {
    x -= i.weight;
    if (x < 0) return i.item;
  }
  return items.at(-1)!.item;
}

/**
 * Thema für das nächste automatische Puzzle: alle Taktik-Themen mit genug
 * Puzzles; noch nie geübte zählen mit Gewicht 1.
 */
function pickFocusTheme(db: Db, random: () => number): string | null {
  const available = puzzleStats(db, 0).themes.filter((t) => t.count >= MIN_PUZZLES_FOR_FOCUS && !META_THEMES.has(t.theme));
  const known = new Map(themeStats(db).themes.map((t) => [t.theme, t.weight]));
  return weightedPick(
    available.map((t) => ({ item: t.theme, weight: known.get(t.theme) ?? 1 })),
    random,
  );
}

// --- Auswahl -----------------------------------------------------------------

export function dueReviewCount(db: Db, now = Date.now()): { due: number; scheduled: number } {
  const r = db.$client
    .prepare('SELECT COUNT(*) AS scheduled, COALESCE(SUM(due_at <= ?), 0) AS due FROM puzzle_reviews')
    .get(now) as { scheduled: number; due: number };
  return r;
}

/** Nächstes Puzzle im Automatik-Modus: fällige Wiederholung, sonst neues Puzzle um das eigene Rating. */
export function nextAutoPuzzle(db: Db, excludeIds: string[] = [], now = Date.now(), random = Math.random): NextPuzzleResponse {
  const exclude = new Set(excludeIds);
  const due = db
    .select({ id: puzzleReviews.puzzleId })
    .from(puzzleReviews)
    .where(lte(puzzleReviews.dueAt, now))
    .orderBy(puzzleReviews.dueAt)
    .all()
    .find((r) => !exclude.has(r.id));
  if (due) {
    const puzzle = getPuzzle(db, due.id);
    if (puzzle) return { puzzle, kind: 'review', focusTheme: null, range: null };
    // Puzzle nicht mehr in der Datenbank (z. B. nach --replace): Wiederholung verwerfen.
    db.delete(puzzleReviews).where(eq(puzzleReviews.puzzleId, due.id)).run();
    return nextAutoPuzzle(db, excludeIds, now, random);
  }

  const rating = currentRating(db, now).rating;
  const focus = random() < FOCUS_SHARE ? pickFocusTheme(db, random) : null;
  for (const theme of focus ? [focus, undefined] : [undefined]) {
    for (const w of RANGE_STEPS) {
      const range: [number, number] = [rating - w, rating + w];
      const puzzle = selectPuzzle(db, { minRating: range[0], maxRating: range[1], theme, excludeIds }, random);
      if (puzzle) return { puzzle, kind: 'new', focusTheme: theme ?? null, range };
    }
  }
  return { puzzle: null, kind: 'new', focusTheme: null, range: null };
}

/** Gesamtbild für die Statistik-Ansicht. */
export function puzzleProfile(db: Db, now = Date.now()): PuzzleProfileResponse {
  const history = db
    .select({ t: puzzleAttempts.attemptedAt, rating: puzzleAttempts.userRating, rd: puzzleAttempts.userRd })
    .from(puzzleAttempts)
    .where(and(eq(puzzleAttempts.kind, 'new'), isNotNull(puzzleAttempts.userRating)))
    .orderBy(puzzleAttempts.attemptedAt, puzzleAttempts.id)
    .all()
    .map((h) => ({ t: h.t, rating: Math.round(h.rating!), rd: Math.round(h.rd!) }));
  const { themes, overallSolveRate } = themeStats(db);
  return { rating: currentRating(db, now), history, themes, overallSolveRate, reviews: dueReviewCount(db, now) };
}
