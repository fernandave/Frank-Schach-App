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
  /** Hinweise, die den Sync nicht scheitern lassen (z. B. leere Antwort einer API). */
  warnings?: string[];
}

/** Antwort von POST /api/sync. */
export interface SyncResponse {
  results: SyncResult[];
}
