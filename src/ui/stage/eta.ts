import { t } from '../../i18n/core';

/** How far along the analysis must be, and for how long it must have run, before a time estimate means something. */
// The first frames are slow (the model warms up), so an earlier guess would be far too pessimistic.
const MIN_PROGRESS = 0.08;
const MIN_ELAPSED_S = 4;
const STEP_S = 5;

/** Seconds left, rounded to 5 s, from how long the work has taken so far; null while it is too early to guess. */
export function estimateRemaining(elapsedS: number, progress: number): number | null {
  if (!(progress >= MIN_PROGRESS) || !(elapsedS >= MIN_ELAPSED_S)) return null;
  const left = (elapsedS * (1 - Math.min(progress, 1))) / progress;
  return Math.round(left / STEP_S) * STEP_S;
}

/** From here on the seconds are no longer said, and then only every five minutes. */
const LONG_S = 600;
const HOUR_S = 3600;

/** An estimate made elsewhere, rounded like the ones made here. */
export const roundRemaining = (seconds: number): number => Math.round(seconds / STEP_S) * STEP_S;

/** "About 40 s left", "About 1 min 35 s left", "About 12 min left", "About 2 h 50 min left". */
export function formatRemaining(seconds: number): string {
  if (seconds < STEP_S) return t('eta.almost');
  if (seconds < 60) return t('eta.seconds', { s: seconds });
  if (seconds >= HOUR_S - 150) {
    const m = 5 * Math.round(seconds / 300);
    return m % 60
      ? t('eta.hoursMinutes', { h: Math.floor(m / 60), m: m % 60 })
      : t('eta.hours', { h: Math.floor(m / 60) });
  }
  if (seconds >= LONG_S) return t('eta.minutes', { m: Math.round(seconds / 60) });
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? t('eta.minutesSeconds', { m: minutes, s: rest }) : t('eta.minutes', { m: minutes });
}

export type Milestone = 'start' | 'half' | 'almost';

/** Where a screen reader is told about the progress: when it starts, at the half and when it is nearly done, not at every percent. */
export function progressMilestone(progress: number): Milestone {
  if (progress >= 0.9) return 'almost';
  if (progress >= 0.5) return 'half';
  return 'start';
}
