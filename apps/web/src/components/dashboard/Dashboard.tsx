/**
 * Dashboard (Phase 2): Filterleiste und alle Auswertungen.
 * Lädt bei jeder Filteränderung GET /api/dashboard neu.
 */
import { useEffect, useState } from 'react';
import { TIME_CLASS_LABELS, type DashboardQuery, type DashboardResponse, type Platform, type TimeClass } from '@schach/shared';
import { fetchDashboard } from '../../api';
import { RatingCard } from './RatingChart';
import { ResultsCard } from './ResultsCard';
import { MonthlyCard } from './MonthlyChart';
import { OpeningsCard } from './OpeningsCard';
import { RecentGames } from './RecentGames';
import { num, pct } from './format';

const PERIODS: Array<{ days: number | undefined; label: string }> = [
  { days: 30, label: 'Letzte 30 Tage' },
  { days: 90, label: 'Letzte 3 Monate' },
  { days: 365, label: 'Letztes Jahr' },
  { days: undefined, label: 'Gesamter Zeitraum' },
];

interface Props {
  /** Ändert sich nach jedem Sync, damit das Dashboard neu lädt. */
  reloadKey: number;
}

export function Dashboard({ reloadKey }: Props) {
  const [query, setQuery] = useState<DashboardQuery>({ platform: 'all', timeClass: 'all', days: 365, ratedOnly: true });
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchDashboard(query)
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setError(null);
      })
      .catch((err: unknown) => !cancelled && setError(err instanceof Error ? err.message : String(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [query, reloadKey]);

  const update = (patch: Partial<DashboardQuery>) => setQuery((q) => ({ ...q, ...patch }));
  // Gewählte Zeitkontrolle bleibt in der Liste, auch wenn es auf der neuen Plattform keine Daten gibt.
  const timeClasses = data?.availableTimeClasses ?? [];
  const tcOptions =
    query.timeClass && query.timeClass !== 'all' && !timeClasses.includes(query.timeClass)
      ? [...timeClasses, query.timeClass]
      : timeClasses;

  return (
    <div style={{ opacity: loading && data ? 0.6 : 1, transition: 'opacity 0.15s' }}>
      <div className="filters">
        <label>
          Plattform
          <select value={query.platform} onChange={(e) => update({ platform: e.target.value as Platform | 'all' })}>
            <option value="all">Beide</option>
            <option value="chesscom">Chess.com</option>
            <option value="lichess">Lichess</option>
          </select>
        </label>
        <label>
          Zeitkontrolle
          <select value={query.timeClass} onChange={(e) => update({ timeClass: e.target.value as TimeClass | 'all' })}>
            <option value="all">Alle</option>
            {tcOptions.map((tc) => (
              <option key={tc} value={tc}>
                {TIME_CLASS_LABELS[tc]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Zeitraum
          <select
            value={query.days ?? ''}
            onChange={(e) => update({ days: e.target.value ? Number(e.target.value) : undefined })}
          >
            {PERIODS.map((p) => (
              <option key={p.label} value={p.days ?? ''}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input type="checkbox" checked={!!query.ratedOnly} onChange={(e) => update({ ratedOnly: e.target.checked })} />
          Nur gewertete Partien
        </label>
      </div>

      {error && <p className="message error">{error}</p>}
      {!data && !error && <p className="muted">Lade Dashboard …</p>}

      {data && (
        <div className="stack">
          <div className="tiles">
            <div className="tile">
              <div className="label">Partien</div>
              <div className="value">{num(data.totals.games)}</div>
              <div className="sub">
                {num(data.totals.win)} S · {num(data.totals.draw)} R · {num(data.totals.loss)} N
              </div>
            </div>
            <div className="tile">
              <div className="label">Punkte-Quote</div>
              <div className="value">{pct(data.totals.score)}</div>
              <div className="sub">Sieg = 1, Remis = ½</div>
            </div>
            <div className="tile">
              <div className="label">♔ Mit Weiß</div>
              <div className="value">{pct(data.byColor.white.score)}</div>
              <div className="sub">{num(data.byColor.white.games)} Partien</div>
            </div>
            <div className="tile">
              <div className="label">♚ Mit Schwarz</div>
              <div className="value">{pct(data.byColor.black.score)}</div>
              <div className="sub">{num(data.byColor.black.games)} Partien</div>
            </div>
          </div>

          <RatingCard series={data.ratingHistory} />
          <div className="grid" style={{ alignItems: 'start' }}>
            <ResultsCard data={data} />
            <MonthlyCard months={data.months} />
          </div>
          <OpeningsCard openings={data.openings} />
          <RecentGames games={data.recentGames} />
        </div>
      )}
    </div>
  );
}
