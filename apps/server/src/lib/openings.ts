/**
 * Hilfsfunktionen für Eröffnungsnamen.
 *
 * Die Plattformen benennen Eröffnungen unterschiedlich:
 * - Lichess: "Sicilian Defense: Najdorf Variation" (Familie vor dem Doppelpunkt)
 * - Chess.com: nur eine URL wie
 *   https://www.chess.com/openings/Sicilian-Defense-Najdorf-Variation-6.Be3
 *   Daraus wird "Sicilian Defense Najdorf Variation"; Züge am Ende fallen weg.
 *
 * Für das Dashboard werden Partien nach der Eröffnungs-FAMILIE gruppiert
 * (z. B. "Sicilian Defense"), sonst zerfällt die Statistik in Dutzende
 * Varianten mit je einer Partie.
 */

/** Wörter, mit denen ein Familienname typischerweise endet. */
const FAMILY_END_WORDS = new Set(['Defense', 'Defence', 'Opening', 'Game', 'Gambit', 'Countergambit', 'Attack', 'System']);
/** Wörter, die direkt nach dem Familienende noch dazugehören. */
const FAMILY_SUFFIX_WORDS = new Set(['Accepted', 'Declined']);

/**
 * Wandelt eine Chess.com-Eröffnungs-URL in einen lesbaren Namen um.
 * Gibt null zurück, wenn die URL fehlt oder kein Eröffnungslink ist.
 */
export function chesscomOpeningName(ecoUrl: string | undefined | null): string | null {
  if (!ecoUrl) return null;
  const match = /\/openings\/([^/?#]+)/.exec(ecoUrl);
  if (!match?.[1]) return null;
  // Ab dem ersten Zug ("-3...d6", "-4.Nf3" oder direkt angehängt "...3.f4") folgt nur noch die Zugfolge.
  const slug = decodeURIComponent(match[1]).replace(/(?:^|-|\.\.\.)\d+\..*$/, '');
  const words = slug.split('-').filter(Boolean);
  if (words.length === 0 || (words.length === 1 && words[0] === 'Undefined')) return null;
  // Chess.com lässt Apostrophe weg ("Kings Indian"); wie bei Lichess ergänzen.
  return words.join(' ').replace(/\b(Queen|King|Bishop|Petrov)s\b/g, "$1's");
}

/** Ermittelt die Eröffnungsfamilie aus einem vollständigen Namen. */
export function openingFamily(name: string | null): string | null {
  if (!name) return null;
  // Lichess-Format: Familie steht vor dem Doppelpunkt.
  const colon = name.indexOf(':');
  if (colon > 0) return name.slice(0, colon).trim();

  // Chess.com-Format (ohne Doppelpunkt): bis zum ersten typischen Endwort.
  const words = name.split(/\s+/);
  const end = words.findIndex((w) => FAMILY_END_WORDS.has(w));
  if (end === -1) return name.trim();
  const next = words[end + 1];
  const last = next && FAMILY_SUFFIX_WORDS.has(next) ? end + 1 : end;
  return words.slice(0, last + 1).join(' ');
}

/**
 * Familien, die Chess.com anders nennt als Lichess. Schlüssel: normalisierter
 * Name (siehe openingKey), Wert: einheitlicher Anzeigename (Lichess-Schreibweise).
 */
const FAMILY_ALIASES: Record<string, string> = {
  queenspawnopening: "Queen's Pawn Game",
  kingspawnopening: "King's Pawn Game",
  ruylopezopening: 'Ruy Lopez',
  giuocopianogame: 'Italian Game',
  alekhinesdefense: 'Alekhine Defense',
  owensdefense: 'Owen Defense',
};

/** Vergleichsschlüssel: nur Kleinbuchstaben, ohne Apostrophe, Bindestriche und Leerzeichen. */
export function openingKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z]/g, '');
}

/**
 * Einheitliche Familie über beide Plattformen: Schlüssel zum Gruppieren und
 * ggf. ein fester Anzeigename (bei bekannten Abweichungen).
 */
export function canonicalFamily(family: string): { key: string; displayName: string | null } {
  const alias = FAMILY_ALIASES[openingKey(family)];
  return alias ? { key: openingKey(alias), displayName: alias } : { key: openingKey(family), displayName: null };
}

/** Liest einen Header wie [ECO "C42"] aus einer PGN. */
export function pgnHeader(pgn: string | undefined | null, name: string): string | null {
  if (!pgn) return null;
  const match = new RegExp(`^\\[${name} "([^"]*)"\\]`, 'm').exec(pgn);
  return match?.[1] || null;
}
