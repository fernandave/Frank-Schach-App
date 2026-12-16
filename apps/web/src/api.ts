/**
 * Kleine Hilfsfunktionen für Aufrufe an das eigene Backend (/api/...).
 * Das Frontend spricht nie direkt mit Chess.com oder Lichess.
 */
import type {
  AccountsResponse,
  DashboardQuery,
  DashboardResponse,
  NextPuzzleResponse,
  Platform,
  PuzzleAttemptBody,
  PuzzleStatsResponse,
  SyncResponse,
} from '@schach/shared';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`Backend antwortet mit HTTP ${res.status} (${url})`);
  return (await res.json()) as T;
}

export function fetchAccounts(): Promise<AccountsResponse> {
  return request('/api/accounts');
}

export function triggerSync(platform?: Platform): Promise<SyncResponse> {
  return request('/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(platform ? { platform } : {}),
  });
}

export function fetchDashboard(query: DashboardQuery): Promise<DashboardResponse> {
  const params = new URLSearchParams();
  if (query.platform && query.platform !== 'all') params.set('platform', query.platform);
  if (query.timeClass && query.timeClass !== 'all') params.set('timeClass', query.timeClass);
  if (query.days) params.set('days', String(query.days));
  if (query.ratedOnly) params.set('ratedOnly', 'true');
  const qs = params.toString();
  return request(`/api/dashboard${qs ? `?${qs}` : ''}`);
}

export function fetchPuzzleStats(): Promise<PuzzleStatsResponse> {
  return request('/api/puzzles/stats');
}

export function fetchNextPuzzle(min: number, max: number, theme?: string, exclude: string[] = []): Promise<NextPuzzleResponse> {
  const params = new URLSearchParams({ min: String(min), max: String(max) });
  if (theme) params.set('theme', theme);
  if (exclude.length) params.set('exclude', exclude.join(','));
  return request(`/api/puzzles/next?${params}`);
}

export function postPuzzleAttempt(id: string, body: PuzzleAttemptBody): Promise<{ ok: true }> {
  return request(`/api/puzzles/${encodeURIComponent(id)}/attempt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
