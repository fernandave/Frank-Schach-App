/**
 * Importiert die Lichess-Puzzle-Datenbank in die lokale SQLite-Datei.
 *
 * Aufruf (im Projekt-Root):
 *   npm run puzzles:import                      lädt die aktuelle Datei von database.lichess.org
 *   npm run puzzles:import -- --file pfad.csv.zst   nutzt eine bereits heruntergeladene Datei (.csv oder .csv.zst)
 *
 * Filter (optional, Standardwerte siehe DEFAULT_PUZZLE_FILTER):
 *   --min-popularity 93  --min-plays 1000  --max-rd 80  --min-rating 400  --max-rating 3000
 *
 * Der Import kann jederzeit wiederholt werden; vorhandene Puzzles werden aktualisiert.
 *   --replace   vorher alle Puzzles löschen (z. B. nach strengerem Filter). Eigene Versuche bleiben erhalten.
 */
import path from 'node:path';
import { parseArgs } from 'node:util';
import { databaseFile, userAgent } from '../env.js';
import { openDb } from '../db/client.js';
import { DEFAULT_PUZZLE_FILTER, PUZZLE_DB_URL, importPuzzleLines, openPuzzleSource } from '../services/puzzleImport.js';

const { values } = parseArgs({
  options: {
    file: { type: 'string' },
    replace: { type: 'boolean', default: false },
    'min-popularity': { type: 'string' },
    'min-plays': { type: 'string' },
    'max-rd': { type: 'string' },
    'min-rating': { type: 'string' },
    'max-rating': { type: 'string' },
  },
});

function num(name: keyof typeof values, fallback: number): number {
  const raw = values[name];
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`--${name} muss eine Zahl sein, ist aber "${raw}"`);
  return n;
}

const filter = {
  minPopularity: num('min-popularity', DEFAULT_PUZZLE_FILTER.minPopularity),
  minPlays: num('min-plays', DEFAULT_PUZZLE_FILTER.minPlays),
  maxRatingDeviation: num('max-rd', DEFAULT_PUZZLE_FILTER.maxRatingDeviation),
  minRating: num('min-rating', DEFAULT_PUZZLE_FILTER.minRating),
  maxRating: num('max-rating', DEFAULT_PUZZLE_FILTER.maxRating),
};

// npm startet das Skript im Ordner apps/server; relative Pfade gelten aber
// vom Ort aus, an dem `npm run` aufgerufen wurde (INIT_CWD).
const source = values.file ? path.resolve(process.env.INIT_CWD ?? process.cwd(), values.file) : PUZZLE_DB_URL;
console.log(`Quelle: ${source}`);
console.log(`Filter: ${JSON.stringify(filter)}`);
console.log(`Datenbank: ${databaseFile}`);

const db = openDb(databaseFile);
const started = Date.now();
const fmt = new Intl.NumberFormat('de-DE');
let lastLog = 0;

const result = await importPuzzleLines(db, await openPuzzleSource(source, userAgent()), filter, (p) => {
  if (Date.now() - lastLog < 2_000) return;
  lastLog = Date.now();
  process.stdout.write(`\r${fmt.format(p.read)} gelesen, ${fmt.format(p.imported)} übernommen …   `);
}, { replace: values.replace });



const secs = Math.round((Date.now() - started) / 1000);
console.log(`\nImport fertig nach ${secs} s: ${fmt.format(result.read)} Puzzles gelesen, ${fmt.format(result.imported)} übernommen.`);

// Speicher freigeben, falls vorher mehr Puzzles in der Datenbank waren.
if (values.replace) {
  console.log('Räume die Datenbankdatei auf (VACUUM) …');
  db.$client.exec('VACUUM');
  console.log('Fertig.');
}
