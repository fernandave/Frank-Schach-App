# CLAUDE.md

Persönliche Schach-App: verfolgt den Fortschritt auf Chess.com und Lichess und soll später Taktiktraining bieten. Ein einziger Nutzer, läuft lokal. Code-Kommentare, UI-Texte und Doku sind auf **Deutsch**, Bezeichner (Variablen, Funktionen) auf Englisch.

## Befehle

- `npm run dev`: Backend (Fastify, :3001) und Frontend (Vite, :5173, Proxy `/api` → :3001)
- `npm test`: Vitest (alle Tests unter `apps/*/test`)
- `npm run typecheck`: `tsc` für Server und Web
- `npm run build`: Frontend-Build
- `npm run db:generate`: Migration aus `apps/server/src/db/schema.ts` erzeugen (danach committen)
- `npm run puzzles:import [-- --file x.csv.zst --replace …]`: Lichess-Puzzle-DB importieren (Stream, ca. 1 Min.)
- In der Cloud-Sandbox (nicht lokal nötig): `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt npm run dev`, sonst schlägt `fetch` fehl.

## Architektur

npm-Workspaces-Monorepo:

- `packages/shared`: DTO-Typen für `/api/...`, wird als TS-Quelle direkt importiert (`@schach/shared`), kein Build-Schritt.
  - `@schach/shared/puzzle`: `PuzzleSession` (Puzzle-Ablauf mit chess.js, ohne UI, getestet in `packages/shared/test`) und deutsche Themen-Namen. Separater Export, damit der Server chess.js nicht laden muss.
- `apps/server`: Fastify. `app.ts` baut die App über Dependency Injection (`buildApp({ db, chesscom, lichess, config })`), damit Tests In-Memory-DB und Fake-Clients nutzen. `index.ts` verdrahtet nur.
  - `lib/http.ts`: **alle** externen Anfragen laufen hierüber: User-Agent mit Kontakt, serielle Warteschlange pro Plattform, Retry bei 429/5xx (Retry-After beachten).
  - `clients/*.ts`: reine Mapping-Funktionen (exportiert, getestet) und eine Client-Klasse für die Netzaufrufe.
  - `services/sync.ts`: API → SQLite, idempotent (`onConflictDoNothing` über Unique-Index). Ruft am Ende den Partie-Import auf.
  - `services/games.ts`: inkrementeller Partie-Import über `sync_state` (kind `games`). Chess.com: Cursor = letzter abgeschlossener Monat `YYYY/MM`, laufender Monat wird immer neu geladen, Cursor erst nach erfolgreichem Speichern setzen. Lichess: Cursor = `createdAt` der neuesten Partie + 1 (für `since`). Chess.com-Rating-Verlauf entsteht hier aus gewerteten Partien.
  - `services/dashboard.ts`: `computeDashboard` ist rein (getestet), `loadDashboard` filtert per SQL. Rating-Verlauf wird auf einen Punkt pro Tag (UTC) verdichtet.
  - `services/puzzleImport.ts` + `scripts/importPuzzles.ts`: CSV-Stream → Filter → Upsert in 5000er-Transaktionen über `db.$client` (better-sqlite3 direkt, schneller als Drizzle). `--replace` löscht erst, wenn die Quelle die erste gültige Zeile geliefert hat.
  - `services/puzzles.ts`: Auswahl über zufälligen Startwert im Rating-Bereich + Rating-Index (kein `ORDER BY random()` über 1 Mio. Zeilen), 30 Tage Sperre für versuchte Puzzles, Themen-Zählung im Speicher zwischengespeichert.
  - `lib/zstd.ts`: eigener Frame-Zerleger. **Nodes `zlib.createZstdDecompress` entpackt nur den ersten Frame und liefert bei vorangestelltem skippable frame nichts**; die Lichess-Datei (pzstd) hat viele Frames mit skippable frames davor.
  - `lib/openings.ts`: Chess.com-Eröffnungsnamen aus der `eco`-URL, Familie (Lichess: vor `:`; Chess.com: bis zum ersten Endwort wie „Defense“), plattformübergreifender Schlüssel + Aliasse.
  - `db/`: Drizzle + better-sqlite3. Migrationen in `apps/server/drizzle/` werden beim Start angewendet.
- `apps/web`: React + Vite + Recharts. Spricht nur mit dem eigenen Backend. Dashboard unter `components/dashboard/`.
  - Diagrammfarben sind CSS-Variablen in `styles.css` (heller + dunkler Satz, farbfehlsichtigkeits-geprüft). Zeitkontrolle → feste Farbe (`format.ts`), nie nach Position. Sieg/Remis/Niederlage = Blau/Grau/Rot. Zu jedem Diagramm gehören Legende und Zahlen als Text/Tabelle.

## Konventionen und Fallstricke

- **Zeit immer als Unix-Millisekunden** speichern. Chess.com liefert Sekunden, Lichess Millisekunden. Umrechnen nur in den Clients.
- **Lichess-Rating-Verlauf:** Punkte sind `[Jahr, Monat, Tag, Rating]`, **Monat 0-basiert**. Die Namen entsprechen den Perf-Schlüsseln (`bullet`, `puzzle`, …). Beobachtet: Ohne Token lieferte Lichess wiederholt `[]` (HTTP 200), mit Token kam der volle Verlauf (live verifiziert). Bei leerem Verlauf warnen, nichts löschen.
- **Chess.com:** Benutzername in URLs kleinschreiben. Stats-Schlüssel explizit mappen (`chess_bullet|blitz|rapid|daily`). `tactics`/`puzzle_rush` haben andere Formate. Nie parallele Anfragen.
- **Lichess-Perfs** mit `games === 0` ausblenden, `prov: true` als vorläufig markieren.
- **Partien:** nur Standard-Schach (Chess.com `rules === 'chess'`, Lichess `variant === 'standard'`), abgebrochene Lichess-Partien (`aborted`, `noStart`, …) überspringen. `my_rating` ist das Rating **nach** der Partie (Lichess: `rating + ratingDiff`). Chess.com-Ergebnis: `win`, Remis-Codes (`agreed`, `repetition`, `stalemate`, `insufficient`, `50move`, `timevsinsufficient`), sonst Niederlage. IDs: `chesscom:<uuid>`, `lichess:<id>`.
- **Lichess `since`** bezieht sich auf den Partiebeginn. Eine Fernpartie, die vor dem Cursor begann und erst später endet, würde verpasst (aktuell keine Fernpartien im Account).
- **Secrets und persönliche Daten:** Token, Benutzernamen und Kontakt-E-Mail nur in `.env` (gitignored). Nie ins Frontend, nie in Code, Tests, Fixtures oder Doku. Fixtures in `apps/server/test/fixtures` sind handgeschrieben bzw. anonymisiert (`TestSpieler`).
- Schemaänderung → `npm run db:generate` → generierte SQL-Datei mitcommitten.
- **Puzzles:** Im CSV ist der erste Zug in `Moves` der des Gegners; der Spieler hat die Farbe, die danach am Zug ist. Ein anderer Zug, der sofort matt setzt, gilt als richtig. Gewertet wie bei Lichess: erster Fehler oder Hinweis/Lösung = nicht gelöst (`PuzzleSession.clean`); das Brett meldet das Ergebnis genau einmal pro Puzzle.
- `puzzle_attempts` ist die Grundlage für Phase 4 (eigenes Glicko-2-Rating). Nicht löschen.
- Neue Features brauchen Tests, insbesondere Rating-Logik (Glicko-2) und Puzzle-Auswahl ab Phase 4.

## Phasen

1. ✅ Setup + Chess.com/Lichess-Anbindung + Rating-Anzeige
2. ✅ Dashboard (Recharts): Verläufe, W/R/N, Farbe, Eröffnungen. Partie-Import inkrementell über `sync_state`.
3. ✅ Puzzle-Import (Lichess-CSV, gefiltert, Stream) + Brett (chess.js, react-chessboard v5, `options`-Prop).
4. Glicko-2, Auswahl ±100, Themen-Gewichtung, Spaced Repetition
5. Optional: Stockfish-WASM-Analyse eigener Partien
