/**
 * Puzzle-Training (Phase 3): Rating-Bereich und Thema wählen, Puzzles lösen.
 * Der Rating-Bereich startet bei deinem Lichess-Puzzle-Rating ±100.
 * Ab Phase 4 übernimmt ein eigenes Glicko-2-Rating die Auswahl.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Puzzle, PuzzleStatsResponse } from '@schach/shared';
import { themeLabel } from '@schach/shared/puzzle';
import { fetchNextPuzzle, fetchPuzzleStats, postPuzzleAttempt } from '../../api';
import { PuzzleBoard } from './PuzzleBoard';

const RANGE = 100;
/** Die letzten IDs nicht direkt wiederholen (der Server kennt nur gespeicherte Versuche). */
const RECENT_LIMIT = 30;

export function PuzzleTrainer() {
  const [stats, setStats] = useState<PuzzleStatsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [minRating, setMinRating] = useState<number | null>(null);
  const [maxRating, setMaxRating] = useState<number | null>(null);
  const [theme, setTheme] = useState('');
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [empty, setEmpty] = useState(false);
  const [session, setSession] = useState({ solved: 0, total: 0 });
  const recent = useRef<string[]>([]);

  useEffect(() => {
    fetchPuzzleStats()
      .then((s) => {
        setStats(s);
        setMinRating(Math.max(0, s.suggestedRating - RANGE));
        setMaxRating(s.suggestedRating + RANGE);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const loadNext = useCallback(async () => {
    if (minRating === null || maxRating === null) return;
    try {
      const lo = Math.min(minRating, maxRating);
      const hi = Math.max(minRating, maxRating);
      const res = await fetchNextPuzzle(lo, hi, theme || undefined, recent.current);
      setError(null);
      setEmpty(!res.puzzle);
      setPuzzle(res.puzzle);
      if (res.puzzle) recent.current = [res.puzzle.id, ...recent.current].slice(0, RECENT_LIMIT);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [minRating, maxRating, theme]);

  // Erstes Puzzle laden, sobald der Bereich feststeht.
  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current || !stats?.total || minRating === null) return;
    initialized.current = true;
    void loadNext();
  }, [stats, minRating, loadNext]);

  const onResult = useCallback((puzzleId: string, solved: boolean, timeMs: number) => {
    setSession((s) => ({ solved: s.solved + (solved ? 1 : 0), total: s.total + 1 }));
    postPuzzleAttempt(puzzleId, { solved, timeMs }).catch((err: unknown) =>
      setError(err instanceof Error ? err.message : String(err)),
    );
  }, []);

  if (error && !stats) return <p className="message error">{error}</p>;
  if (!stats) return <p className="muted">Lade Puzzles …</p>;

  if (stats.total === 0) {
    return (
      <section className="card">
        <h3>Noch keine Puzzles importiert</h3>
        <p>
          Die Puzzles stammen aus der freien Lichess-Puzzle-Datenbank. Einmalig im Projektordner ausführen (Backend darf dabei
          laufen):
        </p>
        <pre className="code">npm run puzzles:import</pre>
        <p className="muted">
          Das lädt ca. 250 MB herunter und dauert einige Minuten. Danach diese Seite neu laden.
        </p>
      </section>
    );
  }

  const fmt = new Intl.NumberFormat('de-DE');

  return (
    <div className="stack">
      <div className="filters">
        <label>
          Rating von
          <input
            type="number"
            step={50}
            value={minRating ?? ''}
            onChange={(e) => setMinRating(Number(e.target.value))}
            className="num-input"
          />
        </label>
        <label>
          bis
          <input
            type="number"
            step={50}
            value={maxRating ?? ''}
            onChange={(e) => setMaxRating(Number(e.target.value))}
            className="num-input"
          />
        </label>
        <label>
          Thema
          <select value={theme} onChange={(e) => setTheme(e.target.value)}>
            <option value="">Alle Themen</option>
            {stats.themes.map((t) => (
              <option key={t.theme} value={t.theme}>
                {themeLabel(t.theme)} ({fmt.format(t.count)})
              </option>
            ))}
          </select>
        </label>
        <button className="button secondary" onClick={() => void loadNext()}>
          Neues Puzzle mit diesen Einstellungen
        </button>
        <span className="muted" style={{ margin: 0 }}>
          Diese Sitzung: {session.solved} / {session.total} gelöst · {fmt.format(stats.total)} Puzzles in der Datenbank
        </span>
      </div>

      {error && <p className="message error">{error}</p>}
      {empty && (
        <p className="message warn">
          Keine (neuen) Puzzles in diesem Bereich. Wähle einen größeren Rating-Bereich oder ein anderes Thema.
        </p>
      )}
      {puzzle && <PuzzleBoard key={puzzle.id} puzzle={puzzle} onResult={onResult} onNext={() => void loadNext()} />}
    </div>
  );
}
