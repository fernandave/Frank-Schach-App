/**
 * Analyse einer einzelnen Partie: Brett, Bewertungskurve und Zugliste.
 * Pfeil = bester Zug der Engine in der gezeigten Stellung.
 * Tastatur: ← / → einen Halbzug, Pos1 / Ende an Anfang / Schluss.
 */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Chess } from 'chess.js';
import { Chessboard } from 'react-chessboard';
import { Area, AreaChart, CartesianGrid, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent';
import { TIME_CLASS_LABELS, type AnalyzedMove, type GameAnalysisResponse, type Score } from '@schach/shared';
import { fetchGameAnalysis } from '../../api';
import { PLATFORM_LABELS, RESULT_LABELS, WDL_COLORS, dateTimeFormat } from '../dashboard/format';
import { CLASS_COLORS, CLASS_GLYPHS, CLASS_LABELS, accuracyText } from './labels';

const HIGHLIGHT_LAST: CSSProperties = { background: 'rgba(255, 213, 0, 0.45)' };

/** "+1,3", "−0,4", "#3", "#−2" aus Sicht von Weiß */
export function formatScore(score: Score, win: number): string {
  if ('mate' in score) return score.mate === 0 ? (win >= 50 ? '1-0 (matt)' : '0-1 (matt)') : `#${score.mate < 0 ? '−' : ''}${Math.abs(score.mate)}`;
  const v = score.cp / 100;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
}

type Point = { ply: number; win: number; label: string; eval: string };

function EvalTooltip({ active, payload }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  const p = payload[0]!.payload as Point;
  return (
    <div className="chart-tooltip">
      <div>{p.label}</div>
      <div className="row">
        Bewertung <strong>{p.eval}</strong> · Weiß {Math.round(p.win)} %
      </div>
    </div>
  );
}

export function GameView({ gameId, initialPly, onBack }: { gameId: string; initialPly?: number; onBack: () => void }) {
  const [data, setData] = useState<GameAnalysisResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ply, setPly] = useState(0);

  useEffect(() => {
    setData(null);
    fetchGameAnalysis(gameId)
      .then((d) => {
        setData(d);
        // Gewünschter Zug (z. B. aus einer Aufgabe), sonst erster eigener Patzer/Fehler, sonst Anfang
        const myParity = d.game.color === 'white' ? 1 : 0;
        const first = d.moves.find((m) => m.ply % 2 === myParity && (m.class === 'blunder' || m.class === 'mistake'));
        setPly(initialPly !== undefined && initialPly <= d.moves.length ? initialPly : first ? first.ply : 0);
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [gameId, initialPly]);

  // FEN nach jedem Halbzug
  const fens = useMemo(() => {
    if (!data) return [];
    const chess = new Chess(data.initialFen);
    const out = [chess.fen()];
    for (const m of data.moves) {
      chess.move({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] });
      out.push(chess.fen());
    }
    return out;
  }, [data]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!data || (e.target instanceof HTMLElement && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName))) return;
      const last = data.moves.length;
      if (e.key === 'ArrowLeft') setPly((p) => Math.max(0, p - 1));
      else if (e.key === 'ArrowRight') setPly((p) => Math.min(last, p + 1));
      else if (e.key === 'Home') setPly(0);
      else if (e.key === 'End') setPly(last);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [data]);

  if (error) return <p className="message error">{error}</p>;
  if (!data) return <p className="muted">Lade Analyse …</p>;

  const g = data.game;
  const myParity = g.color === 'white' ? 1 : 0;
  const isMine = (m: AnalyzedMove) => m.ply % 2 === myParity;
  const selected: AnalyzedMove | null = ply > 0 ? data.moves[ply - 1]! : null;
  const next = data.moves[ply];
  const arrows =
    next?.bestUci != null ? [{ startSquare: next.bestUci.slice(0, 2), endSquare: next.bestUci.slice(2, 4), color: 'rgba(20, 120, 60, 0.75)' }] : [];
  const squareStyles: Record<string, CSSProperties> = {};
  if (selected) {
    squareStyles[selected.uci.slice(0, 2)] = HIGHLIGHT_LAST;
    squareStyles[selected.uci.slice(2, 4)] = HIGHLIGHT_LAST;
  }

  const moveLabel = (m: AnalyzedMove) => `${Math.ceil(m.ply / 2)}.${m.ply % 2 === 1 ? '' : '..'} ${m.san}`;
  const points: Point[] = [
    { ply: 0, win: data.startWin, label: 'Startstellung', eval: '' },
    ...data.moves.map((m) => ({ ply: m.ply, win: m.win, label: moveLabel(m), eval: formatScore(m.eval, m.win) })),
  ];
  const myErrors = data.moves.filter((m) => isMine(m) && m.class && m.class !== 'inaccuracy');

  // Zugliste paarweise (Weiß, Schwarz)
  const rows: Array<[AnalyzedMove | null, AnalyzedMove | null]> = [];
  for (const m of data.moves) {
    if (m.ply % 2 === 1) rows.push([m, null]);
    else if (rows.length === 0) rows.push([null, m]);
    else rows[rows.length - 1]![1] = m;
  }

  const moveButton = (m: AnalyzedMove | null) =>
    m ? (
      <button
        className={`move${m.ply === ply ? ' active' : ''}${isMine(m) ? ' mine' : ''}`}
        onClick={() => setPly(m.ply)}
        title={m.class ? `${CLASS_LABELS[m.class]}${m.bestSan ? ` – besser: ${m.bestSan}` : ''}` : undefined}
      >
        {m.san}
        {m.class && (
          <span className="glyph" style={{ color: CLASS_COLORS[m.class] }}>
            {CLASS_GLYPHS[m.class]}
          </span>
        )}
        {data.taskPlies.includes(m.ply) && (
          <span className="task-mark" title="Daraus wurde eine Trainingsaufgabe">
            ★
          </span>
        )}
      </button>
    ) : (
      <span />
    );

  return (
    <div className="stack">
      <div className="filters">
        <button className="button secondary" onClick={onBack}>
          ← Zurück zur Übersicht
        </button>
        <span className="muted" style={{ margin: 0 }}>
          {PLATFORM_LABELS[g.platform]} · {TIME_CLASS_LABELS[g.timeClass]} · {dateTimeFormat.format(new Date(g.playedAt))}
          {g.openingName ? ` · ${g.openingName}` : ''}
          {g.url && (
            <>
              {' · '}
              <a href={g.url} target="_blank" rel="noreferrer" className="username">
                Originalpartie
              </a>
            </>
          )}
        </span>
      </div>

      <div className="puzzle-layout">
        <div>
         <div className="board-wrap">
          <Chessboard
            options={{
              id: 'analysis-board',
              position: fens[ply] ?? data.initialFen,
              boardOrientation: g.color,
              allowDragging: false,
              arrows,
              squareStyles,
              animationDurationInMs: 150,
              darkSquareStyle: { backgroundColor: '#8ca2ad' },
              lightSquareStyle: { backgroundColor: '#dee3e6' },
              lightSquareNotationStyle: { color: '#6f8794' },
              darkSquareNotationStyle: { color: '#eef1f3' },
            }}
          />
         </div>
          <div className="button-row" style={{ justifyContent: 'center', marginTop: 8 }}>
            <button className="button secondary" onClick={() => setPly(0)} aria-label="Zum Anfang">
              ⏮
            </button>
            <button className="button secondary" onClick={() => setPly((p) => Math.max(0, p - 1))} aria-label="Zurück">
              ◀
            </button>
            <button className="button secondary" onClick={() => setPly((p) => Math.min(data.moves.length, p + 1))} aria-label="Vor">
              ▶
            </button>
            <button className="button secondary" onClick={() => setPly(data.moves.length)} aria-label="Zum Ende">
              ⏭
            </button>
          </div>
        </div>

        <aside className="card puzzle-side">
          <h3 style={{ margin: 0 }}>
            {g.color === 'white' ? '♔ Du' : '♔ ' + g.opponent} – {g.color === 'black' ? '♚ Du' : '♚ ' + g.opponent}
          </h3>
          <p style={{ margin: 0 }}>
            <strong style={{ color: WDL_COLORS[g.result] }}>{RESULT_LABELS[g.result]}</strong> gegen {g.opponent}
            {g.opponentRating ? ` (${g.opponentRating})` : ''}
          </p>
          <table className="data-table compact">
            <thead>
              <tr>
                <th />
                <th className="num">Genauigkeit</th>
                <th className="num" title="Ungenauigkeiten">
                  ?!
                </th>
                <th className="num" title="Fehler">
                  ?
                </th>
                <th className="num" title="Patzer">
                  ??
                </th>
              </tr>
            </thead>
            <tbody>
              {(['me', 'opponent'] as const).map((who) => {
                const parity = who === 'me' ? myParity : 1 - myParity;
                const mine = data.moves.filter((m) => m.ply % 2 === parity);
                const c = (cls: string) => mine.filter((m) => m.class === cls).length;
                return (
                  <tr key={who}>
                    <td>{who === 'me' ? 'Du' : g.opponent}</td>
                    <td className="num">{accuracyText(who === 'me' ? g.accuracy : g.opponentAccuracy)}</td>
                    <td className="num">{c('inaccuracy')}</td>
                    <td className="num">{c('mistake')}</td>
                    <td className="num">{c('blunder')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="move-info" aria-live="polite">
            {selected ? (
              <>
                <div>
                  <strong>{moveLabel(selected)}</strong>
                  {selected.class && (
                    <span style={{ color: CLASS_COLORS[selected.class], fontWeight: 600 }}>
                      {' '}
                      {CLASS_GLYPHS[selected.class]} {CLASS_LABELS[selected.class]}
                    </span>
                  )}{' '}
                  <span className="muted">Bewertung {formatScore(selected.eval, selected.win)}</span>
                </div>
                {selected.class && selected.bestSan && <div>Besser war {selected.bestSan}.</div>}
              </>
            ) : (
              <div className="muted">Startstellung</div>
            )}
            {next?.bestSan && <div className="muted">Pfeil: bester Zug jetzt ({next.bestSan})</div>}
          </div>

          <div className="move-list">
            {rows.map(([w, b], i) => (
              <div key={i} className="move-row">
                <span className="move-no">{Math.ceil((w ?? b)!.ply / 2)}.</span>
                {moveButton(w)}
                {moveButton(b)}
              </div>
            ))}
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>
            {data.engine}. ★ = Trainingsaufgabe. Tasten ← → zum Blättern.
          </p>
        </aside>
      </div>

      <section className="card">
        <h3>Gewinnchance für Weiß</h3>
        <ResponsiveContainer width="100%" height={180}>
          <AreaChart
            data={points}
            margin={{ top: 8, right: 16, bottom: 0, left: 0 }}
            onClick={(state) => {
              const idx = Number(state?.activeTooltipIndex);
              if (Number.isFinite(idx)) setPly(points[idx]?.ply ?? 0);
            }}
            style={{ cursor: 'pointer' }}
          >
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis dataKey="ply" type="number" domain={[0, data.moves.length]} hide />
            <YAxis
              domain={[0, 100]}
              ticks={[0, 50, 100]}
              tickFormatter={(v: number) => `${v} %`}
              width={52}
              stroke="var(--muted)"
              tick={{ fill: 'var(--muted)', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
            />
            <ReferenceLine y={50} stroke="var(--muted)" strokeDasharray="3 3" />
            <ReferenceLine x={ply} stroke="var(--accent)" />
            <Tooltip content={EvalTooltip} cursor={{ stroke: 'var(--muted)', strokeDasharray: '3 3' }} />
            <Area dataKey="win" type="linear" stroke="var(--eval-line)" fill="var(--eval-fill)" fillOpacity={1} strokeWidth={1.5} isAnimationActive={false} />
            {myErrors.map((m) => (
              <ReferenceDot key={m.ply} x={m.ply} y={m.win} r={5} fill={CLASS_COLORS[m.class!]} stroke="var(--card)" strokeWidth={2} />
            ))}
          </AreaChart>
        </ResponsiveContainer>
        <p className="muted" style={{ margin: 0 }}>
          Fläche = Gewinnchance für Weiß nach jedem Zug. Punkte = deine{' '}
          <span style={{ color: CLASS_COLORS.mistake, fontWeight: 600 }}>Fehler</span> und{' '}
          <span style={{ color: CLASS_COLORS.blunder, fontWeight: 600 }}>Patzer</span>. Klicken springt zum Zug.
        </p>
      </section>
    </div>
  );
}
