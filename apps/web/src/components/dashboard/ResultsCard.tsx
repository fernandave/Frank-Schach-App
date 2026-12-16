/** Bilanz gesamt und nach Farbe (Weiß vs. Schwarz). */
import type { DashboardResponse } from '@schach/shared';
import { WdlBar, WdlLegend } from './WdlBar';
import { num, pct } from './format';

export function ResultsCard({ data }: { data: DashboardResponse }) {
  const rows = [
    { label: 'Gesamt', c: data.totals },
    { label: '♔ Weiß', c: data.byColor.white },
    { label: '♚ Schwarz', c: data.byColor.black },
  ];
  return (
    <section className="card">
      <h3>Siege, Remis, Niederlagen</h3>
      <WdlLegend />
      <div className="wdl-rows">
        {rows.map(({ label, c }) => (
          <div key={label} style={{ display: 'contents' }}>
            <span>{label}</span>
            <WdlBar counts={c} />
            <span className="nums">
              {num(c.win)} / {num(c.draw)} / {num(c.loss)} · Quote {pct(c.score)}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
