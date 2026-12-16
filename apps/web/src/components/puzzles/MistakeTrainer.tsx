/**
 * Training mit Aufgaben aus eigenen Fehlern (aus der Stockfish-Analyse).
 * Fällige Wiederholungen zuerst, dann neue Aufgaben (Patzer vor Fehlern).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { TIME_CLASS_LABELS, type MistakeAttemptResponse, type NextMistakeResponse } from '@schach/shared';
import { fetchNextMistake, postMistakeAttempt } from '../../api';
import { dayFormat, num } from '../dashboard/format';
import { ReviewPlan } from './LichessPuzzleInfo';
import { PuzzleBoard } from './PuzzleBoard';

const RECENT_LIMIT = 30;
const SEVERITY_LABELS = { mistake: 'Fehler', blunder: 'Patzer' } as const;
const IN_PHASE = { opening: 'in der Eröffnung', middlegame: 'im Mittelspiel', endgame: 'im Endspiel' } as const;
const winText = (w: number) => `${Math.round(w)} %`;

export function MistakeTrainer({
  onOpenGame,
  onSession,
}: {
  onOpenGame: (gameId: string, ply?: number) => void;
  onSession: (solved: boolean) => void;
}) {
  const [data, setData] = useState<NextMistakeResponse | null>(null);
  const [outcome, setOutcome] = useState<MistakeAttemptResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const recent = useRef<string[]>([]);
  const currentId = useRef<string | null>(null);

  const loadNext = useCallback(async () => {
    try {
      const res = await fetchNextMistake(recent.current);
      setError(null);
      setOutcome(null);
      setData(res);
      currentId.current = res.task?.id ?? null;
      if (res.task) recent.current = [res.task.id, ...recent.current].slice(0, RECENT_LIMIT);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void loadNext();
  }, [loadNext]);

  const onResult = useCallback(
    (id: string, solved: boolean, timeMs: number) => {
      onSession(solved);
      postMistakeAttempt(id, { solved, timeMs })
        .then((res) => {
          if (currentId.current === id) setOutcome(res);
          // Zähler oben anpassen, ohne die nächste Aufgabe schon zu laden
          setData((d) => {
            if (!d?.task || d.task.id !== id) return d;
            const c = { ...d.counts };
            if (d.task.kind === 'new') c.fresh--;
            else c.due--;
            if (res.review === 'learned') c.learned++;
            return { ...d, counts: c };
          });
        })
        .catch((err) => setError(err instanceof Error ? err.message : String(err)));
    },
    [onSession],
  );

  if (error) return <p className="message error">{error}</p>;
  if (!data) return <p className="muted">Lade Aufgaben …</p>;
  const { task, counts } = data;

  const countsText = (
    <p className="muted">
      {num(counts.total)} Aufgaben aus deinen Partien · {num(counts.fresh)} noch nicht geübt · {num(counts.due)} Wiederholungen fällig ·{' '}
      {num(counts.learned)} gelernt
    </p>
  );

  if (!task) {
    return (
      <section className="card">
        <h3>{counts.total === 0 ? 'Noch keine Aufgaben aus eigenen Partien' : 'Für heute alles erledigt'}</h3>
        {counts.total === 0 ? (
          <p>
            Aufgaben entstehen bei der Stockfish-Analyse deiner Partien: Wo du einen Fehler gemacht hast und es genau einen klar
            besseren Zug gab, kannst du ihn hier üben. Starte die Analyse im Reiter <strong>Analyse</strong>.
          </p>
        ) : (
          <p>Alle Aufgaben sind geübt; die nächsten Wiederholungen werden später fällig.</p>
        )}
        {countsText}
        <button className="button secondary" onClick={() => void loadNext()}>
          Erneut prüfen
        </button>
      </section>
    );
  }

  const g = task.game;
  return (
    <>
      {countsText}
      <PuzzleBoard
        key={task.id}
        puzzle={task}
        onResult={onResult}
        onNext={() => void loadNext()}
        prompt="Hier hast du in der Partie danebengegriffen. Finde den besten Zug!"
        header={() => (
          <span className="chip chip-strong">
            {task.kind === 'review' ? '↻ Wiederholung' : 'Neu'} · {SEVERITY_LABELS[task.severity]} {IN_PHASE[task.phase]}
          </span>
        )}
        outcome={
          outcome && (
            <div className="outcome">
              <ReviewPlan review={outcome.review} noun="Diese Aufgabe" />
            </div>
          )
        }
        details={(finished) => (
          <dl className="puzzle-info">
            <dt>Partie</dt>
            <dd>
              {TIME_CLASS_LABELS[g.timeClass]} gegen {g.opponent}
              {g.opponentRating ? ` (${g.opponentRating})` : ''}, {dayFormat.format(new Date(g.playedAt))}
            </dd>
            {finished && (
              <>
                <dt>Gespielt</dt>
                <dd>
                  {task.playedSan} <span className="muted">(Gewinnchance danach {winText(task.winPlayed)})</span>
                </dd>
                <dt>Besser</dt>
                <dd>
                  <strong>{task.bestSan}</strong> <span className="muted">({winText(task.winBest)})</span>
                </dd>
                <dt>Links</dt>
                <dd>
                  <button className="link-button" onClick={() => onOpenGame(task.gameId, task.ply)}>
                    Partie-Analyse öffnen
                  </button>
                  {g.url && (
                    <>
                      {' · '}
                      <a href={g.url} target="_blank" rel="noreferrer" className="username">
                        Originalpartie
                      </a>
                    </>
                  )}
                </dd>
              </>
            )}
          </dl>
        )}
      />
    </>
  );
}
