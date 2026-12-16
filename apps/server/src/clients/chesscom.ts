/**
 * Client für die Chess.com Published-Data API (https://api.chess.com/pub/...).
 *
 * Die API ist öffentlich und braucht nur den Benutzernamen. Chess.com bittet
 * um einen aussagekräftigen User-Agent mit Kontakt und darum, Anfragen nicht
 * parallel zu stellen (sonst HTTP 429). Beides erledigt der HttpClient.
 *
 * Achtung: Zeitstempel kommen hier in Unix-SEKUNDEN und werden beim Mappen
 * in Millisekunden umgerechnet.
 */
import type { CurrentRating, TimeClass } from '@schach/shared';
import type { HttpClient } from '../lib/http.js';

const BASE = 'https://api.chess.com/pub';

// --- Antwortformate der API (nur die Felder, die wir nutzen) ---------------

export interface ChesscomProfile {
  username: string;
  url: string;
  player_id: number;
  joined: number; // Sekunden
  last_online: number; // Sekunden
  status?: string;
}

interface ChesscomRecord {
  win: number;
  loss: number;
  draw: number;
}

/** Statistik einer Zeitkontrolle, z. B. stats.chess_rapid. */
export interface ChesscomTimeClassStats {
  last?: { rating: number; date: number; rd?: number };
  best?: { rating: number; date: number; game?: string };
  record?: ChesscomRecord;
}

export interface ChesscomStats {
  chess_bullet?: ChesscomTimeClassStats;
  chess_blitz?: ChesscomTimeClassStats;
  chess_rapid?: ChesscomTimeClassStats;
  chess_daily?: ChesscomTimeClassStats;
  // tactics, puzzle_rush, fide, ... haben andere Formate und werden hier
  // bewusst nicht verarbeitet.
}

/** Explizite Zuordnung der Chess.com-Schlüssel zu unseren Zeitkontrollen. */
const STATS_KEYS: Array<[keyof ChesscomStats, TimeClass]> = [
  ['chess_bullet', 'bullet'],
  ['chess_blitz', 'blitz'],
  ['chess_rapid', 'rapid'],
  ['chess_daily', 'daily'],
];

/** Chess.com erwartet Benutzernamen in URLs kleingeschrieben. */
export function normalizeChesscomUsername(username: string): string {
  return username.trim().toLowerCase();
}

// --- Reine Umwandlungsfunktionen (gut testbar, ohne Netzwerk) ---------------

/** Wandelt die Stats-Antwort in aktuelle Ratings um. Fehlende Zeitkontrollen werden ausgelassen. */
export function mapChesscomStats(stats: ChesscomStats): CurrentRating[] {
  const result: CurrentRating[] = [];
  for (const [key, timeClass] of STATS_KEYS) {
    const s = stats[key];
    if (!s?.last) continue;
    const record = s.record ? { win: s.record.win, draw: s.record.draw, loss: s.record.loss } : null;
    result.push({
      timeClass,
      rating: s.last.rating,
      rd: s.last.rd ?? null,
      provisional: false,
      games: record ? record.win + record.draw + record.loss : null,
      best: s.best?.rating ?? null,
      record,
    });
  }
  return result;
}

/** Ein Rating-Datenpunkt mit Zeitstempel in Millisekunden. */
export interface RatingPoint {
  timeClass: TimeClass;
  rating: number;
  rd: number | null;
  recordedAt: number;
}

/**
 * Erzeugt Rating-Datenpunkte aus "last" (aktueller Stand mit Datum).
 * Einen echten Verlauf liefert Chess.com nur über die Partiearchive (Phase 2).
 */
export function chesscomStatsToPoints(stats: ChesscomStats): RatingPoint[] {
  const points: RatingPoint[] = [];
  for (const [key, timeClass] of STATS_KEYS) {
    const last = stats[key]?.last;
    if (!last) continue;
    points.push({ timeClass, rating: last.rating, rd: last.rd ?? null, recordedAt: last.date * 1000 });
  }
  return points;
}

// --- API-Aufrufe -------------------------------------------------------------

export class ChesscomClient {
  constructor(private readonly http: HttpClient) {}

  getProfile(username: string): Promise<ChesscomProfile> {
    return this.http.getJson(`${BASE}/player/${encodeURIComponent(normalizeChesscomUsername(username))}`);
  }

  getStats(username: string): Promise<ChesscomStats> {
    return this.http.getJson(`${BASE}/player/${encodeURIComponent(normalizeChesscomUsername(username))}/stats`);
  }

  /** Liste der Monatsarchive (URLs). Wird ab Phase 2 für den Partie-Import genutzt. */
  async getArchiveUrls(username: string): Promise<string[]> {
    const res = await this.http.getJson<{ archives: string[] }>(
      `${BASE}/player/${encodeURIComponent(normalizeChesscomUsername(username))}/games/archives`,
    );
    return res.archives;
  }
}
