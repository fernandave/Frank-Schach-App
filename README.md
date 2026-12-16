# ♞ Schach-App

Eine persönliche Web-App, um den eigenen Schachfortschritt auf **Chess.com** und **Lichess** zu verfolgen und gezielt Taktik zu trainieren. Läuft lokal auf deinem Rechner, deine Daten liegen in einer SQLite-Datei.

> **Stand: Phase 1.** Die App verbindet beide Accounts, speichert die Daten lokal und zeigt deine aktuellen Ratings an. Dashboard mit Diagrammen und Taktiktraining folgen in den nächsten Phasen (siehe [Fahrplan](#fahrplan)).

---

## Voraussetzungen

| Was | Version | Prüfen mit |
|---|---|---|
| [Node.js](https://nodejs.org/) | **22 LTS** oder neuer | `node -v` |
| npm | kommt mit Node | `npm -v` |
| Git | beliebig | `git --version` |

**Windows:** Die Datenbank-Bibliothek `better-sqlite3` bringt fertige Binärdateien für gängige Systeme mit. Falls `npm install` trotzdem mit einer Fehlermeldung zu „node-gyp“ abbricht, installiere die „Desktop development with C++“-Build-Tools von Visual Studio und versuche es erneut.

## Einrichtung (einmalig)

```bash
# 1. Repository holen und hineinwechseln
git clone <URL-deines-Repos> schach-app
cd schach-app

# 2. Abhängigkeiten installieren
npm install

# 3. Konfiguration anlegen
cp .env.example .env        # Windows (PowerShell): Copy-Item .env.example .env
```

Öffne danach `.env` in einem Editor und trage ein:

| Variable | Bedeutung |
|---|---|
| `CHESSCOM_USERNAME` | Dein Chess.com-Benutzername |
| `LICHESS_USERNAME` | Dein Lichess-Benutzername |
| `CONTACT_EMAIL` | Eine Kontaktadresse. Sie wird im User-Agent der API-Anfragen mitgeschickt, damit Chess.com/Lichess sich bei Problemen melden können, statt dich zu sperren. |
| `LICHESS_TOKEN` | *Empfohlen.* Persönliches Lichess-Token mit dem Scope `puzzle:read`. Ohne Token lieferte Lichess im Test den Rating-Verlauf teils leer. Für das Puzzle-Dashboard ist es Pflicht. [Hier erstellen](https://lichess.org/account/oauth/token/create?scopes[]=puzzle:read). |

> 🔒 Die `.env` steht in `.gitignore` und wird **nie** eingecheckt. Das Token wird nur vom Backend benutzt und nie an den Browser geschickt.

## Starten

```bash
npm run dev
```

Das startet zwei Prozesse:

- **Backend** (Fastify) auf http://127.0.0.1:3001. Es spricht mit Chess.com/Lichess und der Datenbank.
- **Frontend** (Vite + React) auf **http://127.0.0.1:5173**. Diese Adresse im Browser öffnen.

Klicke auf **„Jetzt synchronisieren“**. Die App lädt deine Profile und Ratings und speichert sie in `data/chess.db`. Weitere Klicks laden nur Neues nach.

Beenden mit `Strg + C` im Terminal.

## Befehle

| Befehl | Was er tut |
|---|---|
| `npm run dev` | Backend und Frontend im Entwicklungsmodus starten (mit Auto-Reload) |
| `npm test` | Alle Tests einmal ausführen |
| `npm run test:watch` | Tests bei jeder Änderung neu ausführen |
| `npm run typecheck` | TypeScript-Prüfung für Backend und Frontend |
| `npm run build` | Frontend für die Produktion bauen (`apps/web/dist`) |
| `npm run db:generate` | Nach Änderungen an `apps/server/src/db/schema.ts` eine neue Migration erzeugen |
| `npm run db:migrate` | Migrationen anwenden (passiert beim Serverstart auch automatisch) |

## Projektstruktur

```
schach-app/
├─ apps/
│  ├─ server/              Backend (Fastify + TypeScript)
│  │  ├─ src/
│  │  │  ├─ clients/       API-Clients für Chess.com und Lichess
│  │  │  ├─ db/            Datenbankschema (Drizzle) und Verbindung
│  │  │  ├─ lib/http.ts    HTTP-Client: User-Agent, Warteschlange, Retry bei 429
│  │  │  ├─ services/       Synchronisierung (API → SQLite)
│  │  │  ├─ app.ts         Routen (/api/...)
│  │  │  └─ index.ts       Startpunkt
│  │  ├─ drizzle/          SQL-Migrationen (generiert)
│  │  └─ test/             Tests + Beispiel-Antworten (Fixtures)
│  └─ web/                 Frontend (React + Vite)
├─ packages/shared/        Gemeinsame TypeScript-Typen
├─ data/                   SQLite-Datenbank (nicht im Git)
└─ .env.example            Vorlage für deine Konfiguration
```

## Wie die Datenabfrage funktioniert

- **Chess.com:** öffentliche [Published-Data API](https://www.chess.com/news/view/published-data-api). Es wird nur der Benutzername gebraucht. Anfragen laufen strikt nacheinander (nie parallel). Bei „429 Too Many Requests“ wartet die App und versucht es erneut.
- **Lichess:** [offizielle API](https://lichess.org/api). Profil und Rating-Verlauf sind öffentlich. Das Token wird mitgeschickt, wenn es gesetzt ist. Nach einem 429 wartet die App eine Minute, wie Lichess es empfiehlt.
- **Caching:** Alle Daten landen in SQLite. Rating-Datenpunkte werden nie doppelt gespeichert, deshalb kannst du beliebig oft synchronisieren.

## Fehlerbehebung

| Problem | Lösung |
|---|---|
| „Backend antwortet mit HTTP 500“ / „Läuft das Backend?“ | Läuft `npm run dev` noch? Schau ins Terminal nach Fehlermeldungen. |
| „Nicht gefunden (404) … stimmt der Benutzername?“ | Benutzername in der `.env` prüfen und Server neu starten. |
| „Rate-Limit erreicht (429)“ | Ein paar Minuten warten und erneut synchronisieren. |
| Sync scheint eine Minute zu hängen | Lichess hat ein Rate-Limit (429) gemeldet, die App wartet wie empfohlen 60 Sekunden und versucht es dann noch einmal. |
| „Lichess hat einen leeren Rating-Verlauf geliefert“ | `LICHESS_TOKEN` in der `.env` eintragen (ohne Token kam der Verlauf im Test leer zurück) und erneut synchronisieren. Gespeicherte Daten bleiben erhalten. |
| Änderungen an der `.env` wirken nicht | Server neu starten (`Strg + C`, dann `npm run dev`). |
| `fetch failed` hinter einem Firmen-Proxy | Node 22.21+ mit `NODE_USE_ENV_PROXY=1 npm run dev` starten, damit Node die Proxy-Variablen beachtet. |

## Fahrplan

- [x] **Phase 1:** Projekt-Setup, Anbindung von Chess.com und Lichess, Anzeige der aktuellen Ratings
- [ ] **Phase 2:** Dashboard: Rating-Verläufe (Recharts), Siege/Remis/Niederlagen, Weiß vs. Schwarz, Eröffnungen mit Score, inkrementeller Partie-Import
- [ ] **Phase 3:** Import der Lichess-Puzzle-Datenbank, interaktives Brett (chess.js + react-chessboard)
- [ ] **Phase 4:** Eigenes Puzzle-Rating (Glicko-2), Auswahl ±100, Schwächen-Themen, Spaced Repetition
- [ ] **Phase 5 (optional):** Analyse eigener Partien mit Stockfish (WASM), Trainingsaufgaben aus eigenen Patzern

## Lizenzen & Daten

- Die Lichess-Puzzle-Datenbank ([database.lichess.org](https://database.lichess.org/#puzzles)) ist gemeinfrei (CC0).
- Daten von Chess.com und Lichess werden nur für den persönlichen Gebrauch lokal gespeichert.
