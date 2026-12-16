/**
 * Kleiner HTTP-Client für die externen Schach-APIs.
 *
 * Was er übernimmt:
 * - setzt einen User-Agent mit Kontaktangabe (und optional ein Bearer-Token),
 * - schickt Anfragen strikt NACHEINANDER (eine Warteschlange pro Client),
 *   mit einer Mindestpause dazwischen; Chess.com und Lichess drosseln
 *   parallele Anfragen,
 * - wiederholt Anfragen bei HTTP 429 (Rate-Limit) und 5xx mit wachsender
 *   Wartezeit bzw. so lange, wie der Server per "Retry-After" verlangt.
 */

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    message?: string,
  ) {
    super(message ?? `HTTP ${status} bei ${url}`);
    this.name = 'HttpError';
  }
}

export interface HttpClientOptions {
  userAgent: string;
  /** Optionales Bearer-Token (z. B. Lichess-API-Token). */
  token?: string;
  /** Mindestabstand zwischen zwei Anfragen in ms. */
  minIntervalMs?: number;
  /** Wie oft nach 429/5xx erneut versucht wird. */
  maxRetries?: number;
  /** Wartezeit vor dem ersten Wiederholungsversuch, wenn kein Retry-After kommt. */
  baseBackoffMs?: number;
  /** Austauschbar für Tests. */
  fetchImpl?: typeof fetch;
  /** Austauschbar für Tests (damit Tests nicht wirklich warten). */
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class HttpClient {
  private queue: Promise<unknown> = Promise.resolve();
  private lastRequestAt = 0;
  private readonly opts: Required<Omit<HttpClientOptions, 'token'>> & { token?: string };

  constructor(options: HttpClientOptions) {
    this.opts = {
      minIntervalMs: 250,
      maxRetries: 3,
      baseBackoffMs: 2_000,
      fetchImpl: globalThis.fetch,
      sleep: defaultSleep,
      ...options,
    };
  }

  /** Lädt eine URL und parst die Antwort als JSON. */
  getJson<T>(url: string, accept = 'application/json'): Promise<T> {
    return this.enqueue(async () => {
      const res = await this.fetchWithRetry(url, accept);
      return (await res.json()) as T;
    });
  }

  /** Lädt eine URL als Text (z. B. NDJSON-Streams von Lichess). */
  getText(url: string, accept = 'text/plain'): Promise<string> {
    return this.enqueue(async () => {
      const res = await this.fetchWithRetry(url, accept);
      return res.text();
    });
  }

  /**
   * Hängt eine Aufgabe an die Warteschlange. Die nächste startet erst,
   * wenn die vorige fertig ist (egal ob erfolgreich oder nicht).
   */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async fetchWithRetry(url: string, accept: string): Promise<Response> {
    const { fetchImpl, sleep, maxRetries, baseBackoffMs, minIntervalMs, userAgent, token } = this.opts;
    const headers: Record<string, string> = { 'User-Agent': userAgent, Accept: accept };
    if (token) headers.Authorization = `Bearer ${token}`;

    for (let attempt = 0; ; attempt++) {
      // Mindestabstand zur vorigen Anfrage einhalten.
      const wait = this.lastRequestAt + minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      this.lastRequestAt = Date.now();

      const res = await fetchImpl(url, { headers });
      if (res.ok) return res;

      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= maxRetries) {
        throw new HttpError(res.status, url, describeStatus(res.status, url));
      }
      // Server-Vorgabe (Retry-After in Sekunden) hat Vorrang, sonst exponentiell.
      const retryAfter = Number(res.headers.get('retry-after'));
      const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : baseBackoffMs * 2 ** attempt;
      await sleep(delay);
    }
  }
}

function describeStatus(status: number, url: string): string {
  switch (status) {
    case 401:
      return `Nicht autorisiert (401) bei ${url} – ist das API-Token gültig?`;
    case 404:
      return `Nicht gefunden (404) bei ${url} – stimmt der Benutzername?`;
    case 429:
      return `Rate-Limit erreicht (429) bei ${url} – bitte später erneut versuchen.`;
    default:
      return `HTTP ${status} bei ${url}`;
  }
}
