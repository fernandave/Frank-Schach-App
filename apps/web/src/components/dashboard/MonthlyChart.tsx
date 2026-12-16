/** Partien pro Monat, gestapelt nach Sieg/Remis/Niederlage. */
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent';
import type { MonthStat } from '@schach/shared';
import { WDL_COLORS, WDL_LABELS, monthLabel, num, pct } from './format';
import { WdlLegend } from './WdlBar';

function MonthTooltip({ active, payload }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  const m = payload[0]!.payload as MonthStat;
  const n = m.win + m.draw + m.loss;
  return (
    <div className="chart-tooltip">
      <div>
        <strong>{monthLabel(m.month, 'long')}</strong> · {num(n)} Partien · Quote {pct(n ? (m.win + m.draw / 2) / n : 0)}
      </div>
      {(['win', 'draw', 'loss'] as const).map((k) => (
        <div className="row" key={k}>
          <i className="swatch" style={{ background: WDL_COLORS[k] }} />
          {WDL_LABELS[k]}: {num(m[k])}
        </div>
      ))}
    </div>
  );
}

export function MonthlyCard({ months }: { months: MonthStat[] }) {
  return (
    <section className="card">
      <h3>Partien pro Monat</h3>
      {months.length === 0 ? (
        <p className="muted">Keine Partien für diese Auswahl.</p>
      ) : (
        <>
          <WdlLegend />
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={months} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap={2}>
              <CartesianGrid stroke="var(--grid)" vertical={false} />
              <XAxis
                dataKey="month"
                tickFormatter={(m: string) => monthLabel(m)}
                stroke="var(--muted)"
                tick={{ fill: 'var(--muted)', fontSize: 12 }}
                tickLine={false}
                minTickGap={16}
              />
              <YAxis
                allowDecimals={false}
                width={40}
                stroke="var(--muted)"
                tick={{ fill: 'var(--muted)', fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={MonthTooltip} cursor={{ fill: 'var(--grid)', opacity: 0.6 }} />
              {(['win', 'draw', 'loss'] as const).map((k, i) => (
                <Bar
                  key={k}
                  dataKey={k}
                  stackId="wdl"
                  fill={WDL_COLORS[k]}
                  stroke="var(--card)"
                  strokeWidth={1}
                  radius={i === 2 ? [4, 4, 0, 0] : 0}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </>
      )}
    </section>
  );
}
