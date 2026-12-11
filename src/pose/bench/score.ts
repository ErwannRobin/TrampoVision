import type { Box } from '../onnx/geometry';

/**
 * The pose benchmark (`make pose-bench`): every top-down pose model reads the same person boxes of the same frames, and is scored
 * against a reference model (RTMPose-x with the flip test, the strongest the app has). There are no hand-made labels, so the score is
 * agreement with the reference, not accuracy: a model trained on the same data as the reference (RTMPose-m) is favoured.
 */

/** One of the 13 body points every model has (`CORE_LANDMARKS` order): x, y normalized to the frame, and the model's score. */
export type BenchPoint = [x: number, y: number, score: number];

export interface BenchModelFrame {
  /** Milliseconds per person box. */
  ms: number;
  /** One person per box, in the order of the boxes. */
  people: BenchPoint[][];
}

export interface BenchFrame {
  t: number;
  /** The person detector's time for the frame. */
  detMs: number;
  /** The boxes every model was given, best first, in source pixels. */
  boxes: Box[];
  /** Model id → what it read in the boxes. Absent when no box was found. */
  models: Record<string, BenchModelFrame>;
}

export interface BenchClip {
  clip: string;
  width: number;
  height: number;
  frames: BenchFrame[];
}

export interface BenchCapture {
  /** When and how the capture was made, to tell captures apart. */
  rateHz: number;
  maxBoxes: number;
  preferGpu: boolean;
  /** Model id → engine name and delegate (GPU or CPU) it ran on. */
  backends: Record<string, { engine: string; delegate: string }>;
  clips: BenchClip[];
}

/** Indices in the 13 stored points: 0 nose, 1/2 shoulders, 3/4 elbows, 5/6 wrists, 7/8 hips, 9/10 knees, 11/12 ankles. */
const SHOULDERS = [1, 2];
const HIPS = [7, 8];
const PAIRS: [number, number][] = [
  [1, 2],
  [3, 4],
  [5, 6],
  [7, 8],
  [9, 10],
  [11, 12],
];

/** The way the body stands in the reference, by the angle of shoulders → hips: within 45° of upright, of upside down, or between. */
export type Orientation = 'upright' | 'sideways' | 'inverted';

export function orientation(ref: readonly BenchPoint[], width: number, height: number): Orientation {
  const mid = (ks: number[], c: 0 | 1) => (ref[ks[0]][c] + ref[ks[1]][c]) / 2;
  const dx = (mid(HIPS, 0) - mid(SHOULDERS, 0)) * width;
  const dy = (mid(HIPS, 1) - mid(SHOULDERS, 1)) * height;
  const angle = Math.abs((Math.atan2(dx, dy) * 180) / Math.PI);
  return angle < 45 ? 'upright' : angle > 135 ? 'inverted' : 'sideways';
}

export interface ScoreOptions {
  /** The model scored against. */
  reference: string;
  /** A reference point counts when its score is at least this (default 0.5); a box counts when its shoulders and hips do. */
  seen?: number;
  /** A model's point scored below this is missed (default 0.3). */
  missedBelow?: number;
}

export interface Score {
  /** Boxes scored. */
  boxes: number;
  /** Points scored (seen by the reference). */
  points: number;
  /** Share of points within 5, 10 and 20 % of the box size (the square root of its area) of the reference's. */
  pck05: number;
  pck10: number;
  pck20: number;
  /** Mean distance to the reference's point, as a share of the box size, each capped at 1. */
  meanError: number;
  /** Share of boxes read left for right: the mirrored pairing of the limbs fits the reference much better than the direct one. */
  swapped: number;
  /** Share of points the model scores below `missedBelow` although the reference sees them. */
  missed: number;
  /** Median milliseconds per box. */
  msMedian: number;
}

/** Subset name ('all', an orientation, or `clip:<name>`) → model id → score. */
export type Scores = Record<string, Record<string, Score>>;

interface Sums {
  boxes: number;
  points: number;
  pck05: number;
  pck10: number;
  pck20: number;
  error: number;
  swapped: number;
  missed: number;
  ms: number[];
}

const emptySums = (): Sums => ({
  boxes: 0,
  points: 0,
  pck05: 0,
  pck10: 0,
  pck20: 0,
  error: 0,
  swapped: 0,
  missed: 0,
  ms: [],
});

export const median = (values: readonly number[]): number => {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/** The clip's short name: its file name without the extension. */
export const clipName = (path: string): string =>
  path
    .split('/')
    .pop()!
    .replace(/\.[^.]+$/, '');

export function scoreCapture(capture: BenchCapture, options: ScoreOptions): Scores {
  const { reference } = options;
  const seen = options.seen ?? 0.5;
  const missedBelow = options.missedBelow ?? 0.3;
  const sums: Record<string, Record<string, Sums>> = {};
  const at = (subset: string, model: string) => ((sums[subset] ??= {})[model] ??= emptySums());

  for (const clip of capture.clips) {
    const { width: W, height: H } = clip;
    const dist = (a: BenchPoint, b: BenchPoint) => Math.hypot((a[0] - b[0]) * W, (a[1] - b[1]) * H);
    for (const frame of clip.frames) {
      const refFrame = frame.models[reference];
      if (!refFrame) continue;
      frame.boxes.forEach((box, b) => {
        const ref = refFrame.people[b];
        if (!ref || ![...SHOULDERS, ...HIPS].every((k) => ref[k][2] >= seen)) return;
        const size = Math.sqrt(Math.max(1, box.x2 - box.x1) * Math.max(1, box.y2 - box.y1));
        const subsets = ['all', orientation(ref, W, H), `clip:${clipName(clip.clip)}`];
        for (const [model, read] of Object.entries(frame.models)) {
          if (model === reference) continue;
          const person = read.people[b];
          if (!person) continue;
          let direct = 0;
          let mirrored = 0;
          for (const [l, r] of PAIRS) {
            direct += dist(person[l], ref[l]) + dist(person[r], ref[r]);
            mirrored += dist(person[l], ref[r]) + dist(person[r], ref[l]);
          }
          // Mirrored fits much better, and the direct reading is not already close (a side view puts left and right together).
          const swapped = mirrored < 0.6 * direct && direct / size / (2 * PAIRS.length) > 0.05;
          for (const subset of subsets) {
            const s = at(subset, model);
            s.boxes++;
            s.ms.push(read.ms);
            if (swapped) s.swapped++;
            ref.forEach((refPoint, k) => {
              if (refPoint[2] < seen) return;
              const error = dist(person[k], refPoint) / size;
              s.points++;
              s.error += Math.min(error, 1);
              if (error < 0.05) s.pck05++;
              if (error < 0.1) s.pck10++;
              if (error < 0.2) s.pck20++;
              if (person[k][2] < missedBelow) s.missed++;
            });
          }
        }
      });
    }
  }

  const scores: Scores = {};
  for (const [subset, models] of Object.entries(sums)) {
    for (const [model, s] of Object.entries(models)) {
      const share = (x: number, n: number) => (n > 0 ? x / n : NaN);
      (scores[subset] ??= {})[model] = {
        boxes: s.boxes,
        points: s.points,
        pck05: share(s.pck05, s.points),
        pck10: share(s.pck10, s.points),
        pck20: share(s.pck20, s.points),
        meanError: share(s.error, s.points),
        swapped: share(s.swapped, s.boxes),
        missed: share(s.missed, s.points),
        msMedian: median(s.ms),
      };
    }
  }
  return scores;
}

/** Median milliseconds per box of every model (the reference included) and per frame of the person detector. */
export function speeds(capture: BenchCapture): { models: Record<string, number>; detectorMs: number } {
  const ms: Record<string, number[]> = {};
  const det: number[] = [];
  for (const clip of capture.clips)
    for (const frame of clip.frames) {
      det.push(frame.detMs);
      for (const [model, read] of Object.entries(frame.models)) (ms[model] ??= []).push(read.ms);
    }
  return { models: Object.fromEntries(Object.entries(ms).map(([m, v]) => [m, median(v)])), detectorMs: median(det) };
}

const ORDER = ['all', 'upright', 'sideways', 'inverted'];

/** The scores as a Markdown table, a row per subset and model. */
export function formatScores(scores: Scores): string {
  const subsets = [
    ...ORDER.filter((s) => scores[s]),
    ...Object.keys(scores)
      .filter((s) => !ORDER.includes(s))
      .sort(),
  ];
  const pct = (x: number) => (Number.isNaN(x) ? '–' : (100 * x).toFixed(1));
  const rows = [
    '| subset | boxes | model | PCK@.05 | PCK@.1 | PCK@.2 | mean error | swapped % | missed % | ms/box |',
    '|---|--:|---|--:|--:|--:|--:|--:|--:|--:|',
  ];
  for (const subset of subsets)
    for (const [model, s] of Object.entries(scores[subset]))
      rows.push(
        `| ${subset} | ${s.boxes} | ${model} | ${pct(s.pck05)} | ${pct(s.pck10)} | ${pct(s.pck20)} | ${s.meanError.toFixed(3)} | ${pct(s.swapped)} | ${pct(s.missed)} | ${s.msMedian.toFixed(1)} |`,
      );
  return rows.join('\n');
}
