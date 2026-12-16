/**
 * Kleine Hilfsfunktionen für Aufrufe an das eigene Backend (/api/...).
 * Das Frontend spricht nie direkt mit Chess.com oder Lichess.
 */
import type { AccountsResponse, Platform, SyncResponse } from '@schach/shared';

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
