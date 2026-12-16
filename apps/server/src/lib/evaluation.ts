/**
 * Reine Bewertungsfunktionen für die Partie-Analyse (ohne Engine, ohne DB).
 *
 * Gewinnwahrscheinlichkeit, Zug-Genauigkeit und Partie-Genauigkeit folgen den
 * öffentlich dokumentierten Formeln von Lichess
 * (https://lichess.org/page/accuracy), damit die Werte vergleichbar sind.
 */
import type { MoveClass, Score } from '@schach/shared';

/** Engine-Bewertungen über ±1000 Centipawns ändern praktisch nichts mehr. */
const CP_CAP = 1000;

/** Gewinnwahrscheinlichkeit in Prozent (0–100) für Weiß, aus einer Bewertung aus Sicht von Weiß. */
export function winPercent(score: Score): number {
  if ('mate' in score) return score.mate > 0 ? 100 : score.mate < 0 ? 0 : 50;
  const cp = Math.max(-CP_CAP, Math.min(CP_CAP, score.cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/** Bewertung aus Sicht der Seite am Zug (wie UCI sie liefert) → Sicht von Weiß. */
export function toWhitePov(score: Score, sideToMove: 'w' | 'b'): Score {
  if (sideToMove === 'w') return score;
  return 'mate' in score ? { mate: -score.mate } : { cp: -score.cp };
}

/**
 * Genauigkeit eines Zuges (0–100) aus der Gewinnwahrscheinlichkeit des
 * Ziehenden vor und nach dem Zug.
 */
export function moveAccuracy(winBefore: number, winAfter: number): number {
  const drop = Math.max(0, winBefore - winAfter);
  const acc = 103.1668 * Math.exp(-0.04354 * drop) - 3.1669;
  return Math.max(0, Math.min(100, acc));
}

/** Grenzen für den Verlust an Gewinnwahrscheinlichkeit (Prozentpunkte), wie bei Lichess. */
export const CLASS_THRESHOLDS = { inaccuracy: 5, mistake: 10, blunder: 15 } as const;

/** Einstufung eines Zuges nach dem Verlust an Gewinnwahrscheinlichkeit des Ziehenden. */
export function classifyMove(winBefore: number, winAfter: number): MoveClass | null {
  const drop = winBefore - winAfter;
  if (drop >= CLASS_THRESHOLDS.blunder) return 'blunder';
  if (drop >= CLASS_THRESHOLDS.mistake) return 'mistake';
  if (drop >= CLASS_THRESHOLDS.inaccuracy) return 'inaccuracy';
  return null;
}

function stdDev(xs: number[]): number {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / xs.length);
}

/**
 * Partie-Genauigkeit eines Spielers wie bei Lichess: Mittelwert aus einem nach
 * Spannung gewichteten Mittel und dem harmonischen Mittel der Zug-Genauigkeiten.
 * Ruhige Phasen (wenig Schwankung) zählen weniger, einzelne Patzer drücken das
 * harmonische Mittel stark.
 *
 * @param wins Gewinnwahrscheinlichkeit für Weiß nach jedem Halbzug, beginnend mit der Startstellung (Länge = Züge + 1)
 * @param color welche Züge bewertet werden
 */
export function gameAccuracy(wins: number[], color: 'white' | 'black'): number | null {
  const plies = wins.length - 1;
  if (plies < 2) return null;
  const windowSize = Math.max(2, Math.min(8, Math.floor(plies / 10)));
  // Gewicht für Halbzug i: Streuung der Gewinnwahrscheinlichkeit im Fenster um i.
  const windows: number[][] = [];
  for (let i = 0; i < plies; i++) {
    const start = Math.max(0, Math.min(i - Math.floor(windowSize / 2), wins.length - windowSize));
    windows.push(wins.slice(start, start + windowSize));
  }
  const weights = windows.map((w) => Math.max(0.5, Math.min(12, stdDev(w))));

  const accs: number[] = [];
  const ws: number[] = [];
  for (let i = 0; i < plies; i++) {
    const mover = i % 2 === 0 ? 'white' : 'black';
    if (mover !== color) continue;
    const before = color === 'white' ? wins[i]! : 100 - wins[i]!;
    const after = color === 'white' ? wins[i + 1]! : 100 - wins[i + 1]!;
    accs.push(moveAccuracy(before, after));
    ws.push(weights[i]!);
  }
  if (accs.length === 0) return null;
  const weighted = accs.reduce((a, x, i) => a + x * ws[i]!, 0) / ws.reduce((a, b) => a + b, 0);
  // Harmonisches Mittel; 0 % würde durch 0 teilen, daher minimal 0,1.
  const harmonic = accs.length / accs.reduce((a, x) => a + 1 / Math.max(x, 0.1), 0);
  return (weighted + harmonic) / 2;
}

const PIECE_VALUES: Record<string, number> = { q: 9, r: 5, b: 3, n: 3 };

/**
 * Spielphase einer Stellung (FEN): Endspiel, sobald beide Seiten zusammen
 * höchstens 26 Punkte an Figuren (ohne Bauern/Könige) haben, also z. B.
 * Turm + Läufer gegen Turm + Läufer, oder nach Damentausch mit wenig Material.
 * Davor: Eröffnung in den ersten 10 Zügen, danach Mittelspiel.
 */
export function gamePhase(fen: string, ply: number): 'opening' | 'middlegame' | 'endgame' {
  const board = fen.split(' ')[0]!;
  let material = 0;
  for (const ch of board.toLowerCase()) material += PIECE_VALUES[ch] ?? 0;
  if (material <= 26) return 'endgame';
  return ply < 20 ? 'opening' : 'middlegame';
}
