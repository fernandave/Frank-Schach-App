# ♞ Schach-App

Eine persönliche Web-App, um den eigenen Schachfortschritt auf **Chess.com** und **Lichess** zu verfolgen und gezielt Taktik zu trainieren. Läuft lokal auf deinem Rechner, deine Daten liegen in einer SQLite-Datei.

> **Stand: Phase 5 (alle Phasen fertig).** Die App verbindet beide Accounts, importiert alle deine Partien und zeigt ein Dashboard mit Rating-Verläufen, Bilanz, Weiß vs. Schwarz und Eröffnungen. Dazu kommt ein Taktiktraining mit über einer Million Puzzles aus der Lichess-Datenbank, mit eigenem Puzzle-Rating (Glicko-2), Wiederholung verpatzter Puzzles und gezieltem Training deiner schwachen Themen. Außerdem analysiert Stockfish deine Partien und macht aus deinen Fehlern Trainingsaufgaben (siehe [Fahrplan](#fahrplan)).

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
| `ANALYSIS_WORKERS` | *Optional.* Wie viele Stockfish-Prozesse die Partie-Analyse parallel nutzt. Standard: Anzahl CPU-Kerne minus 1, höchstens 4. |

> 🔒 Die `.env` steht in `.gitignore` und wird **nie** eingecheckt. Das Token wird nur vom Backend benutzt und nie an den Browser geschickt.

## Starten

```bash
npm run dev
```

Das startet zwei Prozesse:

- **Backend** (Fastify) auf http://127.0.0.1:3001. Es spricht mit Chess.com/Lichess und der Datenbank.
- **Frontend** (Vite + React) auf **http://127.0.0.1:5173**. Diese Adresse im Browser öffnen.

Klicke auf **„Jetzt synchronisieren“**. Die App lädt deine Profile, Ratings und alle Partien und speichert sie in `data/chess.db`. Der **erste** Sync dauert ein bis zwei Minuten (bei einigen Tausend Partien), weitere Klicks laden nur Neues nach und sind in wenigen Sekunden fertig.

## Das Dashboard

| Bereich | Was du siehst |
|---|---|
| **Filter** | Plattform, Zeitkontrolle, Zeitraum (30 Tage bis gesamt) und „Nur gewertete Partien“ |
| **Kennzahlen** | Anzahl Partien, Punkte-Quote (Sieg = 1, Remis = ½), Quote mit Weiß und mit Schwarz |
| **Rating-Verlauf** | Ein Diagramm pro Plattform, eine Linie pro Zeitkontrolle. Darunter eine Tabelle mit Start, aktuellem Wert, Veränderung sowie Tief/Hoch im Zeitraum |
| **Siege, Remis, Niederlagen** | Bilanz gesamt, mit Weiß und mit Schwarz |
| **Partien pro Monat** | Wie viel du gespielt hast und wie es lief |
| **Eröffnungen** | Deine häufigsten Eröffnungen, getrennt nach Farbe, mit Bilanz und Quote (Top 10/25/100) |
| **Letzte Partien** | Die 20 neuesten Partien mit Link zur Partie |

Die Diagramme haben einen hellen und einen dunklen Modus (folgt der Systemeinstellung). Beim Überfahren mit der Maus erscheinen die genauen Werte.

Beenden mit `Strg + C` im Terminal.

## Puzzles importieren (einmalig)

Für das Taktiktraining die freie [Lichess-Puzzle-Datenbank](https://database.lichess.org/#puzzles) importieren:

```bash
npm run puzzles:import
```

Das lädt ca. 300 MB herunter, entpackt sie im laufenden Betrieb (es entsteht keine riesige Datei) und übernimmt nur gute Puzzles: beliebt, oft gespielt, mit verlässlichem Rating. Dauer: ca. eine Minute bei schneller Verbindung. Ergebnis (Stand Dezember 2026): ca. 1,07 Mio. von 6,2 Mio. Puzzles, die Datenbank wächst dadurch um ca. 250 MB.

Wiederholen lohnt sich gelegentlich (Lichess aktualisiert die Datei monatlich); vorhandene Puzzles werden aktualisiert, deine Versuche bleiben erhalten.

| Option | Bedeutung |
|---|---|
| `--file pfad.csv.zst` | Eine bereits heruntergeladene Datei verwenden (`.csv` oder `.csv.zst`) |
| `--min-popularity 93` | Mindest-Beliebtheit (-100 bis 100) |
| `--min-plays 1000` | So oft muss das Puzzle mindestens gespielt worden sein |
| `--max-rd 80` | Höchste Unsicherheit des Puzzle-Ratings |
| `--min-rating 400` / `--max-rating 3000` | Rating-Bereich |
| `--replace` | Vorher alle Puzzles löschen (z. B. nach strengerem Filter, um Platz zu sparen) |

Beispiel für eine kleinere Datenbank (ca. 470.000 Puzzles): `npm run puzzles:import -- --min-popularity 95 --min-plays 2000 --replace`

## Puzzles lösen

Im Reiter **Puzzles**:

- Der Gegner macht den ersten Zug, dann bist du dran. Ziehen oder klicken (Figur, dann Zielfeld; mögliche Felder werden markiert).
- Wie bei Lichess zählt ein Puzzle nur als gelöst, wenn du keinen falschen Zug machst und weder **Hinweis** noch **Lösung zeigen** nutzt. Nach einem Fehler darfst du weiterprobieren.
- Ein anderes Matt als die gespeicherte Lösung wird auch akzeptiert. Bei der Bauernumwandlung wird automatisch die Figur der Lösung gewählt.
- Puzzle-Rating und Themen erscheinen erst nach dem Lösen (kein Spoiler).

### Automatisch (Standard)

1. **Wiederholungen zuerst:** Ein Puzzle, das du nicht sauber gelöst hast, kommt nach 1 Tag wieder. Löst du es, wächst der Abstand (1 → 3 → 8 → 20 → 50 Tage); nach über 60 Tagen gilt es als gelernt. Ein Fehler setzt den Abstand auf 1 Tag zurück. Wiederholungen zählen nicht fürs Rating.
2. **Sonst ein neues Puzzle** im Bereich deines eigenen Ratings ±100. Gibt es dort nichts Passendes mehr, wird der Bereich auf ±200 bzw. ±400 erweitert.
3. **Schwächen öfter:** Bei etwa 60 % der neuen Puzzles wird ein Fokus-Thema gewählt. Themen, deren Lösungsquote unter deiner Gesamtquote liegt, werden dabei bevorzugt, sichere Themen seltener. Welches Thema es war, siehst du erst nach dem Lösen.

Neue Puzzles kommen nie doppelt, nur als Wiederholung.

### Manuell

Fester Rating-Bereich und optional ein **Thema** (Gabel, Fesselung, Matt in 2, …). Gewertet wird trotzdem: das erste Mal zählt jedes Puzzle fürs Rating, verpatzte Puzzles landen in den Wiederholungen.

### Dein Puzzle-Rating

- Berechnet mit **Glicko-2** (wie bei Lichess): Rating, Unsicherheit (±) und Volatilität. Jedes neue Puzzle ist eine Partie gegen das Puzzle mit dessen Lichess-Rating.
- Start bei deinem Lichess-Puzzle-Rating (Unsicherheit mindestens ±100), ohne Lichess-Rating bei 1500 ± 350.
- Nach längeren Pausen wächst die Unsicherheit wieder (pro Tag wie eine leere Bewertungsperiode). Über ±110 gilt das Rating als vorläufig („?“).
- Darunter: Rating-Verlauf und eine Tabelle je Thema mit Lösungsquote und ob es öfter oder seltener drankommt.
- Versuche aus Phase 3 werden beim ersten Start einmalig nachträglich gewertet.

## Partien analysieren (Stockfish)

Im Reiter **Analyse** prüft [Stockfish](https://stockfishchess.org/) deine Partien. Die Engine läuft lokal im Backend (WebAssembly-Version aus dem npm-Paket `stockfish`, kein Download nötig).

- **Starten:** Anzahl wählen (die neuesten noch nicht analysierten Partien) und Zeitkontrollen ankreuzen (Bullet ist anfangs abgewählt). Die Analyse läuft im Hintergrund; jede fertige Partie wird sofort gespeichert. Abbrechen ist jederzeit möglich, schon analysierte Partien werden nie doppelt gerechnet.
- **Dauer:** etwa 15–20 Sekunden pro Partie und Engine (150.000 Knoten pro Stellung). Mit 3 Engines also rund 25 Partien in 3 Minuten. Alle Partien auf einmal dauern bei einigen Tausend Partien mehrere Stunden; lieber in Etappen.
- **Bewertung wie bei Lichess:** Aus der Engine-Bewertung wird die Gewinnchance berechnet. Verliert ein Zug 5 / 10 / 15 Prozentpunkte davon, ist er eine **Ungenauigkeit (?!) / ein Fehler (?) / ein Patzer (??)**. Die **Genauigkeit** (0–100 %) folgt der [Lichess-Formel](https://lichess.org/page/accuracy).
- **Übersicht:** deine Genauigkeit, Fehler pro Partie, Fehler nach Spielphase (Eröffnung = erste 10 Züge, Endspiel = wenig Material), Werte je Zeitkontrolle, Verlauf pro Monat und die Liste der analysierten Partien.
- **Partieansicht:** Brett mit Pfeil für den besten Zug, Zugliste mit Markierungen, Kurve der Gewinnchance. Mit ← / → blättern, Klick in die Kurve springt zum Zug.

### Aufgaben aus eigenen Fehlern

Bei jedem eigenen Fehler oder Patzer prüft die App, ob es in der Stellung **genau einen klar besten Zug** gab (mindestens 10 Prozentpunkte besser als der zweitbeste) und ob die Stellung nicht schon verloren war. Nur dann wird daraus eine Aufgabe. Du findest sie unter **Puzzles → Eigene Fehler** (oder „Jetzt üben“ in der Analyse):

- Wie bei einem Puzzle macht zuerst der Gegner seinen Zug aus der Partie, dann suchst du den besten Zug.
- Gelöst → nächste Wiederholung in 3, dann 8, 20, 50 Tagen; danach gilt die Aufgabe als gelernt. Nicht gelöst → morgen wieder.
- Aufgaben zählen nicht fürs Puzzle-Rating. Nach dem Lösen siehst du, was du gespielt hast, was besser war, und kannst direkt zur Partie-Analyse springen.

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
| `npm run puzzles:import` | Lichess-Puzzle-Datenbank importieren (Optionen siehe oben) |

## Projektstruktur

```
schach-app/
├─ apps/
│  ├─ server/              Backend (Fastify + TypeScript)
│  │  ├─ src/
│  │  │  ├─ clients/       API-Clients für Chess.com und Lichess
│  │  │  ├─ db/            Datenbankschema (Drizzle) und Verbindung
│  │  │  ├─ lib/http.ts    HTTP-Client: User-Agent, Warteschlange, Retry bei 429
│  │  │  ├─ lib/openings.ts Eröffnungsnamen vereinheitlichen
│  │  │  ├─ lib/zstd.ts    Entpacken der Puzzle-Datei (mehrere zstd-Frames)
│  │  │  ├─ lib/glicko2.ts Glicko-2-Rating für Puzzles
│  │  │  ├─ lib/engine.ts  Stockfish als Kindprozess (UCI)
│  │  │  ├─ lib/evaluation.ts Gewinnchance, Genauigkeit, Einstufung der Züge
│  │  │  ├─ services/      Sync, Partie-Import, Dashboard, Puzzles, Partie-Analyse
│  │  │  ├─ scripts/       Kommandozeilen-Skripte (Puzzle-Import)
│  │  │  ├─ app.ts         Routen (/api/...)
│  │  │  └─ index.ts       Startpunkt
│  │  ├─ drizzle/          SQL-Migrationen (generiert)
│  │  └─ test/             Tests + Beispiel-Antworten (Fixtures)
│  └─ web/                 Frontend (React + Vite + Recharts)
├─ packages/shared/        Gemeinsame TypeScript-Typen und Puzzle-Ablauf (puzzle.ts)
├─ data/                   SQLite-Datenbank (nicht im Git)
└─ .env.example            Vorlage für deine Konfiguration
```

## Wie die Datenabfrage funktioniert

- **Chess.com:** öffentliche [Published-Data API](https://www.chess.com/news/view/published-data-api). Es wird nur der Benutzername gebraucht. Anfragen laufen strikt nacheinander (nie parallel). Bei „429 Too Many Requests“ wartet die App und versucht es erneut.
- **Lichess:** [offizielle API](https://lichess.org/api). Profil und Rating-Verlauf sind öffentlich. Das Token wird mitgeschickt, wenn es gesetzt ist. Nach einem 429 wartet die App eine Minute, wie Lichess es empfiehlt.
- **Partie-Import:** Chess.com stellt Partien als Monatsarchive bereit. Abgeschlossene Monate werden nur **einmal** geladen, der laufende Monat bei jedem Sync. Lichess liefert alle Partien als Stream; danach werden nur Partien seit der letzten importierten geholt (`since`). Varianten (Chess960, Crazyhouse, …) und abgebrochene Partien werden übersprungen.
- **Rating-Verlauf:** Bei Lichess kommt er direkt von der API, bei Chess.com wird er aus deinen gewerteten Partien berechnet (Rating nach jeder Partie).
- **Eröffnungen:** Chess.com und Lichess schreiben Eröffnungen unterschiedlich („Caro Kann Defense“ vs. „Caro-Kann Defense“). Die App fasst sie nach Eröffnungsfamilie zusammen und verwendet die Lichess-Schreibweise.
- **Caching:** Alle Daten landen in SQLite. Partien und Rating-Datenpunkte werden nie doppelt gespeichert, deshalb kannst du beliebig oft synchronisieren.

## Fehlerbehebung

| Problem | Lösung |
|---|---|
| „Backend antwortet mit HTTP 500“ / „Läuft das Backend?“ | Läuft `npm run dev` noch? Schau ins Terminal nach Fehlermeldungen. |
| „Nicht gefunden (404) … stimmt der Benutzername?“ | Benutzername in der `.env` prüfen und Server neu starten. |
| „Rate-Limit erreicht (429)“ | Ein paar Minuten warten und erneut synchronisieren. |
| Der erste Sync dauert lange | Normal: Alle Partien werden einmalig importiert (Lichess streamt ca. 20–30 Partien pro Sekunde). Danach geht es schnell. |
| Sync scheint eine Minute zu hängen | Lichess hat ein Rate-Limit (429) gemeldet, die App wartet wie empfohlen 60 Sekunden und versucht es dann noch einmal. |
| „Lichess hat einen leeren Rating-Verlauf geliefert“ | `LICHESS_TOKEN` in der `.env` eintragen (ohne Token kam der Verlauf im Test leer zurück) und erneut synchronisieren. Gespeicherte Daten bleiben erhalten. |
| Reiter Puzzles: „Noch keine Puzzles importiert“ | `npm run puzzles:import` ausführen, danach die Seite neu laden |
| „Keine neuen Puzzles in diesem Bereich“ | Im Modus Manuell den Rating-Bereich vergrößern oder ein anderes Thema wählen |
| Puzzle-Import bricht mit Download-Fehler ab | Netzwerk prüfen und erneut starten (oder die Datei im Browser laden und `--file` nutzen). Bereits importierte Puzzles bleiben erhalten. |
| Analyse ist sehr langsam / Rechner wird laut | `ANALYSIS_WORKERS=1` in der `.env` setzen (weniger parallele Engines) oder weniger Partien auf einmal analysieren. |
| „Keine Engine verfügbar“ | `npm install` erneut ausführen (installiert das Paket `stockfish`). |
| Änderungen an der `.env` wirken nicht | Server neu starten (`Strg + C`, dann `npm run dev`). |
| `fetch failed` hinter einem Firmen-Proxy | Node 22.21+ mit `NODE_USE_ENV_PROXY=1 npm run dev` starten, damit Node die Proxy-Variablen beachtet. |

## Fahrplan

- [x] **Phase 1:** Projekt-Setup, Anbindung von Chess.com und Lichess, Anzeige der aktuellen Ratings
- [x] **Phase 2:** Dashboard: Rating-Verläufe (Recharts), Siege/Remis/Niederlagen, Weiß vs. Schwarz, Eröffnungen mit Score, inkrementeller Partie-Import
- [x] **Phase 3:** Import der Lichess-Puzzle-Datenbank, interaktives Brett (chess.js + react-chessboard)
- [x] **Phase 4:** Eigenes Puzzle-Rating (Glicko-2), Auswahl ±100, Schwächen-Themen, Spaced Repetition
- [x] **Phase 5:** Analyse eigener Partien mit Stockfish (WASM), Trainingsaufgaben aus eigenen Fehlern

## Lizenzen & Daten

- Die Lichess-Puzzle-Datenbank ([database.lichess.org](https://database.lichess.org/#puzzles)) ist gemeinfrei (CC0).
- Daten von Chess.com und Lichess werden nur für den persönlichen Gebrauch lokal gespeichert.
- [Stockfish](https://stockfishchess.org/) (hier als [Stockfish.js](https://github.com/nmrugg/stockfish.js)) steht unter der GPLv3. Die App startet es als eigenes Programm aus `node_modules`; es ist nicht Teil dieses Repos.
