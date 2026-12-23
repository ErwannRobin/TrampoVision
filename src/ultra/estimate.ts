import type { UltraStage } from './analyze';

/** How long one run of each model takes on this computer, and one frame of the video, ms. */
export interface Pace {
  detector: number;
  small: number;
  large: number;
  frame: number;
}

/**
 * How much work there is after the scan, before it is known. From full sets of the Paris 2024 finals: the athlete is read in 65 to 99% of the
 * frames, with 1.7 windows of the large model each, and 30 to 58% as many frames are read again, the two looks together.
 */
const READ_SHARE = 0.9;
const AGAIN_SHARE = 0.5;
const LARGE_RUNS = 1.7;
/**
 * What was expected of a step counts like this many of its frames: the first ones are of the athlete on the bed, read quicker than the ones in
 * the air, and alone they would halve the estimate for a minute.
 */
const EXPECTED_WEIGHS = 12;

export interface Step {
  stage: UltraStage;
  done: number;
  total: number;
  /** Since the step began, ms. */
  elapsedMs: number;
}

/**
 * Seconds left until the end of the whole analysis, not of the step on screen: the second step is several times longer than the first, so an
 * estimate for one step alone would be a promise that is not kept. `readMs`: what a frame of the second step took, once it is done.
 */
export function secondsLeft(step: Step, count: number, pace: Pace, readMs: number | null = null): number {
  const { stage, done, total, elapsedMs } = step;
  const scan = pace.detector + pace.frame;
  const read = (stage === 'again' && readMs) || pace.small + LARGE_RUNS * pace.large + pace.frame;
  const expected = stage === 'scan' ? scan : read;
  const now = (elapsedMs + EXPECTED_WEIGHS * expected) / (done + EXPECTED_WEIGHS);
  const here = Math.max(0, total - done) * now;
  // The third step reads a frame like the second one does.
  const after = stage === 'scan' ? (READ_SHARE + AGAIN_SHARE) * count * read : 0;
  const again = stage === 'read' ? AGAIN_SHARE * count * now : 0;
  return (here + after + again) / 1000;
}
