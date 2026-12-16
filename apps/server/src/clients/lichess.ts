/**
 * Client für die Lichess-API (https://lichess.org/api).
 *
 * Profil und Rating-Verlauf sind öffentlich. Das persönliche Token
 * (Scope puzzle:read) wird nur mitgeschickt, wenn es in der .env steht; es
 * hebt die Rate-Limits etwas an und wird später für das Puzzle-Dashboard
 * gebraucht. Es verlässt niemals das Backend.
 *
 * Achtung bei den Formaten:
 * - Zeitstempel (createdAt, seenAt) sind Unix-MILLISEKUNDEN.
 * - Im Rating-Verlauf ist ein Punkt [Jahr, Monat, Tag, Rating] und der
 *   MONAT IST 0-BASIERT (0 = Januar), wie bei JavaScripts Date.
 */
import type { CurrentRating, PieceColor, TimeClass } from '@schach/shared';
import type { HttpClient } from '../lib/http.js';
import type { GameRow } from '../db/schema.js';
import type { RatingPoint } from './chesscom.js';

const BASE = 'https://lichess.org';

// --- Antwortformate der API (nur die Felder, die wir nutzen) ---------------

export interface LichessPerf {
  games: number;
  rating: number;
  rd: number;
  prog: number;
  prov?: boolean;
}

export interface LichessUser {
  id: string;
  username: string;
  url: string;
  createdAt: number; // Millisekunden
  seenAt?: number; // Millisekunden
  perfs: Partial<Record<string, LichessPerf | { runs: number; score: number }>>;
  count?: { all: number; rated: number; win: number; loss: number; draw: number };
}

/** Ein Eintrag aus /api/user/{name}/rating-history. */
export interface LichessRatingHistoryEntry {
  name: string;
  /** [Jahr, Monat (0-basiert!), Tag, Rating] */
  points: Array<[number, number, number, number]>;
}

/** Zuordnung der Lichess-Perf-Schlüssel zu unseren Zeitkontrollen. */
const PERF_KEYS: Array<[string, TimeClass]> = [
  ['ultraBullet', 'ultraBullet'],
  ['bullet', 'bullet'],
  ['blitz', 'blitz'],
  ['rapid', 'rapid'],
  ['classical', 'classical'],
  ['correspondence', 'correspondence'],
  ['puzzle', 'puzzle'],
];

/** Gleiche Zuordnung für die Namen im Rating-Verlauf (dort heißen sie wie die Perf-Schlüssel, z. B. "bullet", "puzzle"). */
const HISTORY_NAMES: Record<string, TimeClass> = Object.fromEntries(
  PERF_KEYS.map(([key, tc]) => [key.toLowerCase(), tc]),
);

function isPerf(p: unknown): p is LichessPerf {
  return typeof p === 'object' && p !== null && 'rating' in p && 'games' in p;
}

// --- Reine Umwandlungsfunktionen (gut testbar, ohne Netzwerk) ---------------

/**
 * Wandelt die "perfs" des Profils in aktuelle Ratings um.
 * Zeitkontrollen ohne eine einzige Partie werden ausgelassen (Lichess zeigt
 * dort nur den Startwert 1500 an). Vorläufige Ratings ("prov") werden markiert.
 */
export function mapLichessPerfs(user: LichessUser): CurrentRating[] {
  const result: CurrentRating[] = [];
  for (const [key, timeClass] of PERF_KEYS) {
    const perf = user.perfs[key];
    if (!isPerf(perf) || perf.games === 0) continue;
    result.push({
      timeClass,
      rating: perf.rating,
      rd: perf.rd,
      provisional: perf.prov === true,
      games: perf.games,
      best: null,
      record: null,
    });
  }
  return result;
}

/** Wandelt einen Verlaufspunkt [J, M(0-basiert), T, Rating] in einen UTC-Zeitstempel (ms) um. */
export function lichessPointToTimestamp([year, month0, day]: [number, number, number, number]): number {
  return Date.UTC(year, month0, day);
}

/** Wandelt den Rating-Verlauf in Datenpunkte um (nur bekannte Zeitkontrollen). */
export function lichessHistoryToPoints(history: LichessRatingHistoryEntry[]): RatingPoint[] {
  const points: RatingPoint[] = [];
  for (const entry of history) {
    const timeClass = HISTORY_NAMES[entry.name.toLowerCase()];
    if (!timeClass) continue; // Varianten wie Crazyhouse ignorieren
    for (const p of entry.points) {
      points.push({ timeClass, rating: p[3], rd: null, recordedAt: lichessPointToTimestamp(p) });
    }
  }
  return points;
}

// --- Partien (Export als NDJSON) ---------------------------------------------

interface LichessGamePlayer {
  user?: { name: string; id: string };
  /** Rating VOR der Partie */
  rating?: number;
  ratingDiff?: number;
  /** Gesetzt bei Partien gegen den Computer */
  aiLevel?: number;
}

/** Eine Partie aus /api/games/user/{name} (eine Zeile im NDJSON). */
export interface LichessGame {
  id: string;
  rated: boolean;
  variant: string;
  speed: string;
  createdAt: number; // Millisekunden
  lastMoveAt?: number; // Millisekunden
  status: string;
  players: { white: LichessGamePlayer; black: LichessGamePlayer };
  /** Fehlt bei Remis */
  winner?: PieceColor;
  opening?: { eco: string; name: string; ply: number };
  pgn?: string;
}

/** Status ohne echtes Ergebnis (abgebrochen, nie begonnen, läuft noch). */
const NO_RESULT_STATUSES = new Set(['created', 'started', 'aborted', 'noStart', 'unknownFinish']);

const SPEEDS: Record<string, TimeClass> = {
  ultraBullet: 'ultraBullet',
  bullet: 'bullet',
  blitz: 'blitz',
  rapid: 'rapid',
  classical: 'classical',
  correspondence: 'correspondence',
};

/** Zerlegt NDJSON (ein JSON-Objekt pro Zeile) in Objekte. Leere Zeilen werden übersprungen. */
export function parseNdjson<T>(text: string): T[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);
}

/**
 * Wandelt eine Lichess-Partie in eine Zeile der games-Tabelle um.
 * Gibt null zurück für Varianten, abgebrochene Partien oder Partien ohne den eigenen Benutzer.
 */
export function mapLichessGame(game: LichessGame, username: string): GameRow | null {
  if (game.variant !== 'standard' || NO_RESULT_STATUSES.has(game.status)) return null;
  const timeClass = SPEEDS[game.speed];
  if (!timeClass) return null;
  const me = username.trim().toLowerCase();
  let color: PieceColor;
  if (game.players.white.user?.id === me) color = 'white';
  else if (game.players.black.user?.id === me) color = 'black';
  else return null;
  const mine = game.players[color];
  const theirs = game.players[color === 'white' ? 'black' : 'white'];

  const opponent =
    theirs.user?.name ?? (theirs.aiLevel ? `Stockfish Stufe ${theirs.aiLevel}` : 'Anonym');

  return {
    id: `lichess:${game.id}`,
    platform: 'lichess',
    playedAt: game.lastMoveAt ?? game.createdAt,
    timeClass,
    rated: game.rated,
    color,
    result: !game.winner ? 'draw' : game.winner === color ? 'win' : 'loss',
    // Lichess liefert das Rating VOR der Partie; wir speichern (wie Chess.com) das danach.
    myRating: mine.rating !== undefined ? mine.rating + (mine.ratingDiff ?? 0) : null,
    opponent,
    opponentRating: theirs.rating ?? null,
    eco: game.opening?.eco ?? null,
    openingName: game.opening?.name ?? null,
    pgn: game.pgn?.trim() || null,
    url: `https://lichess.org/${game.id}`,
  };
}

// --- API-Aufrufe -------------------------------------------------------------

export class LichessClient {
  constructor(private readonly http: HttpClient) {}

  getUser(username: string): Promise<LichessUser> {
    return this.http.getJson(`${BASE}/api/user/${encodeURIComponent(username.trim())}`);
  }

  getRatingHistory(username: string): Promise<LichessRatingHistoryEntry[]> {
    return this.http.getJson(`${BASE}/api/user/${encodeURIComponent(username.trim())}/rating-history`);
  }

  /**
   * Lädt alle beendeten Partien, die ab `since` (Unix-ms, bezogen auf den
   * Partiebeginn) erstellt wurden. Ohne `since` die komplette Historie.
   * Lichess streamt mit ca. 20–30 Partien pro Sekunde; der erste Import
   * kann daher eine Minute oder länger dauern.
   */
  async getGames(username: string, since?: number): Promise<LichessGame[]> {
    const params = new URLSearchParams({
      opening: 'true',
      pgnInJson: 'true',
      clocks: 'false',
      evals: 'false',
      accuracy: 'false',
    });
    if (since !== undefined) params.set('since', String(since));
    const url = `${BASE}/api/games/user/${encodeURIComponent(username.trim())}?${params}`;
    return parseNdjson<LichessGame>(await this.http.getText(url, 'application/x-ndjson'));
  }
}
