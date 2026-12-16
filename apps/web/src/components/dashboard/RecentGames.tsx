/** Die letzten Partien der aktuellen Auswahl. */
import { TIME_CLASS_LABELS, type GameSummary } from '@schach/shared';
import { PLATFORM_LABELS, RESULT_LABELS, WDL_COLORS, dateTimeFormat } from './format';

export function RecentGames({ games }: { games: GameSummary[] }) {
  return (
    <section className="card">
      <h3>Letzte Partien</h3>
      {games.length === 0 ? (
        <p className="muted">Keine Partien für diese Auswahl.</p>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Datum</th>
                <th>Plattform</th>
                <th>Zeit</th>
                <th>Farbe</th>
                <th>Ergebnis</th>
                <th>Gegner</th>
                <th className="num">Rating</th>
                <th>Eröffnung</th>
              </tr>
            </thead>
            <tbody>
              {games.map((g) => (
                <tr key={g.id}>
                  <td>
                    {g.url ? (
                      <a href={g.url} target="_blank" rel="noreferrer" className="username">
                        {dateTimeFormat.format(new Date(g.playedAt))}
                      </a>
                    ) : (
                      dateTimeFormat.format(new Date(g.playedAt))
                    )}
                  </td>
                  <td>{PLATFORM_LABELS[g.platform]}</td>
                  <td>
                    {TIME_CLASS_LABELS[g.timeClass]}
                    {!g.rated && <span className="eco">ungewertet</span>}
                  </td>
                  <td>{g.color === 'white' ? '♔ Weiß' : '♚ Schwarz'}</td>
                  <td>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <i className="swatch" style={{ background: WDL_COLORS[g.result] }} />
                      {RESULT_LABELS[g.result]}
                    </span>
                  </td>
                  <td>
                    {g.opponent}
                    {g.opponentRating != null && <span className="eco">({g.opponentRating})</span>}
                  </td>
                  <td className="num">{g.myRating ?? '–'}</td>
                  <td>{g.openingName ?? '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
