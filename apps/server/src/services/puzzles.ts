/**
 * Puzzles: zufällige Auswahl im Rating-Bereich und Statistik der Datenbank.
 *
 * `selectPuzzle` liefert ein noch NIE versuchtes Puzzle im gewünschten
 * Rating-Bereich, optional mit Thema. (Bereits versuchte Puzzles kommen nur
 * über die Wiederholungen zurück, siehe puzzleTraining.ts; sonst würde ein
 * bekanntes Puzzle erneut gewertet.) Rating, Themen-Gewichtung und
 * Wiederholungen stehen in puzzleTraining.ts.
 *
 * Damit das auch bei Hunderttausenden Puzzles schnell bleibt, wird nicht
 * "ORDER BY random()" über alles gemacht, sondern ein zufälliger Startwert
 * im Rating-Bereich gewählt und ab dort über den Rating-Index gesucht.
 */
import { count, eq, max, min } from 'drizzle-orm';
import type { Puzzle, PuzzleStatsResponse } from '@schach/shared';
import type { Db } from '../db/client.js';
import { puzzles } from '../db/schema.js';

/** Aus so vielen Kandidaten ab dem Startwert wird zufällig gewählt. */
const CANDIDATES = 20;

/** Erlaubte Zeichen in Themen-Namen (Lichess nutzt camelCase). */
export const THEME_PATTERN = /^[A-Za-z0-9]+$/;

type PuzzleRow = typeof puzzles.$inferSelect;

export function toPuzzle(r: PuzzleRow): Puzzle {
  const split = (s: string | null) => (s ? s.split(' ').filter(Boolean) : []);
  return {
    id: r.id,
    fen: r.fen,
    moves: split(r.moves),
    rating: r.rating,
    ratingDeviation: r.ratingDeviation,
    popularity: r.popularity,
    nbPlays: r.nbPlays,
    themes: split(r.themes),
    gameUrl: r.gameUrl,
    openingTags: split(r.openingTags),
  };
}

export interface PuzzleSelection {
  minRating: number;
  maxRating: number;
  theme?: string;
  /** Diese IDs nicht liefern (z. B. das gerade gezeigte Puzzle) */
  excludeIds?: string[];
}

/**
 * Wählt ein zufälliges, noch nie versuchtes Puzzle.
 * Gibt null zurück, wenn im Bereich nichts passt.
 */
export function selectPuzzle(db: Db, sel: PuzzleSelection, random = Math.random): Puzzle | null {
  if (sel.theme && !THEME_PATTERN.test(sel.theme)) throw new Error(`Ungültiges Thema: ${sel.theme}`);
  const lo = Math.min(sel.minRating, sel.maxRating);
  const hi = Math.max(sel.minRating, sel.maxRating);
  const start = Math.round(lo + random() * (hi - lo));
  const exclude = sel.excludeIds ?? [];

  const where = [
    'NOT EXISTS (SELECT 1 FROM puzzle_attempts a WHERE a.puzzle_id = p.id)',
    sel.theme ? "(' ' || p.themes || ' ') LIKE @theme" : null,
    exclude.length ? `p.id NOT IN (${exclude.map((_, i) => `@ex${i}`).join(', ')})` : null,
  ]
    .filter(Boolean)
    .join(' AND ');
  const params: Record<string, string | number> = {
    start,
    lo,
    hi,
    limit: CANDIDATES,
    ...(sel.theme && { theme: `% ${sel.theme} %` }),
    ...Object.fromEntries(exclude.map((id, i) => [`ex${i}`, id])),
  };

  const sqlite = db.$client;
  // Erst ab dem Startwert aufwärts suchen, sonst abwärts (damit auch der obere Rand des Bereichs klappt).
  const up = sqlite
    .prepare(`SELECT id FROM puzzles p WHERE p.rating >= @start AND p.rating <= @hi AND ${where} ORDER BY p.rating LIMIT @limit`)
    .all(params) as Array<{ id: string }>;
  const candidates = up.length
    ? up
    : (sqlite
        .prepare(`SELECT id FROM puzzles p WHERE p.rating < @start AND p.rating >= @lo AND ${where} ORDER BY p.rating DESC LIMIT @limit`)
        .all(params) as Array<{ id: string }>);
  if (candidates.length === 0) return null;

  const pick = candidates[Math.floor(random() * candidates.length)]!;
  const row = db.select().from(puzzles).where(eq(puzzles.id, pick.id)).get();
  return row ? toPuzzle(row) : null;
}

export function getPuzzle(db: Db, id: string): Puzzle | null {
  const row = db.select().from(puzzles).where(eq(puzzles.id, id)).get();
  return row ? toPuzzle(row) : null;
}

/** Themen-Zählung ist bei vielen Puzzles teuer; daher zwischengespeichert, bis sich die Anzahl ändert. */
let themeCache: { total: number; themes: PuzzleStatsResponse['themes'] } | null = null;

function countThemes(db: Db, total: number): PuzzleStatsResponse['themes'] {
  if (themeCache?.total === total) return themeCache.themes;
  const counts = new Map<string, number>();
  const stmt = db.$client.prepare('SELECT themes FROM puzzles');
  for (const row of stmt.iterate() as Iterable<{ themes: string }>) {
    for (const t of row.themes.split(' ')) if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const themes = [...counts.entries()]
    .map(([theme, c]) => ({ theme, count: c }))
    .sort((a, b) => b.count - a.count || a.theme.localeCompare(b.theme));
  themeCache = { total, themes };
  return themes;
}

/** Nur für Tests: Zwischenspeicher leeren. */
export function resetThemeCache(): void {
  themeCache = null;
}

/**
 * Überblick über die Datenbank. `suggestedRating` ist das eigene
 * Puzzle-Rating (siehe puzzleTraining.ts), das der Aufrufer übergibt.
 */
export function puzzleStats(db: Db, suggestedRating: number): PuzzleStatsResponse {
  const agg = db
    .select({ total: count(), minRating: min(puzzles.rating), maxRating: max(puzzles.rating) })
    .from(puzzles)
    .get()!;
  const attempts = db.$client
    .prepare('SELECT COUNT(*) AS total, COALESCE(SUM(solved), 0) AS solved FROM puzzle_attempts')
    .get() as { total: number; solved: number };
  return {
    total: agg.total,
    minRating: agg.minRating ?? null,
    maxRating: agg.maxRating ?? null,
    themes: agg.total ? countThemes(db, agg.total) : [],
    suggestedRating: Math.round(suggestedRating),
    attempts,
  };
}
