/**
 * Auswertungen für das Dashboard (GET /api/dashboard).
 *
 * `computeDashboard` ist eine reine Funktion über bereits geladene Zeilen
 * und daher ohne Datenbank testbar. `loadDashboard` lädt die Zeilen
 * passend zu den Filtern und ruft sie auf.
 */
import { and, desc, eq, gte, type SQL } from 'drizzle-orm';
import {
  TIME_CLASS_ORDER,
  type DashboardQuery,
  type DashboardResponse,
  type GameSummary,
  type MonthStat,
  type OpeningStat,
  type PieceColor,
  type Platform,
  type RatingSeries,
  type TimeClass,
  type WdlCount,
} from '@schach/shared';
import type { Db } from '../db/client.js';
import { games, ratingSnapshots } from '../db/schema.js';
import { canonicalFamily, openingFamily } from '../lib/openings.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_GAMES = 20;

/** Partie ohne PGN (die wird für die Statistik nicht gebraucht). */
export interface DashboardGame {
  id: string;
  platform: Platform;
  playedAt: number;
  timeClass: TimeClass;
  rated: boolean;
  color: PieceColor;
  result: 'win' | 'draw' | 'loss';
  myRating: number | null;
  opponent: string;
  opponentRating: number | null;
  eco: string | null;
  openingName: string | null;
  url: string | null;
}

export interface DashboardSnapshot {
  platform: Platform;
  timeClass: TimeClass;
  rating: number;
  recordedAt: number;
}

function emptyWdl(): WdlCount {
  return { win: 0, draw: 0, loss: 0 };
}

/** Punkte-Quote: Sieg = 1, Remis = 0,5. Bei 0 Partien 0. */
export function score(c: WdlCount): number {
  const n = c.win + c.draw + c.loss;
  return n === 0 ? 0 : (c.win + c.draw / 2) / n;
}

function withTotals(c: WdlCount) {
  return { ...c, games: c.win + c.draw + c.loss, score: score(c) };
}

function sortByTimeClass(list: TimeClass[]): TimeClass[] {
  return [...new Set(list)].sort((a, b) => TIME_CLASS_ORDER.indexOf(a) - TIME_CLASS_ORDER.indexOf(b));
}

/** Verdichtet Rating-Punkte auf einen Punkt pro Tag (der letzte Wert des Tages). */
export function buildRatingSeries(snapshots: DashboardSnapshot[]): RatingSeries[] {
  const byKey = new Map<string, Map<number, { t: number; rating: number; at: number }>>();
  for (const s of snapshots) {
    const key = `${s.platform}|${s.timeClass}`;
    const day = Math.floor(s.recordedAt / DAY_MS) * DAY_MS;
    let days = byKey.get(key);
    if (!days) byKey.set(key, (days = new Map()));
    const prev = days.get(day);
    if (!prev || s.recordedAt >= prev.at) days.set(day, { t: day, rating: s.rating, at: s.recordedAt });
  }
  const series: RatingSeries[] = [];
  for (const [key, days] of byKey) {
    const [platform, timeClass] = key.split('|') as [Platform, TimeClass];
    const points = [...days.values()].sort((a, b) => a.t - b.t).map(({ t, rating }) => ({ t, rating }));
    series.push({ platform, timeClass, points });
  }
  return series.sort(
    (a, b) => a.platform.localeCompare(b.platform) || TIME_CLASS_ORDER.indexOf(a.timeClass) - TIME_CLASS_ORDER.indexOf(b.timeClass),
  );
}

/**
 * Gruppiert nach Farbe und Eröffnungsfamilie. Partien ohne Eröffnung fallen heraus.
 * Schreibweisen beider Plattformen werden zusammengeführt ("Caro Kann Defense" =
 * "Caro-Kann Defense"); angezeigt wird bevorzugt die Lichess-Schreibweise.
 */
export function buildOpeningStats(list: DashboardGame[]): OpeningStat[] {
  const groups = new Map<
    string,
    { name: string; fixedName: boolean; color: PieceColor; wdl: WdlCount; ecos: Map<string, number> }
  >();
  for (const g of list) {
    const family = openingFamily(g.openingName);
    if (!family) continue;
    const { key: familyKey, displayName } = canonicalFamily(family);
    const key = `${g.color}|${familyKey}`;
    let grp = groups.get(key);
    if (!grp) {
      grp = { name: displayName ?? family, fixedName: displayName !== null, color: g.color, wdl: emptyWdl(), ecos: new Map() };
      groups.set(key, grp);
    } else if (!grp.fixedName && g.platform === 'lichess') {
      grp.name = family;
    }
    grp.wdl[g.result]++;
    if (g.eco) grp.ecos.set(g.eco, (grp.ecos.get(g.eco) ?? 0) + 1);
  }
  return [...groups.values()]
    .map(({ name, color, wdl, ecos }) => {
      const eco = [...ecos.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
      return { name, color, eco, ...withTotals(wdl) };
    })
    .sort((a, b) => b.games - a.games || a.name.localeCompare(b.name) || a.color.localeCompare(b.color));
}

/** Bilanz je Kalendermonat (UTC), aufsteigend. */
export function buildMonthStats(list: DashboardGame[]): MonthStat[] {
  const months = new Map<string, WdlCount>();
  for (const g of list) {
    const month = new Date(g.playedAt).toISOString().slice(0, 7);
    let m = months.get(month);
    if (!m) months.set(month, (m = emptyWdl()));
    m[g.result]++;
  }
  return [...months.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([month, c]) => ({ month, ...c }));
}

function toSummary(g: DashboardGame): GameSummary {
  return {
    id: g.id,
    platform: g.platform,
    playedAt: new Date(g.playedAt).toISOString(),
    timeClass: g.timeClass,
    rated: g.rated,
    color: g.color,
    result: g.result,
    myRating: g.myRating,
    opponent: g.opponent,
    opponentRating: g.opponentRating,
    openingName: g.openingName,
    url: g.url,
  };
}

/**
 * Berechnet alle Dashboard-Kennzahlen.
 * @param list bereits gefilterte Partien
 * @param snapshots bereits gefilterte Rating-Punkte
 * @param availableTimeClasses Zeitkontrollen für den Filter
 */
export function computeDashboard(
  list: DashboardGame[],
  snapshots: DashboardSnapshot[],
  availableTimeClasses: TimeClass[],
): DashboardResponse {
  const totals = emptyWdl();
  const byColor: Record<PieceColor, WdlCount> = { white: emptyWdl(), black: emptyWdl() };
  for (const g of list) {
    totals[g.result]++;
    byColor[g.color][g.result]++;
  }
  const recentGames = [...list]
    .sort((a, b) => b.playedAt - a.playedAt)
    .slice(0, RECENT_GAMES)
    .map(toSummary);

  return {
    totals: withTotals(totals),
    byColor: { white: withTotals(byColor.white), black: withTotals(byColor.black) },
    ratingHistory: buildRatingSeries(snapshots),
    openings: buildOpeningStats(list),
    months: buildMonthStats(list),
    recentGames,
    availableTimeClasses: sortByTimeClass(availableTimeClasses),
  };
}

/** Lädt Partien und Rating-Punkte passend zu den Filtern und wertet sie aus. */
export function loadDashboard(db: Db, query: DashboardQuery, now = Date.now()): DashboardResponse {
  const from = query.days ? now - query.days * DAY_MS : undefined;
  const platform = query.platform && query.platform !== 'all' ? query.platform : undefined;
  const timeClass = query.timeClass && query.timeClass !== 'all' ? query.timeClass : undefined;

  const gameWhere: SQL[] = [];
  if (platform) gameWhere.push(eq(games.platform, platform));
  if (timeClass) gameWhere.push(eq(games.timeClass, timeClass));
  if (from !== undefined) gameWhere.push(gte(games.playedAt, from));
  if (query.ratedOnly) gameWhere.push(eq(games.rated, true));

  const list = db
    .select({
      id: games.id,
      platform: games.platform,
      playedAt: games.playedAt,
      timeClass: games.timeClass,
      rated: games.rated,
      color: games.color,
      result: games.result,
      myRating: games.myRating,
      opponent: games.opponent,
      opponentRating: games.opponentRating,
      eco: games.eco,
      openingName: games.openingName,
      url: games.url,
    })
    .from(games)
    .where(and(...gameWhere))
    .orderBy(desc(games.playedAt))
    .all();

  const snapWhere: SQL[] = [];
  if (platform) snapWhere.push(eq(ratingSnapshots.platform, platform));
  if (timeClass) snapWhere.push(eq(ratingSnapshots.timeClass, timeClass));
  if (from !== undefined) snapWhere.push(gte(ratingSnapshots.recordedAt, from));
  const snapshots = db
    .select({
      platform: ratingSnapshots.platform,
      timeClass: ratingSnapshots.timeClass,
      rating: ratingSnapshots.rating,
      recordedAt: ratingSnapshots.recordedAt,
    })
    .from(ratingSnapshots)
    .where(and(...snapWhere))
    .all();

  // Für den Zeitkontroll-Filter: alles, was es auf der gewählten Plattform gibt.
  const tcGames = db.selectDistinct({ tc: games.timeClass }).from(games).where(platform ? eq(games.platform, platform) : undefined).all();
  const tcSnaps = db
    .selectDistinct({ tc: ratingSnapshots.timeClass })
    .from(ratingSnapshots)
    .where(platform ? eq(ratingSnapshots.platform, platform) : undefined)
    .all();

  return computeDashboard(list, snapshots, [...tcGames, ...tcSnaps].map((r) => r.tc));
}
