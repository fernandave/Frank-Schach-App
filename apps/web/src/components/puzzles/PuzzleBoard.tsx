/**
 * Interaktives Brett für ein Puzzle.
 *
 * Ablauf: Stellung zeigen → kurz warten → Gegner macht den ersten Zug →
 * Spieler ist dran. Nach jedem richtigen Zug antwortet der Gegner. Züge per
 * Ziehen oder per Klick (Figur, dann Zielfeld).
 *
 * Gewertet wird wie bei Lichess: Der erste falsche Zug oder ein Hinweis
 * zählt sofort als nicht gelöst; man darf aber weiterprobieren.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Chessboard, type PieceDropHandlerArgs, type SquareHandlerArgs } from 'react-chessboard';
import type { Puzzle, PuzzleAttemptResponse } from '@schach/shared';
import { PuzzleSession, themeLabel } from '@schach/shared/puzzle';

/** Pause, bevor der Gegner zieht (ms) */
const OPPONENT_DELAY = 500;

type Feedback = 'waiting' | 'yourTurn' | 'correct' | 'wrong' | 'solved' | 'failed';

const FEEDBACK_TEXT: Record<Feedback, string> = {
  waiting: 'Der Gegner zieht …',
  yourTurn: 'Finde den besten Zug!',
  correct: 'Richtig! Weiter …',
  wrong: 'Das ist nicht der beste Zug. Versuch es noch einmal.',
  solved: 'Gelöst! ✓',
  failed: 'Geschafft, aber mit Fehlern oder Hilfe.',
};

const HIGHLIGHT_LAST: CSSProperties = { background: 'rgba(255, 213, 0, 0.45)' };
const HIGHLIGHT_SELECTED: CSSProperties = { background: 'rgba(20, 120, 60, 0.5)' };
const HIGHLIGHT_HINT: CSSProperties = { boxShadow: 'inset 0 0 0 4px rgba(20, 120, 60, 0.9)' };
const HIGHLIGHT_WRONG: CSSProperties = { background: 'rgba(220, 60, 60, 0.45)' };
const MOVE_DOT: CSSProperties = { background: 'radial-gradient(circle, rgba(0,0,0,0.25) 22%, transparent 24%)' };
const CAPTURE_RING: CSSProperties = { background: 'radial-gradient(circle, transparent 60%, rgba(0,0,0,0.25) 62%)' };

interface Props {
  puzzle: Puzzle;
  /** Wird pro Puzzle genau einmal aufgerufen, sobald das Ergebnis feststeht. */
  onResult: (puzzleId: string, solved: boolean, timeMs: number) => void;
  onNext: () => void;
  /** "review" = Wiederholung eines früher nicht gelösten Puzzles */
  kind: 'new' | 'review';
  /** Gezielt geübtes Thema (Automatik-Modus); wird erst nach dem Lösen genannt */
  focusTheme: string | null;
  /** Antwort des Servers auf den Versuch (Rating-Änderung, Wiederholungsplan) */
  outcome: PuzzleAttemptResponse | null;
}

const dayCount = (iso: string) => Math.max(1, Math.round((Date.parse(iso) - Date.now()) / (24 * 60 * 60 * 1000)));

/** Text zum Ergebnis: Rating-Änderung und Wiederholungsplan. */
function OutcomeText({ outcome }: { outcome: PuzzleAttemptResponse }) {
  const delta = outcome.rating ? outcome.rating.after - outcome.rating.before : 0;
  return (
    <div className="outcome">
      {outcome.rating ? (
        <div>
          Dein Rating: {outcome.rating.before} → <strong>{outcome.rating.after}</strong>{' '}
          <span className={delta > 0 ? 'delta-up' : delta < 0 ? 'delta-down' : ''}>
            ({delta > 0 ? `+${delta}` : delta})
          </span>
        </div>
      ) : (
        <div className="muted" style={{ margin: 0 }}>
          Wiederholung: zählt nicht fürs Rating.
        </div>
      )}
      {outcome.review === 'learned' && <div>Gelernt! Dieses Puzzle kommt nicht wieder.</div>}
      {outcome.review && outcome.review !== 'learned' && (
        <div>
          Kommt in {dayCount(outcome.review.dueAt) === 1 ? '1 Tag' : `${dayCount(outcome.review.dueAt)} Tagen`} zur
          Wiederholung.
        </div>
      )}
    </div>
  );
}

export function PuzzleBoard({ puzzle, onResult, onNext, kind, focusTheme, outcome }: Props) {
  const session = useMemo(() => new PuzzleSession(puzzle), [puzzle]);
  const [, setVersion] = useState(0);
  const rerender = () => setVersion((v) => v + 1);
  const [feedback, setFeedback] = useState<Feedback>('waiting');
  const [selected, setSelected] = useState<string | null>(null);
  const [hintSquare, setHintSquare] = useState<string | null>(null);
  const [wrongSquare, setWrongSquare] = useState<string | null>(null);

  const timers = useRef<number[]>([]);
  const startedAt = useRef(0);
  const reported = useRef(false);

  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  const report = useCallback(
    (solved: boolean) => {
      if (reported.current) return;
      reported.current = true;
      onResult(puzzle.id, solved, Date.now() - (startedAt.current || Date.now()));
    },
    [onResult, puzzle.id],
  );

  /** Gegner zieht; danach ist der Spieler dran (oder das Puzzle ist zu Ende). */
  const opponentMove = useCallback(() => {
    setFeedback((f) => (f === 'correct' || f === 'waiting' ? 'waiting' : f));
    later(() => {
      session.playOpponent();
      rerender();
      if (session.status === 'player') {
        if (!startedAt.current) startedAt.current = Date.now();
        setFeedback((f) => (f === 'wrong' ? f : 'yourTurn'));
      }
    }, OPPONENT_DELAY);
  }, [session]);

  // Neues Puzzle: alles zurücksetzen, dann zieht der Gegner.
  useEffect(() => {
    reported.current = false;
    startedAt.current = 0;
    setFeedback('waiting');
    setSelected(null);
    setHintSquare(null);
    setWrongSquare(null);
    opponentMove();
    return () => {
      timers.current.forEach((t) => window.clearTimeout(t));
      timers.current = [];
    };
  }, [session, opponentMove]);

  const finished = session.status === 'solved';
  const playerTurn = session.status === 'player';

  function finish() {
    const clean = session.clean;
    setFeedback(clean ? 'solved' : 'failed');
    report(clean);
  }

  function attempt(from: string, to: string): boolean {
    const outcome = session.tryMove(from, to);
    setSelected(null);
    if (outcome.kind === 'illegal') return false;
    if (outcome.kind === 'wrong') {
      setFeedback('wrong');
      setWrongSquare(to);
      later(() => setWrongSquare(null), 600);
      report(false);
      return false;
    }
    setHintSquare(null);
    rerender();
    if (outcome.kind === 'solved') {
      finish();
    } else {
      setFeedback('correct');
      opponentMove();
    }
    return true;
  }

  function onPieceDrop({ sourceSquare, targetSquare }: PieceDropHandlerArgs): boolean {
    if (!targetSquare || !playerTurn) return false;
    return attempt(sourceSquare, targetSquare);
  }

  function legalTargets(square: string): string[] {
    return session.chess.moves({ square: square as never, verbose: true }).map((m) => m.to);
  }

  function onSquareClick({ square, piece }: SquareHandlerArgs) {
    if (!playerTurn) return;
    if (selected && legalTargets(selected).includes(square)) {
      attempt(selected, square);
      return;
    }
    const own = piece && piece.pieceType[0] === session.playerColor[0];
    setSelected(own && square !== selected ? square : null);
  }

  function showHint() {
    const square = session.hint();
    if (!square) return;
    setHintSquare(square);
    report(false);
    rerender();
  }

  /** Spielt die restliche Lösung Zug für Zug vor. */
  function showSolution() {
    if (!playerTurn) return;
    report(false);
    setSelected(null);
    setHintSquare(null);
    const step = () => {
      if (session.status === 'player') session.revealMove();
      else if (session.status === 'opponent') session.playOpponent();
      rerender();
      if (session.status === 'solved') finish();
      else later(step, OPPONENT_DELAY);
    };
    step();
  }

  // Hervorhebungen: letzter Zug, Auswahl mit möglichen Zielfeldern, Hinweis, Fehler.
  const squareStyles: Record<string, CSSProperties> = {};
  const last = session.lastMove;
  if (last) {
    squareStyles[last.from] = HIGHLIGHT_LAST;
    squareStyles[last.to] = HIGHLIGHT_LAST;
  }
  if (selected) {
    squareStyles[selected] = HIGHLIGHT_SELECTED;
    for (const m of session.chess.moves({ square: selected as never, verbose: true })) {
      squareStyles[m.to] = { ...squareStyles[m.to], ...(m.captured ? CAPTURE_RING : MOVE_DOT) };
    }
  }
  if (hintSquare) squareStyles[hintSquare] = { ...squareStyles[hintSquare], ...HIGHLIGHT_HINT };
  if (wrongSquare) squareStyles[wrongSquare] = HIGHLIGHT_WRONG;

  const colorText = session.playerColor === 'white' ? '♔ Weiß' : '♚ Schwarz';

  return (
    <div className="puzzle-layout">
      <div className="board-wrap">
        <Chessboard
          options={{
            id: 'puzzle-board',
            position: session.fen,
            boardOrientation: session.playerColor,
            onPieceDrop,
            onSquareClick,
            canDragPiece: ({ piece }) => playerTurn && piece.pieceType[0] === session.playerColor[0],
            squareStyles,
            animationDurationInMs: 200,
            darkSquareStyle: { backgroundColor: '#8ca2ad' },
            lightSquareStyle: { backgroundColor: '#dee3e6' },
            // Koordinaten jeweils in der Farbe des anderen Feldtyps, damit sie lesbar sind.
            lightSquareNotationStyle: { color: '#6f8794' },
            darkSquareNotationStyle: { color: '#eef1f3' },
            allowDrawingArrows: true,
          }}
        />
      </div>

      <aside className="card puzzle-side">
        {kind === 'review' && <span className="chip chip-strong">↻ Wiederholung</span>}
        {kind === 'new' && focusTheme && (
          <span className="chip chip-strong" title="Nach deinen Schwächen ausgewählt">
            {finished ? `Fokus-Thema: ${themeLabel(focusTheme)}` : 'Fokus-Thema (wird nach dem Lösen verraten)'}
          </span>
        )}
        <p className="muted" style={{ margin: 0 }}>
          Du spielst
        </p>
        <h3 style={{ marginTop: 0 }}>{colorText}</h3>
        <p className={`message ${feedback === 'wrong' ? 'error' : feedback === 'solved' ? 'ok' : feedback === 'failed' ? 'warn' : ''}`} role="status">
          {FEEDBACK_TEXT[feedback]}
        </p>
        {outcome && <OutcomeText outcome={outcome} />}

        <div className="button-row">
          <button className="button secondary" onClick={showHint} disabled={!playerTurn}>
            Hinweis
          </button>
          <button className="button secondary" onClick={showSolution} disabled={!playerTurn}>
            Lösung zeigen
          </button>
          <button className="button" onClick={onNext}>
            {finished ? 'Nächstes Puzzle' : 'Überspringen'}
          </button>
        </div>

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
      </aside>
    </div>
  );
}
