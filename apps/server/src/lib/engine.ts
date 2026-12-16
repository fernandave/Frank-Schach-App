/**
 * Stockfish (WASM-Build aus dem npm-Paket "stockfish") als Kindprozess.
 *
 * Die Engine spricht UCI über stdin/stdout. Pro Prozess läuft immer nur eine
 * Suche; Aufrufe von `analyse` werden intern hintereinander ausgeführt.
 * Für Tests gibt es das Interface `Engine`, das sich leicht fälschen lässt.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createRequire } from 'node:module';
import type { Score } from '@schach/shared';

export interface EngineLine {
  /** Erster Zug der Variante (UCI) */
  move: string;
  /** Bewertung aus Sicht der Seite am Zug */
  score: Score;
  pv: string[];
}

export interface AnalyseOptions {
  /** Suchbudget in Knoten (reproduzierbarer als Zeit) */
  nodes: number;
  /** Anzahl Varianten (1 = nur die beste) */
  multiPv?: number;
}

export interface Engine {
  readonly name: string;
  /** Beste Varianten, beste zuerst. Leer, wenn es keinen legalen Zug gibt. */
  analyse(fen: string, opts: AnalyseOptions): Promise<EngineLine[]>;
  /** Vor jeder neuen Partie: Hash leeren. */
  newGame(): Promise<void>;
  close(): void;
}

/** Liest eine "info … score … pv …"-Zeile. null für Zwischenstände ohne Variante oder Schranken. */
export function parseInfoLine(line: string): { multipv: number; line: EngineLine } | null {
  if (!line.startsWith('info ') || !line.includes(' pv ') || !line.includes(' score ')) return null;
  const tokens = line.split(/\s+/);
  let multipv = 1;
  let score: Score | null = null;
  let pv: string[] = [];
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === 'multipv') multipv = Number(tokens[++i]);
    else if (t === 'score') {
      const kind = tokens[++i];
      const value = Number(tokens[++i]);
      // lowerbound/upperbound = unsicherer Zwischenwert (Aspiration Window), überspringen
      if (tokens[i + 1] === 'lowerbound' || tokens[i + 1] === 'upperbound') return null;
      score = kind === 'mate' ? { mate: value } : { cp: value };
    } else if (t === 'pv') {
      pv = tokens.slice(i + 1);
      break;
    }
  }
  if (!score || pv.length === 0) return null;
  return { multipv, line: { move: pv[0]!, score, pv } };
}

const require = createRequire(import.meta.url);

export const STOCKFISH_NAME = 'Stockfish 19 (lite, WASM)';

export class StockfishEngine implements Engine {
  readonly name = STOCKFISH_NAME;
  private readonly proc: ChildProcessWithoutNullStreams;
  private buffer = '';
  private listener: ((line: string) => void) | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private closed = false;
  private readonly ready: Promise<void>;

  constructor(opts: { hashMb?: number } = {}) {
    const enginePath: string = require('stockfish').findEngine('lite-single');
    this.proc = spawn(process.execPath, [enginePath], { stdio: 'pipe' });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let i: number;
      while ((i = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, i).trim();
        this.buffer = this.buffer.slice(i + 1);
        this.listener?.(line);
      }
    });
    this.proc.on('exit', () => {
      this.closed = true;
      this.listener?.('__exit__');
    });
    this.ready = this.exclusive(async () => {
      this.send('uci');
      await this.waitFor((l) => l === 'uciok');
      this.send(`setoption name Hash value ${opts.hashMb ?? 32}`);
      this.send('isready');
      await this.waitFor((l) => l === 'readyok');
    });
  }

  private send(cmd: string) {
    if (this.closed) throw new Error('Engine ist beendet');
    this.proc.stdin.write(cmd + '\n');
  }

  /** Wartet auf eine Zeile; `onLine` sieht alle Zeilen davor. */
  private waitFor(done: (line: string) => boolean, onLine?: (line: string) => void): Promise<string> {
    return new Promise((resolve, reject) => {
      this.listener = (line) => {
        if (line === '__exit__') {
          this.listener = null;
          reject(new Error('Engine-Prozess wurde beendet'));
          return;
        }
        if (done(line)) {
          this.listener = null;
          resolve(line);
        } else onLine?.(line);
      };
    });
  }

  /** Befehlsfolgen nicht verschränken. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  async newGame(): Promise<void> {
    await this.ready;
    return this.exclusive(async () => {
      this.send('ucinewgame');
      this.send('isready');
      await this.waitFor((l) => l === 'readyok');
    });
  }

  async analyse(fen: string, { nodes, multiPv = 1 }: AnalyseOptions): Promise<EngineLine[]> {
    await this.ready;
    return this.exclusive(async () => {
      const lines = new Map<number, EngineLine>();
      this.send(`setoption name MultiPV value ${multiPv}`);
      this.send(`position fen ${fen}`);
      this.send(`go nodes ${nodes}`);
      await this.waitFor(
        (l) => l.startsWith('bestmove'),
        (l) => {
          const info = parseInfoLine(l);
          if (info) lines.set(info.multipv, info.line);
        },
      );
      return [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, line]) => line);
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.proc.stdin.write('quit\n');
    } catch {
      /* Prozess schon weg */
    }
    this.proc.kill();
  }
}
