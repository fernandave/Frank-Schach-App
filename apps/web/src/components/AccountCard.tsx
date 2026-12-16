/**
 * Karte für einen Account: Benutzername, letzter Sync und eine Tabelle
 * mit den aktuellen Ratings je Zeitkontrolle.
 */
import { TIME_CLASS_LABELS, TIME_CLASS_ORDER, type AccountSummary } from '@schach/shared';

interface Props {
  account: AccountSummary;
  title: string;
}

const dateFormat = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

export function AccountCard({ account, title }: Props) {
  const ratings = [...account.ratings].sort(
    (a, b) => TIME_CLASS_ORDER.indexOf(a.timeClass) - TIME_CLASS_ORDER.indexOf(b.timeClass),
  );

  return (
    <section className="card">
      <h2>
        {title}{' '}
        <a href={account.profileUrl} target="_blank" rel="noreferrer" className="username">
          {account.username}
        </a>
      </h2>
      <p className="muted">
        Zuletzt synchronisiert: {account.lastSyncedAt ? dateFormat.format(new Date(account.lastSyncedAt)) : 'nie'}
      </p>

      {ratings.length === 0 ? (
        <p className="muted">Keine Ratings vorhanden.</p>
      ) : (
        <table className="ratings">
          <thead>
            <tr>
              <th>Zeitkontrolle</th>
              <th className="num">Rating</th>
              <th className="num">Bestwert</th>
              <th className="num">Partien</th>
              <th className="num">S / R / N</th>
            </tr>
          </thead>
          <tbody>
            {ratings.map((r) => (
              <tr key={r.timeClass}>
                <td>{TIME_CLASS_LABELS[r.timeClass]}</td>
                <td className="num rating">
                  {r.rating}
                  {r.provisional && (
                    <span className="prov" title="Vorläufiges Rating (noch zu wenige Partien)">
                      ?
                    </span>
                  )}
                </td>
                <td className="num">{r.best ?? '–'}</td>
                <td className="num">{r.games ?? '–'}</td>
                <td className="num">{r.record ? `${r.record.win} / ${r.record.draw} / ${r.record.loss}` : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
