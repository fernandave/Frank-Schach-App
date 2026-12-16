import fs from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/client.js';
import { accounts, puzzleAttempts, puzzleReviews, puzzles } from '../src/db/schema.js';
import { importPuzzleLines } from '../src/services/puzzleImport.js';
import { resetThemeCache } from '../src/services/puzzles.js';
import {
  backfillRatings,
  currentRating,
  dueReviewCount,
  nextAutoPuzzle,
  nextInterval,
  puzzleProfile,
  recordAttempt,
  seedRating,
  themeStats,
  themeWeight,
  weightedPick,
} from '../src/services/puzzleTraining.js';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 0, 1);
const csv = fs.readFileSync(new URL('./fixtures/puzzles.csv', import.meta.url), 'utf8').split('\n');

function addLichessPuzzleRating(db: Db, rating: number, rd: number) {
  db.insert(accounts)
    .values({
      platform: 'lichess',
      username: 'TestSpieler',
      profileUrl: 'https://lichess.org/@/TestSpieler',
      currentRatings: [{ timeClass: 'puzzle', rating, rd, provisional: false, games: 100, best: null, record: null }],
    })
    .run();
}

describe('Puzzle-Training', () => {
  let db: Db;
  beforeEach(async () => {
    db = openDb(':memory:');
    resetThemeCache();
    await importPuzzleLines(db, csv);
  });

  describe('Rating', () => {
    it('startet beim Lichess-Puzzle-Rating (RD mindestens 100), sonst 1500/350', () => {
      expect(seedRating(db)).toMatchObject({ rating: 1500, rd: 350, seededFrom: 'default' });
      addLichessPuzzleRating(db, 2097, 70);
      expect(seedRating(db)).toMatchObject({ rating: 2097, rd: 100, seededFrom: 'lichess' });
      expect(currentRating(db)).toEqual({ rating: 2097, rd: 100, provisional: false, rated: 0, seededFrom: 'lichess' });
    });

    it('steigt bei gelösten und fällt bei nicht gelösten neuen Puzzles', () => {
      const win = recordAttempt(db, 'T0002', true, 3000, T0)!;
      expect(win.kind).toBe('new');
      expect(win.rating!.after).toBeGreaterThan(win.rating!.before);
      const loss = recordAttempt(db, 'T0003', false, 3000, T0 + 1000)!;
      expect(loss.rating!.before).toBe(win.rating!.after);
      expect(loss.rating!.after).toBeLessThan(loss.rating!.before);
      expect(currentRating(db, T0 + 2000)).toMatchObject({ rating: loss.rating!.after, rated: 2 });
    });

    it('Pausen erhöhen die angezeigte Unsicherheit', () => {
      recordAttempt(db, 'T0002', true, 3000, T0);
      const now = currentRating(db, T0 + 1000).rd;
      expect(currentRating(db, T0 + 60 * DAY).rd).toBeGreaterThan(now);
    });

    it('bewertet ältere Versuche ohne Rating nachträglich, idempotent', () => {
      db.insert(puzzleAttempts)
        .values([
          { puzzleId: 'T0002', solved: true, timeMs: 1000, attemptedAt: T0 },
          { puzzleId: 'T0003', solved: false, timeMs: 1000, attemptedAt: T0 + 1000 },
        ])
        .run();
      expect(backfillRatings(db)).toBe(2);
      expect(backfillRatings(db)).toBe(0);
      const rows = db.select().from(puzzleAttempts).all();
      expect(rows.every((r) => r.userRating !== null && r.puzzleRating !== null)).toBe(true);
      expect(rows[1]!.userRating!).toBeLessThan(rows[0]!.userRating!);
      // Der nicht gelöste Versuch wird eingeplant (1 Tag nach dem Versuch).
      expect(db.select().from(puzzleReviews).all()).toMatchObject([{ puzzleId: 'T0003', intervalDays: 1, dueAt: T0 + 1000 + DAY }]);
    });
  });

  describe('Wiederholungen', () => {
    it('Abstände 1 → 3 → 8 → 20 → 50 → gelernt', () => {
      expect([1, 3, 8, 20, 50].map(nextInterval)).toEqual([3, 8, 20, 50, 125]);
    });

    it('nicht gelöst → nach 1 Tag fällig, dann wachsende Abstände bis gelernt', () => {
      const first = recordAttempt(db, 'T0002', false, 1000, T0)!;
      expect(first.review).toEqual({ dueAt: new Date(T0 + DAY).toISOString(), intervalDays: 1 });
      expect(dueReviewCount(db, T0 + DAY - 1)).toEqual({ due: 0, scheduled: 1 });
      expect(dueReviewCount(db, T0 + DAY)).toEqual({ due: 1, scheduled: 1 });

      let t = T0 + DAY;
      for (const expected of [3, 8, 20, 50]) {
        const r = recordAttempt(db, 'T0002', true, 1000, t)!;
        expect(r.kind).toBe('review');
        expect(r.rating).toBeNull();
        expect(r.review).toEqual({ dueAt: new Date(t + expected * DAY).toISOString(), intervalDays: expected });
        t += expected * DAY;
      }
      expect(recordAttempt(db, 'T0002', true, 1000, t)!.review).toBe('learned');
      expect(dueReviewCount(db, t)).toEqual({ due: 0, scheduled: 0 });
    });

    it('ein Fehler bei der Wiederholung setzt auf 1 Tag zurück', () => {
      recordAttempt(db, 'T0002', false, 1000, T0);
      recordAttempt(db, 'T0002', true, 1000, T0 + DAY);
      const r = recordAttempt(db, 'T0002', false, 1000, T0 + 4 * DAY)!;
      expect(r.review).toEqual({ dueAt: new Date(T0 + 5 * DAY).toISOString(), intervalDays: 1 });
      expect(db.select().from(puzzleReviews).get()?.streak).toBe(0);
    });

    it('Wiederholungen verändern das Rating nicht', () => {
      recordAttempt(db, 'T0002', false, 1000, T0);
      const before = currentRating(db, T0 + DAY);
      recordAttempt(db, 'T0002', true, 1000, T0 + DAY);
      expect(currentRating(db, T0 + DAY)).toEqual(before);
    });
  });

  describe('Automatische Auswahl', () => {
    it('liefert fällige Wiederholungen zuerst', () => {
      recordAttempt(db, 'T0004', false, 1000, T0);
      expect(nextAutoPuzzle(db, [], T0 + 1000).kind).toBe('new');
      const res = nextAutoPuzzle(db, [], T0 + DAY);
      expect(res).toMatchObject({ kind: 'review', range: null, puzzle: { id: 'T0004' } });
      // ausgeschlossen (z. B. gerade übersprungen) → neues Puzzle
      expect(nextAutoPuzzle(db, ['T0004'], T0 + DAY).kind).toBe('new');
    });

    it('verwirft Wiederholungen von Puzzles, die nicht mehr existieren', () => {
      recordAttempt(db, 'T0004', false, 1000, T0);
      db.delete(puzzles).run();
      expect(nextAutoPuzzle(db, [], T0 + DAY)).toMatchObject({ puzzle: null });
      expect(dueReviewCount(db, T0 + DAY).scheduled).toBe(0);
    });

    it('sucht um das eigene Rating und erweitert den Bereich bei Bedarf', () => {
      addLichessPuzzleRating(db, 1250, 100);
      // ±100 um 1250: nur T0001 (1200)
      expect(nextAutoPuzzle(db, [], T0, () => 0.99)).toMatchObject({ kind: 'new', range: [1150, 1350], puzzle: { id: 'T0001' } });
      recordAttempt(db, 'T0001', true, 1000, T0);
      // T0001 ist versucht; nächstes passendes erst im erweiterten Bereich
      const next = nextAutoPuzzle(db, [], T0 + 1000, () => 0.99);
      expect(next.puzzle).not.toBeNull();
      expect(next.range![1] - next.range![0]).toBeGreaterThan(200);
    });
  });

  describe('Themen-Gewichtung', () => {
    it('gewichtet Schwächen höher, Stärken niedriger, wenige Versuche vorsichtig', () => {
      expect(themeWeight(0, 0, 0.6)).toBe(1);
      expect(themeWeight(20, 8, 0.6)).toBeGreaterThan(1.5);
      expect(themeWeight(20, 20, 0.6)).toBeLessThan(0.5);
      expect(themeWeight(1, 0, 0.6)).toBeLessThan(themeWeight(10, 0, 0.6));
      expect(themeWeight(100, 100, 0.1)).toBe(0.1);
    });

    it('zählt nur Taktik-Themen aus neuen Versuchen', () => {
      recordAttempt(db, 'T0001', true, 1000, T0); // backRankMate mate mateIn1 oneMove
      recordAttempt(db, 'T0003', false, 1000, T0 + 1); // fork middlegame short
      recordAttempt(db, 'T0003', true, 1000, T0 + DAY); // Wiederholung, zählt nicht
      const { themes, overallSolveRate } = themeStats(db);
      expect(overallSolveRate).toBe(0.5);
      expect(themes.map((t) => t.theme).sort()).toEqual(['backRankMate', 'fork', 'mate', 'mateIn1']);
      const fork = themes.find((t) => t.theme === 'fork')!;
      expect(fork).toMatchObject({ attempts: 1, solved: 0 });
      expect(fork.weight).toBeGreaterThan(1);
    });

    it('gewichtete Zufallsauswahl', () => {
      const items = [
        { item: 'a', weight: 1 },
        { item: 'b', weight: 3 },
      ];
      expect(weightedPick(items, () => 0)).toBe('a');
      expect(weightedPick(items, () => 0.24)).toBe('a');
      expect(weightedPick(items, () => 0.26)).toBe('b');
      expect(weightedPick([], () => 0.5)).toBeNull();
    });
  });

  it('Profil fasst Rating, Verlauf, Themen und Wiederholungen zusammen', () => {
    recordAttempt(db, 'T0002', true, 1000, T0);
    recordAttempt(db, 'T0003', false, 1000, T0 + 1000);
    const p = puzzleProfile(db, T0 + 2000);
    expect(p.history).toHaveLength(2);
    expect(p.history[1]!.rating).toBe(p.rating.rating);
    expect(p.rating.rated).toBe(2);
    expect(p.reviews).toEqual({ due: 0, scheduled: 1 });
    expect(p.overallSolveRate).toBe(0.5);
  });
});
