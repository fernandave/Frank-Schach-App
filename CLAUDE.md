# CLAUDE.md

Persönliche Schach-App: verfolgt den Fortschritt auf Chess.com und Lichess und soll später Taktiktraining bieten. Ein einziger Nutzer, läuft lokal. Code-Kommentare, UI-Texte und Doku sind auf **Deutsch**, Bezeichner (Variablen, Funktionen) auf Englisch.

## Befehle

- `npm run dev`: Backend (Fastify, :3001) und Frontend (Vite, :5173, Proxy `/api` → :3001)
- `npm test`: Vitest (alle Tests unter `apps/*/test`)
- `npm run typecheck`: `tsc` für Server und Web
- `npm run build`: Frontend-Build
- `npm run db:generate`: Migration aus `apps/server/src/db/schema.ts` erzeugen (danach committen)
- In der Cloud-Sandbox (nicht lokal nötig): `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt npm run dev`, sonst schlägt `fetch` fehl.

## Architektur

npm-Workspaces-Monorepo:

- `packages/shared`: DTO-Typen für `/api/...`, wird als TS-Quelle direkt importiert (`@schach/shared`), kein Build-Schritt.
- `apps/server`: Fastify. `app.ts` baut die App über Dependency Injection (`buildApp({ db, chesscom, lichess, config })`), damit Tests In-Memory-DB und Fake-Clients nutzen. `index.ts` verdrahtet nur.
  - `lib/http.ts`: **alle** externen Anfragen laufen hierüber: User-Agent mit Kontakt, serielle Warteschlange pro Plattform, Retry bei 429/5xx (Retry-After beachten).
  - `clients/*.ts`: reine Mapping-Funktionen (exportiert, getestet) und eine Client-Klasse für die Netzaufrufe.
  - `services/sync.ts`: API → SQLite, idempotent (`onConflictDoNothing` über Unique-Index).
  - `db/`: Drizzle + better-sqlite3. Migrationen in `apps/server/drizzle/` werden beim Start angewendet.
- `apps/web`: React + Vite. Spricht nur mit dem eigenen Backend.

## Konventionen und Fallstricke

- **Zeit immer als Unix-Millisekunden** speichern. Chess.com liefert Sekunden, Lichess Millisekunden. Umrechnen nur in den Clients.
- **Lichess-Rating-Verlauf:** Punkte sind `[Jahr, Monat, Tag, Rating]`, **Monat 0-basiert**. Die Namen entsprechen den Perf-Schlüsseln (`bullet`, `puzzle`, …). Beobachtet: Lichess lieferte teils `[]` (HTTP 200), obwohl Partien existieren. Dann warnen, nichts löschen. Ein Live-Sync mit gespeicherten Lichess-Verlaufspunkten ist noch nicht verifiziert (vor Phase 2 prüfen).
- **Chess.com:** Benutzername in URLs kleinschreiben. Stats-Schlüssel explizit mappen (`chess_bullet|blitz|rapid|daily`). `tactics`/`puzzle_rush` haben andere Formate. Nie parallele Anfragen.
- **Lichess-Perfs** mit `games === 0` ausblenden, `prov: true` als vorläufig markieren.
- **Secrets und persönliche Daten:** Token, Benutzernamen und Kontakt-E-Mail nur in `.env` (gitignored). Nie ins Frontend, nie in Code, Tests, Fixtures oder Doku. Fixtures in `apps/server/test/fixtures` sind handgeschrieben bzw. anonymisiert (`TestSpieler`).
- Schemaänderung → `npm run db:generate` → generierte SQL-Datei mitcommitten.
- Neue Features brauchen Tests, insbesondere Rating-Logik (Glicko-2) und Puzzle-Auswahl ab Phase 4.

## Phasen

1. ✅ Setup + Chess.com/Lichess-Anbindung + Rating-Anzeige
2. Dashboard (Recharts): Verläufe, W/R/N, Farbe, Eröffnungen. Partie-Import inkrementell über `sync_state` (Chess.com: abgeschlossene Monatsarchive nur einmal laden. Lichess: `since=`).
3. Puzzle-Import (Lichess-CSV, gefiltert, Stream) + Brett (chess.js, react-chessboard). Im CSV ist der erste Zug in `Moves` der Zug des Gegners.
4. Glicko-2, Auswahl ±100, Themen-Gewichtung, Spaced Repetition
5. Optional: Stockfish-WASM-Analyse eigener Partien
