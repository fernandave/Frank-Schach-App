/**
 * Puzzle-Training.
 * - Automatisch (Standard): fällige Wiederholungen zuerst, sonst neue Puzzles
 *   um dein eigenes Glicko-2-Rating (±100), Themen nach Schwächen gewichtet.
 * - Manuell: fester Rating-Bereich und optional ein Thema.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { NextPuzzleResponse, PuzzleAttemptResponse, PuzzleProfileResponse, PuzzleStatsResponse } from '@schach/shared';
import { themeLabel } from '@schach/shared/puzzle';
import { fetchNextPuzzle, fetchPuzzleProfile, fetchPuzzleStats, postPuzzleAttempt, type PuzzleMode } from '../../api';
import { PuzzleBoard } from './PuzzleBoard';
import { PuzzleStats } from './PuzzleStats';

const RANGE = 100;
/** Gerade gezeigte IDs nicht sofort erneut liefern (z. B. nach "Überspringen"). */
const RECENT_LIMIT = 30;

export function PuzzleTrainer() {
  const [stats, setStats] = useState<PuzzleStatsResponse | null>(null);
  const [profile, setProfile] = useState<PuzzleProfileResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'auto' | 'manual'>('auto');
  const [minRating, setMinRating] = useState(1400);
  const [maxRating, setMaxRating] = useState(1600);
  const [theme, setTheme] = useState('');
  const [current, setCurrent] = useState<NextPuzzleResponse | null>(null);
  const [outcome, setOutcome] = useState<PuzzleAttemptResponse | null>(null);
  const [session, setSession] = useState({ solved: 0, total: 0 });
  const recent = useRef<string[]>([]);
  const currentId = useRef<string | null>(null);

  const showError = (err: unknown) => setError(err instanceof Error ? err.message : String(err));
  const refreshProfile = useCallback(() => fetchPuzzleProfile().then(setProfile).catch(showError), []);

  useEffect(() => {
    fetchPuzzleStats()
      .then((s) => {
        setStats(s);
        setMinRating(Math.max(0, s.suggestedRating - RANGE));
        setMaxRating(s.suggestedRating + RANGE);
      })
      .catch(showError);
    void refreshProfile();
  }, [refreshProfile]);

  const loadNext = useCallback(
    async (m: PuzzleMode) => {
      try {
        const res = await fetchNextPuzzle(m, recent.current);
        setError(null);
        setOutcome(null);
        setCurrent(res);
        currentId.current = res.puzzle?.id ?? null;
        if (res.puzzle) recent.current = [res.puzzle.id, ...recent.current].slice(0, RECENT_LIMIT);
      } catch (err) {
        showError(err);
      }
    },
    [],
  );

  const currentMode = (): PuzzleMode =>
    mode === 'auto' ? { mode: 'auto' } : { mode: 'manual', min: minRating, max: maxRating, theme: theme || undefined };

  // Erstes Puzzle (automatisch), sobald Puzzles vorhanden sind.
  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current || !stats?.total) return;
    initialized.current = true;
    void loadNext({ mode: 'auto' });
  }, [stats, loadNext]);

  const onResult = useCallback(
    (puzzleId: string, solved: boolean, timeMs: number) => {
      setSession((s) => ({ solved: s.solved + (solved ? 1 : 0), total: s.total + 1 }));
      postPuzzleAttempt(puzzleId, { solved, timeMs })
        .then((res) => {
          if (currentId.current === puzzleId) setOutcome(res);
          void refreshProfile();
        })
        .catch(showError);
    },
    [refreshProfile],
  );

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
        <p className="muted">Das lädt ca. 300 MB herunter und dauert etwa eine Minute. Danach diese Seite neu laden.</p>
      </section>
    );
  }

  const fmt = new Intl.NumberFormat('de-DE');
  const rating = profile?.rating;

  return (
    <div className="stack">
      <div className="tiles">
        <div className="tile">
          <div className="label">Dein Puzzle-Rating</div>
          <div className="value">
            {rating ? rating.rating : '–'}
            {rating?.provisional && (
              <span className="prov" title="Vorläufig: noch zu wenige Puzzles oder lange Pause">
                ?
              </span>
            )}
          </div>
          <div className="sub">{rating ? `± ${rating.rd} · ${fmt.format(rating.rated)} gewertete Puzzles` : ''}</div>
        </div>
        <div className="tile">
          <div className="label">Wiederholungen</div>
          <div className="value">{profile ? fmt.format(profile.reviews.due) : '–'}</div>
          <div className="sub">jetzt fällig · {profile ? fmt.format(profile.reviews.scheduled) : '–'} eingeplant</div>
        </div>
        <div className="tile">
          <div className="label">Diese Sitzung</div>
          <div className="value">
            {session.solved} / {session.total}
          </div>
          <div className="sub">gelöst</div>
        </div>
      </div>

      <div className="filters">
        <div className="mode-switch" role="group" aria-label="Auswahl">
          <button aria-pressed={mode === 'auto'} onClick={() => setMode('auto')}>
            Automatisch
          </button>
          <button aria-pressed={mode === 'manual'} onClick={() => setMode('manual')}>
            Manuell
          </button>
        </div>
        {mode === 'auto' ? (
          <span className="muted" style={{ margin: 0 }}>
            Wiederholungen zuerst, sonst dein Rating ±{RANGE}, Schwächen öfter.
          </span>
        ) : (
          <>
            <label>
              Rating von
              <input type="number" step={50} value={minRating} onChange={(e) => setMinRating(Number(e.target.value))} className="num-input" />
            </label>
            <label>
              bis
              <input type="number" step={50} value={maxRating} onChange={(e) => setMaxRating(Number(e.target.value))} className="num-input" />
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
          </>
        )}
        <button className="button secondary" onClick={() => void loadNext(currentMode())}>
          Neues Puzzle
        </button>
      </div>

      {error && <p className="message error">{error}</p>}
      {current && !current.puzzle && (
        <p className="message warn">
          Keine neuen Puzzles in diesem Bereich. Wähle einen größeren Rating-Bereich oder ein anderes Thema.
        </p>
      )}
      {current?.puzzle && (
        <PuzzleBoard
          key={current.puzzle.id}
          puzzle={current.puzzle}
          kind={current.kind}
          focusTheme={current.focusTheme}
          outcome={outcome}
          onResult={onResult}
          onNext={() => void loadNext(currentMode())}
        />
      )}

      {profile && <PuzzleStats profile={profile} />}
    </div>
  );
}
