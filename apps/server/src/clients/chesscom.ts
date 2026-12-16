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
import type { CurrentRating, GameResult, PieceColor, TimeClass } from '@schach/shared';
import type { HttpClient } from '../lib/http.js';
import type { GameRow } from '../db/schema.js';
import { chesscomOpeningName, pgnHeader } from '../lib/openings.js';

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

// --- Partien (Monatsarchive) -------------------------------------------------

interface ChesscomGamePlayer {
  username: string;
  rating: number;
  /** "win" oder ein Grund wie "checkmated", "agreed", "timeout", ... */
  result: string;
}

/** Eine Partie aus /games/{YYYY}/{MM}. */
export interface ChesscomGame {
  url: string;
  uuid?: string;
  pgn?: string;
  end_time: number; // Sekunden
  rated: boolean;
  time_class: string;
  /** "chess" = Standard; "chess960", "bughouse", ... werden ignoriert. */
  rules: string;
  eco?: string;
  white: ChesscomGamePlayer;
  black: ChesscomGamePlayer;
}

/** Ergebnis-Codes, die ein Remis bedeuten (alles außer "win" und diesen ist eine Niederlage). */
const DRAW_RESULTS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

const GAME_TIME_CLASSES: Record<string, TimeClass> = {
  bullet: 'bullet',
  blitz: 'blitz',
  rapid: 'rapid',
  daily: 'daily',
};

export function chesscomResult(code: string): GameResult {
  if (code === 'win') return 'win';
  return DRAW_RESULTS.has(code) ? 'draw' : 'loss';
}

/**
 * Wandelt eine Chess.com-Partie in eine Zeile der games-Tabelle um.
 * Gibt null zurück für Varianten, unbekannte Zeitkontrollen oder Partien
 * ohne den eigenen Benutzer.
 */
export function mapChesscomGame(game: ChesscomGame, username: string): GameRow | null {
  if (game.rules !== 'chess') return null;
  const timeClass = GAME_TIME_CLASSES[game.time_class];
  if (!timeClass) return null;
  const me = normalizeChesscomUsername(username);
  let color: PieceColor;
  if (game.white.username.toLowerCase() === me) color = 'white';
  else if (game.black.username.toLowerCase() === me) color = 'black';
  else return null;
  const mine = game[color];
  const theirs = game[color === 'white' ? 'black' : 'white'];

  return {
    id: `chesscom:${game.uuid ?? game.url}`,
    platform: 'chesscom',
    playedAt: game.end_time * 1000,
    timeClass,
    rated: game.rated,
    color,
    result: chesscomResult(mine.result),
    myRating: mine.rating ?? null,
    opponent: theirs.username,
    opponentRating: theirs.rating ?? null,
    eco: pgnHeader(game.pgn, 'ECO'),
    openingName: chesscomOpeningName(game.eco ?? pgnHeader(game.pgn, 'ECOUrl')),
    pgn: game.pgn ?? null,
    url: game.url,
  };
}

/** Liest "YYYY/MM" aus einer Archiv-URL (…/games/2025/03), sonst null. */
export function archiveMonth(url: string): string | null {
  const match = /\/games\/(\d{4})\/(\d{2})$/.exec(url);
  return match ? `${match[1]}/${match[2]}` : null;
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

  /** Liste der Monatsarchive (URLs), älteste zuerst. */
  async getArchiveUrls(username: string): Promise<string[]> {
    const res = await this.http.getJson<{ archives: string[] }>(
      `${BASE}/player/${encodeURIComponent(normalizeChesscomUsername(username))}/games/archives`,
    );
    return res.archives;
  }

  /** Alle Partien eines Monatsarchivs. Nur URLs der Chess.com-API sind erlaubt. */
  async getArchiveGames(archiveUrl: string): Promise<ChesscomGame[]> {
    if (!archiveUrl.startsWith(`${BASE}/`)) throw new Error(`Unerwartete Archiv-URL: ${archiveUrl}`);
    const res = await this.http.getJson<{ games: ChesscomGame[] }>(archiveUrl);
    return res.games ?? [];
  }
}
