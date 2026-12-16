/**
 * Glicko-2-Rating nach Mark Glickman, "Example of the Glicko-2 system"
 * (http://www.glicko.net/glicko/glicko2.pdf).
 *
 * Für Puzzles: Jedes neue Puzzle ist eine "Partie" gegen das Puzzle mit
 * dessen Lichess-Rating und RD; gelöst = Sieg (1), nicht gelöst = Niederlage (0).
 * Jeder Versuch ist eine eigene Bewertungsperiode (wie bei Lichess).
 *
 * Die Kernfunktion `glicko2Update` rechnet exakt wie im Papier (getestet mit
 * dessen Beispiel). `ratePuzzleAttempt` ergänzt das für die App: wachsende
 * Unsicherheit bei Pausen und Grenzen für die RD.
 */

/** Umrechnungsfaktor zwischen Glicko- und Glicko-2-Skala */
const SCALE = 173.7178;
/** Systemkonstante τ: wie stark die Volatilität schwanken darf (Papier: 0,3–1,2) */
export const DEFAULT_TAU = 0.5;
const EPSILON = 0.000001;

export const DEFAULT_RATING = 1500;
export const MAX_RD = 350;
/** Untergrenze, damit das Rating auch nach vielen Puzzles noch reagiert (wie Lichess) */
export const MIN_RD = 45;
export const DEFAULT_VOLATILITY = 0.06;
/** Ab dieser RD gilt das Rating als vorläufig */
export const PROVISIONAL_RD = 110;

export interface GlickoRating {
  rating: number;
  rd: number;
  volatility: number;
}

export interface GlickoResult {
  /** Rating und RD des Gegners (hier: des Puzzles) */
  rating: number;
  rd: number;
  /** 1 = Sieg, 0,5 = Remis, 0 = Niederlage */
  score: number;
}

const g = (phi: number) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
const expected = (mu: number, muJ: number, phiJ: number) => 1 / (1 + Math.exp(-g(phiJ) * (mu - muJ)));

/** Ein Glicko-2-Update für eine Bewertungsperiode mit beliebig vielen Ergebnissen. */
export function glicko2Update(player: GlickoRating, results: GlickoResult[], tau = DEFAULT_TAU): GlickoRating {
  // Schritt 2: auf Glicko-2-Skala umrechnen
  const mu = (player.rating - DEFAULT_RATING) / SCALE;
  const phi = player.rd / SCALE;
  const sigma = player.volatility;

  // Ohne Ergebnisse wächst nur die Unsicherheit (Schritt 6 ohne Partien).
  if (results.length === 0) {
    return { rating: player.rating, rd: Math.sqrt(phi * phi + sigma * sigma) * SCALE, volatility: sigma };
  }

  // Schritt 3 und 4: geschätzte Varianz v und Verbesserung Δ
  let vInv = 0;
  let deltaSum = 0;
  for (const r of results) {
    const muJ = (r.rating - DEFAULT_RATING) / SCALE;
    const phiJ = r.rd / SCALE;
    const e = expected(mu, muJ, phiJ);
    const gj = g(phiJ);
    vInv += gj * gj * e * (1 - e);
    deltaSum += gj * (r.score - e);
  }
  const v = 1 / vInv;
  const delta = v * deltaSum;

  // Schritt 5: neue Volatilität (Illinois-Verfahren)
  const a = Math.log(sigma * sigma);
  const f = (x: number) => {
    const ex = Math.exp(x);
    const d = phi * phi + v + ex;
    return (ex * (delta * delta - phi * phi - v - ex)) / (2 * d * d) - (x - a) / (tau * tau);
  };
  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) {
    B = Math.log(delta * delta - phi * phi - v);
  } else {
    let k = 1;
    while (f(a - k * tau) < 0) k++;
    B = a - k * tau;
  }
  let fA = f(A);
  let fB = f(B);
  while (Math.abs(B - A) > EPSILON) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA /= 2;
    }
    B = C;
    fB = fC;
  }
  const sigmaNew = Math.exp(A / 2);

  // Schritt 6 und 7: neue RD und neues Rating
  const phiStar = Math.sqrt(phi * phi + sigmaNew * sigmaNew);
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew = mu + phiNew * phiNew * deltaSum;

  // Schritt 8: zurück auf die Glicko-Skala
  return { rating: muNew * SCALE + DEFAULT_RATING, rd: phiNew * SCALE, volatility: sigmaNew };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Unsicherheit wächst während einer Pause: pro vollem Tag ohne Puzzle eine
 * leere Bewertungsperiode (φ² + σ² je Tag), höchstens bis MAX_RD.
 */
export function inflateForIdle(r: GlickoRating, idleMs: number): GlickoRating {
  const days = Math.floor(Math.max(0, idleMs) / DAY_MS);
  if (days === 0) return r;
  const phi = r.rd / SCALE;
  const rd = Math.sqrt(phi * phi + days * r.volatility * r.volatility) * SCALE;
  return { ...r, rd: Math.min(rd, MAX_RD) };
}

/** Bewertet einen Puzzle-Versuch: Pausen-Unsicherheit, Glicko-2, RD-Grenzen. */
export function ratePuzzleAttempt(
  player: GlickoRating,
  puzzle: { rating: number; rd: number },
  solved: boolean,
  idleMs = 0,
): GlickoRating {
  const before = inflateForIdle(player, idleMs);
  const after = glicko2Update(before, [{ rating: puzzle.rating, rd: puzzle.rd, score: solved ? 1 : 0 }]);
  return { ...after, rd: Math.min(MAX_RD, Math.max(MIN_RD, after.rd)) };
}
