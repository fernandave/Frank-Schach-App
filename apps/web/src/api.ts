/**
 * Kleine Hilfsfunktionen für Aufrufe an das eigene Backend (/api/...).
 * Das Frontend spricht nie direkt mit Chess.com oder Lichess.
 */
import type {
  AccountsResponse,
  AnalysisStartRequest,
  AnalysisStatus,
  AnalysisSummaryResponse,
  GameAnalysisResponse,
  MistakeAttemptResponse,
  NextMistakeResponse,
  DashboardQuery,
  DashboardResponse,
  NextPuzzleResponse,
  Platform,
  PuzzleAttemptBody,
  PuzzleAttemptResponse,
  PuzzleProfileResponse,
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

export function fetchPuzzleProfile(): Promise<PuzzleProfileResponse> {
  return request('/api/puzzles/profile');
}

/** Automatisch: Wiederholungen + eigenes Rating ±100. Manuell: fester Bereich, optional Thema. */
export type PuzzleMode = { mode: 'auto' } | { mode: 'manual'; min: number; max: number; theme?: string };

export function fetchNextPuzzle(mode: PuzzleMode, exclude: string[] = []): Promise<NextPuzzleResponse> {
  const params = new URLSearchParams({ mode: mode.mode });
  if (mode.mode === 'manual') {
    params.set('min', String(Math.min(mode.min, mode.max)));
    params.set('max', String(Math.max(mode.min, mode.max)));
    if (mode.theme) params.set('theme', mode.theme);
  }
  if (exclude.length) params.set('exclude', exclude.join(','));
  return request(`/api/puzzles/next?${params}`);
}

export function postPuzzleAttempt(id: string, body: PuzzleAttemptBody): Promise<PuzzleAttemptResponse> {
  return request(`/api/puzzles/${encodeURIComponent(id)}/attempt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// ----- Partie-Analyse (Phase 5) -----

export function fetchAnalysisSummary(): Promise<AnalysisSummaryResponse> {
  return request('/api/analysis/summary');
}

export function fetchAnalysisStatus(): Promise<AnalysisStatus> {
  return request('/api/analysis/status');
}

export async function startAnalysis(body: AnalysisStartRequest): Promise<AnalysisStatus> {
  const res = await fetch('/api/analysis/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as AnalysisStatus | { error: string };
  if (!res.ok) throw new Error('error' in data ? data.error : `HTTP ${res.status}`);
  return data as AnalysisStatus;
}

export function cancelAnalysis(): Promise<AnalysisStatus> {
  return request('/api/analysis/cancel', { method: 'POST' });
}

export function fetchGameAnalysis(gameId: string): Promise<GameAnalysisResponse> {
  return request(`/api/analysis/games/${encodeURIComponent(gameId)}`);
}

export function fetchNextMistake(exclude: string[] = []): Promise<NextMistakeResponse> {
  const qs = exclude.length ? `?exclude=${encodeURIComponent(exclude.join(','))}` : '';
  return request(`/api/mistakes/next${qs}`);
}

export function postMistakeAttempt(id: string, body: PuzzleAttemptBody): Promise<MistakeAttemptResponse> {
  return request(`/api/mistakes/${encodeURIComponent(id)}/attempt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
