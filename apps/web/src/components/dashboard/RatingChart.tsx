/**
 * Rating-Verlauf: ein Diagramm je Plattform (kleine Vielfache), darin eine
 * Linie je Zeitkontrolle. Darunter eine Tabelle mit Start, aktuellem Wert
 * und Veränderung im gewählten Zeitraum (gleichzeitig die Tabellenansicht).
 */
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent';
import { TIME_CLASS_LABELS, type Platform, type RatingSeries } from '@schach/shared';
import { PLATFORM_LABELS, TIME_CLASS_COLORS, dayFormat, monthYearFormat } from './format';

type Row = { t: number } & Record<string, number>;

/** Ticks auf Monatsanfängen (UTC); bei langen Zeiträumen nur jeden 2./3./6./12. Monat. */
function monthTicks([from, to]: [number, number]): number[] {
  const start = new Date(from);
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth() + 1; // erster Monatsanfang NACH dem Start
  const all: number[] = [];
  for (let t = Date.UTC(y, m, 1); t <= to; t = Date.UTC(y, ++m, 1)) all.push(t);
  const step = [1, 2, 3, 6, 12].find((s) => all.length / s <= 7) ?? 24;
  return all.filter((t) => new Date(t).getUTCMonth() % step === 0 || step === 1);
}

const niceFloor = (v: number) => Math.floor((v - 10) / 50) * 50;
const niceCeil = (v: number) => Math.ceil((v + 10) / 50) * 50;

function mergeSeries(series: RatingSeries[]): Row[] {
  const rows = new Map<number, Row>();
  for (const s of series) {
    for (const p of s.points) {
      let row = rows.get(p.t);
      if (!row) rows.set(p.t, (row = { t: p.t } as Row));
      row[s.timeClass] = p.rating;
    }
  }
  return [...rows.values()].sort((a, b) => a.t - b.t);
}

function ChartTooltip({ active, payload, label }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <div>{dayFormat.format(new Date(Number(label)))}</div>
      {payload.map((p) => (
        <div className="row" key={String(p.dataKey)}>
          <i className="swatch line" style={{ background: p.color }} />
          {TIME_CLASS_LABELS[p.dataKey as keyof typeof TIME_CLASS_LABELS]}: <strong>{p.value}</strong>
        </div>
      ))}
    </div>
  );
}

function PlatformChart({ platform, series, domain }: { platform: Platform; series: RatingSeries[]; domain: [number, number] }) {
  const rows = mergeSeries(series);
  return (
    <div>
      <div className="chart-title">{PLATFORM_LABELS[platform]}</div>
      {series.length > 1 && (
        <div className="legend">
          {series.map((s) => (
            <span key={s.timeClass}>
              <i className="swatch line" style={{ background: TIME_CLASS_COLORS[s.timeClass] }} />
              {TIME_CLASS_LABELS[s.timeClass]}
            </span>
          ))}
        </div>
      )}
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={domain}
            ticks={monthTicks(domain)}
            interval={0}
            tickFormatter={(t: number) => monthYearFormat.format(new Date(t))}
            stroke="var(--muted)"
            tick={{ fill: 'var(--muted)', fontSize: 12 }}
            tickLine={false}
          />
          <YAxis
            // Runde Achsenwerte: auf volle 50er bzw. 100er erweitern.
            domain={[(min: number) => niceFloor(min), (max: number) => niceCeil(max)]}
            allowDecimals={false}
            width={48}
            stroke="var(--muted)"
            tick={{ fill: 'var(--muted)', fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(v: number) => String(Math.round(v))}
          />
          <Tooltip content={ChartTooltip} cursor={{ stroke: 'var(--muted)', strokeDasharray: '3 3' }} />
          {series.map((s) => (
            <Line
              key={s.timeClass}
              dataKey={s.timeClass}
              name={TIME_CLASS_LABELS[s.timeClass]}
              // Linear statt geglättet: eine Kurve würde Werte zwischen den Punkten erfinden.
              type="linear"
              stroke={TIME_CLASS_COLORS[s.timeClass]}
              strokeWidth={2}
              dot={s.points.length === 1 ? { r: 4 } : false}
              activeDot={{ r: 5, stroke: 'var(--card)', strokeWidth: 2 }}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function SummaryTable({ series }: { series: RatingSeries[] }) {
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead>
          <tr>
            <th>Plattform</th>
            <th>Zeitkontrolle</th>
            <th className="num">Start</th>
            <th className="num">Aktuell</th>
            <th className="num">Veränderung</th>
            <th className="num">Tief / Hoch</th>
          </tr>
        </thead>
        <tbody>
          {series.map((s) => {
            const first = s.points[0]!.rating;
            const last = s.points.at(-1)!.rating;
            const ratings = s.points.map((p) => p.rating);
            const delta = last - first;
            return (
              <tr key={`${s.platform}-${s.timeClass}`}>
                <td>{PLATFORM_LABELS[s.platform]}</td>
                <td>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <i className="swatch line" style={{ background: TIME_CLASS_COLORS[s.timeClass] }} />
                    {TIME_CLASS_LABELS[s.timeClass]}
                  </span>
                </td>
                <td className="num">{first}</td>
                <td className="num rating">{last}</td>
                <td className={`num ${delta > 0 ? 'delta-up' : delta < 0 ? 'delta-down' : ''}`}>
                  {delta > 0 ? `+${delta}` : delta}
                </td>
                <td className="num">
                  {Math.min(...ratings)} / {Math.max(...ratings)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function RatingCard({ series }: { series: RatingSeries[] }) {
  const withPoints = series.filter((s) => s.points.length > 0);
  if (withPoints.length === 0) {
    return (
      <section className="card">
        <h3>Rating-Verlauf</h3>
        <p className="muted">Keine Rating-Daten für diese Auswahl.</p>
      </section>
    );
  }
  // Gemeinsame Zeitachse, damit beide Plattformen vergleichbar sind.
  const all = withPoints.flatMap((s) => s.points.map((p) => p.t));
  const domain: [number, number] = [Math.min(...all), Math.max(...all)];
  const platforms = (['chesscom', 'lichess'] as const).filter((p) => withPoints.some((s) => s.platform === p));
  return (
    <section className="card">
      <h3>Rating-Verlauf</h3>
      <div className="grid">
        {platforms.map((p) => (
          <PlatformChart key={p} platform={p} series={withPoints.filter((s) => s.platform === p)} domain={domain} />
        ))}
      </div>
      <SummaryTable series={withPoints} />
    </section>
  );
}
