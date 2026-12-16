/** Häufigste Eröffnungen, getrennt nach eigener Farbe, mit Bilanz und Punkte-Quote. */
import { useState } from 'react';
import type { OpeningStat, PieceColor } from '@schach/shared';
import { WdlBar, WdlLegend } from './WdlBar';
import { num, pct } from './format';

const LIMITS = [10, 25, 100] as const;

function OpeningsTable({ title, rows }: { title: string; rows: OpeningStat[] }) {
  return (
    <div>
      <div className="chart-title">{title}</div>
      {rows.length === 0 ? (
        <p className="muted">Keine Partien.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Eröffnung</th>
              <th className="num">Partien</th>
              <th>S / R / N</th>
              <th className="num">Quote</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.name}>
                <td>
                  {o.name}
                  {o.eco && <span className="eco">{o.eco}</span>}
                </td>
                <td className="num">{num(o.games)}</td>
                <td className="wdl-cell" title={`${o.win} / ${o.draw} / ${o.loss}`}>
                  <WdlBar counts={o} />
                </td>
                <td className="num">{pct(o.score)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function OpeningsCard({ openings }: { openings: OpeningStat[] }) {
  const [limit, setLimit] = useState<number>(10);
  const byColor = (c: PieceColor) => openings.filter((o) => o.color === c).slice(0, limit);
  return (
    <section className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
        <h3>Eröffnungen</h3>
        <div className="filters" style={{ margin: 0 }}>
          <label>
            Anzeigen
            <select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
              {LIMITS.map((l) => (
                <option key={l} value={l}>
                  Top {l}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <WdlLegend />
      <div className="grid">
        <OpeningsTable title="♔ Mit Weiß" rows={byColor('white')} />
        <OpeningsTable title="♚ Mit Schwarz" rows={byColor('black')} />
      </div>
      <p className="muted" style={{ marginTop: 8 }}>
        Zusammengefasst nach Eröffnungsfamilie. Quote: Sieg = 1 Punkt, Remis = ½ Punkt.
      </p>
    </section>
  );
}
