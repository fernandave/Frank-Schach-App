/**
 * Hauptseite mit zwei Reitern:
 * - Übersicht: verbundene Accounts mit aktuellen Ratings
 * - Dashboard: Verläufe, Bilanz, Farben, Eröffnungen (Phase 2)
 * - Puzzles: Taktiktraining mit Puzzles aus der Lichess-Datenbank (Phase 3/4)
 *   und Aufgaben aus eigenen Fehlern (Phase 5)
 * - Analyse: Stockfish-Analyse eigener Partien (Phase 5)
 * Der Sync-Button lädt Profile, Ratings und neue Partien.
 */
import { useCallback, useEffect, useState } from 'react';
import type { AccountsResponse, SyncResult } from '@schach/shared';
import { fetchAccounts, triggerSync } from './api';
import { AccountCard } from './components/AccountCard';
import { Dashboard } from './components/dashboard/Dashboard';
import { PuzzleTrainer, type TrainerMode } from './components/puzzles/PuzzleTrainer';
import { AnalysisView } from './components/analysis/AnalysisView';

type Tab = 'overview' | 'dashboard' | 'puzzles' | 'analysis';

export function App() {
  const [data, setData] = useState<AccountsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncResults, setSyncResults] = useState<SyncResult[] | null>(null);
  const [tab, setTab] = useState<Tab>('dashboard');
  const [reloadKey, setReloadKey] = useState(0);
  // Verknüpfungen zwischen den Reitern: Partie-Analyse öffnen bzw. eigene Fehler üben
  const [openGame, setOpenGame] = useState<{ id: string; ply?: number } | null>(null);
  const [trainer, setTrainer] = useState<{ mode: TrainerMode; key: number }>({ mode: 'auto', key: 0 });
  const showGame = useCallback((id: string, ply?: number) => {
    setOpenGame({ id, ply });
    setTab('analysis');
  }, []);
  const practiceMistakes = useCallback(() => {
    setTrainer((t) => ({ mode: 'mistakes', key: t.key + 1 }));
    setTab('puzzles');
  }, []);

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
      setReloadKey((k) => k + 1);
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
    <main className="container wide">
      <header className="header">
        <h1>♞ Schach-App</h1>
        <button className="button" onClick={handleSync} disabled={syncing}>
          {syncing ? 'Synchronisiere …' : 'Jetzt synchronisieren'}
        </button>
      </header>

      {syncing && (
        <p className="message">
          Beim ersten Mal werden alle Partien importiert. Das kann ein bis zwei Minuten dauern, danach geht es schnell.
        </p>
      )}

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
              {r.ok
                ? `aktualisiert (${r.newGames ?? 0} neue Partien, ${r.newRatingPoints ?? 0} neue Rating-Datenpunkte)`
                : r.error}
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

      <nav className="tabs" role="tablist">
        <button className="tab" role="tab" aria-selected={tab === 'dashboard'} onClick={() => setTab('dashboard')}>
          Dashboard
        </button>
        <button className="tab" role="tab" aria-selected={tab === 'puzzles'} onClick={() => setTab('puzzles')}>
          Puzzles
        </button>
        <button className="tab" role="tab" aria-selected={tab === 'analysis'} onClick={() => setTab('analysis')}>
          Analyse
        </button>
        <button className="tab" role="tab" aria-selected={tab === 'overview'} onClick={() => setTab('overview')}>
          Aktuelle Ratings
        </button>
      </nav>

      {tab === 'overview' && (
        <div className="grid">
          {chesscom && <AccountCard account={chesscom} title="Chess.com" />}
          {lichess && <AccountCard account={lichess} title="Lichess" />}
        </div>
      )}
      {tab === 'dashboard' && <Dashboard reloadKey={reloadKey} />}
      {tab === 'puzzles' && <PuzzleTrainer key={trainer.key} initialMode={trainer.mode} onOpenGame={showGame} />}
      {tab === 'analysis' && <AnalysisView openGame={openGame} onOpenGame={setOpenGame} onPractice={practiceMistakes} />}

      {data && !data.lichessTokenConfigured && (
        <p className="hint">
          Hinweis: Kein Lichess-Token hinterlegt. Ohne Token liefert Lichess den Rating-Verlauf teils leer, und das Puzzle-Dashboard braucht es.
        </p>
      )}
    </main>
  );
}
