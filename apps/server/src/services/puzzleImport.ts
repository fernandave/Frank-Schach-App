/**
 * Import der Lichess-Puzzle-Datenbank (https://database.lichess.org/#puzzles, CC0).
 *
 * Die Datei ist eine mit zstd gepackte CSV (ca. 250 MB gepackt, über 5 Mio.
 * Puzzles). Sie wird als STREAM verarbeitet: herunterladen, entpacken, Zeile
 * für Zeile lesen, filtern, in Paketen speichern. So passt nie die ganze
 * Datei in den Speicher.
 *
 * CSV-Spalten:
 * PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags
 * Achtung: Der erste Zug in "Moves" ist der Zug des GEGNERS.
 */
import fs from 'node:fs';
import { Readable } from 'node:stream';
import type { Db } from '../db/client.js';
import { decompressZstdFrames, splitLines } from '../lib/zstd.js';

export const PUZZLE_DB_URL = 'https://database.lichess.org/lichess_db_puzzle.csv.zst';

/** Eine Zeile der puzzles-Tabelle (Spaltennamen wie in SQLite). */
export interface PuzzleRecord {
  id: string;
  fen: string;
  moves: string;
  rating: number;
  rating_deviation: number;
  popularity: number;
  nb_plays: number;
  themes: string;
  game_url: string | null;
  opening_tags: string | null;
}

export interface PuzzleFilter {
  /** Mindest-Beliebtheit (-100 bis 100) */
  minPopularity: number;
  /** Mindestanzahl Spieler, die das Puzzle gelöst haben */
  minPlays: number;
  /** Höchste Rating-Unsicherheit (kleiner = verlässlicheres Rating) */
  maxRatingDeviation: number;
  minRating: number;
  maxRating: number;
}

/**
 * Standardfilter: nur beliebte, oft gespielte Puzzles mit verlässlichem
 * Rating. Das hält die Datenbank klein und sortiert fehlerhafte Aufgaben aus.
 */
export const DEFAULT_PUZZLE_FILTER: PuzzleFilter = {
  // Ergibt mit dem Export von Dezember 2026 ca. 1,07 Mio. von 6,2 Mio. Puzzles (ca. 250 MB).
  minPopularity: 93,
  minPlays: 1000,
  maxRatingDeviation: 80,
  minRating: 400,
  maxRating: 3000,
};

/** Zerlegt eine CSV-Zeile. Gibt null für die Kopfzeile und kaputte Zeilen zurück. */
export function parsePuzzleLine(line: string): PuzzleRecord | null {
  const f = line.trim().split(',');
  if (f.length < 9 || f[0] === 'PuzzleId') return null;
  const [id, fen, moves, rating, rd, popularity, plays, themes, gameUrl, openingTags] = f;
  const nums = [rating, rd, popularity, plays].map(Number);
  if (!id || !fen || !moves || nums.some((n) => !Number.isFinite(n))) return null;
  return {
    id,
    fen,
    moves,
    rating: nums[0]!,
    rating_deviation: nums[1]!,
    popularity: nums[2]!,
    nb_plays: nums[3]!,
    themes: themes ?? '',
    game_url: gameUrl || null,
    opening_tags: openingTags || null,
  };
}

export function passesFilter(p: PuzzleRecord, f: PuzzleFilter): boolean {
  return (
    p.popularity >= f.minPopularity &&
    p.nb_plays >= f.minPlays &&
    p.rating_deviation <= f.maxRatingDeviation &&
    p.rating >= f.minRating &&
    p.rating <= f.maxRating
  );
}

export interface ImportProgress {
  /** Gelesene Puzzles (ohne Kopfzeile) */
  read: number;
  /** Davon gespeichert (Filter bestanden) */
  imported: number;
}

const BATCH = 5_000;

/**
 * Liest Zeilen, filtert und speichert in Paketen (eine Transaktion pro Paket).
 * Vorhandene Puzzles werden aktualisiert.
 */
export async function importPuzzleLines(
  db: Db,
  lines: AsyncIterable<string> | Iterable<string>,
  filter: PuzzleFilter = DEFAULT_PUZZLE_FILTER,
  onProgress?: (p: ImportProgress) => void,
  options: { replace?: boolean } = {},
): Promise<ImportProgress> {
  const sqlite = db.$client;
  const upsert = sqlite.prepare(`
    INSERT INTO puzzles (id, fen, moves, rating, rating_deviation, popularity, nb_plays, themes, game_url, opening_tags)
    VALUES (@id, @fen, @moves, @rating, @rating_deviation, @popularity, @nb_plays, @themes, @game_url, @opening_tags)
    ON CONFLICT(id) DO UPDATE SET
      fen = excluded.fen, moves = excluded.moves, rating = excluded.rating,
      rating_deviation = excluded.rating_deviation, popularity = excluded.popularity,
      nb_plays = excluded.nb_plays, themes = excluded.themes, game_url = excluded.game_url,
      opening_tags = excluded.opening_tags`);
  const writeBatch = sqlite.transaction((rows: PuzzleRecord[]) => {
    for (const r of rows) upsert.run(r);
  });

  const progress: ImportProgress = { read: 0, imported: 0 };
  // Bei "replace" erst alle Puzzles löschen, aber erst, wenn die Quelle die
  // erste gültige Zeile geliefert hat (sonst wäre bei einem Download-Fehler alles weg).
  let pendingReplace = options.replace === true;
  let batch: PuzzleRecord[] = [];
  for await (const line of lines) {
    const p = parsePuzzleLine(line);
    if (!p) continue;
    if (pendingReplace) {
      sqlite.prepare('DELETE FROM puzzles').run();
      pendingReplace = false;
    }
    progress.read++;
    if (!passesFilter(p, filter)) continue;
    batch.push(p);
    if (batch.length >= BATCH) {
      writeBatch(batch);
      progress.imported += batch.length;
      batch = [];
      onProgress?.({ ...progress });
    }
  }
  if (batch.length) {
    writeBatch(batch);
    progress.imported += batch.length;
  }
  onProgress?.({ ...progress });
  return progress;
}

/**
 * Öffnet eine Quelle als Zeilen-Stream: eine URL oder eine lokale Datei,
 * jeweils als .csv oder .csv.zst. Fehler beim Download oder Entpacken
 * brechen die Iteration mit einer Ausnahme ab.
 */
export async function openPuzzleSource(source: string, userAgent: string): Promise<AsyncIterable<string>> {
  let bytes: AsyncIterable<Buffer | Uint8Array>;
  if (/^https?:\/\//.test(source)) {
    const res = await fetch(source, { headers: { 'User-Agent': userAgent } });
    if (!res.ok || !res.body) throw new Error(`Download fehlgeschlagen: HTTP ${res.status} bei ${source}`);
    bytes = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream);
  } else {
    bytes = fs.createReadStream(source);
  }
  return splitLines(source.endsWith('.zst') ? decompressZstdFrames(bytes) : bytes);
}
