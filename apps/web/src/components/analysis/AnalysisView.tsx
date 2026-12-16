/**
 * Reiter "Analyse": Stockfish-Analyse eigener Partien starten und auswerten.
 * - Steuerung: wie viele (neueste, noch nicht analysierte) Partien, welche Zeitkontrollen
 * - Kennzahlen: Genauigkeit, Fehler pro Partie, nach Spielphase und Zeitkontrolle, Verlauf
 * - Liste der analysierten Partien → Partieansicht
 */
import { useCallback, useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { TIME_CLASS_LABELS, type AnalysisSummaryResponse, type TimeClass } from '@schach/shared';
import { cancelAnalysis, fetchAnalysisStatus, fetchAnalysisSummary, startAnalysis } from '../../api';
import { RESULT_LABELS, TIME_CLASS_COLORS, WDL_COLORS, dateTimeFormat, monthLabel, num } from '../dashboard/format';
import { GameView } from './GameView';
import { CLASS_COLORS, CLASS_GLYPHS, CLASS_LABELS_PLURAL, CLASS_ORDER, PHASE_LABELS, accuracyText, perGameText } from './labels';

const LIMIT_OPTIONS = [10, 25, 50, 100, 250, 1000];
/** Grobe Schätzung für den Hinweis: Sekunden pro Partie und Engine */
const SECONDS_PER_GAME = 18;
const DEFAULT_EXCLUDED: TimeClass[] = ['bullet', 'ultraBullet'];

function duration(seconds: number): string {
  if (seconds < 90) return `${Math.max(1, Math.round(seconds / 10) * 10)} Sekunden`;
  if (seconds < 90 * 60) return `${Math.round(seconds / 60)} Minuten`;
  return `${(seconds / 3600).toLocaleString('de-DE', { maximumFractionDigits: 1 })} Stunden`;
}

export function AnalysisView({
  openGame,
  onOpenGame,
  onPractice,
}: {
  openGame: { id: string; ply?: number } | null;
  onOpenGame: (game: { id: string; ply?: number } | null) => void;
  onPractice: () => void;
}) {
  const [data, setData] = useState<AnalysisSummaryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState(25);
  const [selected, setSelected] = useState<Set<TimeClass> | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await fetchAnalysisSummary();
      setData(d);
      setError(null);
      // Vorauswahl einmalig: alle vorhandenen Zeitkontrollen außer Bullet
      setSelected((s) => s ?? new Set(d.coverage.map((c) => c.timeClass).filter((tc) => !DEFAULT_EXCLUDED.includes(tc))));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Während eine Analyse läuft: Status alle 2 s, Kennzahlen bei jeder fertigen Partie neu laden.
  const running = data?.status.running ?? false;
  const done = data?.status.done ?? 0;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(async () => {
      try {
        const status = await fetchAnalysisStatus();
        if (!status.running || status.done !== done) void load();
        else setData((d) => (d ? { ...d, status } : d));
      } catch {
        /* nächster Versuch */
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [running, done, load]);

  if (openGame) return <GameView gameId={openGame.id} initialPly={openGame.ply} onBack={() => onOpenGame(null)} />;
  if (error && !data) return <p className="message error">{error}</p>;
  if (!data) return <p className="muted">Lade Analyse …</p>;

  const { status, coverage, totals } = data;
  const sel = selected ?? new Set<TimeClass>();
  const pending = coverage.filter((c) => sel.has(c.timeClass)).reduce((a, c) => a + c.total - c.analyzed, 0);
  const planned = Math.min(limit, pending);
  const workers = Math.max(1, status.workers);

  async function start() {
    try {
      setData((d) => (d ? { ...d, status: { ...d.status, running: true } } : d));
      const status = await startAnalysis({ limit, timeClasses: [...sel] });
      setData((d) => (d ? { ...d, status } : d));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      void load();
    }
  }

  const toggle = (tc: TimeClass) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(tc)) next.delete(tc);
      else next.add(tc);
      return next;
    });

  const phaseData = data.phases.map((p) => ({
    name: PHASE_LABELS[p.phase],
    ...Object.fromEntries(CLASS_ORDER.map((c) => [c, p.moves ? (p[c] / p.moves) * 100 : 0])),
  }));

  return (
    <div className="stack">
      <section className="card">
        <h3>Stockfish-Analyse</h3>
        {status.running ? (
          <>
            <p style={{ marginTop: 0 }}>
              Analysiere {num(status.done + status.failed)} von {num(status.total)} Partien
              {status.current.length > 0 && (
                <span className="muted">
                  {' '}
                  (gerade: {status.current.map((c) => `gegen ${c.opponent}, ${dateTimeFormat.format(new Date(c.playedAt))}`).join('; ')})
                </span>
              )}
            </p>
            <progress className="progress" max={Math.max(1, status.total)} value={status.done + status.failed} />
            <p className="muted">
              Noch etwa {duration(((status.total - status.done - status.failed) * SECONDS_PER_GAME) / workers)}. Fertige Partien werden
              sofort gespeichert; du kannst die Seite verlassen oder abbrechen.
            </p>
            <button className="button secondary" onClick={() => void cancelAnalysis().then(() => load())}>
              Abbrechen
            </button>
          </>
        ) : (
          <>
            <div className="filters" style={{ marginBottom: 8 }}>
              <label>
                Neueste
                <select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
                  {LIMIT_OPTIONS.map((n) => (
                    <option key={n} value={n}>
                      {num(n)}
                    </option>
                  ))}
                </select>
                noch nicht analysierte Partien
              </label>
              <button className="button" onClick={() => void start()} disabled={planned === 0}>
                Analyse starten
              </button>
            </div>
            <fieldset className="checks">
              <legend className="muted">Zeitkontrollen (analysiert / gesamt)</legend>
              {coverage.map((c) => (
                <label key={c.timeClass}>
                  <input type="checkbox" checked={sel.has(c.timeClass)} onChange={() => toggle(c.timeClass)} />
                  <i className="swatch" style={{ background: TIME_CLASS_COLORS[c.timeClass] }} />
                  {TIME_CLASS_LABELS[c.timeClass]} ({num(c.analyzed)} / {num(c.total)})
                </label>
              ))}
            </fieldset>
            <p className="muted">
              {planned === 0
                ? 'Für diese Auswahl ist alles analysiert.'
                : `${num(planned)} Partien, Dauer etwa ${duration((planned * SECONDS_PER_GAME) / workers)} mit ${workers} Engine${workers > 1 ? 's' : ''} (${status.engine}). Läuft im Hintergrund.`}
            </p>
            {status.finishedAt && status.total > 0 && (
              <p className={`message ${status.failed ? 'warn' : 'ok'}`}>
                {status.cancelled ? 'Abgebrochen' : 'Fertig'}: {num(status.done)} Partien analysiert
                {status.failed ? `, ${num(status.failed)} fehlgeschlagen (${status.lastError})` : ''}.
              </p>
            )}
          </>
        )}
        {error && <p className="message error">{error}</p>}
      </section>

      {totals.games === 0 ? (
        <p className="muted">Noch keine analysierten Partien.</p>
      ) : (
        <>
          <div className="tiles">
            <div className="tile">
              <div className="label">Analysierte Partien</div>
              <div className="value">{num(totals.games)}</div>
            </div>
            <div className="tile">
              <div className="label">Deine Genauigkeit</div>
              <div className="value">{accuracyText(totals.accuracy)}</div>
              <div className="sub">Mittel über alle analysierten Partien</div>
            </div>
            <div className="tile">
              <div className="label">Pro Partie</div>
              <div className="value">
                {perGameText(totals.perGame.blunder)} <span className="unit">Patzer</span>
              </div>
              <div className="sub">
                {perGameText(totals.perGame.mistake)} Fehler · {perGameText(totals.perGame.inaccuracy)} Ungenauigkeiten
              </div>
            </div>
            <div className="tile">
              <div className="label">Aufgaben aus deinen Fehlern</div>
              <div className="value">{num(data.tasks.fresh + data.tasks.due)}</div>
              <div className="sub">
                offen · {num(data.tasks.learned)} gelernt ·{' '}
                <button className="link-button" onClick={onPractice} disabled={data.tasks.total === 0}>
                  Jetzt üben →
                </button>
              </div>
            </div>
          </div>

          <div className="grid" style={{ alignItems: 'start' }}>
            <section className="card">
              <h3>Fehler nach Spielphase</h3>
              <p className="muted" style={{ marginTop: 0 }}>
                Pro 100 eigene Züge
              </p>
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={phaseData} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="var(--grid)" horizontal={false} />
                  <XAxis type="number" stroke="var(--muted)" tick={{ fill: 'var(--muted)', fontSize: 12 }} tickLine={false} />
                  <YAxis type="category" dataKey="name" width={92} stroke="var(--muted)" tick={{ fill: 'var(--text)', fontSize: 13 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(v, name) => [perGameText(Number(v)), CLASS_LABELS_PLURAL[name as keyof typeof CLASS_LABELS_PLURAL]]}
                    contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', color: 'var(--text)' }}
                    cursor={{ fill: 'var(--grid)' }}
                  />
                  <Legend
                    itemSorter={(item) => CLASS_ORDER.indexOf(item.dataKey as (typeof CLASS_ORDER)[number])}
                    formatter={(name: string) => (
                      <span style={{ color: 'var(--text)' }}>{CLASS_LABELS_PLURAL[name as keyof typeof CLASS_LABELS_PLURAL]}</span>
                    )}
                  />
                  {CLASS_ORDER.map((c) => (
                    <Bar key={c} dataKey={c} stackId="a" fill={CLASS_COLORS[c]} isAnimationActive={false} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>Phase</th>
                    <th className="num">Züge</th>
                    <th className="num">Genauigkeit</th>
                    {CLASS_ORDER.map((c) => (
                      <th key={c} className="num" title={CLASS_LABELS_PLURAL[c]}>
                        {CLASS_GLYPHS[c]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.phases.map((p) => (
                    <tr key={p.phase}>
                      <td>{PHASE_LABELS[p.phase]}</td>
                      <td className="num">{num(p.moves)}</td>
                      <td className="num">{accuracyText(p.accuracy)}</td>
                      {CLASS_ORDER.map((c) => (
                        <td key={c} className="num">
                          {num(p[c])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="card">
              <h3>Genauigkeit im Verlauf</h3>
              {data.accuracyByMonth.length < 2 ? (
                <p className="muted">Der Verlauf erscheint, sobald Partien aus mindestens zwei Monaten analysiert sind.</p>
              ) : (
                <ResponsiveContainer width="100%" height={180}>
                  <LineChart data={data.accuracyByMonth} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke="var(--grid)" vertical={false} />
                    <XAxis dataKey="month" tickFormatter={(m: string) => monthLabel(m)} stroke="var(--muted)" tick={{ fill: 'var(--muted)', fontSize: 12 }} tickLine={false} />
                    <YAxis domain={['dataMin - 5', 'dataMax + 5']} allowDecimals={false} tickFormatter={(v: number) => `${Math.round(v)} %`} width={48} stroke="var(--muted)" tick={{ fill: 'var(--muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                    <Tooltip
                      labelFormatter={(m) => monthLabel(String(m), 'long')}
                      formatter={(v, _n, item) => [`${accuracyText(Number(v))} (${num((item.payload as { games: number }).games)} Partien)`, 'Genauigkeit']}
                      contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', color: 'var(--text)' }}
                    />
                    <Line dataKey="accuracy" stroke="var(--accent)" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              )}
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>Zeitkontrolle</th>
                    <th className="num">Partien</th>
                    <th className="num">Genauigkeit</th>
                    <th className="num" title="Patzer pro Partie">
                      ?? / Partie
                    </th>
                    <th className="num" title="Fehler pro Partie">
                      ? / Partie
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.byTimeClass.map((t) => (
                    <tr key={t.timeClass}>
                      <td>
                        <i className="swatch" style={{ background: TIME_CLASS_COLORS[t.timeClass] }} /> {TIME_CLASS_LABELS[t.timeClass]}
                      </td>
                      <td className="num">{num(t.games)}</td>
                      <td className="num">{accuracyText(t.accuracy)}</td>
                      <td className="num">{perGameText(t.perGame.blunder)}</td>
                      <td className="num">{perGameText(t.perGame.mistake)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>

          <section className="card">
            <h3>Analysierte Partien</h3>
            <p className="muted" style={{ marginTop: 0 }}>
              Die {num(data.games.length)} neuesten. Klicken öffnet die Partie mit Bewertungskurve.
            </p>
            <div className="table-scroll">
              <table className="data-table clickable">
                <thead>
                  <tr>
                    <th>Datum</th>
                    <th>Zeit</th>
                    <th>Ergebnis</th>
                    <th>Gegner</th>
                    <th className="num">Deine Genauigkeit</th>
                    <th className="num">Gegner</th>
                    {CLASS_ORDER.map((c) => (
                      <th key={c} className="num" title={CLASS_LABELS_PLURAL[c]}>
                        {CLASS_GLYPHS[c]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.games.map((g) => (
                    <tr key={g.id} onClick={() => onOpenGame({ id: g.id })} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpenGame({ id: g.id })}>
                      <td>{dateTimeFormat.format(new Date(g.playedAt))}</td>
                      <td>{TIME_CLASS_LABELS[g.timeClass]}</td>
                      <td style={{ color: WDL_COLORS[g.result], fontWeight: 600 }}>
                        {RESULT_LABELS[g.result]} {g.color === 'white' ? '♔' : '♚'}
                      </td>
                      <td>
                        {g.opponent}
                        {g.opponentRating ? <span className="muted"> ({g.opponentRating})</span> : null}
                      </td>
                      <td className="num">{accuracyText(g.accuracy)}</td>
                      <td className="num muted">{accuracyText(g.opponentAccuracy)}</td>
                      {CLASS_ORDER.map((c) => (
                        <td key={c} className="num" style={g.counts[c] ? { color: CLASS_COLORS[c], fontWeight: 600 } : undefined}>
                          {g.counts[c]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
