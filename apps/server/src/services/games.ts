/**
 * Inkrementeller Partie-Import für beide Plattformen.
 *
 * Wie weit schon importiert wurde, steht in sync_state (kind = "games"):
 * - Chess.com: cursor = letzter ABGESCHLOSSENER Monat ("YYYY/MM"), der
 *   vollständig geladen wurde. Abgeschlossene Monate ändern sich nicht mehr
 *   und werden nur einmal geladen. Der laufende Monat wird bei jedem Sync
 *   erneut geladen (bereits gespeicherte Partien werden übersprungen).
 * - Lichess: cursor = Unix-ms für den "since"-Parameter (Beginn der
 *   neuesten importierten Partie + 1 ms).
 *
 * Partien werden über ihre ID dedupliziert ("ON CONFLICT DO NOTHING"),
 * deshalb ist ein wiederholter Import unschädlich.
 */
import { and, eq } from 'drizzle-orm';
import type { Platform } from '@schach/shared';
import type { Db } from '../db/client.js';
import { games, syncState, type GameRow } from '../db/schema.js';
import { archiveMonth, mapChesscomGame, type ChesscomClient, type RatingPoint } from '../clients/chesscom.js';
import { mapLichessGame, type LichessClient } from '../clients/lichess.js';
import { saveRatingPoints } from './sync.js';

const KIND = 'games';

export function getCursor(db: Db, platform: Platform, kind = KIND): string | null {
  const row = db
    .select()
    .from(syncState)
    .where(and(eq(syncState.platform, platform), eq(syncState.kind, kind)))
    .get();
  return row?.cursor ?? null;
}

export function setCursor(db: Db, platform: Platform, cursor: string, kind = KIND): void {
  const row = { platform, kind, cursor, updatedAt: Date.now() };
  db.insert(syncState)
    .values(row)
    .onConflictDoUpdate({ target: [syncState.platform, syncState.kind], set: { cursor, updatedAt: row.updatedAt } })
    .run();
}

/** Speichert Partien, überspringt vorhandene. Gibt die Anzahl neuer Partien zurück. */
export function saveGames(db: Db, rows: GameRow[]): number {
  if (rows.length === 0) return 0;
  let inserted = 0;
  db.transaction((tx) => {
    for (const row of rows) inserted += tx.insert(games).values(row).onConflictDoNothing().run().changes;
  });
  return inserted;
}

/** Rating-Verlauf für Chess.com: das Rating nach jeder gewerteten Partie. */
export function gamesToRatingPoints(rows: GameRow[]): RatingPoint[] {
  return rows
    .filter((g) => g.rated && g.myRating != null)
    .map((g) => ({ timeClass: g.timeClass, rating: g.myRating!, rd: null, recordedAt: g.playedAt }));
}

/** "YYYY/MM" des aktuellen Monats in UTC. */
export function currentMonth(now: Date): string {
  return `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

export interface GameImportResult {
  newGames: number;
  newRatingPoints: number;
}

export async function importChesscomGames(
  db: Db,
  client: ChesscomClient,
  username: string,
  now = new Date(),
): Promise<GameImportResult> {
  const done = getCursor(db, 'chesscom');
  const thisMonth = currentMonth(now);
  const archives = (await client.getArchiveUrls(username))
    .map((url) => ({ url, month: archiveMonth(url) }))
    .filter((a): a is { url: string; month: string } => a.month !== null)
    .sort((a, b) => a.month.localeCompare(b.month));

  let newGames = 0;
  let newRatingPoints = 0;
  // Strikt nacheinander: Chess.com mag keine parallelen Anfragen.
  for (const { url, month } of archives) {
    if (done && month <= done) continue;
    const rows = (await client.getArchiveGames(url))
      .map((g) => mapChesscomGame(g, username))
      .filter((g): g is GameRow => g !== null);
    newGames += saveGames(db, rows);
    newRatingPoints += saveRatingPoints(db, 'chesscom', gamesToRatingPoints(rows));
    // Erst nach erfolgreichem Speichern als erledigt markieren; den laufenden Monat nie.
    if (month < thisMonth) setCursor(db, 'chesscom', month);
  }
  return { newGames, newRatingPoints };
}

export async function importLichessGames(db: Db, client: LichessClient, username: string): Promise<GameImportResult> {
  const cursor = getCursor(db, 'lichess');
  const since = cursor ? Number(cursor) : undefined;
  const list = await client.getGames(username, since);
  const rows = list.map((g) => mapLichessGame(g, username)).filter((g): g is GameRow => g !== null);
  const newGames = saveGames(db, rows);

  // Cursor auf die neueste Partie im Export setzen (auch auf gefilterte, z. B. Varianten).
  const newest = list.reduce((max, g) => Math.max(max, g.createdAt), since ? since - 1 : 0);
  if (newest > 0) setCursor(db, 'lichess', String(newest + 1));
  // Den Lichess-Rating-Verlauf liefert /rating-history; aus Partien kommen keine Punkte.
  return { newGames, newRatingPoints: 0 };
}
