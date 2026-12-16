/**
 * Synchronisierung: lädt die Daten der Plattformen und speichert sie in SQLite.
 *
 * Profil + aktuelle Ratings (beide Plattformen), der Lichess-Rating-Verlauf
 * und (ab Phase 2) der inkrementelle Partie-Import (services/games.ts).
 * Bei Chess.com entsteht der Rating-Verlauf aus den Partien. Gespeicherte Datenpunkte werden nicht doppelt
 * angelegt (Unique-Index + "ON CONFLICT DO NOTHING"), daher kann man
 * beliebig oft synchronisieren.
 */
import type { Platform, SyncResult } from '@schach/shared';
import type { Db } from '../db/client.js';
import { accounts, ratingSnapshots } from '../db/schema.js';
import { chesscomStatsToPoints, mapChesscomStats, type ChesscomClient, type RatingPoint } from '../clients/chesscom.js';
import { lichessHistoryToPoints, mapLichessPerfs, type LichessClient } from '../clients/lichess.js';
import { importChesscomGames, importLichessGames } from './games.js';

/** Speichert Rating-Punkte, überspringt bereits vorhandene. Gibt die Anzahl neuer Punkte zurück. */
export function saveRatingPoints(db: Db, platform: Platform, points: RatingPoint[]): number {
  if (points.length === 0) return 0;
  let inserted = 0;
  db.transaction((tx) => {
    for (const p of points) {
      const res = tx
        .insert(ratingSnapshots)
        .values({ platform, timeClass: p.timeClass, rating: p.rating, rd: p.rd, recordedAt: p.recordedAt })
        .onConflictDoNothing()
        .run();
      inserted += res.changes;
    }
  });
  return inserted;
}

export async function syncChesscom(db: Db, client: ChesscomClient, username: string): Promise<SyncResult> {
  // Nacheinander, nicht parallel – Chess.com mag keine gleichzeitigen Anfragen.
  const profile = await client.getProfile(username);
  const stats = await client.getStats(username);

  const row = {
    platform: 'chesscom' as const,
    username: profile.username,
    profileUrl: profile.url,
    currentRatings: mapChesscomStats(stats),
    rawProfile: profile,
    lastSyncedAt: Date.now(),
  };
  db.insert(accounts).values(row).onConflictDoUpdate({ target: accounts.platform, set: row }).run();

  const statPoints = saveRatingPoints(db, 'chesscom', chesscomStatsToPoints(stats));
  const imported = await importChesscomGames(db, client, username);
  return {
    platform: 'chesscom',
    ok: true,
    newRatingPoints: statPoints + imported.newRatingPoints,
    newGames: imported.newGames,
  };
}

export async function syncLichess(db: Db, client: LichessClient, username: string): Promise<SyncResult> {
  const user = await client.getUser(username);
  const history = await client.getRatingHistory(username);

  const row = {
    platform: 'lichess' as const,
    username: user.username,
    profileUrl: user.url,
    currentRatings: mapLichessPerfs(user),
    rawProfile: user,
    lastSyncedAt: Date.now(),
  };
  db.insert(accounts).values(row).onConflictDoUpdate({ target: accounts.platform, set: row }).run();

  const points = lichessHistoryToPoints(history);
  const newRatingPoints = saveRatingPoints(db, 'lichess', points);

  // Beobachtet: Lichess antwortete teils mit einem leeren Verlauf ("[]", HTTP 200),
  // obwohl Partien existieren. Gespeicherte Daten bleiben dann erhalten; wir warnen nur.
  const hasRatedGames = mapLichessPerfs(user).some((r) => (r.games ?? 0) > 0);
  const warnings =
    points.length === 0 && hasRatedGames
      ? ['Lichess hat einen leeren Rating-Verlauf geliefert, obwohl Partien existieren. Ist LICHESS_TOKEN in der .env gesetzt? Sonst später erneut synchronisieren.']
      : undefined;

  const imported = await importLichessGames(db, client, username);
  return { platform: 'lichess', ok: true, newRatingPoints, newGames: imported.newGames, ...(warnings && { warnings }) };
}

/** Fängt Fehler einer Plattform ab, damit die andere trotzdem synchronisiert wird. */
export async function safeSync(platform: Platform, run: () => Promise<SyncResult>): Promise<SyncResult> {
  try {
    return await run();
  } catch (err) {
    return { platform, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
