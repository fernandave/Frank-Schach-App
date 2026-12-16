/**
 * Gestapelter 100-%-Balken für Sieg/Remis/Niederlage (reines HTML/CSS).
 * Die genauen Zahlen stehen immer zusätzlich als Text daneben bzw. im Tooltip.
 */
import type { WdlCount } from '@schach/shared';
import { WDL_COLORS, WDL_LABELS, num, pct } from './format';

export function wdlTitle(c: WdlCount): string {
  const n = c.win + c.draw + c.loss;
  return (['win', 'draw', 'loss'] as const)
    .map((k) => `${WDL_LABELS[k]}: ${num(c[k])} (${pct(n ? c[k] / n : 0)})`)
    .join(' · ');
}

export function WdlBar({ counts }: { counts: WdlCount }) {
  const n = counts.win + counts.draw + counts.loss;
  if (n === 0) return <div className="wdl" />;
  return (
    <div className="wdl" title={wdlTitle(counts)} role="img" aria-label={wdlTitle(counts)}>
      {(['win', 'draw', 'loss'] as const)
        .filter((k) => counts[k] > 0)
        .map((k) => (
          <div key={k} style={{ width: `${(counts[k] / n) * 100}%`, background: WDL_COLORS[k] }} />
        ))}
    </div>
  );
}

export function WdlLegend() {
  return (
    <div className="legend">
      {(['win', 'draw', 'loss'] as const).map((k) => (
        <span key={k}>
          <i className="swatch" style={{ background: WDL_COLORS[k] }} />
          {WDL_LABELS[k]}
        </span>
      ))}
    </div>
  );
}
