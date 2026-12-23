import type { Place } from './track';
import { decodeSimcc, mergeFlipSimcc } from '../pose/onnx/decode';
import { HALPE26_FLIP } from '../pose/onnx/keypointMaps';
import { sampleWindow, windowToFrame, type RgbaFrame, type Window } from './frame';
import type { RunModel } from './models';

/** Halpe 26 indices the ultra mode reads. */
export const J = {
  nose: 0,
  lEye: 1,
  rEye: 2,
  lEar: 3,
  rEar: 4,
  lShoulder: 5,
  rShoulder: 6,
  lElbow: 7,
  rElbow: 8,
  lWrist: 9,
  rWrist: 10,
  lHip: 11,
  rHip: 12,
  lKnee: 13,
  rKnee: 14,
  lAnkle: 15,
  rAnkle: 16,
  headTop: 17,
  neck: 18,
  pelvis: 19,
  lToe: 20,
  rToe: 21,
  lHeel: 24,
  rHeel: 25,
} as const;
export const JOINTS = 26;

/** One reading of the athlete: x, y in frame pixels and a score, 26 times. */
export interface Reading {
  points: Float32Array;
  /** Mean score of the body's joints, 0..1. */
  score: number;
  /** The direction of the window it was read in (radians, see `Window`). */
  angle: number;
  /** Mean colour of the trunk, RGB: what the athlete wears. */
  tint?: [number, number, number];
}

const PLANES = { mean: [123.675, 116.28, 103.53], std: [58.395, 57.12, 57.375] } as const;
const SMALL = { w: 192, h: 256 };
const LARGE = { w: 288, h: 384 };
const TURNS = 8;
/** The joints that tell whether a reading fits: trunk, legs, head. The arms are often blurred or hidden. */
const CORE: number[] = [
  J.nose,
  J.lShoulder,
  J.rShoulder,
  J.lHip,
  J.rHip,
  J.lKnee,
  J.rKnee,
  J.lAnkle,
  J.rAnkle,
  J.headTop,
  J.neck,
  J.pelvis,
];

/** The colour of the trunk, over a few points between the hips and the shoulders. */
export function tintOf(frame: RgbaFrame, p: Float32Array): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  let n = 0;
  for (const along of [0.15, 0.3, 0.45, 0.6, 0.75]) {
    for (const across of [0.3, 0.5, 0.7]) {
      const low = [0, 1].map((c) => p[3 * J.lHip + c] * (1 - across) + p[3 * J.rHip + c] * across);
      const high = [0, 1].map((c) => p[3 * J.lShoulder + c] * (1 - across) + p[3 * J.rShoulder + c] * across);
      const x = Math.round(low[0] + (high[0] - low[0]) * along);
      const y = Math.round(low[1] + (high[1] - low[1]) * along);
      if (x < 0 || y < 0 || x >= frame.width || y >= frame.height) continue;
      const o = 4 * (y * frame.width + x);
      for (let c = 0; c < 3; c++) out[c] += frame.data[o + c];
      n++;
    }
  }
  return n ? [out[0] / n, out[1] / n, out[2] / n] : out;
}

const scoreOf = (points: Float32Array) => CORE.reduce((s, k) => s + points[3 * k + 2], 0) / CORE.length;

export const trunkAngle = (p: Float32Array): number =>
  // The direction from the hips to the neck, as a window angle: 0 when the head is up, clockwise on screen.
  Math.atan2(p[3 * J.neck] - p[3 * J.pelvis], -(p[3 * J.neck + 1] - p[3 * J.pelvis + 1]));

export const turnBetween = (a: number, b: number): number => {
  const d = (a - b) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
};

function toFrame(win: Window, xy: Float32Array, scores: Float32Array, at: { w: number; h: number }): Float32Array {
  const out = new Float32Array(3 * JOINTS);
  for (let k = 0; k < JOINTS; k++) {
    const p = windowToFrame(win, xy[2 * k] / at.w, xy[2 * k + 1] / at.h);
    out[3 * k] = p.x;
    out[3 * k + 1] = p.y;
    out[3 * k + 2] = scores[k];
  }
  return out;
}

/** The two outputs of RTMPose, x then y. */
function simcc(out: Awaited<ReturnType<RunModel>>, w: number) {
  return out[0].dims[2] === 2 * w ? [out[0], out[1]] : [out[1], out[0]];
}

/** Is this the body of one of these people, who stand or sit where they are? Then it is upright, with its head in their box. */
export function belongsTo(others: readonly Place[], p: Float32Array): boolean {
  if (Math.abs(trunkAngle(p)) > 0.6) return false;
  const x = (p[3 * J.nose] + p[3 * J.lEar] + p[3 * J.rEar]) / 3;
  const y = (p[3 * J.nose + 1] + p[3 * J.lEar + 1] + p[3 * J.rEar + 1]) / 3;
  return others.some((o) => Math.abs(x - o.x) < 0.55 * o.w && Math.abs(y - o.y) < 0.55 * o.h);
}

/** The window that holds the body as it was read, turned so that the trunk stands up in it. */
export function windowAround(points: Float32Array, angle: number, body: number, minScore = 0.25): Window {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (let k = 0; k < JOINTS; k++) {
    if (points[3 * k + 2] < minScore) continue;
    const u = points[3 * k] * c + points[3 * k + 1] * s;
    const v = -points[3 * k] * s + points[3 * k + 1] * c;
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  const u = (u0 + u1) / 2;
  const v = (v0 + v1) / 2;
  const w = Math.max(u1 - u0, body * 0.2) * 1.3;
  const h = Math.max(v1 - v0, body * 0.35) * 1.25;
  const aspect = LARGE.w / LARGE.h;
  return { cx: u * c - v * s, cy: u * s + v * c, w: Math.max(w, h * aspect), h: Math.max(h, w / aspect), angle };
}

/**
 * Reads the athlete in one frame whatever way up they are. Pose models are trained on people who stand: upside down they give the head for
 * the feet, or nothing. So the picture is turned instead, eight ways, read by the small model each time, and the ways that fit best are read
 * again by the large one, mirrored too, in a window that stands the trunk up. Readings that disagree are all kept: the sequence decides.
 */
export function poseReader(small: RunModel, large: RunModel) {
  const smallIn = new Float32Array(TURNS * 3 * SMALL.w * SMALL.h);
  const largeIn = new Float32Array(2 * 3 * LARGE.w * LARGE.h);

  async function rough(frame: RgbaFrame, cx: number, cy: number, body: number): Promise<Reading[]> {
    const wins: Window[] = [];
    const h = body * 1.45;
    for (let t = 0; t < TURNS; t++) {
      const win = { cx, cy, w: (h * SMALL.w) / SMALL.h, h, angle: (t * 2 * Math.PI) / TURNS };
      wins.push(win);
      sampleWindow(frame, win, SMALL.w, SMALL.h, smallIn, t * 3 * SMALL.w * SMALL.h, PLANES);
    }
    const [x, y] = simcc(await small(smallIn, [TURNS, 3, SMALL.h, SMALL.w]), SMALL.w);
    const binsX = x.dims[2];
    const binsY = y.dims[2];
    return wins.map((win, t) => {
      const d = decodeSimcc(
        x.data.subarray(t * JOINTS * binsX, (t + 1) * JOINTS * binsX),
        y.data.subarray(t * JOINTS * binsY, (t + 1) * JOINTS * binsY),
        JOINTS,
        binsX,
        binsY,
      );
      const points = toFrame(win, d.xy, d.scores, SMALL);
      return { points, score: scoreOf(points), angle: win.angle };
    });
  }

  async function fine(frame: RgbaFrame, win: Window): Promise<Reading> {
    sampleWindow(frame, win, LARGE.w, LARGE.h, largeIn, 0, PLANES);
    sampleWindow(frame, win, LARGE.w, LARGE.h, largeIn, 3 * LARGE.w * LARGE.h, PLANES, true);
    const [x, y] = simcc(await large(largeIn, [2, 3, LARGE.h, LARGE.w]), LARGE.w);
    const m = mergeFlipSimcc(x.data, y.data, JOINTS, x.dims[2], y.dims[2], HALPE26_FLIP);
    const d = decodeSimcc(m.x, m.y, JOINTS, x.dims[2], y.dims[2]);
    const points = toFrame(win, d.xy, d.scores, LARGE);
    return { points, score: scoreOf(points), angle: win.angle };
  }

  /** Every way up by the small model, then the best ones by the large one. `share`: how much of the standing body the window is made for. */
  async function look(
    frame: RgbaFrame,
    cx: number,
    cy: number,
    body: number,
    share: number,
    others: readonly Place[],
  ): Promise<Reading[]> {
    const found = (await rough(frame, cx, cy, share * body)).sort((a, b) => b.score - a.score);
    // Somebody who stands behind is read better than the athlete: kept only where there is nothing else.
    const mine = found.filter((r) => !belongsTo(others, r.points));
    const all = mine.length ? mine : found;
    const chosen: { angle: number; points: Float32Array; score: number }[] = [];
    for (const r of all) {
      const angle = trunkAngle(r.points);
      if (chosen.length >= 2) break;
      if (chosen.length && r.score < chosen[0].score - 0.12) break;
      // The same body read from another side of the turn table is the same reading.
      if (chosen.some((c) => Math.abs(turnBetween(c.angle, angle)) < 0.8)) continue;
      chosen.push({ angle, points: r.points, score: r.score });
    }
    const out: Reading[] = [];
    for (const c of chosen) out.push(await fine(frame, windowAround(c.points, c.angle, share * body)));
    for (const r of out) r.tint = tintOf(frame, r.points);
    return out;
  }
  /** A folded body is half as large: in the usual window it is small, and somebody behind may be better seen. */
  const share = (at: Place, body: number) => Math.max(0.6, Math.hypot(at.w, at.h) / body);
  const folded = (at: Place, body: number) => share(at, body) < 0.8;

  return {
    /** `at`: the athlete's box. `body`: their height when they stand, pixels. `others`: the people who stand around. */
    async read(frame: RgbaFrame, at: Place, body: number, others: readonly Place[] = []): Promise<Reading[]> {
      const wide = await look(frame, at.x, at.y, body, 1, others);
      const out = [...wide, ...(folded(at, body) ? await look(frame, at.x, at.y, body, share(at, body), others) : [])];
      return out.sort((a, b) => b.score - a.score);
    },
    /** Only the narrow look `read` adds when the body is folded. */
    async close(frame: RgbaFrame, at: Place, body: number, others: readonly Place[] = []): Promise<Reading[]> {
      return folded(at, body) ? look(frame, at.x, at.y, body, share(at, body), others) : [];
    },
    /**
     * Reads a frame again where the sequence says the athlete is: `guess` is the body worked out from the frames around. Tries the ways up
     * near the expected one first, and the guess's own window.
     */
    async again(
      frame: RgbaFrame,
      guess: Float32Array,
      body: number,
      others: readonly Place[] = [],
    ): Promise<Reading[]> {
      const x = (guess[3 * J.pelvis] + guess[3 * J.neck]) / 2;
      const y = (guess[3 * J.pelvis + 1] + guess[3 * J.neck + 1]) / 2;
      const angle = trunkAngle(guess);
      const away = (p: Float32Array) =>
        Math.hypot((p[3 * J.pelvis] + p[3 * J.neck]) / 2 - x, (p[3 * J.pelvis + 1] + p[3 * J.neck + 1]) / 2 - y) / body;
      const near = (await rough(frame, x, y, body))
        .filter((r) => away(r.points) < 0.3 && !belongsTo(others, r.points))
        .map((r) => ({
          r,
          fit: r.score - 0.15 * Math.abs(turnBetween(trunkAngle(r.points), angle)) - 0.5 * away(r.points),
        }))
        .sort((a, b) => b.fit - a.fit);
      const wins = [windowAround(guess, angle, body, 0)];
      if (near.length) wins.push(windowAround(near[0].r.points, trunkAngle(near[0].r.points), body));
      const out: Reading[] = [];
      for (const w of wins) out.push(await fine(frame, w));
      for (const r of out) r.tint = tintOf(frame, r.points);
      return out;
    },
  };
}
