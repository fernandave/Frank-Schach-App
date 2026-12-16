/** Beschriftungen und Farben für die Partie-Analyse. */
import type { GamePhase, MoveClass } from '@schach/shared';

export const CLASS_LABELS: Record<MoveClass, string> = {
  inaccuracy: 'Ungenauigkeit',
  mistake: 'Fehler',
  blunder: 'Patzer',
};
export const CLASS_LABELS_PLURAL: Record<MoveClass, string> = {
  inaccuracy: 'Ungenauigkeiten',
  mistake: 'Fehler',
  blunder: 'Patzer',
};
export const CLASS_GLYPHS: Record<MoveClass, string> = { inaccuracy: '?!', mistake: '?', blunder: '??' };

/** Geordnete Schwere-Skala (hell → dunkel), CSS-Variablen mit Dunkelmodus. */
export const CLASS_COLORS: Record<MoveClass, string> = {
  inaccuracy: 'var(--sev-inaccuracy)',
  mistake: 'var(--sev-mistake)',
  blunder: 'var(--sev-blunder)',
};
export const CLASS_ORDER: MoveClass[] = ['inaccuracy', 'mistake', 'blunder'];

export const PHASE_LABELS: Record<GamePhase, string> = {
  opening: 'Eröffnung',
  middlegame: 'Mittelspiel',
  endgame: 'Endspiel',
};

const accFormat = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
export const accuracyText = (v: number | null) => (v === null ? '–' : `${accFormat.format(v)} %`);
export const perGameText = (v: number) => new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(v);
