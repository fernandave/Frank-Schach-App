/**
 * Gemeinsame Typen für Backend und Frontend.
 *
 * Alles, was über die HTTP-Schnittstelle (/api/...) zwischen Server und Web
 * ausgetauscht wird, ist hier definiert. So bemerkt TypeScript sofort, wenn
 * sich die Form einer Antwort ändert und eine Seite nicht mehr passt.
 */

/** Die beiden unterstützten Plattformen. */
export type Platform = 'chesscom' | 'lichess';

/**
 * Normalisierte Zeitkontrollen. Beide Plattformen benennen sie leicht
 * unterschiedlich (z. B. Chess.com "chess_rapid", Lichess "rapid").
 * - daily: Chess.com-Fernschach ("Daily")
 * - correspondence: Lichess-Fernschach
 */
export type TimeClass =
  | 'ultraBullet'
  | 'bullet'
  | 'blitz'
  | 'rapid'
  | 'classical'
  | 'daily'
  | 'correspondence'
  | 'puzzle';

/** Die Reihenfolge, in der Zeitkontrollen in der Oberfläche erscheinen. */
export const TIME_CLASS_ORDER: TimeClass[] = [
  'ultraBullet',
  'bullet',
  'blitz',
  'rapid',
  'classical',
  'daily',
  'correspondence',
  'puzzle',
];

/** Deutsche Anzeigenamen der Zeitkontrollen. */
export const TIME_CLASS_LABELS: Record<TimeClass, string> = {
  ultraBullet: 'UltraBullet',
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  classical: 'Klassisch',
  daily: 'Daily',
  correspondence: 'Fernschach',
  puzzle: 'Puzzles',
};

/** Ein aktuelles Rating einer Zeitkontrolle. */
export interface CurrentRating {
  timeClass: TimeClass;
  rating: number;
  /** Rating Deviation (Unsicherheit). Fehlt, wenn die Plattform sie nicht liefert. */
  rd: number | null;
  /** true = vorläufiges Rating (zu wenige Partien, z. B. Lichess "prov"). */
  provisional: boolean;
  /** Anzahl Partien, falls bekannt. */
  games: number | null;
  /** Höchstes je erreichtes Rating, falls bekannt (nur Chess.com). */
  best: number | null;
  /** Bilanz in dieser Zeitkontrolle, falls bekannt. */
  record: { win: number; draw: number; loss: number } | null;
}

/** Zusammenfassung eines verbundenen Accounts, wie sie das Frontend anzeigt. */
export interface AccountSummary {
  platform: Platform;
  username: string;
  /** Link zum Profil auf der Plattform. */
  profileUrl: string;
  /** Zeitpunkt der letzten erfolgreichen Synchronisierung (ISO-8601) oder null. */
  lastSyncedAt: string | null;
  ratings: CurrentRating[];
}

/** Antwort von GET /api/accounts. */
export interface AccountsResponse {
  accounts: AccountSummary[];
  /** Welche Plattformen in der .env konfiguriert sind. */
  configured: Record<Platform, boolean>;
  /** Ist ein Lichess-Token hinterlegt? (Wird erst für Puzzle-Funktionen gebraucht.) */
  lichessTokenConfigured: boolean;
}

/** Ergebnis einer Synchronisierung je Plattform. */
export interface SyncResult {
  platform: Platform;
  ok: boolean;
  /** Fehlermeldung, wenn ok = false. */
  error?: string;
  /** Wie viele Rating-Datenpunkte neu gespeichert wurden. */
  newRatingPoints?: number;
  /** Wie viele Partien neu importiert wurden. */
  newGames?: number;
  /** Hinweise, die den Sync nicht scheitern lassen (z. B. leere Antwort einer API). */
  warnings?: string[];
}

/** Antwort von POST /api/sync. */
export interface SyncResponse {
  results: SyncResult[];
}

// --- Dashboard (Phase 2) -----------------------------------------------------

export type GameResult = 'win' | 'draw' | 'loss';
export type PieceColor = 'white' | 'black';

/** Bilanz aus Siegen, Remis und Niederlagen. */
export interface WdlCount {
  win: number;
  draw: number;
  loss: number;
}

/** Filter für GET /api/dashboard (als Query-Parameter). */
export interface DashboardQuery {
  /** Standard: "all" */
  platform?: Platform | 'all';
  /** Standard: "all" */
  timeClass?: TimeClass | 'all';
  /** Nur die letzten N Tage; fehlt = gesamter Zeitraum. */
  days?: number;
  /** Nur gewertete Partien. Standard: false */
  ratedOnly?: boolean;
}

/** Ein Rating-Verlauf je Plattform und Zeitkontrolle (ein Punkt je Tag: der letzte Wert des Tages). */
export interface RatingSeries {
  platform: Platform;
  timeClass: TimeClass;
  /** t = Unix-Millisekunden (Tagesbeginn UTC) */
  points: Array<{ t: number; rating: number }>;
}

/** Statistik einer Eröffnung (zusammengefasst nach Eröffnungsfamilie) und Farbe. */
export interface OpeningStat extends WdlCount {
  /** Eröffnungsfamilie, z. B. "Sicilian Defense" */
  name: string;
  color: PieceColor;
  /** Häufigster ECO-Code dieser Gruppe, falls bekannt */
  eco: string | null;
  games: number;
  /** Punkte-Quote 0..1 (Sieg = 1, Remis = 0,5) */
  score: number;
}

/** Bilanz eines Kalendermonats. */
export interface MonthStat extends WdlCount {
  /** "YYYY-MM" (UTC) */
  month: string;
}

/** Kurzinfo einer Partie für die Liste "Letzte Partien". */
export interface GameSummary {
  id: string;
  platform: Platform;
  /** Ende der Partie (ISO-8601) */
  playedAt: string;
  timeClass: TimeClass;
  rated: boolean;
  color: PieceColor;
  result: GameResult;
  /** Eigenes Rating nach der Partie */
  myRating: number | null;
  opponent: string;
  opponentRating: number | null;
  openingName: string | null;
  url: string | null;
}

/** Antwort von GET /api/dashboard. */
export interface DashboardResponse {
  totals: WdlCount & { games: number; score: number };
  byColor: Record<PieceColor, WdlCount & { games: number; score: number }>;
  ratingHistory: RatingSeries[];
  openings: OpeningStat[];
  months: MonthStat[];
  recentGames: GameSummary[];
  /** Zeitkontrollen, für die es Partien oder Ratings gibt (für den Filter). */
  availableTimeClasses: TimeClass[];
}

// --- Puzzles (Phase 3) -------------------------------------------------------

/** Ein Puzzle aus der Lichess-Puzzle-Datenbank (CC0). */
export interface Puzzle {
  id: string;
  /** Stellung VOR dem ersten Zug. Der erste Zug in `moves` ist der Zug des Gegners. */
  fen: string;
  /** Züge in UCI-Notation (z. B. "e2e4", "e7e8q"): Gegner, Lösung, Gegner, Lösung, … */
  moves: string[];
  rating: number;
  ratingDeviation: number;
  popularity: number;
  nbPlays: number;
  themes: string[];
  gameUrl: string | null;
  openingTags: string[];
}

/** Antwort von GET /api/puzzles/stats. */
export interface PuzzleStatsResponse {
  /** Anzahl importierter Puzzles */
  total: number;
  minRating: number | null;
  maxRating: number | null;
  /** Themen mit Anzahl, häufigste zuerst */
  themes: Array<{ theme: string; count: number }>;
  /** Vorschlag für den Rating-Bereich (aktuelles Lichess-Puzzle-Rating, sonst 1500) */
  suggestedRating: number;
  /** Eigene Versuche: gesamt, davon gelöst */
  attempts: { total: number; solved: number };
}

/** Antwort von GET /api/puzzles/next. `puzzle` ist null, wenn nichts passt. */
export interface NextPuzzleResponse {
  puzzle: Puzzle | null;
  /** "review" = fällige Wiederholung (zählt nicht fürs Rating), "new" = neues Puzzle */
  kind: 'new' | 'review';
  /** Im Automatik-Modus: das gezielt geübte Thema (nach Schwächen gewichtet), sonst null */
  focusTheme: string | null;
  /** Rating-Bereich, in dem gesucht wurde (bei Wiederholungen null) */
  range: [number, number] | null;
}

/** Body von POST /api/puzzles/:id/attempt. */
export interface PuzzleAttemptBody {
  /** true = ohne Fehler und ohne Lösung-Anzeigen gelöst */
  solved: boolean;
  /** Bedenkzeit in Millisekunden */
  timeMs: number;
}

// --- Puzzle-Training (Phase 4) -----------------------------------------------

/** Eigenes Puzzle-Rating (Glicko-2). */
export interface PuzzleRatingInfo {
  rating: number;
  /** Rating Deviation; wächst bei Pausen */
  rd: number;
  /** true, solange die RD noch hoch ist */
  provisional: boolean;
  /** Anzahl gewerteter (neuer) Puzzles */
  rated: number;
  /** Startwert: vom Lichess-Puzzle-Rating oder Standard 1500 */
  seededFrom: 'lichess' | 'default';
}

/** Leistung in einem Thema. */
export interface ThemeStat {
  theme: string;
  attempts: number;
  solved: number;
  /** Gewicht bei der automatischen Auswahl (1 = normal, höher = Schwäche, wird öfter geübt) */
  weight: number;
}

/** Antwort von GET /api/puzzles/profile. */
export interface PuzzleProfileResponse {
  rating: PuzzleRatingInfo;
  /** Rating nach jedem gewerteten Puzzle */
  history: Array<{ t: number; rating: number; rd: number }>;
  /** Nur Taktik-Themen (ohne Länge, Spielphase usw.), häufigste zuerst */
  themes: ThemeStat[];
  /** Gesamt-Lösungsquote neuer Puzzles (0..1), Basis der Themen-Gewichtung */
  overallSolveRate: number | null;
  reviews: {
    /** Jetzt fällig */
    due: number;
    /** Insgesamt eingeplant */
    scheduled: number;
  };
}

/** Antwort von POST /api/puzzles/:id/attempt. */
export interface PuzzleAttemptResponse {
  kind: 'new' | 'review';
  /** Nur bei neuen Puzzles: Rating vorher und nachher */
  rating: { before: number; after: number; rd: number } | null;
  /** Wiederholungsplan danach: nächster Termin, "learned" (fertig) oder null (keine Wiederholung) */
  review: { dueAt: string; intervalDays: number } | 'learned' | null;
}
