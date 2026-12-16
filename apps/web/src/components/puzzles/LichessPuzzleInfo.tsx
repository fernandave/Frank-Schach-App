/** Lichess-spezifische Teile rund um das Puzzle-Brett: Chips, Ergebnis, Details. */
import type { Puzzle, PuzzleAttemptResponse } from '@schach/shared';
import { themeLabel } from '@schach/shared/puzzle';

export const dayCount = (iso: string) => Math.max(1, Math.round((Date.parse(iso) - Date.now()) / (24 * 60 * 60 * 1000)));

/** "Kommt in 3 Tagen zur Wiederholung." bzw. "Gelernt!" */
export function ReviewPlan({ review, noun }: { review: { dueAt: string } | 'learned'; noun: string }) {
  if (review === 'learned') return <div>Gelernt! {noun} kommt nicht wieder.</div>;
  const days = dayCount(review.dueAt);
  return <div>Kommt in {days === 1 ? '1 Tag' : `${days} Tagen`} zur Wiederholung.</div>;
}

/** Text zum Ergebnis: Rating-Änderung und Wiederholungsplan. */
export function OutcomeText({ outcome }: { outcome: PuzzleAttemptResponse }) {
  const delta = outcome.rating ? outcome.rating.after - outcome.rating.before : 0;
  return (
    <div className="outcome">
      {outcome.rating ? (
        <div>
          Dein Rating: {outcome.rating.before} → <strong>{outcome.rating.after}</strong>{' '}
          <span className={delta > 0 ? 'delta-up' : delta < 0 ? 'delta-down' : ''}>({delta > 0 ? `+${delta}` : delta})</span>
        </div>
      ) : (
        <div className="muted" style={{ margin: 0 }}>
          Wiederholung: zählt nicht fürs Rating.
        </div>
      )}
      {outcome.review && <ReviewPlan review={outcome.review} noun="Dieses Puzzle" />}
    </div>
  );
}

export function PuzzleChips({ kind, focusTheme, finished }: { kind: 'new' | 'review'; focusTheme: string | null; finished: boolean }) {
  if (kind === 'review') return <span className="chip chip-strong">↻ Wiederholung</span>;
  if (!focusTheme) return null;
  return (
    <span className="chip chip-strong" title="Nach deinen Schwächen ausgewählt">
      {finished ? `Fokus-Thema: ${themeLabel(focusTheme)}` : 'Fokus-Thema (wird nach dem Lösen verraten)'}
    </span>
  );
}

export function PuzzleDetails({ puzzle, finished }: { puzzle: Puzzle; finished: boolean }) {
  return (
    <dl className="puzzle-info">
      <dt>Puzzle-Rating</dt>
      <dd>{finished ? puzzle.rating : '???'}</dd>
      <dt>Themen</dt>
      <dd>
        {finished
          ? puzzle.themes.map((t) => (
              <span key={t} className="chip">
                {themeLabel(t)}
              </span>
            ))
          : 'werden nach dem Lösen angezeigt'}
      </dd>
      {finished && (
        <>
          <dt>Links</dt>
          <dd>
            <a href={`https://lichess.org/training/${puzzle.id}`} target="_blank" rel="noreferrer" className="username">
              Puzzle auf Lichess
            </a>
            {puzzle.gameUrl && (
              <>
                {' · '}
                <a href={puzzle.gameUrl} target="_blank" rel="noreferrer" className="username">
                  Originalpartie
                </a>
              </>
            )}
          </dd>
        </>
      )}
    </dl>
  );
}
