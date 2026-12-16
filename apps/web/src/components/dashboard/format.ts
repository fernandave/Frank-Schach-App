/** Formatierung und Farben für das Dashboard. */
import type { Platform, TimeClass } from '@schach/shared';

export const PLATFORM_LABELS: Record<Platform, string> = { chesscom: 'Chess.com', lichess: 'Lichess' };

/**
 * Feste Farbe je Zeitkontrolle (CSS-Variablen aus styles.css, mit eigenem
 * Dunkelmodus). Daily (Chess.com) und Fernschach (Lichess) teilen sich eine
 * Farbe, weil sie nie im selben Diagramm erscheinen.
 */
export const TIME_CLASS_COLORS: Record<TimeClass, string> = {
  bullet: 'var(--series-bullet)',
  blitz: 'var(--series-blitz)',
  rapid: 'var(--series-rapid)',
  daily: 'var(--series-daily)',
  correspondence: 'var(--series-daily)',
  classical: 'var(--series-classical)',
  puzzle: 'var(--series-puzzle)',
  ultraBullet: 'var(--series-ultrabullet)',
};

export const WDL_COLORS = { win: 'var(--wdl-win)', draw: 'var(--wdl-draw)', loss: 'var(--wdl-loss)' } as const;
export const WDL_LABELS = { win: 'Siege', draw: 'Remis', loss: 'Niederlagen' } as const;
export const RESULT_LABELS = { win: 'Sieg', draw: 'Remis', loss: 'Niederlage' } as const;

const percentFormat = new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 0 });
const numberFormat = new Intl.NumberFormat('de-DE');
export const pct = (v: number) => percentFormat.format(v);
export const num = (v: number) => numberFormat.format(v);

export const dayFormat = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
export const monthYearFormat = new Intl.DateTimeFormat('de-DE', { month: 'short', year: '2-digit', timeZone: 'UTC' });
export const dateTimeFormat = new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeStyle: 'short' });

/** "2024-03" → "März 2024" */
export function monthLabel(month: string, style: 'short' | 'long' = 'short'): string {
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('de-DE', { month: style, year: style === 'short' ? '2-digit' : 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y!, m! - 1, 1)),
  );
}
