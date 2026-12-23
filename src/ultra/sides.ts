import { J, JOINTS, trunkAngle, type Reading } from './readPose';
import { TRUNK } from './evidence';

/** Left and right joints of Halpe 26, by pairs. */
const PAIRS: [number, number][] = [
  [J.lShoulder, J.rShoulder],
  [J.lElbow, J.rElbow],
  [J.lWrist, J.rWrist],
  [J.lHip, J.rHip],
  [J.lKnee, J.rKnee],
  [J.lAnkle, J.rAnkle],
];
/** Every pair to swap, the ones of the face, the big toes, the small ones and the heels too. */
const SWAPS: [number, number][] = [[1, 2], [3, 4], ...PAIRS, [20, 21], [22, 23], [24, 25]];

/** A limb that moves more than this from one frame to the next (in trunk lengths) is not the same limb. */
const REACH = 0.45;
const MOST = 5;

/** The same reading with its left and right sides exchanged. */
export function swapSides(r: Reading): Reading {
  const points = r.points.slice();
  for (const [a, b] of SWAPS)
    for (let k = 0; k < 3; k++) {
      points[3 * a + k] = r.points[3 * b + k];
      points[3 * b + k] = r.points[3 * a + k];
    }
  return { ...r, points };
}

/**
 * The model tells left from right by whether it thinks it sees the chest or the back, and an upside-down or arched body fools it for a few
 * frames. But an arm held out stays where it was from one frame to the next: following each limb shows where the names of the sides change.
 * Returns, for each frame, what it costs to keep the names since the last reading, less what it costs to exchange them.
 */
export function sideLinks(readings: (Reading | null)[], body: number): Float32Array {
  const T = TRUNK * body;
  const own = readings.map((r) => {
    if (!r) return null;
    const p = r.points;
    const a = trunkAngle(p);
    const c = Math.cos(a);
    const s = Math.sin(a);
    const at = new Float32Array(3 * JOINTS);
    for (let k = 0; k < JOINTS; k++) {
      const x = p[3 * k] - p[3 * J.pelvis];
      const y = p[3 * k + 1] - p[3 * J.pelvis + 1];
      at[3 * k] = (x * c + y * s) / T;
      at[3 * k + 1] = (x * s - y * c) / T;
      at[3 * k + 2] = Math.max(0, Math.min(1, (p[3 * k + 2] - 0.2) / 0.4));
    }
    return at;
  });
  const far = (a: Float32Array, i: number, b: Float32Array, k: number) => {
    const d = Math.hypot(a[3 * i] - b[3 * k], a[3 * i + 1] - b[3 * k + 1]) / REACH;
    return Math.min(1.5, d * d);
  };
  const keep = (a: Float32Array, b: Float32Array) => {
    let v = 0;
    for (const [l, r] of PAIRS) {
      const w = Math.min(a[3 * l + 2], a[3 * r + 2], b[3 * l + 2], b[3 * r + 2]);
      v += w * (far(a, l, b, l) + far(a, r, b, r) - far(a, l, b, r) - far(a, r, b, l));
    }
    return Math.max(-MOST, Math.min(MOST, v));
  };
  const out = new Float32Array(readings.length);
  let last = -1;
  own.forEach((v, i) => {
    if (!v) return;
    if (last >= 0 && i - last <= 4) out[i] = keep(own[last]!, v) / (i - last);
    last = i;
  });
  return out;
}
