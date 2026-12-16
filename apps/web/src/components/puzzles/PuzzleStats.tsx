/**
 * Statistik des Puzzle-Trainings: Rating-Verlauf (ein Punkt je gewertetem
 * Puzzle) und Lösungsquote je Thema mit der daraus folgenden Gewichtung.
 */
import { useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent';
import type { PuzzleProfileResponse, ThemeStat } from '@schach/shared';
import { themeLabel } from '@schach/shared/puzzle';
import { WDL_COLORS, dateTimeFormat, num, pct } from '../dashboard/format';

type Point = { n: number; t: number; rating: number; rd: number };

function HistoryTooltip({ active, payload }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  const p = payload[0]!.payload as Point;
  return (
    <div className="chart-tooltip">
      <div>
        Puzzle {num(p.n)} · {dateTimeFormat.format(new Date(p.t))}
      </div>
      <div className="row">
        <i className="swatch line" style={{ background: 'var(--series-puzzle)' }} />
        Rating <strong>{p.rating}</strong> ± {p.rd}
      </div>
    </div>
  );
}

function selectionLabel(weight: number): string {
  if (weight >= 1.2) return '↑ öfter';
  if (weight <= 0.8) return '↓ seltener';
  return 'normal';
}

function SolveBar({ t }: { t: ThemeStat }) {
  const failed = t.attempts - t.solved;
  return (
    <div className="rate-bar" title={`${t.solved} gelöst, ${failed} nicht gelöst`}>
      {t.solved > 0 && <div style={{ width: `${(t.solved / t.attempts) * 100}%`, background: WDL_COLORS.win }} />}
      {failed > 0 && <div style={{ width: `${(failed / t.attempts) * 100}%`, background: WDL_COLORS.loss }} />}
    </div>
  );
}

export function PuzzleStats({ profile }: { profile: PuzzleProfileResponse }) {
  const [showAll, setShowAll] = useState(false);
  const points: Point[] = profile.history.map((h, i) => ({ n: i + 1, ...h }));
  const themes = showAll ? profile.themes : profile.themes.slice(0, 12);
  const ratings = points.map((p) => p.rating);
  const lo = Math.floor((Math.min(...ratings) - 10) / 50) * 50;
  const hi = Math.ceil((Math.max(...ratings) + 10) / 50) * 50;

  return (
    <div className="grid" style={{ alignItems: 'start' }}>
      <section className="card">
        <h3>Dein Puzzle-Rating</h3>
        {points.length < 2 ? (
          <p className="muted">Der Verlauf erscheint nach ein paar gewerteten Puzzles.</p>
        ) : (
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={points} margin={{ top: 8, right: 16, bottom: 16, left: 0 }}>
              <CartesianGrid stroke="var(--grid)" vertical={false} />
              <XAxis
                dataKey="n"
                type="number"
                domain={[1, points.length]}
                allowDecimals={false}
                stroke="var(--muted)"
                tick={{ fill: 'var(--muted)', fontSize: 12 }}
                tickLine={false}
                label={{ value: 'Puzzle Nr.', position: 'insideBottomRight', offset: -12, fill: 'var(--muted)', fontSize: 11 }}
              />
              <YAxis
                domain={[lo, hi]}
                allowDecimals={false}
                width={48}
                stroke="var(--muted)"
                tick={{ fill: 'var(--muted)', fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={HistoryTooltip} cursor={{ stroke: 'var(--muted)', strokeDasharray: '3 3' }} />
              <Line
                dataKey="rating"
                type="linear"
                stroke="var(--series-puzzle)"
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 5, stroke: 'var(--card)', strokeWidth: 2 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        )}
        <p className="muted" style={{ marginTop: 8 }}>
          Glicko-2, Start {profile.rating.seededFrom === 'lichess' ? 'bei deinem Lichess-Puzzle-Rating' : 'bei 1500'}. Nur neue
          Puzzles zählen, Wiederholungen nicht.
        </p>
      </section>

      <section className="card">
        <h3>Themen</h3>
        {themes.length === 0 ? (
          <p className="muted">Noch keine gewerteten Puzzles.</p>
        ) : (
          <>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Thema</th>
                  <th className="num">Versuche</th>
                  <th>Gelöst</th>
                  <th className="num">Quote</th>
                  <th title="Wie oft das Thema bei der automatischen Auswahl vorkommt">Auswahl</th>
                </tr>
              </thead>
              <tbody>
                {themes.map((t) => (
                  <tr key={t.theme}>
                    <td>{themeLabel(t.theme)}</td>
                    <td className="num">{num(t.attempts)}</td>
                    <td className="wdl-cell">
                      <SolveBar t={t} />
                    </td>
                    <td className="num">{pct(t.solved / t.attempts)}</td>
                    <td>{selectionLabel(t.weight)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {profile.themes.length > 12 && (
              <button className="button secondary" style={{ marginTop: 8 }} onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Weniger anzeigen' : `Alle ${profile.themes.length} Themen anzeigen`}
              </button>
            )}
            <p className="muted" style={{ marginTop: 8 }}>
              Gesamtquote {pct(profile.overallSolveRate ?? 0)}. Themen, die unter deiner Gesamtquote liegen, kommen bei der
              automatischen Auswahl öfter dran.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
