import { describe, expect, it, vi } from 'vitest';
import { HttpClient, HttpError } from '../src/lib/http.js';

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

describe('HttpClient', () => {
  it('setzt User-Agent und optional ein Bearer-Token', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { ok: true }));
    const client = new HttpClient({ userAgent: 'test/1.0', token: 'geheim', fetchImpl, sleep: async () => {} });
    await client.getJson('https://example.test/a');
    const headers = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers['User-Agent']).toBe('test/1.0');
    expect(headers.Authorization).toBe('Bearer geheim');
  });

  it('sendet ohne Token keinen Authorization-Header', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, {}));
    const client = new HttpClient({ userAgent: 'test/1.0', fetchImpl, sleep: async () => {} });
    await client.getJson('https://example.test/a');
    const headers = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it('wiederholt nach 429 und beachtet Retry-After', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(429, {}, { 'retry-after': '7' }))
      .mockResolvedValueOnce(jsonResponse(200, { wert: 42 }));
    const sleeps: number[] = [];
    const client = new HttpClient({ userAgent: 't', fetchImpl, minIntervalMs: 0, sleep: async (ms) => void sleeps.push(ms) });
    await expect(client.getJson('https://example.test/a')).resolves.toEqual({ wert: 42 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleeps).toContain(7000);
  });

  it('gibt nach maxRetries auf', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(429, {}));
    const client = new HttpClient({ userAgent: 't', fetchImpl, maxRetries: 2, minIntervalMs: 0, sleep: async () => {} });
    await expect(client.getJson('https://example.test/a')).rejects.toMatchObject({ status: 429 });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('wiederholt 404 nicht und meldet einen verständlichen Fehler', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(404, {}));
    const client = new HttpClient({ userAgent: 't', fetchImpl, sleep: async () => {} });
    const err = await client.getJson('https://example.test/x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).message).toMatch(/Benutzername/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('stellt Anfragen nacheinander, nie parallel', async () => {
    let active = 0;
    let maxActive = 0;
    const fetchImpl = vi.fn(async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return jsonResponse(200, {});
    });
    const client = new HttpClient({ userAgent: 't', fetchImpl, minIntervalMs: 0 });
    await Promise.all([1, 2, 3, 4].map((i) => client.getJson(`https://example.test/${i}`)));
    expect(maxActive).toBe(1);
  });
});
