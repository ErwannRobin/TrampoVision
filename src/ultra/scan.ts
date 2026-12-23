import { cameraShift, motionBlobs, motionMap, type Shift } from './camera';
import { greyThumb, sampleWindow, type RgbaFrame, type Window } from './frame';
import type { RunModel } from './models';

/** Something seen in a frame that may be the athlete, in frame pixels. */
export interface Candidate {
  x: number;
  y: number;
  w: number;
  h: number;
  /** How sure the detector is that there is an object, 0..1 (0: only the motion shows it). */
  score: number;
  /** Is it a person, 0..1. A tucked, blurred athlete is often a bird or a ball to the detector: kept with a low value. */
  person: number;
  /** Mean change inside the box once the camera's move is taken out, grey levels. */
  motion: number;
}

export interface Scan {
  width: number;
  height: number;
  candidates: Candidate[][];
  /** The camera's move from the frame before, frame pixels. */
  shifts: Shift[];
}

const THUMB_W = 240;
const SIZE = 640;
const STRIDES = [8, 16, 32];
const MIN_OBJECT = 0.08;

/** Every object of the YOLOX head, whatever its class, in shares of the window (0..1). */
export function objectsOf(out: Float32Array): Omit<Candidate, 'motion'>[] {
  const found: Omit<Candidate, 'motion'>[] = [];
  let row = 0;
  for (const stride of STRIDES) {
    const n = SIZE / stride;
    for (let gy = 0; gy < n; gy++) {
      for (let gx = 0; gx < n; gx++, row++) {
        const o = row * 85;
        const score = out[o + 4];
        if (score < MIN_OBJECT) continue;
        found.push({
          x: ((out[o] + gx) * stride) / SIZE,
          y: ((out[o + 1] + gy) * stride) / SIZE,
          w: (Math.exp(out[o + 2]) * stride) / SIZE,
          h: (Math.exp(out[o + 3]) * stride) / SIZE,
          score,
          person: out[o + 5],
        });
      }
    }
  }
  found.sort((a, b) => b.score - a.score);
  const kept: typeof found = [];
  for (const c of found) if (kept.every((k) => overlap(k, c) < 0.45)) kept.push(c);
  return kept;
}

type Area = { x: number; y: number; w: number; h: number };
export function overlap(a: Area, b: Area): number {
  const w = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
  const h = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.w * a.h + b.w * b.h - w * h);
}

export const YOLOX_PLANES = { mean: [0, 0, 0], std: [1, 1, 1], bgr: true, pad: 114 } as const;

export async function detectIn(run: RunModel, frame: RgbaFrame, win: Window, input: Float32Array) {
  sampleWindow(frame, win, SIZE, SIZE, input, 0, YOLOX_PLANES);
  const [head] = await run(input, [1, 3, SIZE, SIZE]);
  return objectsOf(head.data).map((c) => ({
    ...c,
    x: win.cx + (c.x - 0.5) * win.w,
    y: win.cy + (c.y - 0.5) * win.h,
    w: c.w * win.w,
    h: c.h * win.h,
  }));
}

/** Reads the clip once, frame after frame: every object, the camera's move, and what moves by itself. */
export function scanner(width: number, height: number, yolox: RunModel) {
  const tw = THUMB_W;
  const th = Math.round((THUMB_W * height) / width);
  const k = width / tw;
  const input = new Float32Array(3 * SIZE * SIZE);
  const thumbs: Float32Array[] = [];
  const shifts: Shift[] = [];
  const seen: Omit<Candidate, 'motion'>[][] = [];
  const candidates: Candidate[][] = [];
  const span = Math.max(width, height);

  /** The motion of frame i needs the frame after it. */
  const settle = (i: number) => {
    const before = i > 0 ? thumbs[i - 1] : null;
    const after = i + 1 < shifts.length ? thumbs[i + 1] : null;
    const map = motionMap(thumbs[i], before, shifts[i], after, shifts[i + 1] ?? shifts[i], tw, th);
    const within = (c: Area) => {
      let sum = 0;
      let n = 0;
      for (let y = Math.max(0, Math.floor((c.y - c.h / 2) / k)); y < Math.min(th, (c.y + c.h / 2) / k); y++) {
        for (let x = Math.max(0, Math.floor((c.x - c.w / 2) / k)); x < Math.min(tw, (c.x + c.w / 2) / k); x++) {
          sum += map.mean[y * tw + x];
          n++;
        }
      }
      return n ? sum / n : 0;
    };
    const list: Candidate[] = seen[i].map((c) => ({ ...c, motion: within(c) }));
    for (const b of motionBlobs(map.both, tw, th)) {
      const c = {
        x: ((b.x1 + b.x2) / 2) * k,
        y: ((b.y1 + b.y2) / 2) * k,
        w: (b.x2 - b.x1 + 1) * k,
        h: (b.y2 - b.y1 + 1) * k,
      };
      if (b.mass > 60 && list.every((o) => overlap(o, c) < 0.3))
        list.push({ ...c, score: 0, person: 0, motion: within(c) });
    }
    candidates.push(list);
    if (i > 0) thumbs[i - 1] = new Float32Array(0);
  };

  return {
    async push(frame: RgbaFrame) {
      const i = thumbs.length;
      thumbs.push(greyThumb(frame, tw, th));
      const s = i ? cameraShift(thumbs[i - 1], thumbs[i], tw, th) : { dx: 0, dy: 0, residual: 0 };
      shifts.push(s);
      if (i) settle(i - 1);
      seen.push(await detectIn(yolox, frame, { cx: span / 2, cy: span / 2, w: span, h: span, angle: 0 }, input));
    },
    async end(): Promise<Scan> {
      if (thumbs.length) settle(thumbs.length - 1);
      return { width, height, candidates, shifts: shifts.map((s) => ({ ...s, dx: s.dx * k, dy: s.dy * k })) };
    },
  };
}
