/**
 * Startseite (Phase 1): zeigt die verbundenen Accounts mit ihren aktuellen
 * Ratings und bietet einen Button zum Synchronisieren.
 */
import { useCallback, useEffect, useState } from 'react';
import type { AccountsResponse, SyncResult } from '@schach/shared';
import { fetchAccounts, triggerSync } from './api';
import { AccountCard } from './components/AccountCard';

export function App() {
  const [data, setData] = useState<AccountsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncResults, setSyncResults] = useState<SyncResult[] | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await fetchAccounts());
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSync() {
    setSyncing(true);
    setSyncResults(null);
    try {
      const res = await triggerSync();
      setSyncResults(res.results);
      await load();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
    }
  }

  const chesscom = data?.accounts.find((a) => a.platform === 'chesscom');
  const lichess = data?.accounts.find((a) => a.platform === 'lichess');

  return (
    <main className="container">
      <header className="header">
        <h1>♞ Schach-App</h1>
        <button className="button" onClick={handleSync} disabled={syncing}>
          {syncing ? 'Synchronisiere …' : 'Jetzt synchronisieren'}
        </button>
      </header>

      {loadError && (
        <p className="message error">
          {loadError}. Läuft das Backend? (<code>npm run dev</code>)
        </p>
      )}

      {syncResults && (
        <ul className="sync-results">
          {syncResults.map((r) => (
            <li key={r.platform} className={!r.ok ? 'message error' : r.warnings?.length ? 'message warn' : 'message ok'}>
              {r.platform === 'chesscom' ? 'Chess.com' : 'Lichess'}:{' '}
              {r.ok ? `aktualisiert (${r.newRatingPoints ?? 0} neue Rating-Datenpunkte)` : r.error}
              {r.warnings?.map((w) => (
                <div key={w} className="warning">
                  ⚠ {w}
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}

      {data && data.accounts.length === 0 && !syncing && (
        <p className="message">
          Noch keine Daten. Trage deine Benutzernamen in die <code>.env</code> ein und klicke auf „Jetzt synchronisieren“.
        </p>
      )}

      <div className="grid">
        {chesscom && <AccountCard account={chesscom} title="Chess.com" />}
        {lichess && <AccountCard account={lichess} title="Lichess" />}
      </div>

      {data && !data.lichessTokenConfigured && (
        <p className="hint">
          Hinweis: Kein Lichess-Token hinterlegt. Ohne Token liefert Lichess den Rating-Verlauf teils leer, und das Puzzle-Dashboard braucht es.
        </p>
      )}
    </main>
  );
}
